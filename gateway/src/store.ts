import { createHash, randomBytes } from "node:crypto";
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve, sep } from "node:path";

export const LOCAL_BLOB_CID_RE = /^bafy-gw-[a-f0-9]{32}$/;
const IPFS_CIDV0_RE = /^Qm[1-9A-HJ-NP-Za-km-z]{44}$/;
const IPFS_CIDV1_RE = /^b[a-z2-7]{50,120}$/;

/** Strictly validates gateway-local CIDs or standard IPFS CIDv0/CIDv1 strings (blocks path traversal). */
export function isValidCid(cid: string): boolean {
  return LOCAL_BLOB_CID_RE.test(cid) || IPFS_CIDV0_RE.test(cid) || IPFS_CIDV1_RE.test(cid);
}

export interface StoredEnvelopeEntry {
  readonly recordId: `0x${string}`;
  readonly patient: `0x${string}`;
  readonly ipfsCID: string;
  readonly encryptedKeyEnvelope: `0x${string}`;
  readonly contentHash: `0x${string}`;
  readonly storedAt: number;
  /** Set when crypto-shredding wiped the envelope but Pinata unpin failed and may be retried. */
  readonly pendingUnpin?: boolean;
}

export interface CidOwnershipRecord {
  readonly cid: string;
  readonly owner: string;
  readonly sizeBytes: number;
  readonly pinnedAt: number;
}

interface PersistedStoreV2 {
  readonly version: 2;
  readonly entries: StoredEnvelopeEntry[];
  readonly cidOwners: CidOwnershipRecord[];
}

const BLOB_TOKEN_TTL_MS = 5 * 60_000;
const DEFAULT_ORPHAN_BLOB_TTL_MS = 30 * 60_000; // 30 minutes

/**
 * Off-chain blind custodian for ML-KEM-1024 key envelopes and encrypted blob pointers.
 * - Never stores plaintext files or private keys.
 * - Tracks CID ownership so no wallet can reference or delete another patient's encrypted blob (H-1).
 * - Enforces strict regex + resolved-path containment for local blobs (L-2).
 * - Uses atomic write-tmp + fsync + rename with 0600 permissions and fails loudly on corrupt store (M-5).
 * - Supports pending-unpin tombstones for retryable Pinata erasure (L-3).
 */
export class EnvelopeVaultStore {
  private readonly entries = new Map<string, StoredEnvelopeEntry>();
  private readonly cidOwners = new Map<string, CidOwnershipRecord>();
  private readonly blobTokens = new Map<
    string,
    { cid: string; recordId: string; expiresAt: number }
  >();
  private readonly filePath?: string;
  private readonly blobsDir?: string;

  constructor(dataDir?: string) {
    if (dataDir) {
      this.filePath = join(dataDir, "envelopes.json");
      this.blobsDir = join(dataDir, "blobs");
      mkdirSync(this.blobsDir, { recursive: true });
      this.loadFromDisk();
    }
  }

  public put(entry: StoredEnvelopeEntry): void {
    const key = entry.recordId.toLowerCase();
    const previous = this.entries.get(key);
    this.entries.set(key, entry);
    try {
      this.persistToDisk();
    } catch (err) {
      if (previous) this.entries.set(key, previous);
      else this.entries.delete(key);
      throw err;
    }
  }

  public get(recordId: string): StoredEnvelopeEntry | undefined {
    return this.entries.get(recordId.toLowerCase());
  }

  /** Records which wallet uploaded a given CID (both Pinata and gateway-local). */
  public registerCidOwner(cid: string, owner: string, sizeBytes: number): void {
    const existing = this.cidOwners.get(cid);
    const normalizedOwner = owner.toLowerCase();
    // Preserve first uploader as canonical owner if identical ciphertext is re-uploaded
    if (existing && existing.owner !== normalizedOwner) {
      return;
    }
    const record: CidOwnershipRecord = {
      cid,
      owner: normalizedOwner,
      sizeBytes,
      pinnedAt: existing?.pinnedAt ?? Date.now(),
    };
    this.cidOwners.set(cid, record);
    try {
      this.persistToDisk();
    } catch (err) {
      if (existing) this.cidOwners.set(cid, existing);
      else this.cidOwners.delete(cid);
      throw err;
    }
  }

  public getCidOwner(cid: string): string | undefined {
    return this.cidOwners.get(cid)?.owner;
  }

  /** Counts active envelopes (excluding an optional recordId) still referencing this CID. */
  public countCidReferences(cid: string, excludeRecordId?: string): number {
    const excluded = excludeRecordId?.toLowerCase();
    let count = 0;
    for (const [key, entry] of this.entries) {
      if (key === excluded) continue;
      if (entry.ipfsCID === cid) count += 1;
    }
    return count;
  }

  /**
   * Immediately wipes the ML-KEM-1024 envelope (crypto-shredded) while keeping a minimal
   * tombstone so the patient can retry Pinata unpin if the remote call failed (L-3).
   */
  public markPendingUnpin(recordId: string): StoredEnvelopeEntry | undefined {
    const key = recordId.toLowerCase();
    const existing = this.entries.get(key);
    if (!existing) return undefined;

    const tombstone: StoredEnvelopeEntry = {
      ...existing,
      encryptedKeyEnvelope: "0x",
      pendingUnpin: true,
    };
    this.entries.set(key, tombstone);
    try {
      this.persistToDisk();
    } catch (err) {
      this.entries.set(key, existing);
      throw err;
    }
    return tombstone;
  }

  /** Permanently removes the envelope from memory and disk, and deletes local blob only if owned & unreferenced. */
  public shred(recordId: string): StoredEnvelopeEntry | undefined {
    const key = recordId.toLowerCase();
    const existing = this.entries.get(key);
    if (!existing) return undefined;

    const cid = existing.ipfsCID;
    const ownerRecord = this.cidOwners.get(cid);
    const isOwner = ownerRecord?.owner === existing.patient.toLowerCase();
    const stillReferenced = this.countCidReferences(cid, key) > 0;
    const shouldDeleteLocalBlob = isOwner && !stillReferenced && LOCAL_BLOB_CID_RE.test(cid);

    this.entries.delete(key);
    if (isOwner && !stillReferenced) {
      this.cidOwners.delete(cid);
    }

    try {
      this.persistToDisk();
    } catch (err) {
      this.entries.set(key, existing);
      if (ownerRecord) this.cidOwners.set(cid, ownerRecord);
      throw err;
    }

    if (shouldDeleteLocalBlob) {
      const safePath = this.resolveLocalBlobPath(cid);
      if (safePath && existsSync(safePath)) {
        unlinkSync(safePath);
      }
    }

    return existing;
  }

  /** Removes local blobs that were never linked to any envelope past `ttlMs` (prevents orphan disk growth, M-2). */
  public pruneOrphanBlobs(ttlMs: number = DEFAULT_ORPHAN_BLOB_TTL_MS): number {
    const now = Date.now();
    let pruned = 0;
    const removedRecords: CidOwnershipRecord[] = [];

    for (const [cid, rec] of this.cidOwners) {
      if (!LOCAL_BLOB_CID_RE.test(cid)) continue;
      if (now - rec.pinnedAt < ttlMs) continue;
      if (this.countCidReferences(cid) > 0) continue;

      const safePath = this.resolveLocalBlobPath(cid);
      if (safePath && existsSync(safePath)) {
        unlinkSync(safePath);
      }
      this.cidOwners.delete(cid);
      removedRecords.push(rec);
      pruned += 1;
    }

    if (pruned > 0) {
      try {
        this.persistToDisk();
      } catch (err) {
        for (const rec of removedRecords) this.cidOwners.set(rec.cid, rec);
        throw err;
      }
    }
    return pruned;
  }

  /** Issues a single-use, short-lived token bound to both `cid` and `recordId` (H-1). */
  public issueBlobToken(cid: string, recordId: string): string {
    const now = Date.now();
    for (const [key, entry] of this.blobTokens) {
      if (now > entry.expiresAt) this.blobTokens.delete(key);
    }
    const token = randomBytes(24).toString("hex");
    this.blobTokens.set(token, {
      cid,
      recordId: recordId.toLowerCase(),
      expiresAt: now + BLOB_TOKEN_TTL_MS,
    });
    return token;
  }

  /** Consumes a blob token; returns true only if issued for this exact CID and unexpired. */
  public consumeBlobToken(cid: string, token: string): boolean {
    const entry = this.blobTokens.get(token);
    if (!entry) return false;
    this.blobTokens.delete(token);
    return entry.cid === cid && Date.now() <= entry.expiresAt;
  }

  /** Stores an encrypted binary blob on local gateway disk when PINATA_JWT is not configured. */
  public putLocalBlob(bytes: Uint8Array, owner?: string): string {
    const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 32);
    const cid = `bafy-gw-${digest}`;
    const safePath = this.resolveLocalBlobPath(cid);
    if (safePath) {
      mkdirSync(dirname(safePath), { recursive: true });
      writeFileSync(safePath, bytes, { mode: 0o600 });
    }
    if (owner) {
      this.registerCidOwner(cid, owner, bytes.length);
    }
    return cid;
  }

  public getLocalBlob(cid: string): Uint8Array | undefined {
    const safePath = this.resolveLocalBlobPath(cid);
    if (!safePath || !existsSync(safePath)) {
      return undefined;
    }
    return new Uint8Array(readFileSync(safePath));
  }

  /** Strictly validates CID format and guarantees resolved path stays inside `blobsDir` (L-2). */
  private resolveLocalBlobPath(cid: string): string | undefined {
    if (!this.blobsDir || !LOCAL_BLOB_CID_RE.test(cid)) {
      return undefined;
    }
    const root = resolve(this.blobsDir);
    const candidate = resolve(root, `${cid}.enc`);
    if (!candidate.startsWith(root + sep)) {
      return undefined;
    }
    return candidate;
  }

  private loadFromDisk(): void {
    if (!this.filePath || !existsSync(this.filePath)) return;
    const text = readFileSync(this.filePath, "utf8");
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      throw new Error(
        `Refusing to start: envelope store at ${this.filePath} is corrupted (${err instanceof Error ? err.message : String(err)}).`
      );
    }

    if (Array.isArray(parsed)) {
      // Legacy v1 array format
      for (const entry of parsed as StoredEnvelopeEntry[]) {
        this.entries.set(entry.recordId.toLowerCase(), entry);
        if (!this.cidOwners.has(entry.ipfsCID)) {
          this.cidOwners.set(entry.ipfsCID, {
            cid: entry.ipfsCID,
            owner: entry.patient.toLowerCase(),
            sizeBytes: 0,
            pinnedAt: entry.storedAt,
          });
        }
      }
      return;
    }

    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed as PersistedStoreV2).version === 2 &&
      Array.isArray((parsed as PersistedStoreV2).entries)
    ) {
      const storeV2 = parsed as PersistedStoreV2;
      for (const entry of storeV2.entries) {
        this.entries.set(entry.recordId.toLowerCase(), entry);
      }
      if (Array.isArray(storeV2.cidOwners)) {
        for (const rec of storeV2.cidOwners) {
          this.cidOwners.set(rec.cid, rec);
        }
      }
      return;
    }

    throw new Error(`Refusing to start: unrecognized store schema in ${this.filePath}.`);
  }

  /** Atomic write: write tmp (0600) -> fsync -> rename (M-5). */
  private persistToDisk(): void {
    if (!this.filePath) return;
    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true });

    const payload: PersistedStoreV2 = {
      version: 2,
      entries: [...this.entries.values()],
      cidOwners: [...this.cidOwners.values()],
    };
    const serialized = JSON.stringify(payload, null, 2);
    const tmpPath = `${this.filePath}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;

    const fd = openSync(tmpPath, "w", 0o600);
    try {
      writeSync(fd, serialized, 0, "utf8");
      fsyncSync(fd);
    } catch (err) {
      closeSync(fd);
      try {
        unlinkSync(tmpPath);
      } catch {
        // Ignore cleanup failure
      }
      throw err;
    }
    closeSync(fd);
    renameSync(tmpPath, this.filePath);
  }
}
