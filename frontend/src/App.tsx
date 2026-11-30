import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { bytesToHex, hexToBytes, type Address } from 'viem';
import { ShieldAlert, Cpu, KeyRound, Activity, Radio, Wallet, CheckCircle2, ArrowLeft, ChevronDown, LogOut, RefreshCw } from 'lucide-react';
import {
  computeEnvelopeHash,
  computeShake256,
  deriveKemKeyPairFromSignature,
  encryptAndSealDocument,
  generateDsaKeyPair,
  generateKemKeyPair,
  buildKemDerivationMessage,
  unsealAndDecryptDocument,
} from '@sdk/pqc';
import {
  buildGatewayAuthMessage,
  computeRecordId,
  downloadBlobViaGateway,
  pinEncryptedBlobViaGateway,
  releaseProtectedEnvelope,
  requestGatewayNonce,
  storeProtectedEnvelope,
  type GatewayAuthAction,
} from '@sdk/gatewayClient';
import { fetchEncryptedBlobFromIpfs } from '@sdk/storage';
import { TacticalGpsBackground } from '@/components/layout/TacticalGpsBackground';
import { EvmWindowBadge } from '@/components/layout/EvmWindowBadge';
import { PatientVaultView, type SealGrantRequest } from '@/components/patient/PatientVaultView';
import { CyberHbomView } from '@/components/hbom/CyberHbomView';
import { PendingPartsPanel } from '@/components/hbom/PendingPartsPanel';
import type { OnChainPart } from '@/hooks/useSynapseVault';
import {
  SpecialistPortalView,
  type ChainGrantSyncState,
  type UnsealResult,
} from '@/components/specialist/SpecialistPortalView';
import { getFrontendEnvConfig } from '@/config/env';
import { useI18n } from '@/i18n/context';
import { useSynapseVault, type OnChainGrant } from '@/hooks/useSynapseVault';
import {
  INITIAL_BIONIC_PARTS,
  INITIAL_EPHEMERAL_PASSES,
  INITIAL_FIRMWARE_HISTORY,
  type MockBionicPart,
  type MockEphemeralPass,
  type MockFirmwareHistoryEntry,
  type PartStatusLabel,
} from '@/data/mockData';

type ActiveTab = 'patient-vault' | 'cyber-hbom' | 'specialist-portal';
type BannerTone = 'ok' | 'warn' | 'error';

interface CachedSealedPayload {
  readonly encryptedBlob: Uint8Array;
  readonly envelopeHex: `0x${string}`;
  readonly contentHash: `0x${string}`;
}

const ZERO_BYTES32 =
  '0x0000000000000000000000000000000000000000000000000000000000000000' as const;

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function randomBytes32(): `0x${string}` {
  return bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
}

function shortAddress(addr: string): string {
  return `${addr.slice(0, 6)}…${addr.slice(-4)}`;
}

/** Remaining seconds of an on-chain grant; the contract's isActive is the authority. */
function remainingFromChain(grant: OnChainGrant): number {
  if (!grant.isActive) return 0;
  const left = Number(grant.validUntil) - Math.floor(Date.now() / 1000);
  return Math.max(1, left);
}

/**
 * Builds a pass from on-chain metadata only. Anything the chain does not store (title, CID,
 * storage provider, telemetry) is an explicit placeholder, never invented data.
 */
function passFromChainGrant(
  grant: OnChainGrant,
  parts: readonly MockBionicPart[],
  tr: (en: string, es: string) => string
): MockEphemeralPass {
  const linkedPart =
    grant.linkedPartId === ZERO_BYTES32
      ? undefined
      : parts.find((p) => p.partId.toLowerCase() === grant.linkedPartId.toLowerCase());
  return {
    id: `OC-${grant.recordId.slice(2, 10).toUpperCase()}`,
    recordIdHex: grant.recordId,
    title: tr('On-chain Pass', 'Pase on-chain'),
    specialistName: tr('Your wallet (specialist)', 'Tu wallet (especialista)'),
    specialistAddress: grant.specialist,
    patientPseudonym: shortAddress(grant.patient),
    domain: grant.domain === 1 ? 'BIONIC_TELEMETRY' : 'CLINICAL',
    retention: 'ephemeral',
    storageProvider: 'gateway-custody',
    isSample: false,
    onChain: true,
    fromChainScan: true,
    linkedPartName:
      grant.linkedPartId === ZERO_BYTES32
        ? tr('Unlinked Clinical Shard', 'Fragmento clínico sin pieza')
        : linkedPart
          ? `${linkedPart.modelName} (${linkedPart.serialNumber})`
          : `${tr('Part', 'Pieza')} ${grant.linkedPartId.slice(0, 10)}…`,
    linkedPartId: grant.linkedPartId,
    contentHash: grant.contentHash,
    ipfsCid: tr('(fetched from gateway)', '(se obtiene del gateway)'),
    remainingSeconds: remainingFromChain(grant),
    revoked: grant.revoked,
    gpsSector: '—',
    metrics: null,
  };
}

/**
 * On-chain HBOM writes need the manufacturer's REGISTERED ML-DSA-87 key: the contract verifies
 * the attestation with QoreChain's pqcVerify precompile. Web wallets (QoreX/MetaMask) do not expose
 * ML-DSA message signing, so those writes go through the OEM tool, not the browser.
 */
function getOemToolHint(tr: (en: string, es: string) => string): string {
  return tr(
    'In on-chain mode the contract verifies the manufacturer ML-DSA-87 signature with pqcVerify, and web wallets cannot sign with ML-DSA. Use the OEM CLI: `cd sdk && OEM_MNEMONIC="…" SYNAPSE_VAULT_ADDRESS=… npm run oem -- register --serial … --model … --bearer 0x… --firmware …`',
    'En modo on-chain el contrato verifica la firma ML-DSA-87 del fabricante con pqcVerify, y la wallet web no puede firmar con ML-DSA. Usa la herramienta OEM: `cd sdk && OEM_MNEMONIC="…" SYNAPSE_VAULT_ADDRESS=… npm run oem -- register --serial … --model … --bearer 0x… --firmware …`'
  );
}

const ZONE_LABELS = ['NEURAL', 'OCULAR', 'CARDIOVASCULAR', 'LOCOMOTOR', 'ORGAN', 'SUBDERMAL'] as const;
const STATUS_LABELS = ['ACTIVE', 'MAINTENANCE', 'DECOMMISSIONED'] as const;

/** An ACCEPTED on-chain part, shaped for the HBOM catalogue and the patient's part selector. */
function onChainPartToCatalog(part: OnChainPart): MockBionicPart {
  return {
    partId: part.partId,
    isSample: false,
    onChain: true,
    modelName: part.modelName,
    serialNumber: part.serialNumber,
    zone: ZONE_LABELS[part.zone] ?? 'NEURAL',
    zoneIndex: part.zone,
    status: STATUS_LABELS[part.status] ?? 'ACTIVE',
    statusIndex: part.status,
    manufacturerName: `OEM ${part.manufacturer.slice(0, 6)}…${part.manufacturer.slice(-4)}`,
    manufacturerAddress: part.manufacturer,
    firmwareVersion: part.firmwareVersion,
    firmwareSemver: `v${part.firmwareVersion}`,
    firmwareHash: part.firmwareHash,
    calibrationHash: part.calibrationHash,
    calibrationScorePct: 100,
    implantedBlock: Number(part.implantedAt),
  };
}

/**
 * Audit M-3: the specialist's ML-KEM key is derived from a SIWE signature bound to this dApp's domain,
 * the account, chain, contract and a KEY VERSION. The version is the smart contract's
 * `kemKeyVersion(account)`, bumped by every registerKemPublicKey (rotation). Older versions can still
 * be re-derived to open passes sealed before a rotation.
 */
export function App(): React.JSX.Element {
  const { locale, setLocale, tr } = useI18n();
  const env = useMemo(() => getFrontendEnvConfig(), []);
  const vault = useSynapseVault();

  const [activeTab, setActiveTab] = useState<ActiveTab>(() => {
    const tabParam = new URLSearchParams(window.location.search).get('tab');
    if (tabParam === 'patient-vault' || tabParam === 'cyber-hbom' || tabParam === 'specialist-portal') {
      return tabParam;
    }
    return 'patient-vault';
  });
  // Hard-coded examples are flagged so they are never presented as on-chain data
  const [passes, setPasses] = useState<readonly MockEphemeralPass[]>(() =>
    INITIAL_EPHEMERAL_PASSES.map((p) => ({ ...p, isSample: true }))
  );
  const [bionicParts, setBionicParts] = useState<readonly MockBionicPart[]>(() =>
    INITIAL_BIONIC_PARTS.map((p) => ({ ...p, isSample: true }))
  );
  const [firmwareHistory, setFirmwareHistory] = useState<readonly MockFirmwareHistoryEntry[]>(
    INITIAL_FIRMWARE_HISTORY
  );

  // Specialist ML-KEM-1024 key: random (ephemeral) until derived from the wallet's signature
  const [specialistKemKeyPair, setSpecialistKemKeyPair] = useState(() => generateKemKeyPair());
  const [keySource, setKeySource] = useState<'wallet' | 'ephemeral'>('ephemeral');
  /** Version published on-chain (0 = never published). */
  const [kemVersion, setKemVersion] = useState<number>(0);
  /** Version of the key pair currently held in memory (0 = none derived yet). */
  const [heldKemVersion, setHeldKemVersion] = useState<number>(0);
  const [oemDsaKeyPair] = useState(() => generateDsaKeyPair());
  const [isKeyPublishedOnChain, setIsKeyPublishedOnChain] = useState<boolean>(false);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);
  const [bannerTone, setBannerTone] = useState<BannerTone>('ok');
  const [walletMenuOpen, setWalletMenuOpen] = useState<boolean>(false);
  const walletMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!walletMenuOpen) return;
    const onOutside = (e: MouseEvent) => {
      if (walletMenuRef.current && !walletMenuRef.current.contains(e.target as Node)) {
        setWalletMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onOutside);
    return () => window.removeEventListener('mousedown', onOutside);
  }, [walletMenuOpen]);

  const localCacheRef = useRef<Map<string, CachedSealedPayload>>(new Map());
  const [chainSync, setChainSync] = useState<ChainGrantSyncState>({ status: 'off', count: 0, skipped: 0 });
  const chainSyncSeqRef = useRef(0);

  const specialistKemPublicKeyHex = useMemo(
    () => bytesToHex(specialistKemKeyPair.publicKey),
    [specialistKemKeyPair]
  );

  const chainMode = vault.isConnected && vault.isChainConfigured;
  const liveMode = chainMode && Boolean(env.gatewayUrl);

  const notify = useCallback((text: string, tone: BannerTone = 'ok') => {
    setStatusBanner(text);
    setBannerTone(tone);
  }, []);

  // Live 1-second countdown ticker
  useEffect(() => {
    const timer = window.setInterval(() => {
      setPasses((prev) =>
        prev.map((p) =>
          !p.revoked && p.remainingSeconds > 0 ? { ...p, remainingSeconds: p.remainingSeconds - 1 } : p
        )
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // A wallet-derived key belongs to one account: drop it when the account changes
  const { getKemKeyVersion } = vault;
  useEffect(() => {
    setKeySource('ephemeral');
    setSpecialistKemKeyPair(generateKemKeyPair());
    setHeldKemVersion(0);
    setKemVersion(0);
    if (!vault.walletAddress || !vault.isChainConfigured) return;
    let mounted = true;
    getKemKeyVersion(vault.walletAddress)
      .then((v) => mounted && setKemVersion(v))
      .catch(() => undefined);
    return () => {
      mounted = false;
    };
  }, [vault.walletAddress, vault.isChainConfigured, getKemKeyVersion]);

  // The "registered on-chain" badge reflects the real directory, never an assumption
  const { queryKemPublicKeyOnChain } = vault;
  useEffect(() => {
    let mounted = true;
    if (!vault.walletAddress || !vault.isChainConfigured) {
      setIsKeyPublishedOnChain(false);
      return;
    }
    queryKemPublicKeyOnChain(vault.walletAddress)
      .then((onChain) => {
        if (mounted) {
          setIsKeyPublishedOnChain(
            Boolean(onChain) && onChain?.toLowerCase() === specialistKemPublicKeyHex.toLowerCase()
          );
        }
      })
      .catch(() => mounted && setIsKeyPublishedOnChain(false));
    return () => {
      mounted = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vault.walletAddress, vault.isChainConfigured, specialistKemPublicKeyHex]);

  // ---------------------------------------------------------------------------
  // Specialist inbox: passes granted to the connected wallet, read from the chain
  // ---------------------------------------------------------------------------
  const { getGrantsForSpecialist } = vault;
  const walletAddress = vault.walletAddress;
  const bionicPartsRef = useRef(bionicParts);
  bionicPartsRef.current = bionicParts;

  const refreshSpecialistGrants = useCallback(async () => {
    const seq = ++chainSyncSeqRef.current;
    if (!chainMode || !walletAddress) {
      // Passes discovered for another (or no) wallet are not this viewer's: drop them
      setPasses((prev) => prev.filter((p) => !p.fromChainScan));
      setChainSync({ status: 'off', count: 0, skipped: 0 });
      return;
    }
    const wallet = walletAddress.toLowerCase();
    setChainSync((prev) => ({ ...prev, status: 'loading', error: undefined }));
    try {
      const { grants, failedIds } = await getGrantsForSpecialist(walletAddress);
      if (seq !== chainSyncSeqRef.current) return; // a newer scan (e.g. wallet switch) won
      const byId = new Map(grants.map((g) => [g.recordId.toLowerCase(), g]));
      setPasses((prev) => {
        const kept = prev
          .filter((p) => !p.fromChainScan || p.specialistAddress.toLowerCase() === wallet)
          .map((p) => {
            const g = byId.get(p.recordIdHex.toLowerCase());
            // Already known (e.g. created in this tab): keep its richer fields, take state from chain
            return g && p.onChain ? { ...p, revoked: g.revoked, remainingSeconds: remainingFromChain(g) } : p;
          });
        const known = new Set(kept.map((p) => p.recordIdHex.toLowerCase()));
        const discovered = grants
          .filter((g) => !known.has(g.recordId.toLowerCase()))
          .sort((a, b) => Number(b.createdAt - a.createdAt))
          .map((g) => passFromChainGrant(g, bionicPartsRef.current, tr));
        return [...discovered, ...kept];
      });
      setChainSync({ status: 'ok', count: grants.length, skipped: failedIds.length, syncedAt: Date.now() });
    } catch (err) {
      if (seq !== chainSyncSeqRef.current) return;
      setChainSync((prev) => ({ ...prev, status: 'error', error: errorText(err) }));
    }
  }, [chainMode, getGrantsForSpecialist, tr, walletAddress]);

  useEffect(() => {
    void refreshSpecialistGrants();
  }, [refreshSpecialistGrants]);

  const handleConnectWallet = useCallback(
    async (preferredWalletId?: string) => {
      setWalletMenuOpen(false);
      try {
        const addr = await vault.connectWallet(preferredWalletId);
        if (!addr) {
          notify(
            tr(
              'No Web3 wallet detected. Running in LOCAL DEMO MODE (nothing is recorded on-chain).',
              'No se detectó wallet. La app queda en MODO DEMO LOCAL (nada se registra on-chain).'
            ),
            'warn'
          );
          return;
        }
        const chosenName =
          (preferredWalletId
            ? vault.availableWallets.find((w) => w.id === preferredWalletId)?.name
            : vault.activeWallet?.name) ?? 'Web3 Wallet';
        if (!vault.isChainConfigured) {
          notify(
            tr(
              `${chosenName} (${addr}) connected, but VITE_QORECHAIN_RPC_URL or VITE_SYNAPSE_VAULT_ADDRESS is missing.`,
              `${chosenName} (${addr}) conectada, pero falta VITE_QORECHAIN_RPC_URL o VITE_SYNAPSE_VAULT_ADDRESS.`
            ),
            'warn'
          );
        } else if (!env.gatewayUrl) {
          notify(
            tr(
              `${chosenName} (${addr}) connected. Missing VITE_GATEWAY_URL: envelopes cannot be escrowed.`,
              `${chosenName} (${addr}) conectada. Falta VITE_GATEWAY_URL: los pases no pueden custodiarse.`
            ),
            'warn'
          );
        } else {
          notify(
            tr(
              `${chosenName} (${addr}) connected to QoreChain (${vault.chainId}). ON-CHAIN mode active.`,
              `${chosenName} (${addr}) conectada a QoreChain (${vault.chainId}). Modo ON-CHAIN activo.`
            )
          );
        }
      } catch (err) {
        notify(
          tr(`Failed to connect wallet: ${errorText(err)}`, `Error al conectar wallet: ${errorText(err)}`),
          'error'
        );
      }
    },
    [env.gatewayUrl, notify, tr, vault]
  );

  const handleDisconnectWallet = useCallback(async () => {
    setWalletMenuOpen(false);
    await vault.disconnectWallet();
    notify(
      tr(
        'Wallet disconnected. Switched to LOCAL DEMO MODE.',
        'Wallet desconectada. Cambiado a MODO DEMO LOCAL.'
      ),
      'warn'
    );
  }, [notify, tr, vault]);

  /** Signs a gateway challenge with the connected wallet. */
  const gatewayAuth = useCallback(
    async (action: GatewayAuthAction, recordId?: `0x${string}`) => {
      if (!env.gatewayUrl || !vault.walletAddress)
        throw new Error(tr('Gateway or wallet unavailable.', 'Gateway o wallet no disponibles.'));
      const address = vault.walletAddress;
      const { nonce, chainId } = await requestGatewayNonce(env.gatewayUrl, address);
      const signature = await vault.signMessage(
        buildGatewayAuthMessage({ action, address, nonce, chainId, recordId })
      );
      return { nonce, signature };
    },
    [env.gatewayUrl, tr, vault]
  );

  /**
   * Derives the specialist's ML-KEM key for `version` (default: the current one) from a SIWE signature
   * bound to this dApp's domain, the account, chain, contract and version (audit M-3).
   */
  const deriveWalletKemKey = useCallback(
    async (version?: number) => {
      if (!vault.walletAddress || !vault.contractAddress) {
        throw new Error(
          tr(
            'Connect a wallet and configure the contract to derive your key.',
            'Conecta una wallet y configura el contrato para derivar tu clave.'
          )
        );
      }
      const v = version ?? Math.max(kemVersion, 1);
      const message = buildKemDerivationMessage({
        domain: window.location.host,
        uri: window.location.origin,
        address: vault.walletAddress,
        chainId: vault.chainId,
        contract: vault.contractAddress,
        version: v,
      });
      const pair = deriveKemKeyPairFromSignature(await vault.signMessage(message));
      if (version === undefined) {
        setSpecialistKemKeyPair(pair);
        setKeySource('wallet');
        setHeldKemVersion(v);
      }
      return pair;
    },
    [kemVersion, tr, vault]
  );

  // ---------------------------------------------------------------------------
  // Patient: seal + grant
  // ---------------------------------------------------------------------------
  const handleSealAndGrant = useCallback(
    async (req: SealGrantRequest) => {
      const passId = `EQ-${Math.floor(1000 + Math.random() * 8999)}`;
      const base = {
        id: passId,
        title: req.title,
        specialistName: req.specialistName,
        specialistAddress: req.specialistAddress,
        patientPseudonym: vault.walletAddress
          ? `${vault.walletAddress.slice(0, 6)}…${vault.walletAddress.slice(-4)}`
          : 'Demo-Patient',
        domain: req.domain,
        retention: req.retention,
        linkedPartName: req.linkedPart
          ? `${req.linkedPart.modelName} (${req.linkedPart.serialNumber})`
          : 'Unlinked Clinical Shard',
        linkedPartId: req.linkedPart?.partId ?? ZERO_BYTES32,
        remainingSeconds: req.durationSeconds,
        revoked: false,
        gpsSector: 'SEC-11 // 1.2 KM',
        metrics: { neuralLatencyMs: 0.39, impedanceKOhm: 11.8, coherencePct: 99.87 },
      };

      if (!liveMode) {
        // Demo mode: real crypto, but nothing leaves this tab and nothing goes on-chain
        const sealed = await encryptAndSealDocument(req.payloadBytes, specialistKemKeyPair.publicKey);
        const recordId = randomBytes32();
        localCacheRef.current.set(recordId, {
          encryptedBlob: sealed.encryptedBlob,
          envelopeHex: sealed.encryptedKeyEnvelope,
          contentHash: sealed.contentHash,
        });
        setPasses((prev) => [
          {
            ...base,
            recordIdHex: recordId,
            storageProvider: 'memory-fallback',
            contentHash: sealed.contentHash,
            ipfsCid: `local-demo-${recordId.slice(2, 14)}`,
            onChain: false,
          },
          ...prev,
        ]);
        notify(
          tr(
            `Pass #${passId} sealed in LOCAL DEMO mode only (no wallet/contract/gateway): not recorded on-chain.`,
            `Pase #${passId} sellado SOLO en modo demo local (sin wallet/contrato/gateway): no existe on-chain.`
          ),
          'warn'
        );
        return;
      }

      const wallet = vault.walletAddress as Address;
      const gatewayUrl = env.gatewayUrl as string;
      if (req.linkedPart && !req.linkedPart.onChain) {
        throw new Error(
          tr(
            `Part ${req.linkedPart.modelName} is a sample and does not exist on-chain. Register it in HBOM or select "Unlinked Clinical Shard".`,
            `La pieza ${req.linkedPart.modelName} es de ejemplo y no existe on-chain. Regístrala en HBOM o elige "Sin pieza vinculada".`
          )
        );
      }

      // 1. Specialist public key FROM THE ON-CHAIN DIRECTORY (never a local key)
      const specialistKey = await vault.queryKemPublicKeyOnChain(req.specialistAddress);
      if (!specialistKey) {
        throw new Error(
          tr(
            `Specialist ${req.specialistAddress} has not published their ML-KEM-1024 key on-chain (Specialist Portal → Publish Key).`,
            `El especialista ${req.specialistAddress} no ha publicado su clave ML-KEM-1024 on-chain (Portal Especialista → Publish key).`
          )
        );
      }
      // 2. Encrypt locally
      const sealed = await encryptAndSealDocument(req.payloadBytes, hexToBytes(specialistKey));
      // 3. Pin the ciphertext through the gateway (PINATA_JWT stays server-side)
      const pinned = await pinEncryptedBlobViaGateway(gatewayUrl, {
        encryptedBlob: sealed.encryptedBlob,
        address: wallet,
        fileName: `synapseq-${Date.now()}.enc`,
        ...(await gatewayAuth('PIN_BLOB')),
      });
      // 4. Grant on-chain with commitments only (no envelope, no CID in calldata)
      const salt = randomBytes32();
      const recordId = computeRecordId(wallet, salt);
      const tx = await vault.grantTimedAccessOnChain({
        salt,
        contentHash: sealed.contentHash,
        envelopeHash: sealed.envelopeHash,
        linkedPartId: req.linkedPart?.partId ?? ZERO_BYTES32,
        specialist: req.specialistAddress,
        domain: req.domain === 'CLINICAL' ? 0 : 1,
        durationInSeconds: BigInt(req.durationSeconds),
      });
      // 5. Hand the envelope to the gateway (checked against the on-chain envelopeHash)
      try {
        await storeProtectedEnvelope(gatewayUrl, {
          recordId,
          patient: wallet,
          ipfsCID: pinned.cid,
          encryptedKeyEnvelope: sealed.encryptedKeyEnvelope,
          contentHash: sealed.contentHash,
          ...(await gatewayAuth('STORE_ENVELOPE', recordId)),
        });
      } catch (err) {
        throw new Error(
          tr(
            `Pass recorded on-chain (tx ${tx.hash.slice(0, 12)}…) but the gateway failed to store the envelope: ${errorText(err)}. Revoke the pass and try again.`,
            `El pase quedó on-chain (tx ${tx.hash.slice(0, 12)}…) pero el gateway no guardó el sobre: ${errorText(err)}. Revoca el pase y vuelve a intentarlo.`
          )
        );
      }

      setPasses((prev) => [
        {
          ...base,
          recordIdHex: recordId,
          storageProvider: pinned.provider === 'pinata-ipfs' ? 'pinata-ipfs' : 'gateway-local',
          contentHash: sealed.contentHash,
          ipfsCid: pinned.cid,
          onChain: true,
        },
        ...prev,
      ]);
      notify(
        tr(
          `Pass #${passId} anchored on-chain (hashes only) & envelope escrowed by gateway • Tx: ${tx.hash.slice(0, 14)}…`,
          `Pase #${passId} registrado on-chain (solo hashes) y sobre custodiado por el gateway • Tx: ${tx.hash.slice(0, 14)}…`
        )
      );
    },
    [env.gatewayUrl, gatewayAuth, liveMode, notify, specialistKemKeyPair.publicKey, tr, vault]
  );

  /** Runs an on-chain action for real passes; local-only for samples/demo, and says so. */
  const runPassAction = useCallback(
    async (
      pass: MockEphemeralPass | undefined,
      onChainAction: () => Promise<{ hash: `0x${string}` }>,
      applyLocal: () => void,
      labelEn: string,
      labelEs: string
    ) => {
      if (!pass) return;
      const label = tr(labelEn, labelEs);
      if (pass.onChain) {
        if (!chainMode) {
          notify(
            tr(
              `Connect the patient wallet to ${labelEn} pass #${pass.id} on-chain.`,
              `Conecta la wallet del paciente para ${labelEs} el pase #${pass.id} on-chain.`
            ),
            'error'
          );
          return;
        }
        try {
          const tx = await onChainAction();
          applyLocal();
          notify(
            tr(
              `Pass #${pass.id}: ${label} confirmed on-chain • Tx: ${tx.hash.slice(0, 14)}…`,
              `Pase #${pass.id}: ${label} confirmado on-chain • Tx: ${tx.hash.slice(0, 14)}…`
            )
          );
        } catch (err) {
          notify(
            tr(
              `Could not ${labelEn} pass #${pass.id}: ${errorText(err)}`,
              `No se pudo ${labelEs} el pase #${pass.id}: ${errorText(err)}`
            ),
            'error'
          );
        }
        return;
      }
      applyLocal();
      notify(
        tr(
          `Pass #${pass.id}: ${label} applied in UI only (sample/demo pass, off-chain).`,
          `Pase #${pass.id}: ${label} aplicado solo en la interfaz (pase de ejemplo/demo, sin cadena).`
        ),
        'warn'
      );
    },
    [chainMode, notify, tr]
  );

  const handleExtendPass = useCallback(
    (id: string, extraSeconds: number) => {
      const target = passes.find((p) => p.id === id);
      void runPassAction(
        target,
        () => vault.extendAccessOnChain(target!.recordIdHex, BigInt(extraSeconds)),
        () =>
          setPasses((prev) =>
            prev.map((p) =>
              p.id === id && !p.revoked ? { ...p, remainingSeconds: p.remainingSeconds + extraSeconds } : p
            )
          ),
        'extend',
        'extender'
      );
    },
    [passes, runPassAction, vault]
  );

  const handleRevokePass = useCallback(
    (id: string) => {
      const target = passes.find((p) => p.id === id);
      void runPassAction(
        target,
        () => vault.revokeAccessOnChain(target!.recordIdHex),
        () =>
          setPasses((prev) =>
            prev.map((p) => (p.id === id ? { ...p, revoked: true, remainingSeconds: 0 } : p))
          ),
        'revoke',
        'revocar'
      );
    },
    [passes, runPassAction, vault]
  );

  const handleEmergencyKillSwitch = useCallback(async () => {
    const revokeAllLocal = () => {
      // The kill-switch only revokes the patient's own grants, not passes granted to this wallet
      setPasses((prev) =>
        prev.map((p) => (p.fromChainScan ? p : { ...p, revoked: true, remainingSeconds: 0 }))
      );
      localCacheRef.current.clear();
    };
    if (!chainMode) {
      revokeAllLocal();
      notify(
        tr(
          'Kill-Switch applied in UI only (demo mode: no on-chain transaction).',
          'Kill-Switch aplicado solo en la interfaz (modo demo: no hay transacción on-chain).'
        ),
        'warn'
      );
      return;
    }
    try {
      const tx = await vault.emergencyRevokeAllOnChain();
      revokeAllLocal();
      void refreshSpecialistGrants();
      notify(
        tr(
          `EMERGENCY KILL-SWITCH confirmed on-chain • Tx: ${tx.hash.slice(0, 14)}…`,
          `EMERGENCY KILL-SWITCH confirmado on-chain • Tx: ${tx.hash.slice(0, 14)}…`
        )
      );
    } catch (err) {
      notify(
        tr(
          `Kill-Switch was NOT executed: ${errorText(err)}`,
          `El Kill-Switch NO se ejecutó: ${errorText(err)}`
        ),
        'error'
      );
    }
  }, [chainMode, notify, refreshSpecialistGrants, tr, vault]);

  // ---------------------------------------------------------------------------
  // Specialist: real decryption (gateway + chain), or the local demo cache
  // ---------------------------------------------------------------------------
  const handleUnsealPass = useCallback(
    async (pass: MockEphemeralPass): Promise<UnsealResult> => {
      if (pass.isSample) {
        throw new Error(
          tr(
            'Sample pass: contains no real ciphertext. Seal a pass from Patient Vault first.',
            'Pase de ejemplo: no tiene datos cifrados reales. Crea un pase desde Patient Vault.'
          )
        );
      }

      if (pass.onChain) {
        if (!liveMode || !vault.walletAddress) {
          throw new Error(
            tr(
              'Connect the specialist wallet (and configure the gateway) to decrypt this pass.',
              'Conecta la wallet del especialista (y configura el gateway) para descifrar este pase.'
            )
          );
        }
        if (vault.walletAddress.toLowerCase() !== pass.specialistAddress.toLowerCase()) {
          throw new Error(
            tr(
              `This pass is addressed to ${pass.specialistAddress}. Switch to that account in your wallet.`,
              `Este pase es para ${pass.specialistAddress}. Cambia a esa cuenta en tu wallet.`
            )
          );
        }
        const keyPair = keySource === 'wallet' ? specialistKemKeyPair : await deriveWalletKemKey();
        const gatewayUrl = env.gatewayUrl as string;
        let released: Awaited<ReturnType<typeof releaseProtectedEnvelope>>;
        try {
          released = await releaseProtectedEnvelope(gatewayUrl, {
            recordId: pass.recordIdHex,
            specialist: vault.walletAddress,
            ...(await gatewayAuth('RELEASE_ENVELOPE', pass.recordIdHex)),
          });
        } finally {
          // The gateway re-checked isActive on-chain: re-read our grants so revocations/expiry show up
          void refreshSpecialistGrants();
        }
        const storageProvider = released.blobToken ? 'gateway-local' : 'pinata-ipfs';
        setPasses((prev) =>
          prev.map((p) =>
            p.recordIdHex === pass.recordIdHex ? { ...p, ipfsCid: released.ipfsCID, storageProvider } : p
          )
        );
        // Do not trust the gateway blindly: check its envelope against the on-chain commitment
        const meta = await vault.getGrantMetadata(pass.recordIdHex);
        if (computeEnvelopeHash(released.encryptedKeyEnvelope) !== meta.envelopeHash) {
          throw new Error(
            tr(
              'The envelope returned by the gateway does NOT match the on-chain envelopeHash.',
              'El sobre entregado por el gateway NO coincide con el envelopeHash on-chain.'
            )
          );
        }
        const blob = released.blobToken
          ? await downloadBlobViaGateway(gatewayUrl, released.ipfsCID, released.blobToken)
          : await fetchEncryptedBlobFromIpfs(released.ipfsCID, env.ipfsGatewayUrl);
        // Passes sealed before a rotation were encrypted to an older key version: try it next
        const openWith = (pair: { secretKey: Uint8Array }) =>
          unsealAndDecryptDocument(blob, released.encryptedKeyEnvelope, pair.secretKey, meta.contentHash);
        let plaintext: Uint8Array;
        try {
          plaintext = await openWith(keyPair);
        } catch (firstErr) {
          let opened: Uint8Array | null = null;
          for (let v = Math.max(kemVersion, 1); v >= 1 && !opened; v--) {
            if (keySource === 'wallet' && v === heldKemVersion) continue; // already tried
            try {
              opened = await openWith(await deriveWalletKemKey(v));
              notify(
                tr(
                  `Opened with your previous key (version ${v}). The patient sealed this pass before your last rotation.`,
                  `Abierto con tu clave anterior (versión ${v}). El paciente selló este pase antes de tu última rotación.`
                ),
                'warn'
              );
            } catch {
              // not this version
            }
          }
          if (!opened) {
            throw new Error(
              tr(
                `Could not decrypt with key version ${kemVersion}${kemVersion > 1 ? ' or older' : ''}. If your wallet does not produce deterministic signatures, the derived key differs from the published one. (${errorText(firstErr)})`,
                `No se pudo descifrar con la clave versión ${kemVersion}${kemVersion > 1 ? ' ni anteriores' : ''}. Si tu wallet no firma de forma determinista, la clave derivada difiere de la publicada. (${errorText(firstErr)})`
              )
            );
          }
          plaintext = opened;
        }
        return {
          plaintext,
          verifiedHash: computeShake256(blob),
          envelopeByteSize: (released.encryptedKeyEnvelope.length - 2) / 2,
          ciphertextByteSize: blob.byteLength,
          provenance: 'gateway-chain',
          storageReference: released.ipfsCID,
          storageProvider,
        };
      }

      const cached = localCacheRef.current.get(pass.recordIdHex);
      if (!cached)
        throw new Error(
          tr(
            'No ciphertext found for this pass in the current tab (local demo).',
            'No hay datos cifrados para este pase en esta pestaña (demo local).'
          )
        );
      try {
        const plaintext = await unsealAndDecryptDocument(
          cached.encryptedBlob,
          cached.envelopeHex,
          specialistKemKeyPair.secretKey,
          cached.contentHash
        );
        return {
          plaintext,
          verifiedHash: cached.contentHash,
          envelopeByteSize: (cached.envelopeHex.length - 2) / 2,
          ciphertextByteSize: cached.encryptedBlob.byteLength,
          provenance: 'local-demo',
        };
      } catch {
        throw new Error(
          tr(
            'The specialist key changed since this pass was sealed (local demo): cannot decrypt.',
            'La clave del especialista cambió desde que se selló este pase (demo local): no se puede descifrar.'
          )
        );
      }
    },
    [deriveWalletKemKey, env.gatewayUrl, env.ipfsGatewayUrl, gatewayAuth, keySource, liveMode, refreshSpecialistGrants, specialistKemKeyPair, tr, vault]
  );

  // ---------------------------------------------------------------------------
  // HBOM
  // ---------------------------------------------------------------------------
  const handleRegisterPart = useCallback(
    async (
      newPart: MockBionicPart,
      genesisHistory: MockFirmwareHistoryEntry,
      signatureHex: `0x${string}`
    ): Promise<`0x${string}`> => {
      if (!chainMode || !vault.walletAddress) {
        setBionicParts((prev) => [{ ...newPart, onChain: false }, ...prev]);
        setFirmwareHistory((prev) => [genesisHistory, ...prev]);
        notify(
          tr(
            `Part ${newPart.modelName} registered in UI only (demo mode, no wallet): does not exist on-chain.`,
            `Pieza ${newPart.modelName} registrada SOLO en la interfaz (demo, sin wallet): no existe on-chain.`
          ),
          'warn'
        );
        return newPart.partId;
      }
      void signatureHex; // browser-generated key is not the OEM's registered key
      notify(
        tr(
          'On-chain HBOM registration: use the OEM CLI tool (ML-DSA-87 signature verified by pqcVerify).',
          'Registro HBOM on-chain: usa la herramienta OEM (firma ML-DSA-87 verificada por pqcVerify).'
        ),
        'warn'
      );
      throw new Error(getOemToolHint(tr));
    },
    [chainMode, notify, tr, vault.walletAddress]
  );

  const handlePushFirmwareUpdate = useCallback(
    async (partId: `0x${string}`, entry: MockFirmwareHistoryEntry, signatureHex: `0x${string}`) => {
      const part = bionicParts.find((p) => p.partId === partId);
      const applyLocal = () => {
        setBionicParts((prev) =>
          prev.map((p) =>
            p.partId === partId
              ? { ...p, firmwareVersion: entry.version, firmwareSemver: entry.semver, firmwareHash: entry.firmwareHash, calibrationHash: entry.calibrationHash }
              : p
          )
        );
        setFirmwareHistory((prev) => [entry, ...prev]);
      };
      if (!part?.onChain) {
        applyLocal();
        notify(
          tr(
            `Patch ${entry.semver} applied in UI only (sample/demo part).`,
            `Parche ${entry.semver} aplicado solo en la interfaz (pieza de ejemplo/demo).`
          ),
          'warn'
        );
        return;
      }
      void signatureHex;
      throw new Error(getOemToolHint(tr).replace('register --serial … --model … --bearer 0x…', `update --part ${partId}`));
    },
    [bionicParts, notify, tr]
  );

  const handleUpdatePartStatus = useCallback(
    async (partId: `0x${string}`, newStatus: PartStatusLabel) => {
      const part = bionicParts.find((p) => p.partId === partId);
      if (part?.status === 'DECOMMISSIONED') {
        throw new Error(
          tr(
            'DECOMMISSIONED is a terminal state: the part cannot be reactivated.',
            'DECOMMISSIONED es un estado terminal: la pieza no puede reactivarse.'
          )
        );
      }
      const statusIdx = newStatus === 'ACTIVE' ? 0 : newStatus === 'MAINTENANCE' ? 1 : 2;
      const applyLocal = () =>
        setBionicParts((prev) =>
          prev.map((p) => (p.partId === partId ? { ...p, status: newStatus, statusIndex: statusIdx } : p))
        );
      if (!part?.onChain) {
        applyLocal();
        notify(
          tr(
            `Status ${newStatus} applied in UI only (sample/demo part).`,
            `Estado ${newStatus} aplicado solo en la interfaz (pieza de ejemplo/demo).`
          ),
          'warn'
        );
        return;
      }
      if (!chainMode)
        throw new Error(
          tr(
            'Connect the bearer wallet to update the status on-chain.',
            'Conecta la wallet del portador para cambiar el estado on-chain.'
          )
        );
      try {
        const tx = await vault.updatePartStatusOnChain(partId, statusIdx);
        applyLocal();
        notify(
          tr(
            `Status ${newStatus} confirmed on-chain • Tx: ${tx.hash.slice(0, 14)}…`,
            `Estado ${newStatus} confirmado on-chain • Tx: ${tx.hash.slice(0, 14)}…`
          )
        );
      } catch (err) {
        notify(
          tr(
            `Could not update status: ${errorText(err)}`,
            `No se pudo cambiar el estado: ${errorText(err)}`
          ),
          'error'
        );
        throw err;
      }
    },
    [bionicParts, chainMode, notify, tr, vault]
  );

  // ---------------------------------------------------------------------------
  // Audit L-1: on-chain parts of the connected bearer (pending acceptance / accepted)
  // ---------------------------------------------------------------------------
  const [pendingParts, setPendingParts] = useState<readonly OnChainPart[]>([]);
  const { getBearerParts } = vault;
  const refreshBearerParts = useCallback(async () => {
    if (!chainMode || !vault.walletAddress) {
      setPendingParts([]);
      return;
    }
    try {
      const { pending, accepted } = await getBearerParts(vault.walletAddress);
      setPendingParts(pending);
      // accepted parts join the catalogue (and the patient's part selector) as on-chain parts
      setBionicParts((prev) => {
        const known = new Set(prev.map((p) => p.partId.toLowerCase()));
        const fresh = accepted
          .filter((p) => !known.has(p.partId.toLowerCase()))
          .map(onChainPartToCatalog);
        const updated = prev.map((p) => {
          const live = accepted.find((a) => a.partId.toLowerCase() === p.partId.toLowerCase());
          return live ? onChainPartToCatalog(live) : p;
        });
        return [...fresh, ...updated];
      });
    } catch {
      // transient read error: keep the current view
    }
  }, [chainMode, getBearerParts, vault.walletAddress]);

  useEffect(() => {
    void refreshBearerParts();
  }, [refreshBearerParts]);

  const handleAcceptPart = useCallback(
    async (partId: `0x${string}`) => {
      try {
        const tx = await vault.acceptPartOnChain(partId);
        notify(
          tr(
            `Part accepted: it is now in your on-chain inventory • Tx: ${tx.hash.slice(0, 14)}…`,
            `Pieza aceptada: ya está en tu inventario on-chain • Tx: ${tx.hash.slice(0, 14)}…`
          )
        );
      } catch (err) {
        notify(tr(`Could not accept the part: ${errorText(err)}`, `No se pudo aceptar la pieza: ${errorText(err)}`), 'error');
      } finally {
        await refreshBearerParts();
      }
    },
    [notify, refreshBearerParts, tr, vault]
  );

  const handleRejectPart = useCallback(
    async (partId: `0x${string}`) => {
      try {
        const tx = await vault.rejectPartOnChain(partId);
        notify(
          tr(
            `Part rejected and erased from the registry • Tx: ${tx.hash.slice(0, 14)}…`,
            `Pieza rechazada y borrada del registro • Tx: ${tx.hash.slice(0, 14)}…`
          ),
          'warn'
        );
      } catch (err) {
        notify(tr(`Could not reject the part: ${errorText(err)}`, `No se pudo rechazar la pieza: ${errorText(err)}`), 'error');
      } finally {
        await refreshBearerParts();
      }
    },
    [notify, refreshBearerParts, tr, vault]
  );

  const handleGrantTelemetryPassForPart = useCallback(
    (part: MockBionicPart) => {
      setActiveTab('patient-vault');
      notify(
        tr(
          `Ready to seal a pass linked to ${part.modelName} (${part.serialNumber})`,
          `Listo para sellar un pase ligado a ${part.modelName} (${part.serialNumber})`
        )
      );
    },
    [notify, tr]
  );

  // ---------------------------------------------------------------------------
  // Specialist key management
  // ---------------------------------------------------------------------------
  /** Derives key `target` (unless already held) and registers it: the contract bumps the version. */
  const publishKemVersion = useCallback(
    async (target: number) => {
      const pair =
        keySource === 'wallet' && heldKemVersion === target
          ? specialistKemKeyPair
          : await deriveWalletKemKey(target);
      const tx = await vault.publishKemPublicKeyOnChain(bytesToHex(pair.publicKey));
      setSpecialistKemKeyPair(pair);
      setKeySource('wallet');
      setHeldKemVersion(target);
      setKemVersion(target);
      setIsKeyPublishedOnChain(true);
      return tx;
    },
    [deriveWalletKemKey, heldKemVersion, keySource, specialistKemKeyPair, vault]
  );

  const handleRegenerateKemKeyPair = useCallback(async () => {
    if (vault.isConnected) {
      try {
        if (keySource !== 'wallet') {
          // First derivation in this session: the currently published version (or v1 if none)
          await deriveWalletKemKey();
          const v = Math.max(kemVersion, 1);
          notify(
            kemVersion > 0
              ? tr(
                  `ML-KEM-1024 key version ${v} (published on-chain) derived from your wallet, bound to ${window.location.host}.`,
                  `Clave ML-KEM-1024 versión ${v} (publicada on-chain) derivada de tu wallet, ligada a ${window.location.host}.`
                )
              : tr(
                  `ML-KEM-1024 key version 1 derived from your wallet, bound to ${window.location.host}. Register it on-chain.`,
                  `Clave ML-KEM-1024 versión 1 derivada de tu wallet, ligada a ${window.location.host}. Regístrala on-chain.`
                )
          );
          return;
        }
        // Already derived: ROTATE = derive the next version and register it on-chain (audit M-3)
        if (!chainMode) throw new Error(tr('Rotation needs the chain configured.', 'Rotar requiere la cadena configurada.'));
        const previous = kemVersion;
        const target = kemVersion + 1;
        const tx = await publishKemVersion(target);
        notify(
          tr(
            `Key rotated and registered: version ${target} • Tx: ${tx.hash.slice(0, 14)}… New passes use it; passes sealed to version ${previous || 1} or older still open.`,
            `Clave rotada y registrada: versión ${target} • Tx: ${tx.hash.slice(0, 14)}… Los pases nuevos la usan; los sellados con la versión ${previous || 1} o anteriores se siguen abriendo.`
          )
        );
      } catch (err) {
        notify(
          tr(`Could not derive/rotate key: ${errorText(err)}`, `No se pudo derivar/rotar la clave: ${errorText(err)}`),
          'error'
        );
      }
      return;
    }
    setSpecialistKemKeyPair(generateKemKeyPair());
    setKeySource('ephemeral');
    setHeldKemVersion(0);
    notify(
      tr(
        'New EPHEMERAL ML-KEM-1024 key generated (no wallet: lost on reload).',
        'Nueva clave ML-KEM-1024 EFÍMERA (sin wallet: se pierde al recargar).'
      ),
      'warn'
    );
  }, [chainMode, deriveWalletKemKey, keySource, kemVersion, notify, publishKemVersion, tr, vault.isConnected]);

  const handlePublishKemKeyOnChain = useCallback(async () => {
    if (!chainMode) {
      notify(
        tr(
          'Connect a wallet and configure the contract to publish the key on-chain.',
          'Conecta una wallet y configura el contrato para publicar la clave on-chain.'
        ),
        'error'
      );
      return;
    }
    if (isKeyPublishedOnChain) {
      notify(
        tr(
          `Your key version ${kemVersion} is already registered. Use Rotate to publish a new version.`,
          `Tu clave versión ${kemVersion} ya está registrada. Usa Rotar para publicar una versión nueva.`
        ),
        'warn'
      );
      return;
    }
    try {
      const target = kemVersion + 1;
      const tx = await publishKemVersion(target);
      notify(
        tr(
          `ML-KEM-1024 public key version ${target} registered on-chain • Tx: ${tx.hash.slice(0, 14)}…`,
          `Clave pública ML-KEM-1024 versión ${target} registrada on-chain • Tx: ${tx.hash.slice(0, 14)}…`
        )
      );
    } catch (err) {
      notify(
        tr(`Could not publish key: ${errorText(err)}`, `No se pudo publicar la clave: ${errorText(err)}`),
        'error'
      );
    }
  }, [chainMode, isKeyPublishedOnChain, kemVersion, notify, publishKemVersion, tr]);

  // Passes granted TO this wallet (specialist inbox) are not the patient's to manage
  const patientPasses = useMemo(() => passes.filter((p) => !p.fromChainScan), [passes]);

  const activePassCount = useMemo(
    () => patientPasses.filter((p) => !p.revoked && p.remainingSeconds > 0).length,
    [patientPasses]
  );

  const defaultWalletName = useMemo(() => {
    const qorex = vault.availableWallets.find((w) => w.isQoreX);
    if (qorex) return qorex.name;
    return vault.activeWallet?.name ?? 'QoreX';
  }, [vault.activeWallet, vault.availableWallets]);

  const displayAddress = vault.walletAddress
    ? `${vault.walletAddress.slice(0, 6)}...${vault.walletAddress.slice(-4)}`
    : tr(`Connect ${defaultWalletName}`, `Conectar ${defaultWalletName}`);

  return (
    <div className="min-h-screen flex flex-col justify-between relative bg-reb-bg text-reb-text-light selection:bg-reb-mint selection:text-reb-bg">
      <TacticalGpsBackground />

      {/* TOP HEADER */}
      <header className="sticky top-0 z-50 w-full bg-reb-bg/85 backdrop-blur-xl border-b border-reb-border">
        <div className="max-w-[1480px] mx-auto h-16 px-6 lg:px-10 flex items-center justify-between gap-4">
          {/* Brand & 3-Tab Navigation */}
          <div className="flex items-center gap-5 lg:gap-7">
            <a
              href="/"
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-reb-surface/80 border border-reb-border hover:border-reb-mint/60 text-reb-text-muted hover:text-reb-mint font-mono text-[11px] uppercase tracking-wider transition-all"
              title="Back to Cinematic Landing"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-reb-mint" />
              <span>Landing</span>
            </a>

            <button
              type="button"
              onClick={() => setActiveTab('specialist-portal')}
              className="flex items-center gap-3 group text-left cursor-pointer"
            >
              <div className="w-8 h-8 rounded-lg bg-reb-surface-card border border-reb-border flex items-center justify-center relative overflow-hidden group-hover:border-reb-mint transition-colors">
                <span className="w-2 h-2 rounded-full bg-reb-mint shadow-[0_0_10px_#A8F0C6] animate-pulse" />
                <div className="absolute -right-1 -bottom-1 w-2 h-2 rounded-full bg-reb-pink" />
              </div>
              <div className="flex flex-col">
                <div className="flex items-center gap-1.5">
                  <span className="font-display font-bold text-lg tracking-tight text-reb-text-light">
                    Synapse<span className="text-reb-mint">Q</span>
                  </span>
                  <span className="w-1.5 h-1.5 rounded-full bg-reb-pink" />
                </div>
                <span className="font-mono text-[9px] uppercase tracking-widest text-reb-text-muted">
                  POST-QUANTUM BIO-HUD
                </span>
              </div>
            </button>

            <nav className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setActiveTab('patient-vault')}
                className={`relative px-3.5 py-1.5 rounded-md font-mono text-xs uppercase tracking-wider transition-all cursor-pointer ${
                  activeTab === 'patient-vault'
                    ? 'text-reb-mint font-semibold bg-reb-surface/90 border border-reb-mint/40 shadow-[0_0_12px_rgba(168,240,198,0.12)]'
                    : 'text-reb-text-muted hover:text-reb-text-light hover:bg-reb-surface/60'
                }`}
              >
                {tr('Patient Vault', 'Bóveda Paciente')} ({activePassCount})
                {activeTab === 'patient-vault' && (
                  <span className="absolute bottom-0 left-3 right-3 h-[2px] bg-reb-mint rounded-full shadow-[0_0_6px_#A8F0C6]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('cyber-hbom')}
                className={`relative px-3.5 py-1.5 rounded-md font-mono text-xs uppercase tracking-wider transition-all cursor-pointer ${
                  activeTab === 'cyber-hbom'
                    ? 'text-reb-mint font-semibold bg-reb-surface/90 border border-reb-mint/40 shadow-[0_0_12px_rgba(168,240,198,0.12)]'
                    : 'text-reb-text-muted hover:text-reb-text-light hover:bg-reb-surface/60'
                }`}
              >
                {tr('Cyber-Human HBOM', 'Catálogo HBOM')} ({bionicParts.length})
                {activeTab === 'cyber-hbom' && (
                  <span className="absolute bottom-0 left-3 right-3 h-[2px] bg-reb-mint rounded-full shadow-[0_0_6px_#A8F0C6]" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('specialist-portal')}
                className={`relative px-3.5 py-1.5 rounded-md font-mono text-xs uppercase tracking-wider transition-all cursor-pointer ${
                  activeTab === 'specialist-portal'
                    ? 'text-reb-mint font-semibold bg-reb-surface/90 border border-reb-mint/40 shadow-[0_0_12px_rgba(168,240,198,0.12)]'
                    : 'text-reb-text-muted hover:text-reb-text-light hover:bg-reb-surface/60'
                }`}
              >
                {tr('Specialist Portal', 'Portal Especialista')}
                {activeTab === 'specialist-portal' && (
                  <span className="absolute bottom-0 left-3 right-3 h-[2px] bg-reb-mint rounded-full shadow-[0_0_6px_#A8F0C6]" />
                )}
              </button>
            </nav>
          </div>

          {/* Right Status, Language Switch, Web3 Wallet & Emergency Kill-Switch */}
          <div className="flex items-center gap-2.5">
            <div
              role="group"
              aria-label="Language"
              className="inline-flex items-center p-0.5 bg-reb-surface/90 border border-reb-border font-mono text-[10px] rounded-full"
            >
              {(['en', 'es'] as const).map((code) => (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLocale(code)}
                  aria-pressed={locale === code}
                  className={`px-2 py-0.5 rounded-full cursor-pointer transition-colors ${
                    locale === code
                      ? 'bg-reb-mint text-reb-bg font-bold shadow-[0_0_10px_rgba(168,240,198,0.3)]'
                      : 'text-reb-text-muted hover:text-reb-text-light'
                  }`}
                >
                  {code.toUpperCase()}
                </button>
              ))}
            </div>

            <div className="hidden xl:flex items-center gap-2 px-3 py-1 rounded-full bg-reb-surface/80 border border-reb-border text-reb-text-muted font-mono text-xs">
              <Radio className="w-3.5 h-3.5 text-reb-mint animate-pulse" />
              <span className="text-reb-text-light">Diana</span>
              <span className="text-reb-mint">[{vault.chainId}]</span>
              <span
                className={`text-[10px] border-l border-reb-border pl-2 ${liveMode ? 'text-reb-mint' : 'text-reb-yellow'}`}
              >
                {liveMode ? 'ON-CHAIN' : tr('LOCAL DEMO', 'DEMO LOCAL')}
              </span>
            </div>

            <EvmWindowBadge
              window={vault.evmWindow}
              enforced={vault.evmWindowEnforced}
              contract={vault.contractAddress}
              onRefresh={() => void vault.refreshEvmWindow()}
              managedByWallet={vault.walletManagesEvmWindow}
            />

            <div ref={walletMenuRef} className="relative flex items-center">
              <div className="flex items-center rounded-full bg-reb-surface/80 border border-reb-border hover:border-reb-mint/50 transition-all">
                <button
                  type="button"
                  onClick={() => {
                    if (vault.isConnected) {
                      setWalletMenuOpen((prev) => !prev);
                    } else if (vault.availableWallets.length > 1 && !vault.availableWallets.some((w) => w.isQoreX)) {
                      setWalletMenuOpen((prev) => !prev);
                    } else {
                      void handleConnectWallet();
                    }
                  }}
                  className="flex items-center gap-2 pl-3 pr-2 py-1 font-mono text-xs cursor-pointer"
                  title={
                    vault.isConnected
                      ? tr(
                          `Connected via ${vault.activeWallet?.name ?? 'Wallet'} • Click to switch or disconnect`,
                          `Conectado con ${vault.activeWallet?.name ?? 'Wallet'} • Clic para cambiar o desconectar`
                        )
                      : tr(
                          'Connect QoreX Wallet (default) or choose another wallet',
                          'Conectar QoreX Wallet (por defecto) o elegir otra billetera'
                        )
                  }
                >
                  {vault.isConnected ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-reb-mint" />
                  ) : (
                    <Wallet className="w-3.5 h-3.5 text-reb-yellow" />
                  )}
                  <span className="text-reb-text-light">{displayAddress}</span>
                  <span className="px-1.5 py-0.5 rounded bg-reb-mint/15 text-reb-mint text-[10px] font-semibold">
                    {vault.isTxPending
                      ? 'SIGNING...'
                      : vault.isConnected && vault.activeWallet
                        ? vault.activeWallet.isQoreX
                          ? 'QoreX'
                          : vault.activeWallet.name.split(' ')[0]
                        : 'ML-KEM'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setWalletMenuOpen((prev) => !prev)}
                  aria-label={tr('Select or manage wallet', 'Seleccionar o gestionar billetera')}
                  title={tr('Choose wallet / Disconnect', 'Elegir billetera / Desconectar')}
                  className="pr-2.5 pl-1 py-1.5 border-l border-reb-border/70 text-reb-text-muted hover:text-reb-mint cursor-pointer transition-colors"
                >
                  <ChevronDown className={`w-3.5 h-3.5 transition-transform ${walletMenuOpen ? 'rotate-180 text-reb-mint' : ''}`} />
                </button>
              </div>

              {walletMenuOpen && (
                <div className="absolute right-0 top-full mt-2 w-72 rounded-xl bg-reb-bg/95 backdrop-blur-xl border border-reb-mint/40 shadow-[0_12px_36px_rgba(0,0,0,0.75)] p-3 z-50 font-mono text-xs">
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-reb-border">
                    <span className="text-[10px] uppercase tracking-wider text-reb-text-muted">
                      {tr('Select EVM Wallet (QoreX Default)', 'Elegir Billetera (QoreX por defecto)')}
                    </span>
                    <span className="text-[10px] text-reb-mint">Chain {vault.chainId}</span>
                  </div>

                  {vault.availableWallets.length === 0 ? (
                    <div className="py-2.5 px-2 text-[11px] text-reb-yellow bg-reb-surface/70 rounded-lg border border-reb-yellow/30">
                      {tr(
                        'No injected wallet detected. Install QoreX Wallet or MetaMask.',
                        'No se detectó ninguna billetera. Instala QoreX Wallet o MetaMask.'
                      )}
                    </div>
                  ) : (
                    <div className="space-y-1.5">
                      {vault.availableWallets.map((w) => {
                        const isSelected = vault.activeWallet?.id === w.id;
                        const isActiveConn = vault.isConnected && isSelected;
                        return (
                          <button
                            key={w.id}
                            type="button"
                            onClick={() => void handleConnectWallet(w.id)}
                            className={`w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border text-left transition-all cursor-pointer ${
                              isActiveConn
                                ? 'bg-reb-mint/15 border-reb-mint text-reb-text-light'
                                : isSelected
                                  ? 'bg-reb-surface border-reb-mint/40 text-reb-text-light hover:border-reb-mint'
                                  : 'bg-reb-surface/60 border-reb-border text-reb-text-muted hover:text-reb-text-light hover:border-reb-mint/40'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              {w.icon ? (
                                <img src={w.icon} alt="" className="w-4 h-4 rounded-sm shrink-0" />
                              ) : (
                                <Wallet className="w-3.5 h-3.5 text-reb-mint shrink-0" />
                              )}
                              <span className="truncate font-semibold">{w.name}</span>
                              {w.isQoreX && (
                                <span className="px-1.5 py-0.5 rounded bg-reb-mint/20 text-reb-mint text-[9px] uppercase font-bold">
                                  {tr('Default', 'Por defecto')}
                                </span>
                              )}
                            </div>
                            <span className="text-[10px] shrink-0 text-reb-mint">
                              {isActiveConn
                                ? tr('Connected', 'Conectada')
                                : tr('Connect', 'Conectar')}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {vault.isConnected && vault.walletAddress && (
                    <div className="mt-2.5 pt-2.5 border-t border-reb-border space-y-1.5">
                      <div className="px-2 py-1 rounded bg-reb-surface-code border border-reb-border-subtle text-[10px] text-reb-text-muted break-all">
                        {vault.walletAddress}
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleConnectWallet(vault.activeWallet?.id)}
                          className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-reb-surface border border-reb-border hover:border-reb-mint/50 text-reb-text-light text-[11px] cursor-pointer transition-colors"
                        >
                          <RefreshCw className="w-3 h-3 text-reb-mint" />
                          <span>{tr('Reconnect', 'Reconectar')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDisconnectWallet()}
                          className="flex-1 flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-reb-pink/15 border border-reb-pink/50 hover:bg-reb-pink hover:text-reb-bg text-reb-pink text-[11px] font-semibold cursor-pointer transition-colors"
                        >
                          <LogOut className="w-3 h-3" />
                          <span>{tr('Disconnect', 'Desconectar')}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={() => void handleEmergencyKillSwitch()}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-reb-pink/15 border border-reb-pink/60 text-reb-pink hover:bg-reb-pink hover:text-reb-bg font-mono text-xs font-bold uppercase tracking-wider transition-all cursor-pointer shadow-[0_0_16px_rgba(244,114,155,0.2)]"
              title={tr(
                'Revoke all active ephemeral passes in a single O(1) transaction',
                'Revocar todos los pases efímeros activos en una sola transacción O(1)'
              )}
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Kill-Switch</span>
            </button>
          </div>
        </div>
      </header>

      {/* NOTIFICATION BANNER */}
      {statusBanner && (
        <div className="relative z-40 max-w-[1480px] w-full mx-auto px-6 lg:px-10 pt-4">
          <div
            role={bannerTone === 'error' ? 'alert' : 'status'}
            className={`reb-glass rounded-lg px-4 py-2.5 flex items-center justify-between gap-4 ${
              bannerTone === 'error' ? 'border-reb-pink' : bannerTone === 'warn' ? 'border-reb-yellow/60' : 'border-reb-mint/50'
            }`}
          >
            <div
              className={`flex items-center gap-2.5 font-mono text-xs ${
                bannerTone === 'error' ? 'text-reb-pink' : bannerTone === 'warn' ? 'text-reb-yellow' : 'text-reb-mint'
              }`}
            >
              <Activity className="w-4 h-4 shrink-0 animate-pulse" />
              <span>{statusBanner}</span>
            </div>
            <button
              type="button"
              onClick={() => setStatusBanner(null)}
              className="font-mono text-[10px] uppercase text-reb-text-muted hover:text-reb-text-light cursor-pointer"
            >
              [{tr('Dismiss', 'Cerrar')}]
            </button>
          </div>
        </div>
      )}

      {/* MAIN WORKSPACE */}
      <main className="w-full max-w-[1480px] mx-auto px-6 lg:px-10 py-6 flex-1 relative z-10">
        {activeTab === 'patient-vault' && (
          <PatientVaultView
            passes={patientPasses}
            bionicParts={bionicParts}
            specialistKemPublicKeyHex={specialistKemPublicKeyHex}
            liveMode={liveMode}
            onSealAndGrant={handleSealAndGrant}
            onExtendPass={handleExtendPass}
            onRevokePass={handleRevokePass}
            onEmergencyKillSwitch={() => void handleEmergencyKillSwitch()}
          />
        )}

        {activeTab === 'cyber-hbom' && chainMode && (
          <PendingPartsPanel parts={pendingParts} onAccept={handleAcceptPart} onReject={handleRejectPart} />
        )}

        {activeTab === 'cyber-hbom' && (
          <CyberHbomView
            parts={bionicParts}
            firmwareHistory={firmwareHistory}
            oemDsaKeyPair={oemDsaKeyPair}
            onRegisterPart={handleRegisterPart}
            onPushFirmwareUpdate={handlePushFirmwareUpdate}
            onUpdatePartStatus={handleUpdatePartStatus}
            onGrantTelemetryPassForPart={handleGrantTelemetryPassForPart}
            liveWallet={chainMode ? vault.walletAddress : null}
          />
        )}

        {activeTab === 'specialist-portal' && (
          <SpecialistPortalView
            passes={passes}
            specialistKemKeyPair={specialistKemKeyPair}
            specialistKemPublicKeyHex={specialistKemPublicKeyHex}
            isKeyPublishedOnChain={isKeyPublishedOnChain}
            keySource={keySource}
            onRegenerateKemKeyPair={() => void handleRegenerateKemKeyPair()}
            onPublishKemKeyOnChain={() => void handlePublishKemKeyOnChain()}
            onUnsealPass={handleUnsealPass}
            chainSync={chainSync}
            onRefreshChainGrants={() => void refreshSpecialistGrants()}
          />
        )}
      </main>

      {/* PERSISTENT FOOTER */}
      <footer className="relative z-10 w-full border-t border-reb-border bg-reb-bg/80 backdrop-blur-md py-3.5 px-6 lg:px-10 mt-6">
        <div className="max-w-[1480px] mx-auto flex flex-wrap items-center justify-between gap-4 font-mono text-[11px] text-reb-text-muted">
          <div className="flex flex-wrap items-center gap-5">
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-reb-mint" />
              NIST FIPS 203: ML-KEM-1024
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-reb-pink" />
              FIPS 204: ML-DSA-87
            </span>
            <span className="flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full bg-reb-periwinkle" />
              SHAKE-256 + x/rdk Native DA Router
            </span>
            {vault.txHistory.length > 0 && (
              <span className="flex items-center gap-1.5 text-reb-mint">
                <KeyRound className="w-3 h-3" />
                Last Tx: {vault.txHistory[0].txHash.slice(0, 10)}... ({vault.txHistory[0].action})
              </span>
            )}
          </div>
          <div className="flex items-center gap-3 text-reb-text-dim">
            <Cpu className="w-3.5 h-3.5 text-reb-mint" />
            <span>
              QoreChain Diana Testnet ({vault.chainId}) •{' '}
              {vault.contractAddress
                ? `Vault: ${vault.contractAddress.slice(0, 8)}...`
                : tr('no contract configured', 'sin contrato configurado')}
            </span>
          </div>
        </div>
      </footer>
    </div>
  );
}

export default App;
