# SynapseQ — Post-Quantum Ephemeral Health & Cyber-Human Augmentation Vault

[![Built on QoreChain](https://build.qorechain.io/badge/synapseq.svg)](https://build.qorechain.io/p/synapseq)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-Railway%20(Landing%20%2B%20dApp)-5EEAD4?style=for-the-badge)](https://frontend-production-e37aa7c2.up.railway.app/)
[![Demo Video](https://img.shields.io/badge/Demo%20Video-YouTube%20(3%20min)-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/39m5lv153FM?si=zkCg27hJidi3Deck)
[![Hackathon](https://img.shields.io/badge/QoreChain-Build%20Before%20Q--Day-6E56CF?style=for-the-badge)](https://build.qorechain.io/en/projects)
[![Category](https://img.shields.io/badge/Category-Post--Quantum%20dApp-FF3860?style=for-the-badge)](https://build.qorechain.io/en/prizes)
[![Network](https://img.shields.io/badge/Network-QoreChain%20Diana%20(Chain%20ID%209800)-00D1B2?style=for-the-badge)](https://dashboard.qorechain.io/faucet)
[![PQC](https://img.shields.io/badge/PQC-ML--KEM--1024%20%2B%20ML--DSA--87-FF3860?style=for-the-badge)](https://build.qorechain.io/en/kits)
[![Foundry](https://img.shields.io/badge/Tests-47%20Foundry%20%2B%207%20Gateway%20Suites-F59E0B?style=for-the-badge)](./contracts/test/SynapseVaultRegistry.t.sol)
[![AI-Native](https://img.shields.io/badge/Special%20prize-AI--Native%20(AI__USAGE.md)-A855F7?style=for-the-badge)](./AI_USAGE.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=for-the-badge)](./LICENSE)

> **Patients grant time-boxed access to medical records sealed with ML-KEM-1024, and implant manufacturers attest bionic firmware with ML-DSA-87 signatures that the contract verifies on-chain through QoreChain's `pqcVerify` precompile.**

SynapseQ is an EVM dApp on **QoreChain Diana Testnet (Chain ID 9800)**, submitted to *Build Before Q-Day* in the **Post-Quantum dApp** category and for the **Best AI-Native Build** special prize.

---

## Contents

1. [Submission checklist](#1-submission-checklist)
2. [Category requirements → evidence](#2-category-requirements--evidence)
3. [Judging rubric → where to look](#3-judging-rubric--where-to-look)
4. [Sensitive actions and their post-quantum protection](#4-sensitive-actions-and-their-post-quantum-protection)
5. [Verified deployment on Diana Testnet](#5-verified-deployment-on-diana-testnet)
6. [Test results and how to reproduce them](#6-test-results-and-how-to-reproduce-them)
7. [Security audits and known limitations](#7-security-audits-and-known-limitations)
8. [Why this project: the problem and what is different](#8-why-this-project-the-problem-and-what-is-different)
9. [Architecture](#9-architecture)
10. [Contract specification](#10-contract-specification)
11. [Quick start](#11-quick-start)
12. [Deploying to Diana and the scoped EVM window](#12-deploying-to-diana-and-the-scoped-evm-window)
13. [Repository structure](#13-repository-structure)
14. [QoreChain technology used](#14-qorechain-technology-used)
15. [Third-party libraries, kits and templates](#15-third-party-libraries-kits-and-templates)
16. [AI usage](#16-ai-usage)
17. [Team, links and license](#17-team-links-and-license)

---

## 1. Submission checklist

Status of every delivery requirement in the official rules. ✅ means done and checkable in this repository; ⏳ means not finished yet.

| Requirement | Status | Evidence |
| :--- | :---: | :--- |
| Public GitHub repository | ✅ | https://github.com/Oriojas/SynapseQ |
| MIT or Apache-2.0 license with license file | ✅ | [`LICENSE`](./LICENSE) (MIT) |
| README | ✅ | This file |
| Built during the event (commits from 4 Nov 2026) | ✅ | First commit is dated 2026-11-24 (`git log --reverse`) |
| No secrets or `.env` committed | ✅ | Only [`.env.example`](./.env.example) with placeholders is tracked |
| Testnet addresses the project uses | ✅ | [Section 5](#5-verified-deployment-on-diana-testnet) |
| Libraries, kits and templates credited | ✅ | [Section 15](#15-third-party-libraries-kits-and-templates) |
| `AI_USAGE.md` (Best AI-Native Build) | ✅ | [`AI_USAGE.md`](./AI_USAGE.md) |
| Video, up to 3 minutes | ✅ | [Watch on YouTube (`https://youtu.be/39m5lv153FM`)](https://youtu.be/39m5lv153FM?si=zkCg27hJidi3Deck) |
| Live demo link | ✅ | [Landing (`/`): `https://frontend-production-e37aa7c2.up.railway.app/`](https://frontend-production-e37aa7c2.up.railway.app/) · [dApp (`/app.html`): `https://frontend-production-e37aa7c2.up.railway.app/app.html`](https://frontend-production-e37aa7c2.up.railway.app/app.html) |
| QCAI audit in two phases | ✅ | Phase 1 ([`2026-11-30-qcai-phase-1.pdf`](./docs/audit/2026-11-30-qcai-phase-1.pdf)) & Phase 2 ([`2026-11-30-qcai-phase-2.pdf`](./docs/audit/2026-11-30-qcai-phase-2.pdf)) complete (`82/100`, `0` new findings); all 5 findings mapped with regression tests in [`docs/AUDIT.md`](./docs/AUDIT.md) |

---

## 2. Category requirements → evidence

The Post-Quantum dApp category asks for an EVM dApp whose sensitive actions have post-quantum protection, with four main requirements.

| # | Requirement | Status | Where it is implemented | How to check it |
| :-: | :--- | :---: | :--- | :--- |
| 1 | **Scoped EVM window** | ✅ | [`sdk/src/openEvmWindow.ts`](./sdk/src/openEvmWindow.ts) opens the window with `allowedTargets` restricted to `SynapseVaultRegistry`; [`sdk/src/evmWindow.ts`](./sdk/src/evmWindow.ts) classifies rejections; [`EvmWindowBadge.tsx`](./frontend/src/components/layout/EvmWindowBadge.tsx) shows the live state; the dApp blocks signing when the window does not cover the contract, except with QoreX, which opens a one-off window scoped to the contract inside each approval | `cd sdk && npm run evm:window-status`; gateway test 4 (`make test-gateway`); [section 12](#12-deploying-to-diana-and-the-scoped-evm-window) |
| 2 | **`pqcVerify`** | ✅ | [`contracts/src/SynapseVaultRegistry.sol`](./contracts/src/SynapseVaultRegistry.sol): `registerBionicPart` and `logFirmwareUpdate` read the manufacturer key from `pqcKeyStatus` (`0x…0a02`) and verify the ML-DSA-87 signature with `pqcVerify` (`0x…0a01`). Fails closed. | On-chain transaction in [section 5](#5-verified-deployment-on-diana-testnet); 12 PQC tests in `make test-contracts` |
| 3 | **QCAI audit in two phases** | ✅ | [`docs/AUDIT.md`](./docs/AUDIT.md) and [`docs/audit/`](./docs/audit/) | Phase 1 ([`2026-11-30-qcai-phase-1.pdf`](./docs/audit/2026-11-30-qcai-phase-1.pdf)) & Phase 2 ([`2026-11-30-qcai-phase-2.pdf`](./docs/audit/2026-11-30-qcai-phase-2.pdf)) complete (`82/100`, `0` new findings), 5/5 mapped with 47 Foundry tests |
| 4 | **Tests with Foundry or Hardhat** | ✅ | [`contracts/test/SynapseVaultRegistry.t.sol`](./contracts/test/SynapseVaultRegistry.t.sol) (Foundry) | `make test-contracts` → 47 passed, 0 failed |

---

## 3. Judging rubric → where to look

| Criterion | Weight | Where the evidence is |
| :--- | :-: | :--- |
| Works as described | 25 % | [Section 6](#6-test-results-and-how-to-reproduce-them) (reproducible commands), [section 11](#11-quick-start) (`make init && make demo` runs the 7-step end-to-end flow), [section 5](#5-verified-deployment-on-diana-testnet) |
| QoreChain technology, verified in repo and on-chain | 25 % | [Section 14](#14-qorechain-technology-used) (kits in `package.json`, precompiles in Solidity), [section 5](#5-verified-deployment-on-diana-testnet) (contract and transaction) |
| Post-quantum correctness and security | 20 % | [Section 4](#4-sensitive-actions-and-their-post-quantum-protection) (protection per action, fail-closed behaviour), [section 7](#7-security-audits-and-known-limitations) (audits and open findings) |
| Originality | 15 % | [Section 8](#8-why-this-project-the-problem-and-what-is-different) |
| Clarity, UX and documentation | 15 % | This README, [section 9](#9-architecture) (diagrams), the dApp's EVM-window traffic light and `ON-CHAIN` / `LOCAL DEMO` labels |

---

## 4. Sensitive actions and their post-quantum protection

| Sensitive action | Who | Protection | Enforced by | If the check fails |
| :--- | :--- | :--- | :--- | :--- |
| Register an implant (`registerBionicPart`) | Manufacturer | **ML-DSA-87** (NIST FIPS 204) signature over `firmwareAttestationMessage`, which binds chain ID, contract, part, version, firmware hash and calibration hash. The public key is read from `pqcKeyStatus(msg.sender)`; proof of possession is required by default (`REQUIRE_PQC_POSSESSION`). | Contract → `pqcKeyStatus` + `pqcVerify` precompiles | Reverts: `PqcUnavailable`, `PqcKeyNotRegistered`, `PqcPossessionNotProven`, `PqcUnsupportedAlgorithm`, `InvalidSignatureLength`, `PqcSignatureInvalid` |
| Publish a firmware update (`logFirmwareUpdate`) | Same manufacturer only | Same ML-DSA-87 verification, plus a monotonic version so a signature cannot be replayed | Contract → precompiles | Same reverts |
| Any EVM transaction to the contract | Any account | QoreChain only accepts EVM transactions from accounts with a registered ML-DSA-87 key and an open authorisation window. SynapseQ opens that window **scoped to the contract** (`allowedTargets`), with block and transaction limits. | QoreChain `x/pqc`; pre-checked by the dApp | The node rejects the transaction; the dApp explains how to open the window instead of sending it |
| Share a medical record | Patient | Payload encrypted with AES-256-GCM. The data key is sealed with **ML-KEM-1024** (NIST FIPS 203) through `@qorechain/qoreseal`, optionally hybrid with X25519, to the specialist's KEM key published on-chain. Only `contentHash` (SHAKE-256 of the ciphertext) and `envelopeHash` go on-chain. | SDK + contract (commitments only) | A tampered ciphertext or envelope does not match its on-chain commitment and is rejected |
| Release a sealed envelope | Specialist | Wallet-signed challenge bound to Chain ID 9800 with a single-use nonce, then a live `isAccessValid(recordId)` read | Key-Release Gateway | HTTP 403 |
| Revoke one grant / revoke everything | Patient only | `revokeAccess`; `emergencyRevokeAll()` is an O(1) kill-switch that bumps the patient's epoch (~45k gas regardless of the number of grants) | Contract (`onlyPatient`) | Reverts `Unauthorized` |
| Recover the ML-KEM seed | Patient | Shamir secret sharing 2-of-3 over GF(256) | [`sdk/src/recovery.ts`](./sdk/src/recovery.ts) | One share alone reveals nothing |

**Threat model.** The main threat is *harvest now, decrypt later*: medical and genomic data stays sensitive for 50 to 70 years and cannot be rotated after a leak, so ciphertext captured today must still resist a future quantum adversary. The second threat is forged firmware for an implanted device.

**Fail-closed.** If the precompiles do not answer (plain Anvil, or any chain without them), the contract reverts with `PqcUnavailable`. There is no code path that skips verification.

**Where the mock is used.** Anvil does not run QoreChain's precompiles, even when forking Diana. For local development `make dev-pqc-mock` places [`MockQorePqc.sol`](./contracts/src/dev/MockQorePqc.sol) at `0x…0a01` / `0x…0a02`. The Foundry tests exercise the contract's logic against that mock; **real ML-DSA-87 verification happens only on Diana** (section 5).

---

## 5. Verified deployment on Diana Testnet

| Item | Value |
| :--- | :--- |
| Live frontend demo (Railway) | Landing: https://frontend-production-e37aa7c2.up.railway.app/ · dApp: https://frontend-production-e37aa7c2.up.railway.app/app.html |
| Demo video (YouTube) | https://youtu.be/39m5lv153FM?si=zkCg27hJidi3Deck |
| Network | QoreChain Diana Testnet, Chain ID `9800`, RPC `https://evm-testnet.qore.host` |
| Contract `SynapseVaultRegistry` (v3, audit remediation) | `0x0bB566dFE3225697dB2258c018D2963F6F224e70` |
| Deployer address | `0xBc8f6429D543fA567a64c77d9e8a969EAc832335` · `qor1hj8kg2w4g0a9v7nyca7eaz5kn6kgxge44p5n5u` |
| Deployment transaction | `0x00449b6bf9764126bd5d4e413449fc3601617441326f95df04bdb34f838ac603` (2,661,372 gas, block 10857315) |
| Ephemeral pass (commitments only, 228-byte calldata) | `grantTimedAccess` `0xc92a4fb30a413147f70affeece026b041ebb3657d4522517cfaa7b0557aefcf2` (211,810 gas) |
| Kill-switch | `emergencyRevokeAll` `0xcf44d6d59eb66eda745d1f6528c7c5eb9707f06f968bf509b35c30418a9bdb4b` (45,972 gas); the gateway then refuses the release with 403 |
| Scoped EVM window (account `0xBc8f…2335`, `allowedTargets = [contract]`) | Contract call **admitted**: `0xb7c935fbc63353ec313f3c8311821340d3e3eaf848bd1a48a604bf011c3f5caa` (28,872 gas). Transfer to `0x…dEaD` **refused by the node** before broadcast: *"the window does not list 0x…dEaD as an allowed recipient"* |
| Previous contract (v2) | `0x0f6c2bbbb4137e7809669C05b075616556A2c2d6` · `registerBionicPart` verified by `pqcVerify` (ML-DSA-87, 4,627-byte signature): `0x427672fad7e92681e4debf88386946d598d1c96dc0c8a47f3d520bf7e0a1097f` (571,648 gas) · part `DIANA-BCI-001` `0x9dbc0f0a3521487e0665848ff4bacf1934888f10f479869d6f617858fbb58c8c` |
| Precompiles called by the contract | `pqcVerify` `0x0000000000000000000000000000000000000a01`, `pqcKeyStatus` `0x0000000000000000000000000000000000000a02` |

**Negative check on the real precompile.** By `eth_call` against Diana we confirmed that the precompile accepts signatures produced by `pqSign` and rejects the same signature over an altered message.

**Reproduce the read side** (no keys needed):

```bash
cast call 0x0f6c2bbbb4137e7809669C05b075616556A2c2d6 \
  "getBionicPart(bytes32)" 0x9dbc0f0a3521487e0665848ff4bacf1934888f10f479869d6f617858fbb58c8c \
  --rpc-url https://evm-testnet.qore.host
cast receipt 0x427672fad7e92681e4debf88386946d598d1c96dc0c8a47f3d520bf7e0a1097f \
  --rpc-url https://evm-testnet.qore.host
```

The source and compiler settings are in this repository ([`contracts/foundry.toml`](./contracts/foundry.toml): Solidity 0.8.24, EVM `paris`). Nothing is deployed on mainnet.

---

## 6. Test results and how to reproduce them

| Suite | Result | Command |
| :--- | :--- | :--- |
| Smart contract (Foundry) | **47 passed, 0 failed** — includes 12 PQC tests, 2 QCAI regression tests, 9 tests for bearer consent, KEM key version and pagination, and 1 fuzz test | `make test-contracts` |
| Key-Release Gateway | **7 of 7 suites pass** — Shamir 2-of-3; commitments, release, blob token, kill-switch, shredding; abuse limits; EVM authorisation window; security-audit regressions (H-1, L-2, M-1, M-2, M-5); rate limits behind a trusted proxy; SIWE-bound, versioned ML-KEM key derivation | `make test-gateway` |
| Post-quantum defence simulation | **5 of 5 vectors pass** — harvest-now-decrypt-later, 1-bit tampering, SHAKE-256 mismatch, ML-DSA-87 forgery, storage router | `make test-quantum` |
| CBOM | CycloneDX 1.6 report validates | `make cbom` |
| Everything, as CI runs it | lint + contracts + SDK + gateway + frontend build | `make test` |

The 12 PQC contract tests cover: empty signature, unapproved signature, signature bound to the firmware hash, non-replayable firmware signature, key taken from the sender's own registration, unregistered manufacturer, possession proof required, possession proof optional when disabled, non-ML-DSA key, wrong signature length, and fail-closed behaviour when either precompile is missing.

Tests use real post-quantum sizes: 1,568-byte ML-KEM-1024 keys, 1,720-byte hybrid keys and 4,627-byte ML-DSA-87 signatures.

CI runs the same suites on every push: [`.github/workflows/ci.yml`](./.github/workflows/ci.yml).

---

## 7. Security audits and known limitations

### QCAI audit in two phases (category requirement) — ✅ complete

- **Phase 1 (`2026-11-30`, score `82/100`):** [`docs/audit/2026-11-30-qcai-phase-1.pdf`](./docs/audit/2026-11-30-qcai-phase-1.pdf) (`Ethereum (EVM/Solidity)` setting). All 5 findings (`Q1-01`–`Q1-05`) are analyzed in [`docs/AUDIT.md`](./docs/AUDIT.md) and verified as false positives / informational with explicit Foundry regression tests (`test_EmergencyRevokeAllIsIsolatedPerPatient`, `test_ExtendAccessRejectsOverflowAndExceedingMaxDuration`).
- **Phase 2 (`2026-11-30`, score `82/100`, `0` new findings):** [`docs/audit/2026-11-30-qcai-phase-2.pdf`](./docs/audit/2026-11-30-qcai-phase-2.pdf) (re-run on the same `Ethereum (EVM/Solidity)` setting with deployed Diana v3 bytecode preserved and all 47 Foundry tests passing).

### Internal audits run with AI agents

These are separate from the QCAI audit and do not replace it. Both reports are written in Spanish.

| Round | Report | Result |
| :--- | :--- | :--- |
| 1 — Red-team of contract v1 | [`docs/informe-revision-key-release-gateway.md`](./docs/informe-revision-key-release-gateway.md) | 11 of 11 attacks succeeded against v1. After the redesign to v2, 13 of 13 checks pass. |
| 2 — Full-repository audit, 52 agents (2026-11-26) | [`docs/AUDITORIA-SEGURIDAD.md`](./docs/AUDITORIA-SEGURIDAD.md) | **10 confirmed findings (1 high, 5 medium, 4 low): 9 of 10 remediated in PR #14** (`H-1`, `M-1`..`M-5`, `L-1`..`L-3`, plus pagination for specialist/patient/bearer lists) with regression tests and v3 contract deployed on Diana (`0x0bB566dFE3225697dB2258c018D2963F6F224e70`). Only `L-4` (local Makefile helper) remains open. |

### Known limitations

- **Round 2 remediation status (9/10 fixed, 1 low open).** Findings `H-1` (CID ownership binding), `M-1` (client/proxy-aware nonce rate-limiting), `M-2` (global pin quota and orphan cleanup), `M-3` (SIWE EIP-4361 domain-bound, versioned ML-KEM key derivation with rotation via `kemKeyVersion`), `M-4` (Pinata memory cache removal), `M-5` (atomic `0600` envelope persistence), `L-1` (two-step bearer consent via `acceptPart`/`rejectPart`), `L-2` (blob path containment), `L-3` (deferred unpin retry) and bounded pagination (`MAX_PAGE_SIZE = 100`) are all fixed and covered by regression tests (`45` Foundry tests + `7` Gateway suites). Only `L-4` (local Anvil Makefile helper) remains open; see [`docs/AUDITORIA-SEGURIDAD.md` §8](./docs/AUDITORIA-SEGURIDAD.md).
- **The specialist's ML-KEM-1024 key is derived from a SIWE (EIP-4361) wallet signature** bound to the dApp domain, account, Chain ID 9800, contract address and on-chain `kemKeyVersion`. It can be rotated on-chain while retaining access to older passes, though its secrecy still depends on the wallet's classical key.
- **Gateway authentication uses the wallet's classical signature.** The gateway is a custody and availability layer; the envelope it releases is still sealed with ML-KEM-1024.
- **Testnet only.** Nothing here is deployed on mainnet, and it is not a medical device or a certified health-data system.
- **`x/rdk` data availability is roadmap.** `sdk/src/rdkDa.ts` and the storage router are integrated and tested locally; high-frequency telemetry on a sovereign rollup is not deployed.

---

## 8. Why this project: the problem and what is different

**The problem today.** DICOM studies, MRI scans, genomic profiles and clinical histories need confidentiality for 50 to 70 years. A bank key can be rotated after a leak; DNA and a medical history cannot. Traffic encrypted with RSA or ECC that is captured today can be decrypted once a quantum computer runs Shor's algorithm.

**The problem tomorrow.** As brain-computer interfaces, bionic limbs, cochlear and retinal implants and bio-printed organs become common, a human body acquires a supply chain and a bill of materials. We call it the **HBOM (Human Bill of Materials)**. If the signature that authenticates a pacemaker's firmware is forged, the result is no longer a privacy leak: it is tampering with part of a person's body.

**What SynapseQ does about both.**

- **Ephemeral access.** A patient gives a specialist a time-boxed pass. When it expires, or when the patient revokes it, the contract reports the grant as invalid and the gateway refuses to release the sealed envelope again.
- **HBOM registry.** Each implanted component is an auditable on-chain record: manufacturer (`partId = keccak256(manufacturer, serial)`), body zone, model, serial number, monotonic firmware version, calibration hash and the manufacturer's ML-DSA-87 signature, verified on-chain.
- **Lifecycle.** `ACTIVE` ⇄ `MAINTENANCE` → `DECOMMISSIONED` (terminal), with a full firmware history per part.
- **Passes linked to a part.** A grant can be tied to one `partId`, so a bio-engineer can read the telemetry of one implant for two hours without permanent access to anything else.

**What is different.** Many entries in this category protect a transfer of value: escrows, vaults, token approvals. SynapseQ applies the same QoreChain primitives to data and devices whose compromise cannot be undone by moving funds, and it uses both NIST families: ML-KEM-1024 for confidentiality and ML-DSA-87 for authenticity.

---

## 9. Architecture

### 9.1 Components

```mermaid
flowchart TB
    subgraph UI["4. Frontend (Vite + React 19 + Tailwind v4 + OGL/WebGL)"]
        LAND["Landing (/) — 3D WebGL tunnel, EN/ES"]
        HUD["dApp (/app.html) — Patient Vault • Cyber-Human HBOM • Specialist Portal"]
        BADGE["Scoped EVM window traffic light (EvmWindowBadge.tsx)"]
        LAND <-->|"Launch dApp / back"| HUD
    end

    subgraph SDK["1. Post-quantum SDK (sdk/src — browser-safe TypeScript)"]
        SEAL["@qorechain/qoreseal — ML-KEM-1024 (1,568 B) / hybrid +X25519 (1,720 B)"]
        AES["Web Crypto AES-256-GCM + SHAKE-256 over the ciphertext"]
        SIGN["@qorechain/qoresign — canonical ML-DSA-87 (4,627 B) + OEM CLI"]
        SHAMIR["Shamir 2-of-3 recovery over GF(256)"]
    end

    subgraph GW["3. Zero-Trust Key-Release Gateway (gateway/)"]
        AUTH["Wallet-signed challenge (Chain ID 9800 + single-use nonce)"]
        STORE["Off-chain custody of QoreSeal envelopes + Pinata proxy + crypto-shredding"]
        EVMPROXY["CORS-safe proxy GET /api/qore/evm-window/:address"]
    end

    subgraph QORE["2. QoreChain Diana Testnet (Chain ID 9800)"]
        CONTRACT["SynapseVaultRegistry.sol v2 — commitments only + O(1) kill-switch + ML-KEM PKI"]
        PRECOMP["Native PQC precompiles — pqcVerify (0x…0a01) and pqcKeyStatus (0x…0a02)"]
        REST["QoreChain PQC REST API — /qorechain/pqc/v1/evm_window/qor1…"]
        CONTRACT -->|"Verifies the OEM's ML-DSA-87 signature"| PRECOMP
    end

    subgraph DA["Encrypted storage (.enc)"]
        IPFS["Pinata IPFS / local enclave"]
        RDK["QoreChain sovereign rollup x/rdk native DA (roadmap)"]
    end

    HUD --> SEAL & AES & SIGN & SHAMIR
    BADGE -->|"Reads the window"| EVMPROXY
    EVMPROXY --> REST
    AES -->|"1. Uploads encrypted blob"| STORE
    STORE -->|"Server-side pin"| IPFS
    AES -.->|"High-frequency telemetry"| RDK
    SEAL -->|"2. Stores QoreSeal envelope (envelopeHash)"| STORE
    HUD -->|"3. grantTimedAccess (contentHash + envelopeHash only)"| CONTRACT
    SIGN -->|"registerBionicPart / logFirmwareUpdate"| CONTRACT
    HUD -->|"4. Requests release by signing a challenge"| AUTH
    AUTH -->|"5. Checks isAccessValid(recordId) live"| CONTRACT
    AUTH -->|"6. Releases envelope + single-use token"| STORE
```

### 9.2 Sealing, custody, decryption and kill-switch

```mermaid
sequenceDiagram
    autonumber
    actor P as Patient / implant bearer
    actor OEM as Manufacturer (ML-DSA-87)
    participant SDK as PQC SDK (@qorechain/qoreseal)
    participant GW as Key-Release Gateway
    participant QC as SynapseVaultRegistry.sol (Diana 9800)
    participant PQC as QoreChain precompiles (0x…0a01 / 0a02)
    actor S as Specialist / bio-engineer

    Note over OEM,PQC: A. On-chain registration and attestation of an implant (HBOM)
    OEM->>QC: registerBionicPart(bearer, zone, model, serial, fwHash, calHash, sigMLDSA87)
    QC->>PQC: pqcKeyStatus(oem) and pqcVerify(pubKey, attestationMsg, sigMLDSA87)
    PQC-->>QC: ML-DSA-87 signature valid (NIST FIPS 204)
    QC-->>OEM: Emits BionicPartRegistered + FirmwareAttestation (partId)

    Note over P,QC: B. Post-quantum sealing and ephemeral pass (envelope and CID never go in calldata)
    S->>QC: registerKemPublicKey(ML-KEM-1024 key / 1,720 B hybrid key)
    P->>QC: getKemPublicKey(specialist) + checks the scoped EVM window
    P->>SDK: Encrypts payload (AES-256-GCM), contentHash = SHAKE-256(ciphertext)
    P->>SDK: Seals the data key with QoreSeal -> envelope + envelopeHash
    P->>GW: POST /api/storage/pin (encrypted blob)
    GW-->>P: Returns ipfsCID
    P->>QC: grantTimedAccess(salt, contentHash, envelopeHash, partId, specialist, ttl)
    P->>GW: POST /api/envelopes (recordId, ipfsCID, envelope)
    GW->>QC: Checks keccak256(envelope) == on-chain envelopeHash

    Note over S,QC: C. Conditional release and in-memory decryption
    S->>GW: POST /api/envelopes/:recordId/release (signed challenge, Chain ID 9800 + nonce)
    GW->>QC: getGrantMetadata(recordId) -> isActive and block.timestamp < expiresAt
    GW-->>S: QoreSeal envelope + single-use downloadToken
    S->>SDK: Checks SHAKE-256(ciphertext) == contentHash and decapsulates in memory

    Note over P,S: D. Instant revocation / O(1) kill-switch
    P->>QC: emergencyRevokeAll() (bumps patientEpoch, ~45k gas)
    S->>GW: Requests the envelope again
    GW->>QC: getGrantMetadata(recordId) -> isActive == false
    GW-->>S: HTTP 403 Forbidden
```

### 9.3 HBOM part lifecycle

```mermaid
stateDiagram-v2
    direction LR
    [*] --> ACTIVE: registerBionicPart() [pqcVerify ML-DSA-87 OK]
    ACTIVE --> ACTIVE: logFirmwareUpdate() [monotonic version + pqcVerify]
    ACTIVE --> MAINTENANCE: updatePartStatus(MAINTENANCE)
    MAINTENANCE --> ACTIVE: updatePartStatus(ACTIVE)
    ACTIVE --> DECOMMISSIONED: updatePartStatus(DECOMMISSIONED) [terminal]
    MAINTENANCE --> DECOMMISSIONED: updatePartStatus(DECOMMISSIONED) [terminal]
    DECOMMISSIONED --> [*]
```

### 9.4 Interface

The frontend has two entry points: a narrative landing page (`/`, English by default with a Spanish switch) and the dApp (`/app.html`) with three views: *Patient Vault*, *Cyber-Human HBOM* and *Specialist Portal*. The header shows the connected wallet's EVM authorisation window live (scoped to the contract, unscoped, or closed/exhausted). Records are labelled `ON-CHAIN` or `LOCAL DEMO`, every transaction is simulated with `simulateContract` before signing, and success is only shown after `receipt.status === "success"`.

---

## 10. Contract specification

[`contracts/src/SynapseVaultRegistry.sol`](./contracts/src/SynapseVaultRegistry.sol) — Solidity 0.8.24.

### Module 1 — Ephemeral access (commitments only)

- `grantTimedAccess(salt, contentHash, envelopeHash, linkedPartId, specialist, domain, durationInSeconds) → recordId` — issues a pass storing only commitments (228 bytes of calldata, ~201k gas). `recordId = keccak256(patient, salt)`.
- `extendAccess(recordId, extraSeconds)` — extends an **active** pass; it cannot revive an expired or revoked one.
- `revokeAccess(recordId)` — revokes one pass.
- `emergencyRevokeAll()` — O(1) kill-switch: bumps the patient's epoch and invalidates all earlier passes (~45k gas).
- `isAccessValid(recordId)` / `getGrantMetadata(recordId)` — read by the gateway.
- `getGrantsBySpecialistPage(specialist, offset, limit)` / `getGrantsByPatientPage(...)` — paginated lists (at most `MAX_PAGE_SIZE = 100` per page). Anyone can address passes to a specialist, so the inbox reads only the newest 50.

### Module 2 — HBOM registry and bionic firmware

- `registerBionicPart(bearer, zone, modelName, serialNumber, firmwareHash, calibrationHash, pqcSignature) → partId` — called by the manufacturer. Stores `keccak256` of the ML-DSA-87 signature and emits the full signature in `FirmwareAttestation`.
- `logFirmwareUpdate(partId, newFirmwareHash, newCalibrationHash, pqcSignature)` — manufacturer only.
- **Bearer consent (audit L-1).** A registered part stays **pending** until its bearer calls `acceptPart(partId)`; `rejectPart(partId)` erases it with its history so a legitimate manufacturer can register it again. Pending parts are not in the inventory, cannot be linked to passes and cannot be patched or change status. The dApp shows the bearer a panel to accept or reject them.
- `updatePartStatus(partId, newStatus)` — `DECOMMISSIONED` is terminal.
- `getBionicPart(partId)` / `isPartAccepted(partId)` / `getPendingPartsByBearer(bearer, offset, limit)` / `getPartsByBearerPage(bearer, offset, limit)` / `getFirmwareHistoryPage(partId, offset, limit)` — inventory and history, paginated.

Both write functions read the manufacturer's registered key with `pqcKeyStatus(msg.sender)` and verify the signature with `pqcVerify`. The signed message is `firmwareAttestationMessage(partId, version, firmwareHash, calibrationHash)`.

**OEM tool.** A browser wallet cannot sign with ML-DSA, so the manufacturer signs with its canonical key (the same one QoreX registers, `deriveCanonicalPqKey`):

```bash
cd sdk
OEM_MNEMONIC="<TESTNET_MNEMONIC>" QORECHAIN_RPC_URL=https://evm-testnet.qore.host \
SYNAPSE_VAULT_ADDRESS=<CONTRACT_ADDRESS> npm run oem -- status
OEM_MNEMONIC=… SYNAPSE_VAULT_ADDRESS=… npm run oem -- register --serial SN-1 --model "NeuroLink-X9" \
  --bearer 0x<BEARER> --zone 0 --firmware ./fw.bin --calibration "profile-v1"
OEM_MNEMONIC=… SYNAPSE_VAULT_ADDRESS=… npm run oem -- update --part 0x<PART_ID> --firmware ./fw-v2.bin
```

### Module 3 — On-chain directory of ML-KEM-1024 public keys

- `registerKemPublicKey(bytes pubKey)` — publishes the caller's 1,568-byte ML-KEM-1024 public key (the directory accepts exactly 1,568 bytes; the hybrid X25519 part of a QoreSeal recipient is not stored here).
- `kemKeyVersion(address)` — version of the published key; every `registerKemPublicKey` bumps it (audit M-3). The dApp derives key version *n* from a SIWE (EIP-4361) signature bound to domain, account, chain ID, contract and version, so the key can be rotated and older versions re-derived to open older passes.
- `getKemPublicKey(address)` / `hasKemPublicKey(address)` — resolved by the patient before sealing.

---

## 11. Quick start

Requirements: Foundry, Node 22, `make`.

```bash
git clone https://github.com/Oriojas/SynapseQ.git
cd SynapseQ
cp .env.example .env          # optional for local development

make build    # install forge-std, compile contracts, install and build sdk/, gateway/, frontend/
make init     # Anvil :8545 + contract deploy + PQC mock + gateway :4000 + frontend :5173
make demo     # 7-step end-to-end flow against the local stack
make test     # full suite
make cbom     # validate the CycloneDX CBOM
make down     # stop what make init started
```

`make demo` runs: publish ML-KEM-1024 and ML-DSA-87 keys on-chain → OEM signs and registers a BCI implant, verified through `pqcVerify` → AES-256-GCM encryption and QoreSeal sealing → custody in the gateway and on-chain pass → authenticated release, in-memory decryption and SHAKE-256 check → kill-switch and HTTP 403 from the gateway. Each step fails if a transaction reverts.

| Command | What it does |
| :--- | :--- |
| `make build` | First-time install and build of all four packages |
| `make init` / `make down` | Start / stop the local stack (only the processes it started) |
| `make test` | `lint` + `test-contracts` + `test-sdk` + `test-gateway` + `test-front` |
| `make test-contracts` | 47 Foundry tests (`forge test -vvv`) |
| `make test-gateway` | 7 gateway suites |
| `make test-sdk` / `make test-quantum` | Type-check, lint and the 5-vector defence simulation |
| `make test-front` | Strict type-check and production build |
| `make cbom` | Validate [`cbom-report.json`](./cbom-report.json) (CycloneDX 1.6) |
| `make lint` / `make audit` | `forge fmt --check`, ESLint, `tsc` / `npm audit` |
| `make dev-pqc-mock` | Place `MockQorePqc` at the precompile addresses on local Anvil |
| `make oem-status` | On-chain state of the manufacturer's ML-DSA-87 key |
| `make deploy-local` / `make deploy-diana` | Deploy to Anvil / to Diana Testnet using `.env` |
| `make clean` | Stop the stack and remove build artefacts |

---

## 12. Deploying to Diana and the scoped EVM window

```bash
cd sdk
# 1. Unscoped window, only to deploy (a window with allowedTargets cannot create contracts)
DEPLOYER_MNEMONIC="<TESTNET_RECOVERY_PHRASE>" EVM_WINDOW_ALLOWED_TARGETS=any \
  EVM_WINDOW_BLOCKS=200 EVM_WINDOW_MAX_TXS=3 npm run evm:open-window

# 2. Deploy
cd .. && make deploy-diana && cd sdk

# 3. Window SCOPED to the contract, to operate the dApp
DEPLOYER_MNEMONIC="…" SYNAPSE_VAULT_ADDRESS=0x<CONTRACT_ADDRESS> npm run evm:open-window

# Read the window (no transaction)
DEPLOYER_MNEMONIC="…" npm run evm:window-status
```

SynapseQ treats the EVM window as part of its security model:

- **Scoped by default.** `npm run evm:open-window` restricts `allowedTargets` to `SYNAPSE_VAULT_ADDRESS`. If the classical secp256k1 key were compromised, it could only call `SynapseVaultRegistry`, within the window's block and transaction limits. `EVM_WINDOW_ALLOWED_TARGETS=any` is for deployment only.
- **Visible in the interface.** The gateway proxies `GET /qorechain/pqc/v1/evm_window/{qor1…}` (the REST API has no CORS) at `GET /api/qore/evm-window/{0x…}` with a 10-second cache. The header shows *scoped* (green), *unscoped* (amber) or *no window / exhausted / out of scope* (red).
- **Blocked before signing.** The dApp checks that the window admits a call to the contract; if not, it explains how to open one instead of sending a transaction the node would reject.
- **Translated rejections.** Node errors (*no registered post-quantum key*, *no open EVM authorisation window*, exhausted window, invalid limits; `pqc` codes 26/27/28) are shown with their fix, using the same rules as `classifyEvmWindowRejection` in `@qorechain/sdk`.
- On local Anvil there are no windows: the gateway reports `enforced: false` unless `QORECHAIN_REST_URL` is set.

---

## 13. Repository structure

```text
SynapseQ/
├── README.md                          # This file
├── AI_USAGE.md                        # How AI was used (Best AI-Native Build)
├── CLAUDE.md                          # Working rules for AI coding agents in this repository
├── LICENSE                            # MIT
├── Makefile                           # build, init, down, test, lint, audit, cbom, deploy
├── .env.example                       # All environment variables, placeholders only
├── cbom-report.json                   # CycloneDX 1.6 cryptography bill of materials
├── contracts/                         # Foundry, Solidity 0.8.24
│   ├── src/SynapseVaultRegistry.sol   # v3: commitments + O(1) kill-switch + HBOM pqcVerify + consent + ML-KEM PKI + pagination
│   ├── src/dev/MockQorePqc.sol        # Local mock of the precompiles, Anvil only
│   ├── test/SynapseVaultRegistry.t.sol# 47 tests
│   └── script/DeploySynapseVault.s.sol
├── sdk/src/                           # Browser-safe post-quantum SDK
│   ├── pqc.ts                         # QoreSeal (ML-KEM-1024 / hybrid), ML-DSA-87, SHAKE-256
│   ├── oem.ts, oemCli.ts              # Manufacturer firmware attestation and CLI
│   ├── openEvmWindow.ts, evmWindow.ts # Open, read and classify the scoped EVM window
│   ├── qoreRest.ts                    # QoreChain REST client (0x <-> qor1, evm_window)
│   ├── recovery.ts                    # Shamir 2-of-3 over GF(256)
│   ├── storage.ts, storageStrategy.ts, rdkDa.ts
│   ├── quantumDefenseSim.ts           # 5 attack vectors
│   └── demo.ts                        # 7-step end-to-end demo
├── gateway/src/                       # Zero-Trust Key-Release Gateway
│   ├── server.ts, auth.ts, chain.ts, store.ts
│   └── test.ts                        # 7 suites
├── frontend/                          # Landing (index.html) + dApp (app.html)
├── .railway/                          # Deployment as code
├── .github/workflows/ci.yml           # CI
└── docs/
    ├── AUDIT.md                       # QCAI two-phase audit mapping (Phase 1 & Phase 2 complete)
    ├── audit/                         # QCAI PDF reports (`2026-11-30-qcai-phase-1.pdf` & `2026-11-30-qcai-phase-2.pdf`)
    ├── AUDITORIA-SEGURIDAD.md         # Internal audit, round 2 (Spanish)
    ├── informe-revision-key-release-gateway.md  # Internal red-team, round 1 (Spanish)
    └── synapseq-plan-hackathon-v2.md  # Sprint plan (Spanish)
```

---

## 14. QoreChain technology used

| QoreChain technology | How SynapseQ uses it | Where |
| :--- | :--- | :--- |
| `pqcVerify` precompile (`0x…0a01`) | Verifies the manufacturer's ML-DSA-87 signature on-chain | [`SynapseVaultRegistry.sol`](./contracts/src/SynapseVaultRegistry.sol) |
| `pqcKeyStatus` precompile (`0x…0a02`) | Reads the sender's registered PQC key, algorithm and proof of possession | Same contract |
| Scoped EVM authorisation window (`x/pqc`, `MsgOpenEvmWindow`) | Opened with `allowedTargets` limited to the contract; read and enforced in the dApp | [`sdk/src/openEvmWindow.ts`](./sdk/src/openEvmWindow.ts), [`sdk/src/evmWindow.ts`](./sdk/src/evmWindow.ts) |
| PQC key registration with proof of possession | Required from manufacturers by default | Constructor flag `requirePossessionProof` |
| `@qorechain/qoreseal` `^0.1.0` | ML-KEM-1024 and hybrid ML-KEM-1024 + X25519 envelopes | [`sdk/src/pqc.ts`](./sdk/src/pqc.ts) |
| `@qorechain/qoresign` `^0.2.0` | Canonical ML-DSA-87 key derivation and signing, compatible with QoreX | [`sdk/src/oem.ts`](./sdk/src/oem.ts) |
| `@qorechain/sdk` `^0.10.0` | REST client, address conversion, window rejection rules | [`sdk/src/qoreRest.ts`](./sdk/src/qoreRest.ts) |
| `@qorechain/rdk` `^0.9.0` | Sovereign rollup configuration and native DA routing (roadmap) | [`sdk/src/rdkDa.ts`](./sdk/src/rdkDa.ts) |
| QoreX Wallet | Default wallet in the dApp, with an EIP-6963 multi-wallet selector | `frontend/src/hooks/useSynapseVault.ts` |

Versions are the ones declared in [`sdk/package.json`](./sdk/package.json).

---

## 15. Third-party libraries, kits and templates

All open source. No project template or third-party contract code was used; the contract, SDK, gateway and frontend were written for this event.

| Area | Libraries |
| :--- | :--- |
| QoreChain kits | `@qorechain/qoreseal`, `@qorechain/qoresign`, `@qorechain/sdk`, `@qorechain/rdk` |
| Cryptography | `@noble/post-quantum` (ML-KEM, ML-DSA), `@noble/hashes` (SHAKE-256), Web Crypto API (AES-256-GCM) |
| Chain clients | `viem`, `@cosmjs/stargate` |
| Smart contracts | Foundry (`forge`, `cast`, `anvil`), `forge-std` |
| Frontend | React 19, Vite, Tailwind CSS v4, `ogl`, GSAP, Lenis, `motion`, `lucide-react`, `clsx`, `tailwind-merge` |
| Tooling | TypeScript, `tsx`, ESLint, `typescript-eslint` |
| Standards | NIST FIPS 203 (ML-KEM), NIST FIPS 204 (ML-DSA), CycloneDX 1.6 (CBOM) |
| Services | Pinata (IPFS pinning), Railway (deployment) |

---

## 16. AI usage

SynapseQ was built with AI coding agents under human review. [`AI_USAGE.md`](./AI_USAGE.md) documents the tools, what each one did, the two AI-run security audits, where AI got things wrong, and how every claim can be checked in this repository.

---

## 17. Team, links and license

| Member | GitHub | Role | Focus |
| :--- | :--- | :--- | :--- |
| **Oscar Riojas** | [@Oriojas](https://github.com/Oriojas) | Tech lead, PQC cryptography, storage, UI/UX | ML-KEM-1024 / ML-DSA-87 cryptography, IPFS integration, interface design, `Makefile` automation, CBOM |
| **Luis Felipe Marín** | [@LuisFelipe09](https://github.com/LuisFelipe09) | Smart contracts, PQC security, blockchain | `SynapseVaultRegistry.sol` v2 and its Foundry tests, Key-Release Gateway, QoreSeal and QoreSign integration, scoped EVM window, Diana deployment |
| **Jhon Tejada** | [@tejada95](https://github.com/tejada95) | Frontend, 3D, backend integration | Landing page (WebGL with OGL, GLSL shaders, GSAP/Lenis), patient, HBOM and specialist views, Web3 flows |

- Demo video (YouTube): https://youtu.be/39m5lv153FM?si=zkCg27hJidi3Deck
- Live demo (Landing + dApp on Railway): https://frontend-production-e37aa7c2.up.railway.app/ (dApp console: https://frontend-production-e37aa7c2.up.railway.app/app.html)
- Project page: https://build.qorechain.io/p/synapseq
- Hackathon: https://build.qorechain.io/en/projects
- QoreChain documentation: https://docs.qorechain.io
- Diana Testnet RPC (Chain ID 9800): `https://evm-testnet.qore.host`
- Diana Testnet faucet: https://dashboard.qorechain.io/faucet

Released under the **MIT** license. See [`LICENSE`](./LICENSE).
