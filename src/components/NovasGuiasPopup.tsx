import { ArrowRight, BellRing, X } from 'lucide-react';
import {
  formatNovasGuiasHeadline,
  type NovasGuiasAlertData,
} from '../utils/novasGuiasTracker.ts';

interface NovasGuiasPopupProps {
  alert: NovasGuiasAlertData | null;
  onAcknowledge: () => void;
  onOpenCity: (cityId: string) => void;
  onOpenPagamento: () => void;
}

export function NovasGuiasPopup({
  alert,
  onAcknowledge,
  onOpenCity,
  onOpenPagamento,
}: NovasGuiasPopupProps) {
  if (!alert) return null;

  const headline = formatNovasGuiasHeadline(alert.totalNovas, alert.totalCidades);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={headline}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onAcknowledge}
    >
      <div
        className="flex max-h-[85vh] w-full max-w-[460px] flex-col overflow-hidden rounded-xl border border-[var(--emerald)]/40 bg-[var(--surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border)] px-5 py-4">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[var(--emerald)]/12 text-[var(--emerald)]">
              <BellRing className="h-4.5 w-4.5" />
            </div>
            <div>
              <h2 className="text-[16px] leading-snug font-semibold text-[var(--text)]">
                {headline}
              </h2>
              <p className="mt-0.5 text-[12px] text-[var(--muted)]">
                Novos lançamentos encontrados em relação à última consulta salva.
              </p>
            </div>
          </div>

          <button
            type="button"
            aria-label="Fechar aviso"
            onClick={onAcknowledge}
            className="rounded-md p-1 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="max-h-64 divide-y divide-[var(--border)] overflow-y-auto px-5 py-1">
          {alert.cidades.map((cidade) => (
            <button
              key={cidade.cityId}
              type="button"
              onClick={() => onOpenCity(cidade.cityId)}
              className="flex w-full items-center justify-between gap-3 py-2.5 text-left transition-colors hover:opacity-80"
            >
              <span className="truncate text-[13px] font-medium text-[var(--text)]">
                {cidade.cityNomeUf}
              </span>
              <span className="inline-flex shrink-0 items-center gap-2">
                <span className="rounded border border-[var(--emerald)]/35 bg-[var(--emerald)]/10 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--emerald)]">
                  +{cidade.novasCount} {cidade.novasCount === 1 ? 'guia' : 'guias'}
                </span>
                <ArrowRight className="h-3.5 w-3.5 text-[var(--blue)]" />
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface-raised)]/40 px-5 py-3">
          <button
            type="button"
            onClick={onAcknowledge}
            className="inline-flex h-8.5 items-center rounded-lg border border-[var(--border-primary)] bg-[var(--surface)] px-3.5 text-[12.5px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)]"
          >
            Entendi
          </button>
          <button
            type="button"
            onClick={onOpenPagamento}
            className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 text-[12.5px] font-semibold text-white hover:bg-[var(--accent-hover)]"
          >
            <span>Ver em Pagamento</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
