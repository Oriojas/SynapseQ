import React, { useState } from 'react';
import { Check, ShieldQuestion, X } from 'lucide-react';
import type { OnChainPart } from '@/hooks/useSynapseVault';
import { useI18n } from '@/i18n/context';

export interface PendingPartsPanelProps {
  readonly parts: readonly OnChainPart[];
  readonly onAccept: (partId: `0x${string}`) => Promise<void>;
  readonly onReject: (partId: `0x${string}`) => Promise<void>;
}

const ZONES = ['NEURAL', 'OCULAR', 'CARDIOVASCULAR', 'LOCOMOTOR', 'ORGAN', 'SUBDERMAL'] as const;
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

/**
 * Audit L-1: parts a manufacturer registered in the connected wallet's name stay PENDING on-chain
 * until the bearer accepts them. Until then they are not in the inventory and cannot be linked to
 * passes; rejecting erases them.
 */
export function PendingPartsPanel({ parts, onAccept, onReject }: PendingPartsPanelProps): React.JSX.Element | null {
  const { tr } = useI18n();
  const [busy, setBusy] = useState<string | null>(null);
  if (parts.length === 0) return null;

  const act = async (partId: `0x${string}`, fn: (id: `0x${string}`) => Promise<void>) => {
    setBusy(partId);
    try {
      await fn(partId);
    } finally {
      setBusy(null);
    }
  };

  return (
    <section
      aria-label={tr('Parts awaiting your acceptance', 'Piezas pendientes de tu aceptación')}
      className="mb-4 rounded-xl border border-reb-yellow/50 bg-[#131B18]/70 backdrop-blur-md p-3.5 flex flex-col gap-2.5"
    >
      <div className="flex items-center gap-2 font-mono text-xs text-reb-yellow">
        <ShieldQuestion className="w-4 h-4" />
        <span className="font-semibold uppercase tracking-wider">
          {tr('Parts awaiting your acceptance', 'Piezas pendientes de tu aceptación')} ({parts.length})
        </span>
      </div>
      <p className="font-mono text-[11px] text-reb-text-muted leading-relaxed">
        {tr(
          'A manufacturer registered these implants in your name. Nothing is added to your on-chain inventory or linkable to passes until you accept. Reject anything you do not recognise.',
          'Un fabricante registró estos implantes a tu nombre. Nada entra a tu inventario on-chain ni se puede vincular a pases hasta que lo aceptes. Rechaza lo que no reconozcas.'
        )}
      </p>
      <ul className="flex flex-col gap-2">
        {parts.map((part) => (
          <li
            key={part.partId}
            className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-reb-border bg-reb-surface-code/70 px-3 py-2"
          >
            <div className="flex flex-col gap-0.5 font-mono text-[11px] min-w-0">
              <span className="text-reb-text-light font-semibold truncate">
                {part.modelName} • {part.serialNumber} • {ZONES[part.zone] ?? part.zone}
              </span>
              <span className="text-reb-text-muted truncate">
                {tr('Manufacturer', 'Fabricante')} {short(part.manufacturer)} • {tr('firmware', 'firmware')} v
                {part.firmwareVersion} {short(part.firmwareHash)} • partId {short(part.partId)}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void act(part.partId, onAccept)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-reb-mint text-reb-bg font-mono text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                <Check className="w-3.5 h-3.5" />
                {busy === part.partId ? '…' : tr('Accept', 'Aceptar')}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => void act(part.partId, onReject)}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-reb-pink text-reb-pink font-mono text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                <X className="w-3.5 h-3.5" />
                {tr('Reject', 'Rechazar')}
              </button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
