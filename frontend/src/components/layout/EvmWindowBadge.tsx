import React from 'react';
import { describeEvmWindowProblem, windowBlocksTarget, type EvmWindowStatus } from '@sdk/evmWindow';
import { useI18n } from '@/i18n/context';

export interface EvmWindowBadgeProps {
  readonly window: EvmWindowStatus | null;
  readonly enforced: boolean;
  readonly contract: string | undefined;
  readonly onRefresh: () => void;
  /** QoreX opens a one-off window, scoped to the called contract, inside each approval. */
  readonly managedByWallet?: boolean;
}

/**
 * QoreChain EVM authorisation window of the connected wallet. Green only when the window can call
 * the SynapseQ contract AND is bounded to it ("ventana EVM acotada"); amber when it works but is
 * unbounded; pink when the next transaction would be refused by the EVM lane.
 */
export function EvmWindowBadge({ window: win, enforced, contract, onRefresh, managedByWallet = false }: EvmWindowBadgeProps): React.JSX.Element | null {
  const { tr } = useI18n();
  if (!enforced || !contract) return null;

  let tone = 'border-reb-pink/60 text-reb-pink';
  let label = tr('EVM Window: ?', 'Ventana EVM: ?');
  let title = tr(
    'Could not read the EVM authorisation window (retrying every 30 s).',
    'No se pudo leer la ventana EVM (se reintenta cada 30 s).'
  );

  if (win) {
    const problem = windowBlocksTarget(win, contract);
    if (problem && managedByWallet) {
      // No covering window, but QoreX will open one for this single transaction, scoped to the contract
      tone = 'border-reb-mint/60 text-reb-mint';
      label = tr('EVM Window: per transaction (QoreX)', 'Ventana EVM: por transacción (QoreX)');
      title = tr(
        `QoreX opens a one-off window for each transaction, scoped to ${contract}, inside the same approval. No window needs to be opened beforehand.`,
        `QoreX abre una ventana para cada transacción, acotada a ${contract}, dentro de la misma aprobación. No hace falta abrir una ventana antes.`
      );
    } else if (problem) {
      label =
        problem === 'no-window'
          ? tr('No EVM Window', 'Sin ventana EVM')
          : problem === 'exhausted'
            ? tr('EVM Window Exhausted', 'Ventana EVM agotada')
            : tr('EVM Window Out of Scope', 'Ventana EVM fuera de alcance');
      title = describeEvmWindowProblem(problem, contract);
    } else {
      const bounded = win.allowedTargets.length > 0;
      tone = bounded ? 'border-reb-mint/60 text-reb-mint' : 'border-reb-yellow/60 text-reb-yellow';
      label = bounded
        ? tr(
            `EVM Window Bounded • ${win.remainingTxs} tx • ${win.remainingBlocks} blocks`,
            `Ventana EVM acotada • ${win.remainingTxs} tx • ${win.remainingBlocks} bloques`
          )
        : tr(
            `EVM Window UNBOUNDED • ${win.remainingTxs} tx • ${win.remainingBlocks} blocks`,
            `Ventana EVM SIN ACOTAR • ${win.remainingTxs} tx • ${win.remainingBlocks} bloques`
          );
      title = bounded
        ? tr(
            `Only admits calls to ${win.allowedTargets.join(', ')}.`,
            `Solo admite llamadas a ${win.allowedTargets.join(', ')}.`
          )
        : tr(
            `Admits calls to any contract. Recommended: reopen bounded to ${contract}.`,
            `Admite llamadas a cualquier contrato. Recomendado: reabrirla restringida a ${contract}.`
          );
    }
  }

  return (
    <button
      type="button"
      onClick={onRefresh}
      title={title}
      aria-label={`${label}. ${title}`}
      className={`hidden lg:flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-reb-surface/80 border font-mono text-[10px] whitespace-nowrap cursor-pointer ${tone}`}
    >
      {label}
    </button>
  );
}
