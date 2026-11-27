// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/**
 * @title SynapseVaultRegistry
 * @notice Post-Quantum Ephemeral Health Vault & Cyber-Human HBOM Registry.
 * @dev Built for the QoreChain "Build Before Q-Day" Hackathon (Diana Testnet, Chain ID 9800).
 *
 *      Security model (v2):
 *      - The contract is the on-chain *policy & audit* layer. It NEVER receives the ML-KEM-1024
 *        envelope or the storage CID: EVM storage and calldata are public, so anything sent here
 *        is readable forever (`private` does not hide storage, and `msg.sender` in a `view` call
 *        is spoofable). Only 32-byte commitments are stored.
 *      - Envelopes are held by the off-chain Key-Release Gateway, which releases them only to a
 *        wallet that proves key possession (signature) while `isAccessValid(recordId)` is true.
 *      - Revocation stops *future* releases. It cannot recall a key that was already delivered.
 *      - HBOM firmware attestations are ML-DSA-87 signatures verified ON-CHAIN through QoreChain's
 *        PQC precompiles (pqcKeyStatus 0x…0a02 + pqcVerify 0x…0a01). They are active on Diana
 *        testnet only; anywhere else the call fails closed (PqcUnavailable), never open.
 */

/// @notice QoreChain PQC Verify precompile (0x0000000000000000000000000000000000000a01).
interface IQorePqcVerify {
    function pqcVerify(bytes calldata pubkey, bytes calldata signature, bytes calldata message)
        external
        view
        returns (bool valid);
}

/// @notice QoreChain PQC Key Status precompile (0x0000000000000000000000000000000000000a02).
interface IQorePqcKeyStatus {
    function pqcKeyStatus(address account)
        external
        view
        returns (bool registered, uint8 algorithmId, bytes memory pubkey, bool possessionProven);
}

contract SynapseVaultRegistry {
    // =========================================================================
    // Custom Errors
    // =========================================================================

    error ZeroAddress();
    error InvalidDuration();
    error InvalidHash();
    error RecordAlreadyExists();
    error RecordNotFound();
    error Unauthorized();
    error AccessAlreadyRevoked();
    error AccessExpired();
    error PartAlreadyRegistered();
    error PartNotFound();
    error PartDecommissioned();
    error InvalidKemPublicKey();
    error EmptySignature();
    error PqcUnavailable();
    error PqcKeyNotRegistered(address account);
    error PqcPossessionNotProven(address account);
    error PqcUnsupportedAlgorithm(uint8 algorithmId);
    error PqcSignatureInvalid();
    error InvalidSignatureLength(uint256 length);
    error PartNotAccepted();
    error PartAlreadyAccepted();

    // =========================================================================
    // Enums & Structs
    // =========================================================================

    enum RecordDomain {
        CLINICAL,
        BIONIC_TELEMETRY
    }

    enum AnatomicalZone {
        NEURAL,
        OCULAR,
        CARDIOVASCULAR,
        LOCOMOTOR,
        ORGAN,
        SUBDERMAL
    }

    enum PartStatus {
        ACTIVE,
        MAINTENANCE,
        DECOMMISSIONED
    }

    struct AccessGrant {
        // Slot 0 (30/32 bytes)
        address patient; // 20B - Data owner / cyber-human bearer
        uint64 createdAt; // 8B
        RecordDomain domain; // 1B
        bool revoked; // 1B - Manual revocation flag
        // Slot 1 (32/32 bytes)
        address specialist; // 20B - Authorized doctor or bio-engineer
        uint64 validUntil; // 8B
        uint32 epoch; // 4B - Patient kill-switch epoch at grant time
        // Slot 2..4
        bytes32 contentHash; // SHAKE-256 of the *ciphertext* (integrity, no plaintext oracle)
        bytes32 envelopeHash; // keccak256 of the ML-KEM-1024 envelope held by the gateway
        bytes32 linkedPartId; // bytes32(0) for pure clinical records, or HBOM partId
    }

    struct GrantMetadata {
        bytes32 contentHash;
        bytes32 envelopeHash;
        bytes32 linkedPartId;
        address patient;
        address specialist;
        RecordDomain domain;
        uint64 createdAt;
        uint64 validUntil;
        bool revoked;
        bool isActive;
    }

    struct BionicPart {
        // Slot 0 (32/32 bytes)
        address bearer; // 20B - Cyber-human owner wallet
        uint64 implantedAt; // 8B
        uint32 firmwareVersion; // 4B - Monotonic firmware counter
        // Slot 1 (30/32 bytes)
        address manufacturer; // 20B - OEM that registered the part (msg.sender)
        uint64 lastUpdatedAt; // 8B
        AnatomicalZone zone; // 1B
        PartStatus status; // 1B
        // Slot 2..
        bytes32 firmwareHash; // Active firmware SHAKE-256 hash
        bytes32 calibrationHash; // Calibration parameters hash
        bytes32 pqcSignatureHash; // keccak256 of the ML-DSA-87 attestation (full bytes in event)
        string modelName;
        string serialNumber;
    }

    struct FirmwareRecord {
        // Slot 0 (32/32 bytes)
        address updatedBy; // 20B
        uint64 timestamp; // 8B
        uint32 version; // 4B
        // Slot 1..3
        bytes32 firmwareHash;
        bytes32 calibrationHash;
        bytes32 pqcSignatureHash;
    }

    // =========================================================================
    // Constants
    // =========================================================================

    /// @notice Maximum validity window for a single ephemeral access pass.
    uint256 public constant MAX_ACCESS_DURATION = 365 days;

    /// @notice NIST FIPS 203 ML-KEM-1024 public key size in bytes.
    uint256 public constant ML_KEM_1024_PUBLIC_KEY_BYTES = 1568;

    /// @notice QoreChain PQC precompiles (active on Diana testnet, chain ID 9800).
    address public constant PQC_VERIFY_PRECOMPILE = address(0x0a01);
    address public constant PQC_KEY_STATUS_PRECOMPILE = address(0x0a02);

    /// @notice ML-DSA-87 (FIPS 204) sizes and the algorithm id reported by pqcKeyStatus.
    uint256 public constant ML_DSA_87_PUBLIC_KEY_BYTES = 2592;
    uint256 public constant ML_DSA_87_SIGNATURE_BYTES = 4627;
    uint8 public constant ML_DSA_87_ALGORITHM_ID = 1;

    /// @notice Domain tag of the message a manufacturer signs for each firmware version.
    string public constant FIRMWARE_ATTESTATION_DOMAIN = "SynapseQ:firmware-attestation:v1";

    /// @notice Upper bound of every paginated view (keeps eth_call gas bounded, audit hardening).
    uint256 public constant MAX_PAGE_SIZE = 100;

    /// @notice When true, the manufacturer's registered ML-DSA key must have proven possession
    ///         (recommended by QoreChain: "registered" alone does not prove control of the key).
    bool public immutable requirePossessionProof;

    // =========================================================================
    // Storage
    // =========================================================================

    mapping(bytes32 => AccessGrant) private _grants;
    mapping(address => bytes32[]) private _specialistGrants;
    mapping(address => bytes32[]) private _patientGrants;

    /// @dev Kill-switch epoch per patient. Bumping it invalidates every earlier grant in O(1).
    mapping(address => uint32) public patientEpoch;

    mapping(bytes32 => BionicPart) private _bionicParts;
    mapping(address => bytes32[]) private _bearerParts;
    mapping(bytes32 => FirmwareRecord[]) private _firmwareHistory;

    /// @dev On-chain ML-KEM-1024 public key directory.
    mapping(address => bytes) private _kemPublicKeys;

    /// @notice Audit M-3: version of each account's ML-KEM key. Every registerKemPublicKey bumps it,
    ///         so clients derive key `version` from a SIWE message and can re-derive older versions.
    mapping(address => uint32) public kemKeyVersion;

    /// @dev Audit L-1: a registered part stays PENDING until its bearer accepts it. Pending parts are
    ///      not in the bearer's inventory, cannot be linked to passes and cannot be mutated.
    mapping(bytes32 => bool) private _partAccepted;
    mapping(address => bytes32[]) private _pendingParts;
    /// @dev index + 1 of a part inside _pendingParts[bearer] (0 = not pending), for O(1) removal.
    mapping(bytes32 => uint256) private _pendingIndex;

    // =========================================================================
    // Events
    // =========================================================================

    event AccessGranted(
        bytes32 indexed recordId,
        address indexed patient,
        address indexed specialist,
        bytes32 linkedPartId,
        RecordDomain domain,
        uint64 validUntil,
        bytes32 contentHash,
        bytes32 envelopeHash
    );

    event AccessExtended(bytes32 indexed recordId, address indexed patient, uint64 newValidUntil);

    event AccessRevoked(bytes32 indexed recordId, address indexed patient, uint64 revokedAt);

    event EmergencyKillSwitchActivated(address indexed patient, uint32 newEpoch, uint64 timestamp);

    event BionicPartRegistered(
        bytes32 indexed partId,
        address indexed bearer,
        address indexed manufacturer,
        AnatomicalZone zone,
        string modelName,
        bytes32 firmwareHash
    );

    /// @notice Carries the full ML-DSA-87 signature in cheap log storage for off-chain verification.
    event FirmwareAttestation(
        bytes32 indexed partId, uint32 indexed version, bytes32 signatureHash, bytes pqcSignature
    );

    event FirmwareUpdated(
        bytes32 indexed partId,
        uint32 indexed version,
        bytes32 firmwareHash,
        address indexed updatedBy,
        uint64 timestamp
    );

    event PartStatusChanged(
        bytes32 indexed partId, PartStatus oldStatus, PartStatus newStatus, uint64 timestamp
    );

    event KemPublicKeyRegistered(
        address indexed account, uint32 indexed version, uint256 keyLength, uint64 timestamp
    );

    event PartAccepted(bytes32 indexed partId, address indexed bearer);

    event PartRejected(
        bytes32 indexed partId, address indexed bearer, address indexed manufacturer
    );

    // =========================================================================
    // Modifiers
    // =========================================================================

    modifier onlyPatient(bytes32 recordId) {
        address patient = _grants[recordId].patient;
        if (patient == address(0)) revert RecordNotFound();
        if (patient != msg.sender) revert Unauthorized();
        _;
    }

    modifier onlyPartBearer(bytes32 partId) {
        address bearer = _bionicParts[partId].bearer;
        if (bearer == address(0)) revert PartNotFound();
        if (bearer != msg.sender) revert Unauthorized();
        _;
    }

    constructor(bool requirePossessionProof_) {
        requirePossessionProof = requirePossessionProof_;
    }

    // =========================================================================
    // Identifier helpers (clients can precompute these offline)
    // =========================================================================

    /// @notice recordId is namespaced by the patient, so nobody can front-run or squat it.
    function computeRecordId(address patient, bytes32 salt) public pure returns (bytes32) {
        return keccak256(abi.encode(patient, salt));
    }

    /// @notice partId is namespaced by the manufacturer that registers it.
    function computePartId(address manufacturer, string memory serialNumber)
        public
        pure
        returns (bytes32)
    {
        return keccak256(abi.encode(manufacturer, serialNumber));
    }

    // =========================================================================
    // Module 1: Ephemeral Post-Quantum Access (Clinical & Bionic Telemetry)
    // =========================================================================

    /**
     * @notice Grants a time-limited ephemeral access pass to a doctor or bio-engineer.
     * @param salt Client-chosen salt; recordId = computeRecordId(msg.sender, salt).
     * @param contentHash SHAKE-256 hash of the encrypted payload (ciphertext).
     * @param envelopeHash keccak256 of the ML-KEM-1024 envelope stored in the Key-Release Gateway.
     * @param linkedPartId Optional HBOM partId (bytes32(0) for clinical records).
     * @param specialist Wallet address of the authorized doctor or bio-engineer.
     * @param domain CLINICAL or BIONIC_TELEMETRY.
     * @param durationInSeconds Validity window in seconds.
     */
    function grantTimedAccess(
        bytes32 salt,
        bytes32 contentHash,
        bytes32 envelopeHash,
        bytes32 linkedPartId,
        address specialist,
        RecordDomain domain,
        uint256 durationInSeconds
    ) external returns (bytes32 recordId) {
        if (specialist == address(0)) revert ZeroAddress();
        if (durationInSeconds == 0 || durationInSeconds > MAX_ACCESS_DURATION) {
            revert InvalidDuration();
        }
        if (contentHash == bytes32(0) || envelopeHash == bytes32(0)) revert InvalidHash();

        recordId = computeRecordId(msg.sender, salt);
        if (_grants[recordId].patient != address(0)) revert RecordAlreadyExists();

        if (linkedPartId != bytes32(0)) {
            BionicPart storage part = _bionicParts[linkedPartId];
            if (part.bearer == address(0)) revert PartNotFound();
            if (part.bearer != msg.sender) revert Unauthorized();
            if (!_partAccepted[linkedPartId]) revert PartNotAccepted();
        }

        // casting to 'uint64' is safe: block.timestamp fits in uint64 and duration <= 365 days
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 expiry = uint64(block.timestamp + durationInSeconds);

        _grants[recordId] = AccessGrant({
            patient: msg.sender,
            createdAt: nowTs,
            domain: domain,
            revoked: false,
            specialist: specialist,
            validUntil: expiry,
            epoch: patientEpoch[msg.sender],
            contentHash: contentHash,
            envelopeHash: envelopeHash,
            linkedPartId: linkedPartId
        });

        _specialistGrants[specialist].push(recordId);
        _patientGrants[msg.sender].push(recordId);

        emit AccessGranted(
            recordId,
            msg.sender,
            specialist,
            linkedPartId,
            domain,
            expiry,
            contentHash,
            envelopeHash
        );
    }

    /**
     * @notice Extends an *active* pass. Expired, revoked or kill-switched passes cannot be revived.
     */
    function extendAccess(bytes32 recordId, uint256 extraSeconds) external onlyPatient(recordId) {
        if (extraSeconds == 0 || extraSeconds > MAX_ACCESS_DURATION) revert InvalidDuration();
        AccessGrant storage grant = _grants[recordId];
        if (grant.revoked || grant.epoch != patientEpoch[grant.patient]) {
            revert AccessAlreadyRevoked();
        }
        if (block.timestamp > grant.validUntil) revert AccessExpired();

        uint256 newExpiry256 = uint256(grant.validUntil) + extraSeconds;
        if (newExpiry256 > block.timestamp + MAX_ACCESS_DURATION) revert InvalidDuration();

        // casting to 'uint64' is safe because newExpiry256 <= block.timestamp + 365 days
        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 newExpiry = uint64(newExpiry256);
        grant.validUntil = newExpiry;

        emit AccessExtended(recordId, msg.sender, newExpiry);
    }

    /**
     * @notice Immediately revokes a single ephemeral pass before expiration.
     */
    function revokeAccess(bytes32 recordId) external onlyPatient(recordId) {
        AccessGrant storage grant = _grants[recordId];
        if (grant.revoked || grant.epoch != patientEpoch[grant.patient]) {
            revert AccessAlreadyRevoked();
        }

        grant.revoked = true;
        // forge-lint: disable-next-line(unsafe-typecast)
        emit AccessRevoked(recordId, msg.sender, uint64(block.timestamp));
    }

    /**
     * @notice Emergency Kill-Switch: invalidates every pass issued by the caller in O(1) gas,
     *         no matter how many passes exist (bumps the patient's epoch).
     */
    function emergencyRevokeAll() external returns (uint32 newEpoch) {
        newEpoch = patientEpoch[msg.sender] + 1;
        patientEpoch[msg.sender] = newEpoch;
        // forge-lint: disable-next-line(unsafe-typecast)
        emit EmergencyKillSwitchActivated(msg.sender, newEpoch, uint64(block.timestamp));
    }

    function _isActive(AccessGrant storage grant) private view returns (bool) {
        return grant.patient != address(0) && !grant.revoked
            && grant.epoch == patientEpoch[grant.patient] && block.timestamp <= grant.validUntil;
    }

    /**
     * @notice Returns whether an ephemeral pass is currently valid (queried by the gateway).
     */
    function isAccessValid(bytes32 recordId) external view returns (bool) {
        return _isActive(_grants[recordId]);
    }

    /**
     * @notice Public policy metadata. Contains only commitments, never the envelope or CID.
     */
    function getGrantMetadata(bytes32 recordId) external view returns (GrantMetadata memory) {
        AccessGrant storage grant = _grants[recordId];
        if (grant.patient == address(0)) revert RecordNotFound();

        return GrantMetadata({
            contentHash: grant.contentHash,
            envelopeHash: grant.envelopeHash,
            linkedPartId: grant.linkedPartId,
            patient: grant.patient,
            specialist: grant.specialist,
            domain: grant.domain,
            createdAt: grant.createdAt,
            validUntil: grant.validUntil,
            revoked: grant.revoked || grant.epoch != patientEpoch[grant.patient],
            isActive: _isActive(grant)
        });
    }

    function getGrantsBySpecialist(address specialist) external view returns (bytes32[] memory) {
        return _specialistGrants[specialist];
    }

    function getGrantsByPatient(address patient) external view returns (bytes32[] memory) {
        return _patientGrants[patient];
    }

    /// @notice Paginated inbox of a specialist (oldest first). Prefer it over the unbounded getter:
    ///         anyone can address grants to a specialist, so the full list can grow without limit.
    function getGrantsBySpecialistPage(address specialist, uint256 offset, uint256 limit)
        external
        view
        returns (bytes32[] memory page, uint256 total)
    {
        return _page(_specialistGrants[specialist], offset, limit);
    }

    function getGrantsByPatientPage(address patient, uint256 offset, uint256 limit)
        external
        view
        returns (bytes32[] memory page, uint256 total)
    {
        return _page(_patientGrants[patient], offset, limit);
    }

    function _page(bytes32[] storage list, uint256 offset, uint256 limit)
        private
        view
        returns (bytes32[] memory page, uint256 total)
    {
        total = list.length;
        if (offset >= total || limit == 0) return (new bytes32[](0), total);
        uint256 n = total - offset;
        if (n > limit) n = limit;
        if (n > MAX_PAGE_SIZE) n = MAX_PAGE_SIZE;
        page = new bytes32[](n);
        for (uint256 i = 0; i < n; i++) {
            page[i] = list[offset + i];
        }
    }

    // =========================================================================
    // Module 2: Cyber-Human HBOM & Firmware Traceability
    // =========================================================================

    /**
     * @notice Registers a bionic implant. Called by the manufacturer (OEM / implant clinic),
     *         which becomes `manufacturer`; partId is namespaced by it, preventing squatting.
     * @return partId keccak256(abi.encode(msg.sender, serialNumber)).
     */
    function registerBionicPart(
        address bearer,
        AnatomicalZone zone,
        string calldata modelName,
        string calldata serialNumber,
        bytes32 firmwareHash,
        bytes32 calibrationHash,
        bytes calldata pqcSignature
    ) external returns (bytes32 partId) {
        if (bearer == address(0)) revert ZeroAddress();
        if (firmwareHash == bytes32(0)) revert InvalidHash();
        partId = computePartId(msg.sender, serialNumber);
        if (_bionicParts[partId].bearer != address(0)) revert PartAlreadyRegistered();
        _requireFirmwareAttestation(partId, 1, firmwareHash, calibrationHash, pqcSignature);

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);
        bytes32 sigHash = keccak256(pqcSignature);

        // Field-by-field writes avoid "stack too deep" under via_ir with a 13-field struct literal
        BionicPart storage part = _bionicParts[partId];
        part.bearer = bearer;
        part.implantedAt = nowTs;
        part.firmwareVersion = 1;
        part.manufacturer = msg.sender;
        part.lastUpdatedAt = nowTs;
        part.zone = zone;
        part.status = PartStatus.ACTIVE;
        part.firmwareHash = firmwareHash;
        part.calibrationHash = calibrationHash;
        part.pqcSignatureHash = sigHash;
        part.modelName = modelName;
        part.serialNumber = serialNumber;

        _addPendingPart(bearer, partId);
        _firmwareHistory[partId].push(
            FirmwareRecord({
                updatedBy: msg.sender,
                timestamp: nowTs,
                version: 1,
                firmwareHash: firmwareHash,
                calibrationHash: calibrationHash,
                pqcSignatureHash: sigHash
            })
        );

        emit BionicPartRegistered(partId, bearer, msg.sender, zone, modelName, firmwareHash);
        emit FirmwareAttestation(partId, 1, sigHash, pqcSignature);
    }

    /**
     * @notice Logs an ML-DSA-87 signed firmware/calibration update. Only the manufacturer can push
     *         firmware; the bearer cannot inject unsigned firmware into the history.
     */
    function logFirmwareUpdate(
        bytes32 partId,
        bytes32 newFirmwareHash,
        bytes32 newCalibrationHash,
        bytes calldata pqcSignature
    ) external {
        BionicPart storage part = _bionicParts[partId];
        if (part.bearer == address(0)) revert PartNotFound();
        if (msg.sender != part.manufacturer) revert Unauthorized();
        if (!_partAccepted[partId]) revert PartNotAccepted();
        if (part.status == PartStatus.DECOMMISSIONED) revert PartDecommissioned();
        if (newFirmwareHash == bytes32(0)) revert InvalidHash();

        uint32 nextVersion = part.firmwareVersion + 1;
        _requireFirmwareAttestation(
            partId, nextVersion, newFirmwareHash, newCalibrationHash, pqcSignature
        );

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);
        bytes32 sigHash = keccak256(pqcSignature);

        part.firmwareHash = newFirmwareHash;
        part.calibrationHash = newCalibrationHash;
        part.pqcSignatureHash = sigHash;
        part.lastUpdatedAt = nowTs;
        part.firmwareVersion = nextVersion;

        _firmwareHistory[partId].push(
            FirmwareRecord({
                updatedBy: msg.sender,
                timestamp: nowTs,
                version: nextVersion,
                firmwareHash: newFirmwareHash,
                calibrationHash: newCalibrationHash,
                pqcSignatureHash: sigHash
            })
        );

        emit FirmwareUpdated(partId, nextVersion, newFirmwareHash, msg.sender, nowTs);
        emit FirmwareAttestation(partId, nextVersion, sigHash, pqcSignature);
    }

    /**
     * @notice Exact bytes the manufacturer must sign with ML-DSA-87 for a firmware version.
     *         Bound to chain, this contract, the part, the version and both hashes, so a signature
     *         can never be replayed for another part, version, contract or network.
     */
    function firmwareAttestationMessage(
        bytes32 partId,
        uint32 version,
        bytes32 firmwareHash,
        bytes32 calibrationHash
    ) public view returns (bytes memory) {
        return abi.encode(
            FIRMWARE_ATTESTATION_DOMAIN,
            block.chainid,
            address(this),
            partId,
            version,
            firmwareHash,
            calibrationHash
        );
    }

    /**
     * @dev Verifies msg.sender's ML-DSA-87 signature ON-CHAIN:
     *      1) pqcKeyStatus(msg.sender) -> the key registered for this account on QoreChain;
     *      2) pqcVerify(pubkey, signature, firmwareAttestationMessage(...)).
     *      Low-level staticcalls fail closed: an inactive precompile returns empty data -> revert.
     */
    function _requireFirmwareAttestation(
        bytes32 partId,
        uint32 version,
        bytes32 firmwareHash,
        bytes32 calibrationHash,
        bytes calldata signature
    ) internal view {
        if (signature.length == 0) revert EmptySignature();
        if (signature.length != ML_DSA_87_SIGNATURE_BYTES) {
            revert InvalidSignatureLength(signature.length);
        }

        bytes memory pubkey = _registeredMlDsaKey(msg.sender);
        bytes memory message =
            firmwareAttestationMessage(partId, version, firmwareHash, calibrationHash);

        (bool ok, bytes memory ret) = PQC_VERIFY_PRECOMPILE.staticcall(
            abi.encodeCall(IQorePqcVerify.pqcVerify, (pubkey, signature, message))
        );
        if (!ok || ret.length < 32) revert PqcUnavailable();
        if (!abi.decode(ret, (bool))) revert PqcSignatureInvalid();
    }

    function _registeredMlDsaKey(address account) internal view returns (bytes memory pubkey) {
        (bool ok, bytes memory ret) = PQC_KEY_STATUS_PRECOMPILE.staticcall(
            abi.encodeCall(IQorePqcKeyStatus.pqcKeyStatus, (account))
        );
        if (!ok || ret.length < 128) revert PqcUnavailable();
        bool registered;
        uint8 algorithmId;
        bool possessionProven;
        (registered, algorithmId, pubkey, possessionProven) =
            abi.decode(ret, (bool, uint8, bytes, bool));
        if (!registered) revert PqcKeyNotRegistered(account);
        if (algorithmId != ML_DSA_87_ALGORITHM_ID || pubkey.length != ML_DSA_87_PUBLIC_KEY_BYTES) {
            revert PqcUnsupportedAlgorithm(algorithmId);
        }
        if (requirePossessionProof && !possessionProven) revert PqcPossessionNotProven(account);
    }

    /**
     * @notice Updates lifecycle status. DECOMMISSIONED is terminal and cannot be reverted.
     */
    function updatePartStatus(bytes32 partId, PartStatus newStatus)
        external
        onlyPartBearer(partId)
    {
        if (!_partAccepted[partId]) revert PartNotAccepted();
        BionicPart storage part = _bionicParts[partId];
        PartStatus oldStatus = part.status;
        if (oldStatus == PartStatus.DECOMMISSIONED) revert PartDecommissioned();

        // forge-lint: disable-next-line(unsafe-typecast)
        uint64 nowTs = uint64(block.timestamp);
        part.status = newStatus;
        part.lastUpdatedAt = nowTs;

        emit PartStatusChanged(partId, oldStatus, newStatus, nowTs);
    }

    /**
     * @notice Audit L-1: the bearer confirms a part registered in their name. Only then does it
     *         join their inventory and become linkable to passes.
     */
    function acceptPart(bytes32 partId) external onlyPartBearer(partId) {
        if (_partAccepted[partId]) revert PartAlreadyAccepted();
        _removePendingPart(msg.sender, partId);
        _partAccepted[partId] = true;
        _bearerParts[msg.sender].push(partId);
        emit PartAccepted(partId, msg.sender);
    }

    /**
     * @notice Audit L-1: the bearer refuses a part registered in their name. The part and its
     *         history are erased, so a legitimate manufacturer may register it again.
     */
    function rejectPart(bytes32 partId) external onlyPartBearer(partId) {
        if (_partAccepted[partId]) revert PartAlreadyAccepted();
        address manufacturer = _bionicParts[partId].manufacturer;
        _removePendingPart(msg.sender, partId);
        delete _bionicParts[partId];
        delete _firmwareHistory[partId];
        emit PartRejected(partId, msg.sender, manufacturer);
    }

    function isPartAccepted(bytes32 partId) external view returns (bool) {
        return _partAccepted[partId];
    }

    function _addPendingPart(address bearer, bytes32 partId) private {
        _pendingParts[bearer].push(partId);
        _pendingIndex[partId] = _pendingParts[bearer].length;
    }

    /// @dev O(1) swap-and-pop removal from the bearer's pending list.
    function _removePendingPart(address bearer, bytes32 partId) private {
        bytes32[] storage list = _pendingParts[bearer];
        uint256 idx = _pendingIndex[partId];
        uint256 last = list.length;
        if (idx != last) {
            bytes32 moved = list[last - 1];
            list[idx - 1] = moved;
            _pendingIndex[moved] = idx;
        }
        list.pop();
        delete _pendingIndex[partId];
    }

    /// @notice Parts registered in the bearer's name that still await acceptPart / rejectPart.
    function getPendingPartsByBearer(address bearer, uint256 offset, uint256 limit)
        external
        view
        returns (bytes32[] memory page, uint256 total)
    {
        return _page(_pendingParts[bearer], offset, limit);
    }

    /// @notice Accepted parts of a bearer, paginated.
    function getPartsByBearerPage(address bearer, uint256 offset, uint256 limit)
        external
        view
        returns (bytes32[] memory page, uint256 total)
    {
        return _page(_bearerParts[bearer], offset, limit);
    }

    /// @notice Firmware history of a part, paginated (oldest first).
    function getFirmwareHistoryPage(bytes32 partId, uint256 offset, uint256 limit)
        external
        view
        returns (FirmwareRecord[] memory page, uint256 total)
    {
        if (_bionicParts[partId].bearer == address(0)) revert PartNotFound();
        FirmwareRecord[] storage list = _firmwareHistory[partId];
        total = list.length;
        if (offset >= total || limit == 0) return (new FirmwareRecord[](0), total);
        uint256 n = total - offset;
        if (n > limit) n = limit;
        if (n > MAX_PAGE_SIZE) n = MAX_PAGE_SIZE;
        page = new FirmwareRecord[](n);
        for (uint256 i = 0; i < n; i++) {
            page[i] = list[offset + i];
        }
    }

    function getBionicPart(bytes32 partId) external view returns (BionicPart memory) {
        if (_bionicParts[partId].bearer == address(0)) revert PartNotFound();
        return _bionicParts[partId];
    }

    function getPartsByBearer(address bearer) external view returns (bytes32[] memory) {
        return _bearerParts[bearer];
    }

    function getFirmwareHistory(bytes32 partId) external view returns (FirmwareRecord[] memory) {
        if (_bionicParts[partId].bearer == address(0)) revert PartNotFound();
        return _firmwareHistory[partId];
    }

    // =========================================================================
    // Module 3: On-Chain ML-KEM-1024 Public Key Directory
    // =========================================================================

    /**
     * @notice Registers or rotates the caller's ML-KEM-1024 public key (1568 bytes). Each call bumps
     *         kemKeyVersion[msg.sender] (audit M-3), so clients know which key version to derive.
     */
    function registerKemPublicKey(bytes calldata pubKey) external {
        if (pubKey.length != ML_KEM_1024_PUBLIC_KEY_BYTES) revert InvalidKemPublicKey();
        _kemPublicKeys[msg.sender] = pubKey;
        uint32 version = kemKeyVersion[msg.sender] + 1;
        kemKeyVersion[msg.sender] = version;
        // forge-lint: disable-next-line(unsafe-typecast)
        emit KemPublicKeyRegistered(msg.sender, version, pubKey.length, uint64(block.timestamp));
    }

    function getKemPublicKey(address account) external view returns (bytes memory) {
        return _kemPublicKeys[account];
    }

    function hasKemPublicKey(address account) external view returns (bool) {
        return _kemPublicKeys[account].length == ML_KEM_1024_PUBLIC_KEY_BYTES;
    }
}
