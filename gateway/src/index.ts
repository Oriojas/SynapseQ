import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isAddress, zeroAddress, type Address } from "viem";
import { QoreChainPolicyVerifier } from "./chain.js";
import { createGatewayServer } from "./server.js";
import { EnvelopeVaultStore } from "./store.js";
import { DIANA_REST_URL, fetchEvmWindowStatus } from "../../sdk/src/qoreRest.js";

/** Minimal .env loader (gateway/.env, then repo-root .env). Real env vars always win. */
function loadDotEnv(file: string): void {
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/.exec(line);
    if (!match || line.trim().startsWith("#")) continue;
    const value = match[2].replace(/^["']|["']$/g, "");
    if (process.env[match[1]] === undefined && !value.includes("<")) process.env[match[1]] = value;
  }
}
loadDotEnv(join(process.cwd(), ".env"));
loadDotEnv(join(process.cwd(), "..", ".env"));

const PORT = Number(process.env.GATEWAY_PORT ?? process.env.PORT ?? 4000);
// Loopback by default (local dev). Containers (Railway) set GATEWAY_HOST="0.0.0.0" to accept traffic.
const HOST = process.env.GATEWAY_HOST ?? "127.0.0.1";
const RPC_URL = process.env.QORECHAIN_RPC_URL ?? "http://127.0.0.1:8545";
const CHAIN_ID = Number(process.env.QORECHAIN_CHAIN_ID ?? 9800);
// EVM authorisation windows only exist on QoreChain itself. A local Anvil (or an Anvil fork) has
// none, so the check is off there unless QORECHAIN_REST_URL is set explicitly.
const IS_LOCAL_RPC = /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(RPC_URL);
const QORECHAIN_REST_URL =
  process.env.QORECHAIN_REST_URL || (IS_LOCAL_RPC ? "" : DIANA_REST_URL);
const CONTRACT_ADDRESS = process.env.SYNAPSE_VAULT_ADDRESS ?? "";
const PINATA_JWT = process.env.PINATA_JWT || undefined;
// Reverse proxies in front of the gateway (Railway = 1). Required for per-client rate limits.
const TRUST_PROXY_HOPS = Number(process.env.TRUST_PROXY_HOPS ?? 0);
if (!Number.isInteger(TRUST_PROXY_HOPS) || TRUST_PROXY_HOPS < 0 || TRUST_PROXY_HOPS > 5) {
  console.error("TRUST_PROXY_HOPS must be an integer between 0 and 5.");
  process.exit(1);
}
const CORS_ORIGINS = (process.env.CORS_ORIGIN ?? "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

if (!isAddress(CONTRACT_ADDRESS) || CONTRACT_ADDRESS === zeroAddress) {
  console.error("SYNAPSE_VAULT_ADDRESS is missing or invalid. Set it in gateway/.env or the root .env.");
  process.exit(1);
}
if (CORS_ORIGINS.includes("*")) {
  console.error("CORS_ORIGIN='*' is not allowed: list the frontend origins explicitly.");
  process.exit(1);
}

const verifier = new QoreChainPolicyVerifier({
  rpcUrl: RPC_URL,
  chainId: CHAIN_ID,
  contractAddress: CONTRACT_ADDRESS as Address,
});

const store = new EnvelopeVaultStore(join(process.cwd(), "data"));
const server = createGatewayServer({
  verifier,
  store,
  pinataJwt: PINATA_JWT,
  corsOrigins: CORS_ORIGINS,
  trustProxyHops: TRUST_PROXY_HOPS,
  evmWindowReader: QORECHAIN_REST_URL
    ? (address: string) => fetchEvmWindowStatus(QORECHAIN_REST_URL, address)
    : undefined,
});

server.listen(PORT, HOST, () => {
  console.log("=========================================================");
  console.log(`SynapseQ Key-Release Gateway listening on http://${HOST}:${PORT}`);
  console.log(`QoreChain RPC:  ${RPC_URL} (Chain ID ${CHAIN_ID})`);
  console.log(`Vault Contract: ${CONTRACT_ADDRESS}`);
  console.log(`CORS origins:   ${CORS_ORIGINS.join(", ")}`);
  console.log(`Client IP:      ${TRUST_PROXY_HOPS > 0 ? `X-Forwarded-For (${TRUST_PROXY_HOPS} trusted proxy hop(s))` : "TCP peer address (no proxy)"}`);
  console.log(`EVM window:     ${QORECHAIN_REST_URL ? `checked via ${QORECHAIN_REST_URL}` : "not enforced (local chain)"}`);
  console.log(`Pinata Proxy:   ${PINATA_JWT ? "ENABLED (server-side JWT)" : "LOCAL FALLBACK"}`);
  console.log("=========================================================");
});
