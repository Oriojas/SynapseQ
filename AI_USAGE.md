# `AI_USAGE.md` — How AI Was Used to Build SynapseQ

[![Built on QoreChain](https://build.qorechain.io/badge/synapseq.svg)](https://build.qorechain.io/p/synapseq)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-Railway%20(Landing%20%2B%20dApp)-5EEAD4?style=for-the-badge)](https://frontend-production-e37aa7c2.up.railway.app/)
[![Demo Video](https://img.shields.io/badge/Demo%20Video-YouTube%20(3%20min)-FF0000?style=for-the-badge&logo=youtube&logoColor=white)](https://youtu.be/39m5lv153FM?si=zkCg27hJidi3Deck)
[![Special prize](https://img.shields.io/badge/Special%20prize-Best%20AI--Native%20Build-A855F7?style=for-the-badge)](https://build.qorechain.io/en/prizes)
[![Orchestration](https://img.shields.io/badge/Orchestration-Multi--Agent%20%2B%20MCP-00D1B2?style=for-the-badge)](./README.md)
[![Red-team round 1](https://img.shields.io/badge/AI%20Red--Team%20Round%201-13%2F13%20Mitigated-A8F0C6?style=for-the-badge)](./docs/informe-revision-key-release-gateway.md)
[![Audit round 2](https://img.shields.io/badge/Audit%20Round%202-9%2F10%20Remediated%20(PR%20%2314)-A8F0C6?style=for-the-badge)](./docs/AUDITORIA-SEGURIDAD.md)
[![Design](https://img.shields.io/badge/UI%2FUX-Stitch%20MCP%20%2B%20GLSL-F4729B?style=for-the-badge)](./.stitch/designs/)

> SynapseQ did not use AI as autocomplete. AI agents designed, wrote, attacked and audited the system; humans set the direction, reviewed every change and made every commit; and nothing an agent claimed was accepted until a test, an on-chain receipt or a second agent trying to refute it backed it up.

This document supports the **Best AI-Native Build** special prize of *QoreChain: Build Before Q-Day*. The project itself is described in [`README.md`](./README.md).

---

## Contents

1. [Summary](#1-summary)
2. [What a reviewer can check, and where](#2-what-a-reviewer-can-check-and-where)
3. [Development pipeline](#3-development-pipeline)
4. [Tools, models and MCP servers](#4-tools-models-and-mcp-servers)
5. [Case studies](#5-case-studies)
6. [Human governance and control rules](#6-human-governance-and-control-rules)
7. [Where AI got it wrong and what we learned](#7-where-ai-got-it-wrong-and-what-we-learned)
8. [Evidence index](#8-evidence-index)

---

## 1. Summary

The main risk of using AI for post-quantum cryptography (`ML-KEM-1024`, `ML-DSA-87`) and smart contracts (Solidity 0.8.24) is trusting generated code that looks functional but is unsafe: storing secrets in EVM `private` variables, exposing envelopes in calldata, or showing success in the frontend when a transaction reverted. All three happened in this project, and all three were caught by the process described here.

We worked AI-native with **deterministic verification (tests, fuzzing and on-chain receipts) and adversarial red-teaming**:

1. **Multi-agent orchestration by domain (9 specialised sub-agents).** The system was split between agents with isolated roles (smart contracts engineer, PQC SDK and DevOps engineer, frontend architect, HUD UI engineers), coordinated by a main agent.
2. **Generative UI/UX connected to code through MCP (`StitchMCP`).** We generated and evaluated 3 complete interface architectures before converging on the Map-First Tactical HUD and the landing page with GLSL shaders.
3. **Adversarial audit, AI red team against AI blue team.** An independent auditor agent wrote an exploit script (`poc.mts`) with **11 attack vectors** against our first version. It found leaks in calldata, readable `private` slots through `eth_getStorageAt`, and a 6.86M gas cost. The team and the engineering agents redesigned the architecture into **contract v2 (commitments only) plus the Zero-Trust Key-Release Gateway**, mitigating **13 of 13 checks of that first round**, verified by 36 Foundry tests and 4 integration suites.
4. **A second independent audit, published and remediated.** On the v2 architecture we ran a full audit with 52 agents ([`docs/AUDITORIA-SEGURIDAD.md`](./docs/AUDITORIA-SEGURIDAD.md), 2026-11-26). It confirmed **10 new findings (1 high, 5 medium, 4 low)**, almost all in the off-chain gateway. In PR #14 (`fix/security-audit-remediation`), **9 of the 10 confirmed findings (`H-1`, `M-1`..`M-5`, `L-1`..`L-3`) plus bounded pagination were remediated**, locked behind 9 new Foundry tests (and 2 QCAI regression tests, 47 total) and 3 new Gateway regression suites (7 total), and redeployed to QoreChain Diana Testnet as contract v3 (`0x0bB566dFE3225697dB2258c018D2963F6F224e70`).

---

## 2. What a reviewer can check, and where

The jury scores by hand and checks the team's claims against the repository and the chain. This table maps each claim in this document to its evidence.

| Claim | How to check it |
| :--- | :--- |
| AI audited v1 and forced the redesign to v2 | [`docs/informe-revision-key-release-gateway.md`](./docs/informe-revision-key-release-gateway.md): 11 of 11 vulnerable before, 13 of 13 checks fixed after |
| A second 52-agent audit found 10 problems and drove the v3 remediation | [`docs/AUDITORIA-SEGURIDAD.md`](./docs/AUDITORIA-SEGURIDAD.md) sections 2 and 8 (9/10 remediated in PR #14, v3 deployed at `0x0bB566dFE3225697dB2258c018D2963F6F224e70`) |
| Generated code is validated by tests, not by the agent's word | `make test`: 47 Foundry tests passing, 7 gateway suites, 5-vector Q-Day simulation |
| `pqcVerify` verification is real, not simulated | Contract `0x0f6c2bbbb4137e7809669C05b075616556A2c2d6` and transaction `0x427672fad7e92681e4debf88386946d598d1c96dc0c8a47f3d520bf7e0a1097f` on Diana (Chain ID 9800) |
| No agent committed on its own | `git log`: the author of every commit is a team member. Six commits carry Claude's `Co-Authored-By` line, which records AI assistance on that change |
| The interface was generated and then selected by humans | Three exported variants in [`.stitch/designs/`](./.stitch/designs/) |

> **Scope of the audits in this document.** The two rounds described here are internal audits run with AI agents during development. They are different from the **QCAI audit in two phases** that the Post-Quantum dApp category requires, and they do not replace it. That audit is tracked in [`docs/AUDIT.md`](./docs/AUDIT.md).

---

## 3. Development pipeline

```mermaid
flowchart TB
    subgraph HUMAN["Human direction and architecture decisions"]
        TEAM["SynapseQ team (Oscar Riojas · Luis Felipe Marín · Jhon Tejada)"]
    end

    subgraph ORCH["AI orchestrator (Google Antigravity IDE + Claude Opus / Gemini)"]
        COORD["Main coordinator agent (planning, git flow and verification)"]
        MCP_STITCH["StitchMCP server (design systems and HUD variants)"]
        SKILLS["Agent skills (Tailwind v4, React components, audit and DevOps)"]
    end

    subgraph SWARM["Engineering sub-agents (parallel execution)"]
        AG_SOL["Sub-agent 1: smart contracts engineer (Foundry, precompiles 0x0a01/0a02, fuzzing)"]
        AG_SDK["Sub-agent 2: PQC SDK and DevOps engineer (QoreSeal, QoreSign, Shamir 2-of-3)"]
        AG_RED["Sub-agent 3: AI red-team security auditor (PoC exploits, gas profiling, gateway)"]
        AG_HUD["Sub-agents 4-9: frontend and shader engineers (tactical HUD + WebGL tunnel)"]
    end

    subgraph VERIFY["Deterministic verification gate (tests, CBOM and on-chain receipts)"]
        FOUNDRY["47 Foundry tests + MockQorePqc + fuzzing"]
        GW_TEST["7 Key-Release Gateway suites + 5 Q-Day defence vectors"]
        CBOM["CycloneDX CBOM 1.6 check (make cbom)"]
        DIANA["Real verification on QoreChain Diana Testnet (Chain ID 9800)"]
    end

    TEAM -->|"Defines the vision and the no-hardcoding rule, approves designs"| COORD
    COORD --> MCP_STITCH & SKILLS
    COORD -->|"Dispatches isolated tasks"| AG_SOL & AG_SDK & AG_RED & AG_HUD
    AG_SOL & AG_SDK & AG_RED & AG_HUD -->|"Code + tests"| VERIFY
    VERIFY -->|"Compiler, gas and receipt feedback"| COORD
```

---

## 4. Tools, models and MCP servers

| Tool / model | Role in SynapseQ | Measurable result in the repository |
| :--- | :--- | :--- |
| **Google Antigravity (agentic IDE) + sub-agents** | Orchestration of 9 parallel sub-agents with terminal access, the Foundry toolchain (`forge`, `anvil`, `cast`) and cross-validation. | Modular development of 4 packages (`contracts/`, `sdk/`, `gateway/`, `frontend/`) with lint and type-check passing in CI. |
| **Claude Opus 4.6 / Sonnet 4.5 (coding and red-team agents)** | Adversarial security audit, integration with QoreChain's native precompiles (`0x…0a01` and `0x…0a02`), scoped EVM window, and the Key-Release Gateway architecture. | HBOM registration gas reduced from **6,860,918 to about 442,000** locally (571,648 gas on Diana with the real `pqcVerify`), **13 of 13 checks of red-team round 1** mitigated, and **9 of 10 findings of audit round 2** remediated in PR #14 (see Case 4). |
| **Stitch MCP (`StitchMCP` server)** | Visual generation of design systems and exploration of 3 architectures (*Floating Bio-Dock*, *Map-First Tactical HUD*, *Zen Clinical Bento*). | Designs and HTML/CSS exported to [`.stitch/designs/`](./.stitch/designs/); alternative 2 was implemented. |
| **GLSL shader and 3D choreography assistance** | Co-design of the vertex and fragment shaders for the 3D tunnel and of the GSAP + Lenis transitions. | [`SynapticTunnel.tsx`](./frontend/src/landing/gl/SynapticTunnel.tsx) and [`BlueprintIris.tsx`](./frontend/src/landing/blueprint/BlueprintIris.tsx). |
| **`security-audit` skill (multi-agent audit)** | Second audit of the whole repository with 52 agents in a sandbox without network: reconnaissance, hunters, coverage critics and independent verifiers for each candidate. | [`docs/AUDITORIA-SEGURIDAD.md`](./docs/AUDITORIA-SEGURIDAD.md): 10 confirmed findings, 4 needing validation, 2 rejected. |
| **Claude Code (Claude Opus 5.5 per the commit trailers) — research workflow with adversarial verification** | Check of the hackathon's official rules and rubric before submission: 102 agents, 20 sources read, and 25 claims each put to three refutation votes (2026-11-28). | 22 claims confirmed and 3 discarded. It corrected an assumption of the team (that an AI scored the projects; the jury scores by hand) and led to rewriting this document and the README so that every figure can be checked. |
| **Agent skills (`tailwind-v4-shadcn`, `react:components`)** | Architecture rules for Tailwind CSS v4 (`@theme`), separation of environment variables, and validation of Web3 receipts. | Configuration by environment documented in [`.env.example`](./.env.example); false optimistic states removed from [`useSynapseVault.ts`](./frontend/src/hooks/useSynapseVault.ts). |

---

## 5. Case studies

### Case 1 — AI red-teaming: from a vulnerable vault to a commitments-only architecture

In the first iteration of the contract, both the `ipfsCID` and the post-quantum envelope `encryptedKeyEnvelope` were sent to `grantTimedAccess` and stored in a Solidity `private` mapping.

**What the red-team agent found** ([`docs/informe-revision-key-release-gateway.md`](./docs/informe-revision-key-release-gateway.md)), with an executable attack script:

1. Any observer could read the `private` slots with `eth_getStorageAt`, or take the envelope straight from the transaction's historical calldata.
2. Even after the kill-switch (`emergencyRevokeAll`), an attacker could keep decrypting the record from the chain's public history.
3. The `for` loop in `emergencyRevokeAll()` was O(n) and open to denial of service through the block gas limit.

**What was done:**

- [`SynapseVaultRegistry.sol`](./contracts/src/SynapseVaultRegistry.sol) v2 stores **only cryptographic commitments** (`contentHash = SHAKE-256(ciphertext)` and `envelopeHash = keccak256(qoresealEnvelope)`), which cut the calldata of `grantTimedAccess` to **228 bytes**.
- The revocation loop was replaced by a per-patient epoch counter (`patientEpoch`), making `emergencyRevokeAll()` **O(1) at about 45,000 gas** whether the patient has 1 pass or 10,000.
- The **Zero-Trust Key-Release Gateway** ([`gateway/src/server.ts`](./gateway/src/server.ts)) holds the QoreSeal envelope off-chain and releases it only after verifying a challenge signed by the specialist's wallet on Chain ID 9800 and confirming live that `isAccessValid(recordId) == true`.

```mermaid
sequenceDiagram
    autonumber
    participant RED as AI red-team agent (poc.mts)
    participant V1 as Contract v1 (vulnerable)
    participant BLUE as AI blue-team agent + team
    participant V2 as Contract v2 + Key-Release Gateway

    RED->>V1: Tests 1-4: eth_getStorageAt + calldata read after the kill-switch
    V1-->>RED: VULNERABLE: ML-KEM envelope and CID exposed forever in calldata (6.86M gas)
    RED->>BLUE: Reports 11 PoCs + false positives in the UI
    BLUE->>V2: Redesign to commitments only (contentHash + envelopeHash = 228 B calldata)
    BLUE->>V2: O(1) kill-switch by patientEpoch (~45k gas) + pqcVerify precompile
    RED->>V2: Re-runs the suite, now 13 checks
    V2-->>RED: 13/13 MITIGATED in round 1 (HTTP 403 after kill-switch, 0 envelope bytes on-chain)
```

### Case 2 — Native QoreChain PQC precompiles and local simulation

NIST FIPS 204 `ML-DSA-87` signatures are 4,627 bytes. Verifying them in plain Solidity is not viable in gas, but QoreChain exposes the native precompiles `pqcVerify` (`0x0000000000000000000000000000000000000a01`) and `pqcKeyStatus` (`0x0000000000000000000000000000000000000a02`).

**The problem.** On a local Anvil node, even with `--fork-url https://evm-testnet.qore.host`, those precompiles do not exist and return `0x`. A contract that correctly fails closed (`PqcUnavailable`) therefore cannot be exercised locally.

**What was done:**

- [`SynapseVaultRegistry.sol`](./contracts/src/SynapseVaultRegistry.sol) fails closed: it requires `pqcKeyStatus(msg.sender)` to confirm an active ML-DSA-87 key and `pqcVerify` to validate the signature over `firmwareAttestationMessage(partId, version, firmwareHash, calibrationHash)`.
- [`MockQorePqc.sol`](./contracts/src/dev/MockQorePqc.sol) and `make dev-pqc-mock` inject the mock's bytecode with `anvil_setCode` at the exact precompile addresses on the local node. The manufacturer CLI ([`sdk/src/oemCli.ts`](./sdk/src/oemCli.ts)) verifies the real ML-DSA-87 signature, derived with `@qorechain/qoresign`, before registering the attestation.
- The real execution was verified on **QoreChain Diana Testnet (Chain ID 9800)** in transaction `0x427672fad7e92681e4debf88386946d598d1c96dc0c8a47f3d520bf7e0a1097f` (571,648 gas).

### Case 3 — Generative UI/UX with Stitch MCP

To avoid a generic AI-generated interface, the `StitchMCP` server was connected to the agent workflow:

1. **Design system.** The Stitch project `SynapseQ Tactical Bio-HUD` defined the palette (`#0B100E`, `#A8F0C6`, `#F4729B`, `#3B66E8`, `#FACC15`) and the typefaces `Space Grotesk` and `JetBrains Mono`.
2. **Three architectural variants** were generated and exported to [`.stitch/designs/`](./.stitch/designs/): *Ultra-Clean Floating Bio-Dock*, *Map-First Tactical HUD* and *Zen Clinical Glass Bento*.
3. **Parallel implementation with 3 UI sub-agents.** After the team chose alternative 2, three sub-agents refactored [`PatientVaultView.tsx`](./frontend/src/components/patient/PatientVaultView.tsx), [`CyberHbomView.tsx`](./frontend/src/components/hbom/CyberHbomView.tsx) and [`SpecialistPortalView.tsx`](./frontend/src/components/specialist/SpecialistPortalView.tsx) in parallel over [`TacticalGpsBackground.tsx`](./frontend/src/components/layout/TacticalGpsBackground.tsx), and added the scoped EVM window traffic light ([`EvmWindowBadge.tsx`](./frontend/src/components/layout/EvmWindowBadge.tsx)).

### Case 4 — Second audit with 52 agents: open findings, published

Passing the first red-team round does not show that the system is secure, only that it resists the attacks that agent thought of. So the v2 architecture went through a second audit, independent of the first and with a different method.

- **How it was run** ([`docs/AUDITORIA-SEGURIDAD.md`](./docs/AUDITORIA-SEGURIDAD.md), 2026-11-26, commit `fa10612`): the `security-audit` skill in full-audit mode over the whole repository, with **52 agents**: 4 for reconnaissance, 14 hunters, 4 coverage critics, 16 candidate verifiers and 14 independent final verifiers. Everything ran in a sandbox without network, with dummy keys, and without touching Diana or Pinata.
- **Adversarial verification of its own findings.** Every candidate went through independent verifiers before being accepted. Of 16 candidates, **10 were confirmed, 4 were left needing validation and 2 were rejected**.
- **Result.** No critical finding, no remote code execution, no private-key theft, and no plaintext read of medical records without a precondition. The **on-chain** access control of `SynapseVaultRegistry` held up. The problems are in the off-chain **Key-Release Gateway**.

| Severity | Count | Example |
| :--- | :-: | :--- |
| High | 1 | H-1: the `ipfsCID` is not bound to the wallet that uploaded the blob, so one patient can delete or unpin another patient's encrypted blob |
| Medium | 5 | Anti-abuse quotas keyed on identities the attacker controls; non-atomic persistence of `envelopes.json`; ML-KEM key derived from a signature without context |
| Low | 4 | Path traversal in crypto-shredding; implants attributed to a bearer without consent |

- **Remediation status (PR #14 — 9 of 10 confirmed findings fixed + pagination).** Following the remediation order in section 7 of the report, we fixed `H-1` + `L-2` (CID ownership binding and blob path containment), `M-1` (client/proxy-aware nonce rate-limiting via `TRUST_PROXY_HOPS`), `M-2` (global pin quota and 30-min orphan cleanup), `M-3` (SIWE EIP-4361 domain-bound, versioned ML-KEM key derivation with on-chain `kemKeyVersion` rotation), `M-4` (Pinata memory cache removal), `M-5` (atomic `0600` envelope persistence), `L-1` (two-step bearer consent via `acceptPart`/`rejectPart`), `L-3` (deferred unpin retry) and bounded pagination (`MAX_PAGE_SIZE = 100`), redeploying contract v3 to Diana Testnet at `0x0bB566dFE3225697dB2258c018D2963F6F224e70` (see [`docs/AUDITORIA-SEGURIDAD.md` §8](./docs/AUDITORIA-SEGURIDAD.md)). Adding 2 QCAI regression tests brings the Foundry suite to **47 tests**. Only `L-4` (local Anvil Makefile helper) remains open.

---

## 6. Human governance and control rules

AI use in SynapseQ followed **5 rules set by the team**:

1. **No hardcoded secrets or values.** Every RPC endpoint, contract address, port and credential is injected through environment variables documented in [`.env.example`](./.env.example).
2. **No simulated success in Web3.** The hook [`useSynapseVault.ts`](./frontend/src/hooks/useSynapseVault.ts) must:
   - pre-check the **scoped EVM authorisation window** (`allowedTargets` includes `SynapseVaultRegistry`);
   - simulate with `publicClient.simulateContract(...)` to decode the contract's custom errors before opening the wallet;
   - require `receipt.status === "success"` after `waitForTransactionReceipt`.
3. **Explicit `ON-CHAIN` versus `LOCAL DEMO` labels.** The interface marks which records come from real QoreChain events and reads and which are local demonstration templates.
4. **Human-in-the-loop git.** No agent was allowed to run `git commit` or `git push` on its own. Every integration went through human review of the `git diff` and a full `make test` before the team committed it.
5. **Real post-quantum sizes in tests.** Short dummy signatures are not allowed in gas tests. The Foundry tests ([`SynapseVaultRegistry.t.sol`](./contracts/test/SynapseVaultRegistry.t.sol)) use 1,568-byte ML-KEM-1024 keys, 1,720-byte hybrid QoreSeal keys and full 4,627-byte ML-DSA-87 signatures.

The working rules given to coding agents in this repository are in [`CLAUDE.md`](./CLAUDE.md).

---

## 7. Where AI got it wrong and what we learned

An AI-usage document that only lists successes is of little use to whoever has to evaluate it. These are the failures, as they happened:

1. **The first version of the contract, written with AI assistance, was insecure.** It kept the post-quantum envelope and the CID in calldata and in a `private` mapping, readable by anyone, and its kill-switch was O(n). It compiled and passed its own tests. Another agent found the problem with an attack script; the agent that wrote the code did not.
2. **Passing the first round gave confidence that was not deserved.** The 13 passing checks only covered the attacks that auditor had imagined. The second audit, with a different method, found 10 more problems in the same "already fixed" code, one of them high severity.
3. **Agents tend to declare success.** The generated frontend showed operations as completed even when the transaction had reverted. Rule 2 of the previous section came from this.
4. **AI also produces false positives.** In the second audit, 2 candidates were rejected after independent verification and 4 were left without a severity because they depend on data that is not in the repository. Without that verification they would have been published as vulnerabilities.

The team's practical conclusion: the agent that writes the code must not be the one that signs it off, and no claim by an agent counts until a test, an on-chain receipt, or a second agent that tried to refute it backs it up.

---

## 8. Evidence index

- **Live demo (Landing + dApp on Railway):** https://frontend-production-e37aa7c2.up.railway.app/ (dApp: https://frontend-production-e37aa7c2.up.railway.app/app.html)
- **Demo video (YouTube, 3 min):** https://youtu.be/39m5lv153FM?si=zkCg27hJidi3Deck
- **Red-team audit, round 1 (13/13 mitigated):** [`docs/informe-revision-key-release-gateway.md`](./docs/informe-revision-key-release-gateway.md) (Spanish)
- **Security audit, round 2 (9/10 findings remediated in PR #14, 1 low open):** [`docs/AUDITORIA-SEGURIDAD.md`](./docs/AUDITORIA-SEGURIDAD.md) (Spanish)
- **QCAI two-phase audit (Phase 1 & Phase 2 complete, 82/100):** [`docs/AUDIT.md`](./docs/AUDIT.md) ([`2026-11-30-qcai-phase-1.pdf`](./docs/audit/2026-11-30-qcai-phase-1.pdf) · [`2026-11-30-qcai-phase-2.pdf`](./docs/audit/2026-11-30-qcai-phase-2.pdf))
- **Designs generated with Stitch MCP:** [`.stitch/designs/`](./.stitch/designs/)
- **Simulator of 5 quantum attack vectors:** [`sdk/src/quantumDefenseSim.ts`](./sdk/src/quantumDefenseSim.ts) (`make test-quantum`)
- **CycloneDX CBOM 1.6:** [`cbom-report.json`](./cbom-report.json) (`make cbom`)
- **47 Foundry tests (PQC precompiles, QCAI regressions, bearer consent, key version, pagination and fuzzing):** [`contracts/test/SynapseVaultRegistry.t.sol`](./contracts/test/SynapseVaultRegistry.t.sol) (`make test-contracts`)
- **7 Key-Release Gateway, EVM-window and audit-regression suites:** [`gateway/src/test.ts`](./gateway/src/test.ts) (`make test-gateway`)
- **Rules for coding agents:** [`CLAUDE.md`](./CLAUDE.md)

```bash
# Reproduce all automated verification:
make test && make cbom
```
