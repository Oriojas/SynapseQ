# QCAI Audit — Two Phases

> **Status: COMPLETE (Phase 1 & Phase 2, 2026-11-30).** Both QCAI runs used the same `Ethereum (EVM/Solidity)` setting over `SynapseVaultRegistry.sol` (deployed v3 at `0x0bB566dFE3225697dB2258c018D2963F6F224e70`). All 5 findings are mapped below as documented false positives / informational with **47 passing Foundry tests** (including 2 dedicated QCAI regression tests added in commit `3cc11a6`).

This document maps every finding of the QCAI Phase 1 audit to what the team did about it, as the Post-Quantum dApp category requires. The Phase 2 report is the second QCAI run after those findings were handled. Zero findings is not required; an explanation for each one is.

## 1. Scope

| Field | Value |
| :--- | :--- |
| Contract audited | [`contracts/src/SynapseVaultRegistry.sol`](../contracts/src/SynapseVaultRegistry.sol) |
| Compiler | Solidity 0.8.24, EVM `paris` ([`contracts/foundry.toml`](../contracts/foundry.toml)) |
| QCAI audit setting | `Ethereum (EVM/Solidity)` |
| Deployed address (Diana Testnet, Chain ID 9800) | `0x0bB566dFE3225697dB2258c018D2963F6F224e70` (v3, audit remediation) · `0x0f6c2bbbb4137e7809669C05b075616556A2c2d6` (v2) |
| Out of scope | `contracts/src/dev/MockQorePqc.sol` (local Anvil mock, never deployed to Diana) |

### PQC Design & Precompile Coverage (why QCAI shows `Quantum Readiness: not scored for this setting`)

Per the official QoreChain FAQ, the `Ethereum (EVM/Solidity)` QCAI profile currently reports `Quantum Readiness: not scored for this setting` because quantum readiness scoring is only active on the CosmWasm preset. Below is the exact post-quantum design inside [`contracts/src/SynapseVaultRegistry.sol`](../contracts/src/SynapseVaultRegistry.sol):

- **Where `pqcKeyStatus` (`0x0000000000000000000000000000000000000a02`) is called:** Inside `_registeredMlDsaKey(address account)` ([`SynapseVaultRegistry.sol:654-669`](../contracts/src/SynapseVaultRegistry.sol#L654-L669)), called during `registerBionicPart` and `logFirmwareUpdate`. It queries QoreChain's native PQC registry via `staticcall` to confirm that `msg.sender` has a registered key, that `algorithmId == ML_DSA_87_ALGORITHM_ID` (`1`) with `pubkey.length == 2592` bytes, and (when `requirePossessionProof == true`, enabled in production) that `possessionProven == true`.
- **Where `pqcVerify` (`0x0000000000000000000000000000000000000a01`) is called:** Inside `_requireFirmwareAttestation(...)` ([`SynapseVaultRegistry.sol:631-652`](../contracts/src/SynapseVaultRegistry.sol#L631-L652)). It verifies a full 4,627-byte NIST FIPS 204 **ML-DSA-87** signature over `firmwareAttestationMessage(partId, version, firmwareHash, calibrationHash)` bound to `block.chainid`, `address(this)`, `partId`, and monotonic `version` (preventing cross-chain, cross-contract, or cross-version replay).
- **Fail-closed guarantee:** Both precompile calls use low-level `staticcall` and revert with `PqcUnavailable` if `!ok` or the return payload is shorter than expected — there is no fallback path that skips signature verification.
- **Test & Diana verification:** Covered by **12 dedicated PQC Foundry tests** in `make test-contracts` and verified live on QoreChain Diana Testnet (`Chain ID 9800`) in transaction [`0x427672fad7e92681e4debf88386946d598d1c96dc0c8a47f3d520bf7e0a1097f`](https://evm-testnet.qore.host) (`571,648` gas).

## 2. Reports

| Phase | Date | Commit audited | Report (PDF) | QCAI score |
| :--- | :--- | :--- | :--- | :--- |
| Phase 1 | `2026-11-30 (19:58:22)` | `518606c` | [`audit/2026-11-30-qcai-phase-1.pdf`](./audit/2026-11-30-qcai-phase-1.pdf) | `82/100` (`Risk Level: MEDIUM`, 5 findings: 1 High, 2 Medium, 1 Low, 1 Info) |
| Phase 2 | `2026-11-30 (20:45:30)` | `3cc11a6` | [`audit/2026-11-30-qcai-phase-2.pdf`](./audit/2026-11-30-qcai-phase-2.pdf) | `82/100` (`Risk Level: MEDIUM`, 5 findings: same 4 documented false positives + 1 info, `0` new findings) |

## 3. Phase 1 findings and what was done

Resolution is one of: **Fixed**, **Regression test added**, **False positive** (with the reason), or **Accepted** (with the reason).

| ID | Severity | Finding | Location | Resolution | Commit | Regression test | Phase 2 result |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `Q1-01` | HIGH | Missing Access Control on Emergency Revoke Function | Reported `:474`; `emergencyRevokeAll()` at [`SynapseVaultRegistry.sol:415-420`](../contracts/src/SynapseVaultRegistry.sol#L415-L420) | **False positive + Regression test added** | `3cc11a6` | `test_EmergencyRevokeAllIsIsolatedPerPatient` (+ `test_EmergencyKillSwitchRevokesAllActivePasses`) | Still reported at `:458` (false positive — bytecode preserved for Diana v3 parity; regression test passes) |
| `Q1-02` | MEDIUM | Potential Overflow in Access Extension | Reported `:230`; `extendAccess()` at [`SynapseVaultRegistry.sol:378-395`](../contracts/src/SynapseVaultRegistry.sol#L378-L395) | **False positive + Regression test added** | `3cc11a6` | `test_ExtendAccessRejectsOverflowAndExceedingMaxDuration` | Still reported at `:310` (false positive — Solidity `0.8.24` checked math; regression test passes) |
| `Q1-03` | MEDIUM | Front-Running Vulnerability in Part Registration | Reported `:520`; `registerBionicPart()` at [`SynapseVaultRegistry.sol:506-554`](../contracts/src/SynapseVaultRegistry.sol#L506-L554) | **False positive + Regression test verified** | `5a88946` | `test_PartIdCannotBeSquatted`, `test_RegisteredPartStaysPendingUntilAccepted`, `test_OnlyBearerCanAcceptOrReject` | Still reported at `:515` (false positive — `msg.sender` namespaced + `ML-DSA-87` + `acceptPart`; tests pass) |
| `Q1-04` | LOW | Unbounded Loop in Page Function | Reported `:302`; `_page()` at [`:481-495`](../contracts/src/SynapseVaultRegistry.sol#L481-L495) & `getFirmwareHistoryPage()` at [`:758-774`](../contracts/src/SynapseVaultRegistry.sol#L758-L774) | **False positive + Regression test verified** | `5a88946` | `test_PageSizeIsCapped`, `test_GrantPagination`, `test_FirmwareHistoryPagination` | Still reported at `:373` (false positive — capped by `MAX_PAGE_SIZE = 100`; tests pass) |
| `Q1-05` | INFO | No ERC Compliance Required | [`SynapseVaultRegistry.sol`](../contracts/src/SynapseVaultRegistry.sol) | **Accepted (informational)** | — | N/A | Still reported (informational — accepted as-is) |

### Notes per finding

#### `Q1-01` — Missing Access Control on Emergency Revoke Function (`HIGH`)

- **What QCAI reported:** `Missing Access Control on Emergency Revoke Function` (at `SynapseVaultRegistry.sol:474`), recommending *"Add access control to ensure only the patient themselves can trigger the emergency revoke."*
- **Our analysis:** **False positive.** `emergencyRevokeAll()` ([`SynapseVaultRegistry.sol:415-420`](../contracts/src/SynapseVaultRegistry.sol#L415-L420)) accepts **no `patient` parameter**; it exclusively increments `patientEpoch[msg.sender]`. Therefore, any caller can only invalidate passes that `msg.sender` personally granted, and cannot affect any other patient's `patientEpoch` or active grants. Because the function has no `modifier` in its signature, the static analyzer flagged it as missing access control.
- **What we did:** Preserved the already-deployed Diana Testnet contract bytecode untouched and added an explicit Foundry isolation regression test (`test_EmergencyRevokeAllIsIsolatedPerPatient`) proving that neither an attacker nor an authorized specialist can bump a patient's epoch or revoke the patient's grants.
- **How to check it:** `forge test --match-test "test_EmergencyRevokeAllIsIsolatedPerPatient|test_EmergencyKillSwitchRevokesAllActivePasses" -vvv`

#### `Q1-02` — Potential Overflow in Access Extension (`MEDIUM`)

- **What QCAI reported:** `Potential Overflow in Access Extension` (at `SynapseVaultRegistry.sol:230`), recommending *"Use SafeMath or similar library to prevent integer overflow during arithmetic operations."*
- **Our analysis:** **False positive.** The contract compiles under `pragma solidity ^0.8.24`, which enforces checked arithmetic natively on every addition (obsoleting `SafeMath`). Furthermore, `extendAccess()` ([`SynapseVaultRegistry.sol:378-395`](../contracts/src/SynapseVaultRegistry.sol#L378-L395)) enforces `extraSeconds == 0 || extraSeconds > MAX_ACCESS_DURATION` (`365 days`) before computing `uint256(grant.validUntil) + extraSeconds`, and verifies `newExpiry256 <= block.timestamp + MAX_ACCESS_DURATION` before safely casting to `uint64`.
- **What we did:** Added an explicit Foundry regression test (`test_ExtendAccessRejectsOverflowAndExceedingMaxDuration`) proving that `type(uint256).max`, `MAX_ACCESS_DURATION + 1`, and cumulative extensions exceeding `MAX_ACCESS_DURATION` all revert with `InvalidDuration()` while leaving `validUntil` unchanged.
- **How to check it:** `forge test --match-test test_ExtendAccessRejectsOverflowAndExceedingMaxDuration -vvv`

#### `Q1-03` — Front-Running Vulnerability in Part Registration (`MEDIUM`)

- **What QCAI reported:** `Front-Running Vulnerability in Part Registration` (at `SynapseVaultRegistry.sol:520`), recommending *"Implement additional uniqueness checks or use more robust identifiers to prevent collisions."*
- **Our analysis:** **False positive.** In `registerBionicPart()` ([`SynapseVaultRegistry.sol:506-554`](../contracts/src/SynapseVaultRegistry.sol#L506-L554)), `partId` is computed as `keccak256(abi.encode(msg.sender, serialNumber))`, so each OEM's namespace is cryptographically isolated by `msg.sender` — an attacker front-running with the same `serialNumber` computes a completely different `partId` and cannot squat the OEM's ID. Additionally, `_requireFirmwareAttestation` enforces an ML-DSA-87 signature verified on-chain via `pqcVerify` over `block.chainid`, `address(this)`, and `partId`, and two-step bearer consent (`acceptPart` / `rejectPart`) ensures a malicious account cannot force an unaccepted implant into a bearer's active inventory.
- **What we did:** Verified against our existing regression tests covering namespace isolation and bearer consent.
- **How to check it:** `forge test --match-test "test_PartIdCannotBeSquatted|test_RegisteredPartStaysPendingUntilAccepted|test_OnlyBearerCanAcceptOrReject" -vvv`

#### `Q1-04` — Unbounded Loop in Page Function (`LOW`)

- **What QCAI reported:** `Unbounded Loop in Page Function` (at `SynapseVaultRegistry.sol:302`), recommending *"Consider implementing pagination limits or using a more efficient data structure for large datasets."*
- **Our analysis:** **False positive.** Both paginated helpers — `_page()` ([`SynapseVaultRegistry.sol:481-495`](../contracts/src/SynapseVaultRegistry.sol#L481-L495)) and `getFirmwareHistoryPage()` ([`SynapseVaultRegistry.sol:758-774`](../contracts/src/SynapseVaultRegistry.sol#L758-L774)) — explicitly cap iterations at `MAX_PAGE_SIZE = 100` (`if (n > MAX_PAGE_SIZE) n = MAX_PAGE_SIZE;`). Unbounded loops cannot occur regardless of how large `limit` or the underlying array is.
- **What we did:** Verified against existing pagination cap regression tests.
- **How to check it:** `forge test --match-test "test_PageSizeIsCapped|test_GrantPagination|test_FirmwareHistoryPagination" -vvv`

#### `Q1-05` — No ERC Compliance Required (`INFO`)

- **What QCAI reported:** `No ERC Compliance Required`, recommending *"Continue as-is since this is a specialized registry contract with no need for standard ERC interfaces."*
- **Our analysis:** **Accepted (informational).** `SynapseVaultRegistry` is a specialized medical/HBOM cryptographic commitment registry and does not represent fungible or transferable tokens.

## 4. Phase 2 summary

- **Findings resolved between phases:** All 4 actionable Phase 1 findings (`Q1-01`–`Q1-04`) were verified as false positives and backed by automated Foundry regression tests (adding `test_EmergencyRevokeAllIsIsolatedPerPatient` and `test_ExtendAccessRejectsOverflowAndExceedingMaxDuration` in commit `3cc11a6`, bringing the Foundry suite to 47 tests). The deployed Diana v3 contract bytecode (`0x0bB566dFE3225697dB2258c018D2963F6F224e70`) was kept unchanged.
- **Findings still reported in Phase 2 and why:** The same 4 static-analyzer false positives (`Missing Access Control on Critical Functions` at `:458`, `Potential Overflow in Duration Calculation` at `:310`, `Front-Running Vulnerability in Part Registration` at `:515`, `Unbounded Loop in Page Function` at `:373`) plus `No ERC Compliance Required` (`INFO`), because the contract bytecode was preserved for Diana v3 parity and each safety invariant is already enforced in Solidity `0.8.24` and proven by Foundry regression tests.
- **New findings in Phase 2:** `0` (none).

## 5. How to reproduce the checks

```bash
make test-contracts     # 47 Foundry tests, including the QCAI regression tests listed above
```

## 6. Other audits (not QCAI)

Two internal audits were run with AI agents during development. They are separate from the QCAI audit and do not replace it. Both are written in Spanish.

| Audit | Report | Result |
| :--- | :--- | :--- |
| Round 1 — red-team of contract v1 | [`informe-revision-key-release-gateway.md`](./informe-revision-key-release-gateway.md) | 11 of 11 attacks succeeded against v1; 13 of 13 checks pass after the redesign to v2 |
| Round 2 — full repository, 52 agents (2026-11-26) | [`AUDITORIA-SEGURIDAD.md`](./AUDITORIA-SEGURIDAD.md) | 10 confirmed findings (1 high, 5 medium, 4 low): 9 of 10 remediated in PR #14 + pagination (47 Foundry tests, 7 Gateway suites; contract v3 deployed at `0x0bB566dFE3225697dB2258c018D2963F6F224e70`) |
