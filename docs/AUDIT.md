# QCAI Audit — Two Phases

> **Status: PENDING.** This file is a skeleton. The QCAI reports have not been generated yet. Replace every `TODO` below and delete this notice once both phases are complete.

This document maps every finding of the QCAI Phase 1 audit to what the team did about it, as the Post-Quantum dApp category requires. The Phase 2 report is the second QCAI run after those findings were handled. Zero findings is not required; an explanation for each one is.

## 1. Scope

| Field | Value |
| :--- | :--- |
| Contract audited | [`contracts/src/SynapseVaultRegistry.sol`](../contracts/src/SynapseVaultRegistry.sol) |
| Compiler | Solidity 0.8.24, EVM `paris` ([`contracts/foundry.toml`](../contracts/foundry.toml)) |
| Deployed address (Diana Testnet, Chain ID 9800) | `0x0bB566dFE3225697dB2258c018D2963F6F224e70` (v3, audit remediation) · `0x0f6c2bbbb4137e7809669C05b075616556A2c2d6` (v2) |
| Out of scope | `contracts/src/dev/MockQorePqc.sol` (local Anvil mock, never deployed to Diana) |

## 2. Reports

| Phase | Date | Commit audited | Report (PDF) | QCAI score |
| :--- | :--- | :--- | :--- | :--- |
| Phase 1 | TODO `YYYY-MM-DD` | TODO `<commit>` | [`audit/TODO-phase-1.pdf`](./audit/) | TODO |
| Phase 2 | TODO `YYYY-MM-DD` | TODO `<commit>` | [`audit/TODO-phase-2.pdf`](./audit/) | TODO |

Name the PDF files with their date, for example `audit/2026-11-30-qcai-phase-1.pdf`.

## 3. Phase 1 findings and what was done

Resolution is one of: **Fixed**, **Regression test added**, **False positive** (with the reason), or **Accepted** (with the reason).

| ID | Severity | Finding | Location | Resolution | Commit | Regression test | Phase 2 result |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| TODO `Q1-01` | TODO | TODO | TODO `file:line` | TODO | TODO `<commit>` | TODO `test_Name` | TODO resolved / still reported |

### Notes per finding

#### TODO `Q1-01` — title

- **What QCAI reported:** TODO
- **Our analysis:** TODO
- **What we did:** TODO
- **How to check it:** TODO `forge test --match-test test_Name -vvv`

## 4. Phase 2 summary

- Findings resolved between phases: TODO
- Findings still reported in Phase 2 and why: TODO
- New findings in Phase 2: TODO

## 5. How to reproduce the checks

```bash
make test-contracts     # 45 Foundry tests, including the regression tests listed above
```

## 6. Other audits (not QCAI)

Two internal audits were run with AI agents during development. They are separate from the QCAI audit and do not replace it. Both are written in Spanish.

| Audit | Report | Result |
| :--- | :--- | :--- |
| Round 1 — red-team of contract v1 | [`informe-revision-key-release-gateway.md`](./informe-revision-key-release-gateway.md) | 11 of 11 attacks succeeded against v1; 13 of 13 checks pass after the redesign to v2 |
| Round 2 — full repository, 52 agents (2026-11-26) | [`AUDITORIA-SEGURIDAD.md`](./AUDITORIA-SEGURIDAD.md) | 10 confirmed findings (1 high, 5 medium, 4 low): 9 of 10 remediated in PR #14 + pagination (45 Foundry tests, 7 Gateway suites; contract v3 deployed at `0x0bB566dFE3225697dB2258c018D2963F6F224e70`) |
