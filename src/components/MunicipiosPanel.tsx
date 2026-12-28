import {
  Building2,
  ChevronRight,
  KeyRound,
  Layers,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
} from 'lucide-react';
import type { CityEntry } from '../data/cities.ts';
import { formatBRL, isBrfCnpjOrName, type OwnershipFilter } from '../utils/formatters.ts';

export interface OwnershipSummaryBucket {
  hasMatch: boolean;
  valorTotal: number;
  qtdGuias: number;
  titular: string | null;
  hasOverdue: boolean;
  overdueCount: number;
}

export interface CitySummaryInfo {
  valorTotal: number;
  qtdGuias: number;
  titular: string | null;
  parcial?: boolean;
  hasOverdue?: boolean;
  overdueCount?: number;
  proprio?: OwnershipSummaryBucket;
  locado?: OwnershipSummaryBucket;
}

interface OwnershipSegmentedFilterProps {
  value: OwnershipFilter;
  onChange: (next: OwnershipFilter) => void;
  counts: {
    todos: number;
    proprio: number;
    locado: number;
  };
}

export function OwnershipSegmentedFilter({
  value,
  onChange,
  counts,
}: OwnershipSegmentedFilterProps) {
  const options = [
    {
      id: 'TODOS' as const,
      label: 'Todos',
      count: counts.todos,
      Icon: Layers,
      title: 'Exibir todos os municípios (BRF e terceiros)',
    },
    {
      id: 'PROPRIO' as const,
      label: 'Próprio',
      count: counts.proprio,
      Icon: Building2,
      title: 'Somente guias em CNPJ da BRF',
    },
    {
      id: 'LOCADO' as const,
      label: 'Locado',
      count: counts.locado,
      Icon: KeyRound,
      title: 'Guias em CNPJ que não é da BRF',
    },
  ];

  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.id === value),
  );

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[10.5px] font-semibold tracking-[0.06em] text-[var(--text-secondary)] uppercase">
          Vínculo
        </span>
        <span className="truncate text-[10px] font-medium text-[var(--text-muted)]">
          {value === 'PROPRIO'
            ? 'CNPJ BRF'
            : value === 'LOCADO'
              ? 'Outros CNPJs'
              : 'BRF e terceiros'}
        </span>
      </div>

      <div
        role="radiogroup"
        aria-label="Filtrar por vínculo Próprio ou Locado"
        className="relative grid grid-cols-3 rounded-[10px] border border-[var(--border-primary)] bg-[var(--surface-subtle)] p-1 shadow-[inset_0_1px_2px_rgba(15,23,42,0.06)]"
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-8px)/3)] rounded-[7px] border border-[var(--border-primary)] bg-[var(--surface-card)] shadow-[0_1px_4px_rgba(15,23,42,0.12)] transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{ transform: `translateX(${activeIndex * 100}%)` }}
        >
          <span className="absolute right-3 bottom-0 left-3 h-[2px] rounded-full bg-[var(--accent-primary)]" />
        </div>

        {options.map((opt) => {
          const isActive = opt.id === value;
          const Icon = opt.Icon;
          return (
            <button
              key={opt.id}
              type="button"
              role="radio"
              aria-checked={isActive}
              title={opt.title}
              onClick={() => onChange(opt.id)}
              className={`relative z-[1] flex min-w-0 flex-col items-center justify-center gap-0.5 rounded-[7px] px-1 py-1.5 transition-colors focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${
                isActive
                  ? 'text-[var(--blue)]'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span className="flex items-center justify-center gap-1 whitespace-nowrap">
                <Icon
                  className={`h-3 w-3 shrink-0 transition-transform duration-200 ${
                    isActive ? 'scale-105 text-[var(--blue)]' : 'text-[var(--text-muted)]'
                  }`}
                  strokeWidth={1.9}
                />
                <span className="text-[11px] font-semibold tracking-tight">{opt.label}</span>
              </span>
              <span
                className={`font-mono text-[10px] leading-none tabular-nums ${
                  isActive
                    ? 'font-semibold text-[var(--blue)]'
                    : 'text-[var(--text-muted)]'
                }`}
              >
                {opt.count}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function matchesCityOwnership(
  city: CityEntry,
  summary: CitySummaryInfo | undefined,
  ownershipFilter: OwnershipFilter,
): boolean {
  if (ownershipFilter === 'TODOS') return true;
  if (summary?.proprio || summary?.locado) {
    return ownershipFilter === 'PROPRIO'
      ? Boolean(summary.proprio?.hasMatch)
      : Boolean(summary.locado?.hasMatch);
  }
  if (summary?.titular) {
    const isBrf = isBrfCnpjOrName(null, summary.titular);
    return ownershipFilter === 'PROPRIO' ? isBrf : !isBrf;
  }
  if (city.titulares.length > 0) {
    const hasBrf = city.titulares.some((t) => isBrfCnpjOrName(t.documento, t.titular));
    const hasNonBrf = city.titulares.some((t) => !isBrfCnpjOrName(t.documento, t.titular));
    return ownershipFilter === 'PROPRIO' ? hasBrf : hasNonBrf;
  }
  return ownershipFilter === 'LOCADO';
}

export function resolveCityDisplayMetrics(
  summary: CitySummaryInfo | undefined,
  ownershipFilter: OwnershipFilter,
): {
  valorTotal: number;
  qtdGuias: number;
  titular: string | null;
  hasOverdue: boolean;
  parcial: boolean;
} {
  if (!summary) {
    return {
      valorTotal: 0,
      qtdGuias: 0,
      titular: null,
      hasOverdue: false,
      parcial: false,
    };
  }
  if (ownershipFilter === 'PROPRIO' && summary.proprio) {
    return {
      valorTotal: summary.proprio.valorTotal,
      qtdGuias: summary.proprio.qtdGuias,
      titular: summary.proprio.titular ?? summary.titular,
      hasOverdue: summary.proprio.hasOverdue,
      parcial: Boolean(summary.parcial),
    };
  }
  if (ownershipFilter === 'LOCADO' && summary.locado) {
    return {
      valorTotal: summary.locado.valorTotal,
      qtdGuias: summary.locado.qtdGuias,
      titular: summary.locado.titular ?? summary.titular,
      hasOverdue: summary.locado.hasOverdue,
      parcial: Boolean(summary.parcial),
    };
  }
  return {
    valorTotal: summary.valorTotal,
    qtdGuias: summary.qtdGuias,
    titular: summary.titular,
    hasOverdue: Boolean(summary.hasOverdue),
    parcial: Boolean(summary.parcial),
  };
}

interface MunicipiosPanelProps {
  cities: CityEntry[];
  selectedCityId: string | null;
  onSelectCity: (cityId: string) => void;
  filterText: string;
  onFilterChange: (value: string) => void;
  ownershipFilter: OwnershipFilter;
  onOwnershipFilterChange: (value: OwnershipFilter) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  citySummaries: Record<string, CitySummaryInfo>;
  loadingCity: boolean;
  loadingCities?: Record<string, boolean>;
  onlyOpenGuides?: boolean;
  isCheckingOpenGuides?: boolean;
}

export function MunicipiosPanel({
  cities,
  selectedCityId,
  onSelectCity,
  filterText,
  onFilterChange,
  ownershipFilter,
  onOwnershipFilterChange,
  collapsed,
  onToggleCollapse,
  citySummaries,
  loadingCity,
  loadingCities = {},
  onlyOpenGuides = false,
  isCheckingOpenGuides = false,
}: MunicipiosPanelProps) {
  if (collapsed) {
    return (
      <aside
        aria-label="Cidades recolhido"
        className="portal-menu-2 z-[5] hidden w-14 shrink-0 flex-col items-center border-r transition-[width] duration-200 ease-out md:flex md:h-full"
      >
        <div className="flex w-full items-center justify-center border-b border-[var(--border-primary)] px-2 py-3">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-label="Expandir painel de cidades"
            title="Expandir painel de cidades"
            className="inline-flex items-center justify-center rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--blue)]"
          >
            <PanelLeftOpen className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Abrir lista de cidades"
          title="Abrir lista de cidades"
          className="flex w-full flex-1 flex-col items-center gap-3 pt-4 text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
        >
          <MapPin className="h-4 w-4 shrink-0 text-[var(--blue)]" strokeWidth={1.8} />
          <span className="[writing-mode:vertical-rl] rotate-180 text-[11px] font-bold tracking-[0.08em] uppercase">
            Cidades
          </span>
        </button>
      </aside>
    );
  }

  const normalizedFilter = filterText.trim().toLowerCase();
  const textFilteredCities = cities.filter((c) => {
    if (!normalizedFilter) return true;
    const summary = citySummaries[c.id];
    const titularesText = c.titulares.map((t) => `${t.documento} ${t.titular}`).join(' ');
    const imoveisText = c.imoveis
      .slice(0, 50)
      .map((im) => `${im.cadastroPrefeitura} ${im.nomeImovel}`)
      .join(' ');
    return `${c.nome}/${c.uf} ${c.nome} ${c.uf} ${c.inscricaoPadrao ?? ''} ${summary?.titular ?? ''} ${titularesText} ${imoveisText}`
      .toLowerCase()
      .includes(normalizedFilter);
  });

  const ownershipCounts = {
    todos: textFilteredCities.length,
    proprio: textFilteredCities.filter((c) =>
      matchesCityOwnership(c, citySummaries[c.id], 'PROPRIO'),
    ).length,
    locado: textFilteredCities.filter((c) =>
      matchesCityOwnership(c, citySummaries[c.id], 'LOCADO'),
    ).length,
  };

  const filteredCities = textFilteredCities
    .filter((c) => matchesCityOwnership(c, citySummaries[c.id], ownershipFilter))
    .sort((a, b) => {
      if (a.id === 'florianopolis' && ownershipFilter !== 'LOCADO') return -1;
      if (b.id === 'florianopolis' && ownershipFilter !== 'LOCADO') return 1;
      const aMetrics = resolveCityDisplayMetrics(citySummaries[a.id], ownershipFilter);
      const bMetrics = resolveCityDisplayMetrics(citySummaries[b.id], ownershipFilter);
      const aVal = aMetrics.valorTotal;
      const bVal = bMetrics.valorTotal;
      if ((aVal > 0) !== (bVal > 0)) return aVal > 0 ? -1 : 1;
      if (aVal !== bVal) return bVal - aVal;
      if (a.hasData !== b.hasData) return a.hasData ? -1 : 1;
      return a.nome.localeCompare(b.nome, 'pt-BR');
    });

  return (
    <aside
      aria-label="Cidades"
      className="portal-menu-2 z-[5] hidden w-60 shrink-0 flex-col border-r transition-[width] duration-200 ease-out md:flex md:h-full lg:w-68 xl:w-76"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-primary)] px-3 py-3">
        <div className="flex items-center gap-2 px-1">
          <span className="text-xs font-bold tracking-wider text-[var(--text-secondary)] uppercase">
            Cidades
          </span>
          <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--text-primary)]">
            {filteredCities.length}
          </span>
        </div>

        <button
          type="button"
          onClick={onToggleCollapse}
          aria-label="Recolher painel de cidades"
          title="Recolher painel de cidades"
          className="inline-flex shrink-0 items-center justify-center rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--blue)]"
        >
          <PanelLeftClose className="h-4 w-4" strokeWidth={1.8} />
        </button>
      </div>

      <div className="space-y-2.5 border-b border-[var(--border-subtle)] px-3 py-2.5">
        <input
          type="search"
          aria-label="Filtrar cidade ou UF"
          value={filterText}
          onChange={(e) => onFilterChange(e.target.value)}
          placeholder="Filtrar cidade, UF ou titular..."
          className="h-8 w-full rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
        />

        <OwnershipSegmentedFilter
          value={ownershipFilter}
          onChange={onOwnershipFilterChange}
          counts={ownershipCounts}
        />
      </div>

      <nav
        aria-label="Lista de municípios"
        className="flex-1 space-y-1.5 overflow-y-auto px-2.5 pt-2.5 pb-3"
      >
        {filteredCities.length === 0 ? (
          <p className="mx-auto mt-5 max-w-[240px] p-2.5 text-center text-xs leading-relaxed text-[var(--text-secondary)]">
            {onlyOpenGuides && isCheckingOpenGuides && !filterText.trim()
              ? 'Verificando guias nos portais...'
              : filterText.trim()
                ? (
                  <>
                    Nenhuma cidade encontrada para{' '}
                    <strong className="text-[var(--text-primary)]">{filterText}</strong>.
                  </>
                )
                : ownershipFilter === 'PROPRIO'
                  ? 'Nenhuma cidade própria (CNPJ BRF) listada no momento.'
                  : ownershipFilter === 'LOCADO'
                    ? 'Nenhuma cidade locada (outros CNPJs) listada no momento.'
                    : 'Nenhuma cidade disponível para exibição.'}
          </p>
        ) : (
          filteredCities.map((city) => {
            const isSelected = selectedCityId === city.id;
            const summary = citySummaries[city.id];
            const metrics = resolveCityDisplayMetrics(summary, ownershipFilter);
            const valorTotal = metrics.valorTotal;
            const qtdGuias = metrics.qtdGuias;
            const titular = metrics.titular;
            const isParcial = metrics.parcial;
            const hasOverdue = metrics.hasOverdue;
            const guiasLabel = isParcial
              ? `${qtdGuias} ${qtdGuias === 1 ? 'lançamento' : 'lançamentos'} · parcial`
              : `${qtdGuias} ${qtdGuias === 1 ? 'guia' : 'guias'}`;

            return (
              <button
                key={city.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectCity(city.id)}
                className={`group flex w-full items-center justify-between gap-2.5 rounded-lg border px-3 py-2.5 text-left transition-all ${
                  isSelected
                    ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)] text-white shadow-sm'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-card)] text-[var(--text-primary)] hover:border-[var(--border-primary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <MapPin
                      className={`h-3.5 w-3.5 shrink-0 ${
                        isSelected
                          ? hasOverdue
                            ? 'text-red-200'
                            : 'text-blue-100'
                          : hasOverdue
                            ? 'text-[var(--danger)]'
                            : isParcial
                              ? 'text-[var(--orange)]'
                              : valorTotal > 0
                                ? 'text-[var(--blue)]'
                                : 'text-[var(--text-muted)]'
                      }`}
                      strokeWidth={1.8}
                    />
                    <span
                      className={`truncate text-[13px] ${
                        isSelected
                          ? 'font-semibold text-white'
                          : 'font-medium text-[var(--text-primary)]'
                      }`}
                    >
                      {city.nome}/{city.uf}
                    </span>
                  </div>

                  <p
                    className={`flex flex-wrap items-center gap-x-1.5 pl-5.5 text-[11px] leading-snug ${
                      isSelected ? 'text-blue-100/90' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <span className="whitespace-nowrap">
                      {isParcial ? 'Parcial:' : 'Total:'}{' '}
                      <span
                        className={`font-mono tabular-nums ${
                          hasOverdue
                            ? isSelected
                              ? 'font-semibold text-red-200'
                              : 'font-semibold text-[var(--danger)]'
                            : isSelected
                              ? 'font-medium text-white'
                              : isParcial
                                ? 'font-medium text-[var(--orange)]'
                                : valorTotal > 0
                                  ? 'font-medium text-[var(--text-primary)]'
                                  : 'font-medium text-[var(--text-muted)]'
                        }`}
                      >
                        {((city.id === 'florianopolis' && loadingCity) ||
                          Boolean(loadingCities[city.id])) &&
                        !summary
                          ? '...'
                          : formatBRL(valorTotal)}
                      </span>
                    </span>
                    <span aria-hidden="true" className="opacity-60">·</span>
                    <span
                      className={`font-mono whitespace-nowrap tabular-nums ${
                        !isSelected && isParcial ? 'text-[var(--orange)]' : ''
                      }`}
                    >
                      {guiasLabel}
                    </span>
                    {hasOverdue && (
                      <>
                        <span aria-hidden="true" className="opacity-60">·</span>
                        <span
                          className={`font-semibold whitespace-nowrap ${
                            isSelected ? 'text-red-200' : 'text-[var(--danger)]'
                          }`}
                        >
                          vencida
                        </span>
                      </>
                    )}
                  </p>

                  {valorTotal > 0 && titular && (
                    <p
                      className={`truncate pl-5.5 text-[11px] leading-snug ${
                        isSelected ? 'text-blue-100/85' : 'text-[var(--text-muted)]'
                      }`}
                    >
                      Titular:{' '}
                      <span className={isSelected ? 'text-white' : 'text-[var(--text-primary)]'}>
                        {titular}
                      </span>
                    </p>
                  )}
                </div>

                <ChevronRight
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                    isSelected
                      ? 'text-blue-100'
                      : 'text-[var(--text-muted)] opacity-60 group-hover:translate-x-0.5 group-hover:opacity-100'
                  }`}
                />
              </button>
            );
          })
        )}
      </nav>
    </aside>
  );
}

