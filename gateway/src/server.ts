import { createServer, type IncomingMessage, type Server } from "node:http";
import { isIP } from "node:net";
import { keccak256 } from "viem";
import { AuthError, GatewayAuthService } from "./auth.js";
import { ChainUnavailableError, type ChainPolicyVerifier } from "./chain.js";
import { EnvelopeVaultStore, isValidCid, LOCAL_BLOB_CID_RE } from "./store.js";
import { unpinFromPinata, uploadEncryptedBlobToPinata } from "../../sdk/src/storage.js";
import type { EvmWindowStatus } from "../../sdk/src/evmWindow.js";

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25 MiB cap for encrypted clinical/DICOM blobs
const MAX_JSON_BYTES = 64 * 1024; // envelopes are ~1.6 KB; JSON bodies never need more
const RECORD_ID_RE = /^0x[a-fA-F0-9]{64}$/;
const HEX_RE = /^0x[a-fA-F0-9]*$/;

export interface PinQuota {
  /** Max pins per window. */
  readonly maxPins: number;
  /** Max total bytes per window. */
  readonly maxBytes: number;
  readonly windowMs: number;
}

export interface GatewayServerOptions {
  readonly verifier: ChainPolicyVerifier;
  readonly store: EnvelopeVaultStore;
  readonly auth?: GatewayAuthService;
  readonly pinataJwt?: string;
  /** Allowed browser origins. Requests from other origins get no CORS headers. */
  readonly corsOrigins?: readonly string[];
  /** Per-wallet upload quota. */
  readonly pinQuota?: PinQuota;
  /** Aggregate upload quota across all wallets (prevents multi-wallet disk/Pinata exhaustion, M-2). */
  readonly globalPinQuota?: PinQuota;
  /** Max requests per client IP per minute (all endpoints). */
  readonly ipRequestsPerMinute?: number;
  /**
   * Number of trusted reverse proxies in front of the gateway (Railway, nginx…). 0 = use the TCP
   * peer address. Behind a proxy every request shares the proxy's address, so per-IP limits (nonces,
   * requests/min) would become ONE global bucket that any client could exhaust for everyone.
   * With N > 0 the client IP is the N-th entry from the RIGHT of X-Forwarded-For (the one appended
   * by the outermost trusted proxy); entries further left are client-controlled and ignored.
   */
  readonly trustProxyHops?: number;
  /**
   * Reads an account's QoreChain EVM authorisation window (server-side: the public REST API sends
   * no CORS headers). Omit on chains without windows (local Anvil): the endpoint then reports
   * `enforced: false`.
   */
  readonly evmWindowReader?: (address: string) => Promise<EvmWindowStatus>;
}

const DEFAULT_CORS_ORIGINS = ["http://localhost:5173", "http://127.0.0.1:5173"];
const DEFAULT_PIN_QUOTA: PinQuota = {
  maxPins: 20,
  maxBytes: 100 * 1024 * 1024,
  windowMs: 3_600_000,
};
const DEFAULT_GLOBAL_PIN_QUOTA: PinQuota = {
  maxPins: 200,
  maxBytes: 500 * 1024 * 1024,
  windowMs: 3_600_000,
};

class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string
  ) {
    super(message);
  }
}

/** Fixed-window counter keyed by an arbitrary string. */
class WindowCounter {
  private readonly buckets = new Map<string, { count: number; bytes: number; resetAt: number }>();
  constructor(private readonly windowMs: number) {}

  public hit(key: string, bytes = 0): { count: number; bytes: number } {
    const now = Date.now();
    if (this.buckets.size > 50_000) {
      for (const [k, b] of this.buckets) if (now > b.resetAt) this.buckets.delete(k);
    }
    let bucket = this.buckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      bucket = { count: 0, bytes: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    }
    bucket.count += 1;
    bucket.bytes += bytes;
    return { count: bucket.count, bytes: bucket.bytes };
  }
}

async function readRawBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const declared = Number(req.headers["content-length"] ?? 0);
  if (declared > limit) throw new HttpError(413, "Payload too large.");
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > limit) throw new HttpError(413, "Payload too large.");
    chunks.push(buf);
  }
  return Buffer.concat(chunks);
}

async function readJsonBody<T>(req: IncomingMessage): Promise<T> {
  const raw = await readRawBody(req, MAX_JSON_BYTES);
  try {
    return JSON.parse(raw.toString("utf8")) as T;
  } catch {
    throw new HttpError(400, "Malformed JSON body.");
  }
}

/**
 * Resolves the requester's IP for rate limiting. Only X-Forwarded-For entries appended by the
 * `trustedHops` proxies we control are trusted; anything a client prepends is ignored.
 */
export function resolveClientIp(req: IncomingMessage, trustedHops: number): string {
  const peer = req.socket.remoteAddress ?? "unknown";
  if (trustedHops <= 0) return peer;
  const header = req.headers["x-forwarded-for"];
  const raw = Array.isArray(header) ? header.join(",") : header ?? "";
  const hops = raw
    .split(",")
    .map((h) => h.trim())
    .filter((h) => h.length > 0);
  const candidate = hops[hops.length - trustedHops];
  // Fewer entries than trusted proxies, or garbage: fall back to the peer (never trust a spoof)
  return candidate && isIP(candidate) ? candidate : peer;
}

/**
 * Creates the SynapseQ Key-Release & Pinata Proxy HTTP server.
 */
export function createGatewayServer(options: GatewayServerOptions): Server {
  const auth = options.auth ?? new GatewayAuthService(options.verifier.chainId);
  const allowedOrigins = new Set(options.corsOrigins ?? DEFAULT_CORS_ORIGINS);
  const pinQuota = options.pinQuota ?? DEFAULT_PIN_QUOTA;
  const globalPinQuota = options.globalPinQuota ?? DEFAULT_GLOBAL_PIN_QUOTA;
  const pinCounter = new WindowCounter(pinQuota.windowMs);
  const globalPinCounter = new WindowCounter(globalPinQuota.windowMs);
  const ipCounter = new WindowCounter(60_000);
  const ipLimit = options.ipRequestsPerMinute ?? 300;
  const trustProxyHops = Math.max(0, Math.floor(options.trustProxyHops ?? 0));
  const windowCache = new Map<string, { at: number; body: unknown }>();
  const WINDOW_CACHE_MS = 10_000;

  return createServer(async (req, res) => {
    const origin = req.headers.origin;
    const corsHeaders: Record<string, string> =
      origin && allowedOrigins.has(origin)
        ? {
            "Access-Control-Allow-Origin": origin,
            "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
            "Access-Control-Allow-Headers": "Content-Type",
            Vary: "Origin",
          }
        : {};
    const sendJson = (status: number, body: unknown): void => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(body));
    };

    try {
      if (!req.url || !req.method) throw new HttpError(400, "Malformed request.");

      if (req.method === "OPTIONS") {
        res.writeHead(204, corsHeaders);
        res.end();
        return;
      }

      const ip = resolveClientIp(req, trustProxyHops);
      if (ipCounter.hit(ip).count > ipLimit) throw new HttpError(429, "Too many requests.");

      const url = new URL(req.url, "http://127.0.0.1");
      const pathname = url.pathname;

      // 1. Health check
      if (req.method === "GET" && pathname === "/health") {
        sendJson(200, {
          status: "ok",
          service: "synapseq-key-release-gateway",
          chainId: options.verifier.chainId,
          pinataConfigured: Boolean(options.pinataJwt),
        });
        return;
      }

      // 1b. EVM authorisation window status (proxied: QoreChain REST has no CORS)
      const windowMatch = /^\/api\/qore\/evm-window\/(0x[a-fA-F0-9]{40})$/.exec(pathname);
      if (req.method === "GET" && windowMatch) {
        if (!options.evmWindowReader) {
          sendJson(200, { enforced: false });
          return;
        }
        const key = windowMatch[1].toLowerCase();
        const cached = windowCache.get(key);
        if (cached && Date.now() - cached.at < WINDOW_CACHE_MS) {
          sendJson(200, cached.body);
          return;
        }
        let win: EvmWindowStatus;
        try {
          win = await options.evmWindowReader(key);
        } catch (err) {
          throw new ChainUnavailableError(
            `Could not read the EVM window: ${err instanceof Error ? err.message : String(err)}`
          );
        }
        const body = {
          enforced: true,
          found: win.found,
          live: win.live,
          expiryHeight: win.expiryHeight.toString(),
          remainingBlocks: win.remainingBlocks.toString(),
          remainingTxs: win.remainingTxs.toString(),
          remainingValue: win.remainingValue.toString(),
          nativeOnly: win.nativeOnly,
          allowedTargets: win.allowedTargets,
        };
        if (windowCache.size > 5_000) windowCache.clear();
        windowCache.set(key, { at: Date.now(), body });
        sendJson(200, body);
        return;
      }

      // 2. Issue single-use authentication nonce (60s TTL, capped per requester IP — M-1)
      if (req.method === "GET" && pathname === "/api/auth/nonce") {
        const address = url.searchParams.get("address");
        if (!address) throw new HttpError(400, "Missing required query parameter: address");
        sendJson(200, auth.issueNonce(address, ip));
        return;
      }

      // 3. Store envelope + CID off-chain. Only the on-chain patient may store, the CID must be
      //    well-formed and owned by the signer (H-1 + L-2), and commitments must match on-chain.
      if (req.method === "POST" && pathname === "/api/envelopes") {
        const body = await readJsonBody<{
          recordId: `0x${string}`;
          patient: `0x${string}`;
          ipfsCID: string;
          encryptedKeyEnvelope: `0x${string}`;
          contentHash: `0x${string}`;
          nonce: string;
          signature: `0x${string}`;
        }>(req);
        if (!RECORD_ID_RE.test(String(body.recordId))) throw new HttpError(400, "Invalid recordId.");
        if (typeof body.ipfsCID !== "string" || !isValidCid(body.ipfsCID)) {
          throw new HttpError(400, "Invalid ipfsCID format.");
        }
        if (!HEX_RE.test(String(body.encryptedKeyEnvelope)) || !RECORD_ID_RE.test(String(body.contentHash))) {
          throw new HttpError(400, "Invalid envelope or contentHash encoding.");
        }

        const signer = await auth.verifyAndConsume({
          action: "STORE_ENVELOPE",
          address: body.patient,
          nonce: body.nonce,
          signature: body.signature,
          recordId: body.recordId,
        });

        // Enforce CID ownership (H-1): local blobs must be owned by signer; pinned CIDs cannot be hijacked
        const cidOwner = options.store.getCidOwner(body.ipfsCID);
        if (LOCAL_BLOB_CID_RE.test(body.ipfsCID)) {
          if (!cidOwner || cidOwner !== signer.toLowerCase()) {
            throw new HttpError(403, "CID is not owned by the signing patient.");
          }
        } else if (cidOwner && cidOwner !== signer.toLowerCase()) {
          throw new HttpError(403, "CID is registered to another wallet.");
        }

        const policy = await options.verifier.getGrantPolicy(body.recordId);
        if (!policy) {
          throw new HttpError(404, "Record policy not found on QoreChain. Submit grantTimedAccess first.");
        }
        if (policy.patient.toLowerCase() !== signer.toLowerCase()) {
          throw new HttpError(403, "Only the on-chain record owner can store envelopes.");
        }
        if (keccak256(body.encryptedKeyEnvelope).toLowerCase() !== policy.envelopeHash.toLowerCase()) {
          throw new HttpError(409, "Envelope does not match the on-chain envelopeHash commitment.");
        }
        if (body.contentHash.toLowerCase() !== policy.contentHash.toLowerCase()) {
          throw new HttpError(409, "contentHash does not match the on-chain commitment.");
        }
        if (options.store.get(body.recordId)) {
          throw new HttpError(409, "Envelope already stored for this record.");
        }

        options.store.put({
          recordId: body.recordId,
          patient: signer,
          ipfsCID: body.ipfsCID,
          encryptedKeyEnvelope: body.encryptedKeyEnvelope,
          contentHash: body.contentHash,
          storedAt: Date.now(),
        });
        sendJson(201, { stored: true, recordId: body.recordId });
        return;
      }

      // 4. Conditional key release (wallet signature + live on-chain isActive check)
      const releaseMatch = /^\/api\/envelopes\/(0x[a-fA-F0-9]{64})\/release$/.exec(pathname);
      if (req.method === "POST" && releaseMatch) {
        const recordId = releaseMatch[1] as `0x${string}`;
        const body = await readJsonBody<{ specialist: `0x${string}`; nonce: string; signature: `0x${string}` }>(req);

        const signer = await auth.verifyAndConsume({
          action: "RELEASE_ENVELOPE",
          address: body.specialist,
          nonce: body.nonce,
          signature: body.signature,
          recordId,
        });

        const policy = await options.verifier.getGrantPolicy(recordId);
        if (!policy) throw new HttpError(404, "Record policy not found on QoreChain.");
        if (policy.specialist.toLowerCase() !== signer.toLowerCase()) {
          throw new HttpError(403, "Wallet is not the authorized specialist for this record.");
        }
        if (policy.revoked) throw new HttpError(403, "Access revoked on-chain by patient (Kill-Switch).");
        if (!policy.isActive) throw new HttpError(403, "Ephemeral access window has expired on-chain.");

        const stored = options.store.get(recordId);
        if (!stored || stored.pendingUnpin) {
          throw new HttpError(404, "Envelope not found (never stored or permanently crypto-shredded).");
        }

        sendJson(200, {
          recordId: stored.recordId,
          ipfsCID: stored.ipfsCID,
          encryptedKeyEnvelope: stored.encryptedKeyEnvelope,
          contentHash: stored.contentHash,
          validUntil: policy.validUntil.toString(),
          blobToken: LOCAL_BLOB_CID_RE.test(stored.ipfsCID)
            ? options.store.issueBlobToken(stored.ipfsCID, stored.recordId)
            : undefined,
        });
        return;
      }

      // 5. Right to Erasure: crypto-shredding + Pinata unpin with retry tombstone (H-1 + L-3)
      const deleteMatch = /^\/api\/envelopes\/(0x[a-fA-F0-9]{64})$/.exec(pathname);
      if (req.method === "DELETE" && deleteMatch) {
        const recordId = deleteMatch[1] as `0x${string}`;
        const body = await readJsonBody<{ patient: `0x${string}`; nonce: string; signature: `0x${string}` }>(req);

        const signer = await auth.verifyAndConsume({
          action: "SHRED_RECORD",
          address: body.patient,
          nonce: body.nonce,
          signature: body.signature,
          recordId,
        });

        const existing = options.store.get(recordId);
        if (!existing) throw new HttpError(404, "Record envelope not found.");
        if (existing.patient.toLowerCase() !== signer.toLowerCase()) {
          throw new HttpError(403, "Only the patient can crypto-shred this record.");
        }

        const cid = existing.ipfsCID;
        const cidOwner = options.store.getCidOwner(cid);
        const ownsCid = cidOwner === signer.toLowerCase();
        const otherRefs = options.store.countCidReferences(cid, recordId);

        let unpinnedFromPinata = false;
        const shouldUnpinPinata =
          Boolean(options.pinataJwt) &&
          ownsCid &&
          otherRefs === 0 &&
          !LOCAL_BLOB_CID_RE.test(cid);

        if (shouldUnpinPinata && options.pinataJwt) {
          try {
            unpinnedFromPinata = await unpinFromPinata(cid, options.pinataJwt);
          } catch {
            // Immediately wipe the envelope key while keeping a tombstone so the patient can retry (L-3)
            options.store.markPendingUnpin(recordId);
            sendJson(202, { shredded: true, pendingUnpin: true, unpinnedFromPinata: false });
            return;
          }
        }

        options.store.shred(recordId);
        sendJson(200, { shredded: true, unpinnedFromPinata });
        return;
      }

      // 6. Server-side Pinata upload proxy (PINATA_JWT never reaches the browser), with per-wallet + global quotas (M-2, M-4)
      if (req.method === "POST" && pathname === "/api/storage/pin") {
        const contentType = req.headers["content-type"] ?? "";
        if (!contentType.includes("multipart/form-data")) {
          throw new HttpError(400, "Expected multipart/form-data payload.");
        }

        const rawBody = await readRawBody(req, MAX_BODY_BYTES);
        const formData = await new Response(new Uint8Array(rawBody), {
          headers: { "content-type": contentType },
        }).formData();

        const file = formData.get("file");
        const address = formData.get("address");
        const nonce = formData.get("nonce");
        const signature = formData.get("signature");
        const fileName = formData.get("fileName");
        if (!(file instanceof Blob) || typeof address !== "string" || typeof nonce !== "string" || typeof signature !== "string") {
          throw new HttpError(400, "Missing required fields: file, address, nonce, signature.");
        }

        const signer = await auth.verifyAndConsume({
          action: "PIN_BLOB",
          address,
          nonce,
          signature: signature as `0x${string}`,
        });

        const walletUsage = pinCounter.hit(signer.toLowerCase(), file.size);
        if (walletUsage.count > pinQuota.maxPins || walletUsage.bytes > pinQuota.maxBytes) {
          throw new HttpError(429, "Upload quota exceeded for this wallet. Try again later.");
        }
        const globalUsage = globalPinCounter.hit("global", file.size);
        if (globalUsage.count > globalPinQuota.maxPins || globalUsage.bytes > globalPinQuota.maxBytes) {
          throw new HttpError(429, "Gateway global upload quota exceeded. Try again later.");
        }

        options.store.pruneOrphanBlobs();

        const encryptedBytes = new Uint8Array(await file.arrayBuffer());
        if (options.pinataJwt) {
          const pinned = await uploadEncryptedBlobToPinata(encryptedBytes, {
            jwt: options.pinataJwt,
            fileName: typeof fileName === "string" ? fileName.slice(0, 120) : undefined,
            metadata: { app: "SynapseQ", mode: "gateway-proxy" },
            cacheInMemory: false, // M-4: never retain user blobs in server RAM
          });
          options.store.registerCidOwner(pinned.cid, signer, pinned.size);
          sendJson(201, { cid: pinned.cid, provider: "pinata-ipfs", size: pinned.size });
          return;
        }

        const localCid = options.store.putLocalBlob(encryptedBytes, signer);
        sendJson(201, { cid: localCid, provider: "gateway-local", size: encryptedBytes.length });
        return;
      }

      // 7. Gateway-local encrypted blobs: only with a single-use token issued by a release
      const blobMatch = /^\/api\/storage\/blobs\/(bafy-gw-[a-f0-9]{32})$/.exec(pathname);
      if (req.method === "GET" && blobMatch) {
        const cid = blobMatch[1];
        const token = url.searchParams.get("token") ?? "";
        if (!options.store.consumeBlobToken(cid, token)) {
          throw new HttpError(401, "A valid single-use download token is required (obtain it via release).");
        }
        const bytes = options.store.getLocalBlob(cid);
        if (!bytes) throw new HttpError(404, "Encrypted blob not found (or shredded).");
        res.writeHead(200, { "Content-Type": "application/octet-stream", ...corsHeaders });
        res.end(Buffer.from(bytes));
        return;
      }

      throw new HttpError(404, "Endpoint not found.");
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(err.status, { error: err.message });
      } else if (err instanceof AuthError) {
        sendJson(err.status, { error: err.message });
      } else if (err instanceof ChainUnavailableError) {
        sendJson(503, { error: err.message });
      } else {
        console.error("[gateway] unexpected error:", err);
        sendJson(500, { error: "Internal gateway error." });
      }
    }
  });
}
