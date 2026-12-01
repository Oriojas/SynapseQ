# CLAUDE.md — SynapseQ

Decentralised vault for biomedical data and a registry of bionic implants (HBOM) with post-quantum cryptography, on **QoreChain Diana Testnet (Chain ID 9800)**. Entry in the *Build Before Q-Day* hackathon, **Post-Quantum dApp** category, also competing for Best AI-Native Build (see `AI_USAGE.md`).

## Structure

| Package | What it is | Stack |
|---|---|---|
| `contracts/` | `SynapseVaultRegistry.sol` v3: ephemeral passes (commitments only), O(1) kill-switch, HBOM with `pqcVerify` and bearer consent (`acceptPart`/`rejectPart`), versioned ML-KEM PKI (`kemKeyVersion`), paginated views. Deployed on Diana at `0x0bB566dFE3225697dB2258c018D2963F6F224e70` | Foundry, Solidity 0.8.24, EVM `paris` |
| `sdk/` | Browser-safe post-quantum SDK: QoreSeal (ML-KEM-1024), QoreSign (ML-DSA-87), Shamir, EVM window, OEM CLI, demo | TypeScript, `tsx`, viem |
| `gateway/` | Zero-Trust Key-Release Gateway: envelope custody, Pinata proxy, EVM-window proxy | Node 22, TypeScript, viem |
| `frontend/` | Landing (`index.html`) + dApp (`app.html`) | Vite, React 19, Tailwind v4, OGL (WebGL) |
| `.railway/` | Deployment as code (isolated package; deploys the `master` branch) | Railway SDK |
| `docs/` | `AUDIT.md` (QCAI two-phase audit), internal audits, hackathon plan | Markdown |

`gateway/` and `frontend/` import `../sdk/src` directly: a change in the SDK affects all three packages.

## Commands

Everything goes through the root `Makefile` (`make help` lists the targets):

```bash
make build            # first time: forge-std, compile contracts, npm install in the 3 packages
make init             # Anvil :8545 + deploy + PQC mock + gateway :4000 + frontend :5173
make down             # stops only what make init started
make test             # lint + test-contracts + test-sdk + test-gateway + test-front
make test-contracts   # forge test -vvv
make test-gateway     # gateway suites
make test-quantum     # 5-vector Q-Day simulation
make cbom             # validates cbom-report.json (CycloneDX 1.6)
make demo             # end-to-end demo (needs make init running)
make deploy-diana     # real deployment to Diana using .env
```

A single Foundry test: `cd contracts && forge test --match-test <name> -vvv`.

Before calling a change done, run `make test` (the same checks as `.github/workflows/ci.yml`).

## Project rules

- **No hardcoded values.** RPC URLs, addresses, ports and credentials come from environment variables, documented in `.env.example` with placeholders (`<TU_...>`). A new variable is added there in the same change.
- **Never put secrets in `VITE_*` variables**: Vite embeds them in the public bundle. `PINATA_JWT` belongs to the gateway only.
- **Only commitments go on-chain** (`contentHash`, `envelopeHash`). Neither the CID nor the QoreSeal envelope may appear in calldata or storage.
- **The contract fails closed**: if the PQC precompiles do not answer, it reverts with `PqcUnavailable`. Do not add paths that skip verification.
- **`contracts/src/dev/MockQorePqc.sol` is for Anvil only.** Anvil, even when forking, does not run the precompiles at `0x…0a01` / `0x…0a02`; real verification only happens on Diana.
- **No simulated success in the frontend**: `simulateContract` before signing and `receipt.status === "success"` after. Always distinguish `ON-CHAIN` from `LOCAL DEMO`.
- **Real sizes in tests**: 1,568-byte ML-KEM-1024 keys, 1,720-byte hybrid keys and 4,627-byte ML-DSA-87 signatures; no short dummy signatures.
- On Diana, every account that sends EVM transactions needs a registered ML-DSA-87 key and an open **EVM window**. To operate, scope it to the contract (`npm run evm:open-window` in `sdk/`); `EVM_WINDOW_ALLOWED_TARGETS=any` is for deployment only. QoreX is the exception: it opens a one-off window scoped to the called contract inside each approval, so the dApp must not block QoreX users for lacking a window.
- Formatting: `forge fmt` for Solidity; ESLint + `tsc --noEmit` in `sdk/`, `gateway/` and `frontend/`.

## Documentation rules

- `README.md`, `AI_USAGE.md`, `CLAUDE.md` and `docs/AUDIT.md` are in English. The internal audit reports and the plan in `docs/` are in Spanish. The landing page has EN/ES i18n.
- The jury checks claims against the repository and the chain. Every number in the documentation must be reproducible with a command, a file or a transaction. If a test count, gas figure or address changes, update the documents in the same change.
- Do not mark something as done in the README checklist until the evidence is in the repository.

## Git

- Working branch `develop`; pull requests into `master`.
- Do not commit or push autonomously: prepare the changes and the message, and let the team review.

## Open items

- QCAI two-phase audit is complete ([`docs/AUDIT.md`](./docs/AUDIT.md), with both dated PDFs in [`docs/audit/`](./docs/audit/) and 47 passing Foundry tests).
- `docs/AUDITORIA-SEGURIDAD.md` lists confirmed findings (1 high, 5 medium, 4 low), almost all in `gateway/src`; section 8 tracks the remediation (all fixed in PR #14 except L-4, local Makefile hardening). Read it before touching envelope custody, quotas or crypto-shredding.
- The live Railway demo and YouTube video are linked in `README.md`. After deploying a new contract, update `SYNAPSE_VAULT_ADDRESS` / `VITE_SYNAPSE_VAULT_ADDRESS` on Railway.
