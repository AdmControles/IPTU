import { Building2, Home, Layers } from 'lucide-react';

export type DestinacaoFilter = 'PRÓPRIO' | 'LOCADO' | null;

interface DestinacaoFilterBarProps {
  value: DestinacaoFilter;
  onChange: (next: DestinacaoFilter) => void;
  proprioCount: number;
  locadoCount: number;
}

export function DestinacaoFilterBar({
  value,
  onChange,
  proprioCount,
  locadoCount,
}: DestinacaoFilterBarProps) {
  function handleSelect(target: DestinacaoFilter) {
    if (target === null) {
      onChange(null);
      return;
    }
    onChange(value === target ? null : target);
  }

  return (
    <div
      role="group"
      aria-label="Filtrar por tipo de imóvel (Todos, Próprio ou Locado)"
      className="flex max-w-full flex-wrap items-center gap-2"
    >
      <span className="text-[11px] font-semibold text-[var(--text-muted)] whitespace-nowrap">
        Imóvel:
      </span>

      <div className="no-scrollbar inline-flex max-w-full items-center overflow-x-auto overflow-y-hidden rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] p-0.5">
        <button
          type="button"
          aria-pressed={value === null}
          onClick={() => handleSelect(null)}
          title="Exibir tudo unificado"
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 @sm:gap-1.5 @sm:px-2.5 @sm:text-[11.5px] ${
            value === null
              ? 'bg-[var(--accent-primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Layers className="h-3 w-3 shrink-0" strokeWidth={1.9} />
          <span>Todos</span>
        </button>

        <button
          type="button"
          aria-pressed={value === 'PRÓPRIO'}
          onClick={() => handleSelect('PRÓPRIO')}
          title="Filtrar e separar imóveis próprios"
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 @sm:gap-1.5 @sm:px-2.5 @sm:text-[11.5px] ${
            value === 'PRÓPRIO'
              ? 'bg-[var(--accent-primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Home className="h-3 w-3 shrink-0" strokeWidth={1.9} />
          <span>Próprio</span>
          <span
            className={`font-mono text-[10.5px] tabular-nums ${
              value === 'PRÓPRIO' ? 'text-white/90' : 'text-[var(--text-muted)]'
            }`}
          >
            ({proprioCount})
          </span>
        </button>

        <button
          type="button"
          aria-pressed={value === 'LOCADO'}
          onClick={() => handleSelect('LOCADO')}
          title="Filtrar e separar imóveis locados"
          className={`inline-flex h-7 items-center gap-1 rounded px-2 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 @sm:gap-1.5 @sm:px-2.5 @sm:text-[11.5px] ${
            value === 'LOCADO'
              ? 'bg-[var(--accent-primary)] text-white shadow-xs'
              : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <Building2 className="h-3 w-3 shrink-0" strokeWidth={1.9} />
          <span>Locado</span>
          <span
            className={`font-mono text-[10.5px] tabular-nums ${
              value === 'LOCADO' ? 'text-white/90' : 'text-[var(--text-muted)]'
            }`}
          >
            ({locadoCount})
          </span>
        </button>
      </div>
    </div>
  );
}
