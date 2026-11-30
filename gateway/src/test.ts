import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import type { Server } from "node:http";
import { keccak256, toBytes } from "viem";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import {
  buildGatewayAuthMessage,
  combineShares,
  decodeRecoveryShare,
  downloadBlobViaGateway,
  encodeRecoveryShare,
  encryptAndSealDocument,
  generateKemKeyPair,
  pinEncryptedBlobViaGateway,
  releaseProtectedEnvelope,
  requestGatewayNonce,
  shredProtectedRecord,
  splitSecret,
  storeProtectedEnvelope,
  unsealAndDecryptDocument,
  type GatewayAuthAction,
} from "../../sdk/src/index.js";
import { GatewayAuthService } from "./auth.js";
import { ChainUnavailableError, type ChainPolicyVerifier, type OnChainGrantPolicy } from "./chain.js";
import { createGatewayServer, type GatewayServerOptions } from "./server.js";
import { EnvelopeVaultStore } from "./store.js";
import {
  classifyEvmWindowRejection,
  parseEvmWindow,
  windowBlocksTarget,
} from "../../sdk/src/evmWindow.js";
import { toQorAddress } from "../../sdk/src/qoreRest.js";
import { buildKemDerivationMessage, deriveKemKeyPairFromSignature } from "../../sdk/src/pqc.js";

if (!globalThis.crypto) {
  (globalThis as unknown as { crypto: Crypto }).crypto = webcrypto as unknown as Crypto;
}

const CHAIN_ID = 9800;
const PATIENT = privateKeyToAccount("0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80");
const SPECIALIST = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const ATTACKER = privateKeyToAccount("0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a");

async function auth(
  gatewayUrl: string,
  account: PrivateKeyAccount,
  action: GatewayAuthAction,
  recordId?: `0x${string}`
): Promise<{ nonce: string; signature: `0x${string}` }> {
  const { nonce, chainId } = await requestGatewayNonce(gatewayUrl, account.address);
  assert.equal(chainId, CHAIN_ID);
  const signature = await account.signMessage({
    message: buildGatewayAuthMessage({ action, address: account.address, nonce, chainId, recordId }),
  });
  return { nonce, signature };
}

async function startServer(
  overrides: Partial<GatewayServerOptions> & { verifier: ChainPolicyVerifier }
): Promise<{ url: string; server: Server; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), "synapseq-gw-test-"));
  const server = createGatewayServer({ store: new EnvelopeVaultStore(dir), ...overrides });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, server, dir };
}

async function testShamirRecovery(): Promise<void> {
  console.log("[Test 1] Shamir Secret Sharing 2-of-3 Recovery...");
  const originalSeed = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const decoded = splitSecret(originalSeed, 3, 2).map((s) => decodeRecoveryShare(encodeRecoveryShare(s)));
  for (const pair of [[decoded[0], decoded[1]], [decoded[0], decoded[2]], [decoded[1], decoded[2]]]) {
    assert.deepEqual(combineShares(pair), originalSeed);
  }
  assert.throws(() => combineShares([decoded[0]]), /At least 2 shares/);
  console.log("  PASS");
}

async function testKeyReleaseGateway(): Promise<void> {
  console.log("[Test 2] Key-Release Gateway: commitments, release, blob token, kill-switch, shredding...");

  const specialistKem = generateKemKeyPair();
  const plaintext = new TextEncoder().encode(JSON.stringify({ exam: "Cranial MRI", secret: "zero-leak" }));
  const sealed = await encryptAndSealDocument(plaintext, specialistKem.publicKey);
  const recordId = keccak256(toBytes("SYNAPSEQ-ZERO-LEAK-TEST-001"));

  let policy: OnChainGrantPolicy = {
    patient: PATIENT.address,
    specialist: SPECIALIST.address,
    validUntil: BigInt(Math.floor(Date.now() / 1000) + 3600),
    revoked: false,
    isActive: true,
    contentHash: sealed.contentHash,
    envelopeHash: sealed.envelopeHash,
  };
  const verifier: ChainPolicyVerifier = {
    chainId: CHAIN_ID,
    async getGrantPolicy(id) {
      return id.toLowerCase() === recordId.toLowerCase() ? policy : null;
    },
  };
  const { url, server, dir } = await startServer({ verifier });

  try {
    // Pin via gateway
    const pinned = await pinEncryptedBlobViaGateway(url, {
      encryptedBlob: sealed.encryptedBlob,
      address: PATIENT.address,
      ...(await auth(url, PATIENT, "PIN_BLOB")),
    });
    assert.ok(pinned.cid.startsWith("bafy-gw-"));

    // Regression M2: blob is not downloadable without a release token
    const anon = await fetch(`${url}/api/storage/blobs/${pinned.cid}`);
    assert.equal(anon.status, 401);

    // Envelope that does not match the on-chain commitment is rejected (409)
    const lastByte = sealed.encryptedKeyEnvelope.slice(-2);
    const tampered = (sealed.encryptedKeyEnvelope.slice(0, -2) +
      (lastByte === "00" ? "ff" : "00")) as `0x${string}`;
    await assert.rejects(
      async () =>
        storeProtectedEnvelope(url, {
          recordId,
          patient: PATIENT.address,
          ipfsCID: pinned.cid,
          encryptedKeyEnvelope: tampered,
          contentHash: sealed.contentHash,
          ...(await auth(url, PATIENT, "STORE_ENVELOPE", recordId)),
        }),
      /409/
    );

    // Valid store
    const storeAuth = await auth(url, PATIENT, "STORE_ENVELOPE", recordId);
    const storeBody = {
      recordId,
      patient: PATIENT.address,
      ipfsCID: pinned.cid,
      encryptedKeyEnvelope: sealed.encryptedKeyEnvelope,
      contentHash: sealed.contentHash,
      ...storeAuth,
    };
    assert.equal((await storeProtectedEnvelope(url, storeBody)).stored, true);

    // Replay with a consumed nonce fails (401)
    await assert.rejects(() => storeProtectedEnvelope(url, storeBody), /401/);

    // Attacker cannot release (403)
    await assert.rejects(
      async () =>
        releaseProtectedEnvelope(url, {
          recordId,
          specialist: ATTACKER.address,
          ...(await auth(url, ATTACKER, "RELEASE_ENVELOPE", recordId)),
        }),
      /403/
    );

    // Signature for a different chain is rejected (401)
    {
      const { nonce } = await requestGatewayNonce(url, SPECIALIST.address);
      const wrongChainSig = await SPECIALIST.signMessage({
        message: buildGatewayAuthMessage({
          action: "RELEASE_ENVELOPE",
          address: SPECIALIST.address,
          nonce,
          chainId: 1,
          recordId,
        }),
      });
      await assert.rejects(
        () => releaseProtectedEnvelope(url, { recordId, specialist: SPECIALIST.address, nonce, signature: wrongChainSig }),
        /401/
      );
    }

    // Authorized specialist: release + single-use token download + decrypt
    const released = await releaseProtectedEnvelope(url, {
      recordId,
      specialist: SPECIALIST.address,
      ...(await auth(url, SPECIALIST, "RELEASE_ENVELOPE", recordId)),
    });
    assert.ok(released.blobToken);
    const blob = await downloadBlobViaGateway(url, released.ipfsCID, released.blobToken);
    const decrypted = await unsealAndDecryptDocument(
      blob,
      released.encryptedKeyEnvelope,
      specialistKem.secretKey,
      policy.contentHash
    );
    assert.deepEqual(decrypted, plaintext);
    // Token is single-use
    await assert.rejects(() => downloadBlobViaGateway(url, released.ipfsCID, released.blobToken!), /401/);

    // Kill-switch: release refused (403)
    policy = { ...policy, revoked: true, isActive: false };
    await assert.rejects(
      async () =>
        releaseProtectedEnvelope(url, {
          recordId,
          specialist: SPECIALIST.address,
          ...(await auth(url, SPECIALIST, "RELEASE_ENVELOPE", recordId)),
        }),
      /403/
    );

    // Crypto-shredding by the patient
    const shred = await shredProtectedRecord(url, {
      recordId,
      patient: PATIENT.address,
      ...(await auth(url, PATIENT, "SHRED_RECORD", recordId)),
    });
    assert.equal(shred.shredded, true);
    console.log("  PASS");
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function testAbuseLimits(): Promise<void> {
  console.log("[Test 3] Abuse limits: CORS allowlist, nonce cap, pin quota, chain outage...");
  const verifier: ChainPolicyVerifier = {
    chainId: CHAIN_ID,
    async getGrantPolicy() {
      throw new ChainUnavailableError("RPC down");
    },
  };
  const { url, server, dir } = await startServer({
    verifier,
    pinQuota: { maxPins: 2, maxBytes: 10 * 1024 * 1024, windowMs: 60_000 },
  });
  try {
    // CORS: unknown origins get no Access-Control-Allow-Origin
    const evil = await fetch(`${url}/health`, { headers: { Origin: "https://evil.example" } });
    assert.equal(evil.headers.get("access-control-allow-origin"), null);
    const good = await fetch(`${url}/health`, { headers: { Origin: "http://localhost:5173" } });
    assert.equal(good.headers.get("access-control-allow-origin"), "http://localhost:5173");

    // Pin quota per wallet (M1)
    const results: string[] = [];
    for (let i = 0; i < 3; i++) {
      try {
        await pinEncryptedBlobViaGateway(url, {
          encryptedBlob: new Uint8Array(1024),
          address: PATIENT.address,
          ...(await auth(url, PATIENT, "PIN_BLOB")),
        });
        results.push("ok");
      } catch (err) {
        results.push(String(err));
      }
    }
    assert.equal(results[0], "ok");
    assert.equal(results[1], "ok");
    assert.match(results[2], /429/);

    // Chain outage is a 503, not a misleading 404 (M4)
    const recordId = keccak256(toBytes("x"));
    await assert.rejects(
      async () =>
        releaseProtectedEnvelope(url, {
          recordId,
          specialist: SPECIALIST.address,
          ...(await auth(url, SPECIALIST, "RELEASE_ENVELOPE", recordId)),
        }),
      /503/
    );

    // Nonce cap per requester IP (M-1)
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      statuses.push((await fetch(`${url}/api/auth/nonce?address=${ATTACKER.address}`)).status);
    }
    assert.deepEqual(statuses.slice(0, 5), [200, 200, 200, 200, 200]);
    assert.equal(statuses[6], 429);
    console.log("  PASS");
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function testEvmWindow(): Promise<void> {
  console.log("[Test 4] EVM authorisation window: parsing, bounds, rejection classes, proxy...");
  const VAULT = "0x0f6c2bbbb4137e7809669c05b075616556a2c2d6";

  // Real Diana REST body (unbounded window opened by the team's deployer)
  const unbounded = parseEvmWindow({
    found: true, live: true, opened_height: "10761196", expiry_height: "10766196", max_txs: "50",
    used_txs: "1", max_value: "10000000", used_value: "145771", remaining_blocks: "4105",
    remaining_txs: "49", remaining_value: "9854229", native_only: false, allowed_targets: [],
  });
  assert.equal(unbounded.live, true);
  assert.equal(unbounded.remainingTxs, 49n);
  assert.equal(windowBlocksTarget(unbounded, VAULT), null);

  const bounded = parseEvmWindow({ found: true, live: true, remaining_txs: "5", allowed_targets: [VAULT.toUpperCase().replace("0X", "0x")] });
  assert.equal(windowBlocksTarget(bounded, VAULT), null);
  assert.equal(windowBlocksTarget(bounded, "0x000000000000000000000000000000000000dEaD"), "out-of-scope");
  assert.equal(windowBlocksTarget(parseEvmWindow({ found: false }), VAULT), "no-window");
  assert.equal(windowBlocksTarget(parseEvmWindow({ found: true, live: false }), VAULT), "exhausted");
  assert.equal(windowBlocksTarget(parseEvmWindow({ found: true, live: true, remaining_txs: "3", native_only: true }), VAULT), "out-of-scope");

  // Same text/code rules as @qorechain/sdk classifyEvmWindowRejection
  assert.equal(classifyEvmWindowRejection(new Error("account qor1x has no registered post-quantum key")), "no-pqc-key");
  assert.equal(classifyEvmWindowRejection({ shortMessage: "x", cause: { message: "no open EVM authorisation window for qor1x" } }), "no-window");
  assert.equal(classifyEvmWindowRejection({ message: "EVM authorisation window exhausted" }), "exhausted");
  assert.equal(classifyEvmWindowRejection({ codespace: "pqc", code: 28 }), "invalid");
  assert.equal(classifyEvmWindowRejection(new Error("execution reverted")), undefined);
  // Real Diana refusal text (bounded window, foreign recipient): must be "out-of-scope", not "exhausted"
  assert.equal(
    classifyEvmWindowRejection(new Error("failed to broadcast transaction: the EVM authorisation window for qor1hj8k does not admit this transaction: the window does not list 0x000000000000000000000000000000000000dEaD as an allowed recipient: EVM authorisation window exhausted: EVM authorisation window exhausted")),
    "out-of-scope"
  );

  // 0x and qor1 are the same 20 bytes
  assert.equal(toQorAddress("0x70997970C51812dc3A010C7d01b50e0d17dc79C8"), "qor1wzvhjux9rqfdcwspp37srdgwp5tac7wglagw2y");

  // Gateway proxy endpoint
  const verifier: ChainPolicyVerifier = { chainId: CHAIN_ID, async getGrantPolicy() { return null; } };
  let reads = 0;
  const { url, server, dir } = await startServer({
    verifier,
    evmWindowReader: async () => {
      reads++;
      return bounded;
    },
  });
  try {
    const r1 = (await (await fetch(`${url}/api/qore/evm-window/${PATIENT.address}`)).json()) as Record<string, unknown>;
    assert.equal(r1.enforced, true);
    assert.equal(r1.live, true);
    assert.equal(r1.remainingTxs, "5");
    assert.deepEqual(r1.allowedTargets, [VAULT]);
    await fetch(`${url}/api/qore/evm-window/${PATIENT.address}`);
    assert.equal(reads, 1, "second read within 10 s must come from the cache");
    const bad = await fetch(`${url}/api/qore/evm-window/not-an-address`);
    assert.equal(bad.status, 404);
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }

  // Local chain (no reader): not enforced
  const local = await startServer({ verifier });
  try {
    const r = (await (await fetch(`${local.url}/api/qore/evm-window/${PATIENT.address}`)).json()) as Record<string, unknown>;
    assert.equal(r.enforced, false);
  } finally {
    local.server.close();
    rmSync(local.dir, { recursive: true, force: true });
  }
  console.log("  PASS");
}

async function testSecurityAuditRegressions(): Promise<void> {
  console.log("[Test 5] Security audit regressions (H-1, L-2, M-1, M-2, M-5)...");

  // M-1: Exhausting nonces from attacker IP for victim address must NOT block victim's IP
  const authSvc = new GatewayAuthService(CHAIN_ID);
  for (let i = 0; i < 5; i++) {
    authSvc.issueNonce(PATIENT.address, "10.0.0.1");
  }
  assert.throws(() => authSvc.issueNonce(PATIENT.address, "10.0.0.1"), /Too many pending nonces/);
  const victimNonce = authSvc.issueNonce(PATIENT.address, "10.0.0.2");
  assert.ok(victimNonce.nonce.length > 0);

  // M-5: Corrupted envelopes.json must refuse to start instead of silently wiping all envelopes
  const corruptDir = mkdtempSync(join(tmpdir(), "synapseq-corrupt-"));
  try {
    writeFileSync(join(corruptDir, "envelopes.json"), "{not-valid-json", "utf8");
    assert.throws(() => new EnvelopeVaultStore(corruptDir), /Refusing to start/);
  } finally {
    rmSync(corruptDir, { recursive: true, force: true });
  }

  // H-1, L-2, M-2: CID ownership, path traversal rejection, and global pin cap across wallets
  const kem = generateKemKeyPair();
  const sealed = await encryptAndSealDocument(new TextEncoder().encode("secret-patient-data"), kem.publicKey);
  const attackerRecordId = keccak256(toBytes("attacker-hijack-record"));
  const verifier: ChainPolicyVerifier = {
    chainId: CHAIN_ID,
    async getGrantPolicy(id) {
      if (id.toLowerCase() === attackerRecordId.toLowerCase()) {
        return {
          patient: ATTACKER.address,
          specialist: ATTACKER.address,
          validUntil: BigInt(Math.floor(Date.now() / 1000) + 3600),
          revoked: false,
          isActive: true,
          contentHash: sealed.contentHash,
          envelopeHash: sealed.envelopeHash,
        };
      }
      return null;
    },
  };

  const { url, server, dir } = await startServer({
    verifier,
    pinQuota: { maxPins: 10, maxBytes: 10 * 1024 * 1024, windowMs: 60_000 },
    globalPinQuota: { maxPins: 2, maxBytes: 10 * 1024 * 1024, windowMs: 60_000 },
  });

  try {
    // Patient uploads encrypted blob -> owns pinned.cid
    const pinned = await pinEncryptedBlobViaGateway(url, {
      encryptedBlob: sealed.encryptedBlob,
      address: PATIENT.address,
      ...(await auth(url, PATIENT, "PIN_BLOB")),
    });

    // H-1: Attacker cannot bind an envelope to Patient's CID (403)
    await assert.rejects(
      async () =>
        storeProtectedEnvelope(url, {
          recordId: attackerRecordId,
          patient: ATTACKER.address,
          ipfsCID: pinned.cid,
          encryptedKeyEnvelope: sealed.encryptedKeyEnvelope,
          contentHash: sealed.contentHash,
          ...(await auth(url, ATTACKER, "STORE_ENVELOPE", attackerRecordId)),
        }),
      /403/
    );

    // L-2: Path traversal CID is rejected with 400
    const canaryPath = join(dir, "canary.enc");
    writeFileSync(canaryPath, "keep-me", "utf8");
    await assert.rejects(
      async () =>
        storeProtectedEnvelope(url, {
          recordId: attackerRecordId,
          patient: ATTACKER.address,
          ipfsCID: "bafy-gw-/../../canary",
          encryptedKeyEnvelope: sealed.encryptedKeyEnvelope,
          contentHash: sealed.contentHash,
          ...(await auth(url, ATTACKER, "STORE_ENVELOPE", attackerRecordId)),
        }),
      /400/
    );
    assert.equal(existsSync(canaryPath), true);

    // M-2: Global pin quota caps total pins even across different wallets
    await pinEncryptedBlobViaGateway(url, {
      encryptedBlob: new Uint8Array(64),
      address: SPECIALIST.address,
      ...(await auth(url, SPECIALIST, "PIN_BLOB")),
    });
    await assert.rejects(
      async () =>
        pinEncryptedBlobViaGateway(url, {
          encryptedBlob: new Uint8Array(64),
          address: ATTACKER.address,
          ...(await auth(url, ATTACKER, "PIN_BLOB")),
        }),
      /429/
    );
    console.log("  PASS");
  } finally {
    server.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

async function testTrustedProxyClientIp(): Promise<void> {
  console.log("[Test 6] Rate limits behind a trusted reverse proxy (Railway): per real client, spoof-proof...");
  const verifier: ChainPolicyVerifier = { chainId: CHAIN_ID, async getGrantPolicy() { return null; } };
  const nonceStatus = async (url: string, address: string, xff?: string) =>
    (await fetch(`${url}/api/auth/nonce?address=${address}`, xff ? { headers: { "X-Forwarded-For": xff } } : {}))
      .status;

  // Behind 1 trusted proxy: every request has the SAME TCP peer (the proxy), clients differ in XFF
  const proxied = await startServer({ verifier, trustProxyHops: 1 });
  try {
    const attacker: number[] = [];
    for (let i = 0; i < 6; i++) {
      // the attacker forges the left part of XFF on every request; the proxy appends the real IP
      attacker.push(await nonceStatus(proxied.url, PATIENT.address, `10.66.${i}.1, 203.0.113.9`));
    }
    assert.deepEqual(attacker.slice(0, 5), [200, 200, 200, 200, 200]);
    assert.equal(attacker[5], 429, "forged left-hand XFF entries must not reset the attacker's bucket");
    // a different real client (also asking for the victim's address) is unaffected
    assert.equal(await nonceStatus(proxied.url, PATIENT.address, "198.51.100.7"), 200);
    assert.equal(await nonceStatus(proxied.url, SPECIALIST.address, "198.51.100.8"), 200);
    // garbage XFF falls back to the TCP peer instead of trusting it
    assert.equal(await nonceStatus(proxied.url, SPECIALIST.address, "not-an-ip"), 200);
  } finally {
    proxied.server.close();
    rmSync(proxied.dir, { recursive: true, force: true });
  }

  // Without trusted proxies, XFF is ignored entirely (a direct client cannot pick its identity)
  const direct = await startServer({ verifier });
  try {
    for (let i = 0; i < 5; i++) assert.equal(await nonceStatus(direct.url, PATIENT.address, `10.0.0.${i}`), 200);
    assert.equal(await nonceStatus(direct.url, PATIENT.address, "10.0.0.99"), 429);
  } finally {
    direct.server.close();
    rmSync(direct.dir, { recursive: true, force: true });
  }
  console.log("  PASS");
}

async function testKemDerivationMessage(): Promise<void> {
  console.log("[Test 7] Audit M-3: SIWE-bound, versioned ML-KEM key derivation...");
  const ctx = {
    domain: "synapseq.example",
    uri: "https://synapseq.example",
    address: SPECIALIST.address.toLowerCase() as `0x${string}`,
    chainId: CHAIN_ID,
    contract: "0x0f6c2bbbb4137e7809669c05b075616556a2c2d6" as `0x${string}`,
    version: 1,
  };
  const msg = buildKemDerivationMessage(ctx);
  // EIP-4361 shape so wallets can check the domain against the requesting site
  assert.match(msg, /^synapseq\.example wants you to sign in with your Ethereum account:\n0x[0-9a-fA-F]{40}\n/);
  assert.ok(msg.includes(SPECIALIST.address), "address must be EIP-55 checksummed");
  assert.match(msg, /\nURI: https:\/\/synapseq\.example\nVersion: 1\nChain ID: 9800\nNonce: SynapseQKemV1\nIssued At: /);
  // deterministic (same inputs -> same message), no clock or random nonce
  assert.equal(buildKemDerivationMessage(ctx), msg);

  // bound to domain, version, contract and chain: each change yields another message and another key
  const variants = [
    { ...ctx, domain: "evil.example", uri: "https://evil.example" },
    { ...ctx, version: 2 },
    { ...ctx, contract: "0x5FbDB2315678afecb367f032d93F642f64180aa3" as `0x${string}` },
    { ...ctx, chainId: 1 },
  ];
  const sig = await SPECIALIST.signMessage({ message: msg });
  const key = deriveKemKeyPairFromSignature(sig);
  assert.deepEqual(deriveKemKeyPairFromSignature(await SPECIALIST.signMessage({ message: msg })).publicKey, key.publicKey);
  for (const v of variants) {
    const other = buildKemDerivationMessage(v);
    assert.notEqual(other, msg);
    const otherKey = deriveKemKeyPairFromSignature(await SPECIALIST.signMessage({ message: other }));
    assert.notDeepEqual(otherKey.publicKey, key.publicKey);
  }
  assert.throws(() => buildKemDerivationMessage({ ...ctx, version: 0 }), /version/);
  assert.throws(() => buildKemDerivationMessage({ ...ctx, contract: "0x1234" as `0x${string}` }), /Invalid/);
  console.log("  PASS");
}

async function main() {
  await testShamirRecovery();
  await testKeyReleaseGateway();
  await testAbuseLimits();
  await testEvmWindow();
  await testSecurityAuditRegressions();
  await testTrustedProxyClientIp();
  await testKemDerivationMessage();
  console.log("\nAll Gateway & Recovery tests passed!");
}

main().catch((err) => {
  console.error("Test suite failed:", err);
  process.exit(1);
});
