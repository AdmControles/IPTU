import { useRef } from 'react';
import {
  ChevronRight,
  MapPin,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  X,
} from 'lucide-react';
import type { CityEntry } from '../data/cities.ts';
import {
  formatBRL,
  isBrfCnpjOrName,
  TAX_TYPE_OPTIONS,
  type OwnershipFilter,
  type TaxTypeId,
} from '../utils/formatters.ts';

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
  taxTypes?: TaxTypeId[];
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
      title: 'Exibir todos os municípios (BRF e terceiros)',
    },
    {
      id: 'PROPRIO' as const,
      label: 'Próprio',
      count: counts.proprio,
      title: 'Somente guias em CNPJ da BRF',
    },
    {
      id: 'LOCADO' as const,
      label: 'Locado',
      count: counts.locado,
      title: 'Guias em CNPJ que não é da BRF',
    },
  ];

  const activeIndex = Math.max(
    0,
    options.findIndex((opt) => opt.id === value),
  );

  return (
    <div
      role="radiogroup"
      aria-label="Filtrar por vínculo Próprio ou Locado"
      className="relative grid grid-cols-3 rounded-lg bg-[var(--surface-subtle)] p-0.5"
    >
      <div
        aria-hidden="true"
        className="pointer-events-none absolute top-0.5 bottom-0.5 left-0.5 w-[calc((100%-4px)/3)] rounded-[6px] bg-[var(--surface-card)] shadow-xs transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)]"
        style={{ transform: `translateX(${activeIndex * 100}%)` }}
      />

      {options.map((opt) => {
        const isActive = opt.id === value;
        return (
          <button
            key={opt.id}
            type="button"
            role="radio"
            aria-checked={isActive}
            title={opt.title}
            onClick={() => onChange(opt.id)}
            className={`relative z-[1] flex h-8 min-w-0 items-center justify-center gap-1 rounded-[6px] px-1.5 text-[11.5px] whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${
              isActive
                ? 'font-semibold text-[var(--text-primary)]'
                : 'font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <span className="truncate">{opt.label}</span>
            <span
              className={`font-mono text-[10px] tabular-nums ${
                isActive ? 'font-semibold text-[var(--blue)]' : 'text-[var(--text-muted)]'
              }`}
            >
              {opt.count}
            </span>
          </button>
        );
      })}
    </div>
  );
}

interface TaxTypeMultiFilterProps {
  selected: TaxTypeId[];
  onChange: (next: TaxTypeId[]) => void;
  counts: Record<TaxTypeId, number>;
}

const ALWAYS_VISIBLE_TAX_TYPES: TaxTypeId[] = ['IPTU', 'LIXO', 'ISS'];

export function TaxTypeMultiFilter({
  selected,
  onChange,
  counts,
}: TaxTypeMultiFilterProps) {
  const visibleOptions = TAX_TYPE_OPTIONS.filter(
    (opt) =>
      ALWAYS_VISIBLE_TAX_TYPES.includes(opt.id) ||
      (counts[opt.id] ?? 0) > 0 ||
      selected.includes(opt.id),
  );

  const totalCount = Object.values(counts).reduce((acc, n) => acc + n, 0);
  const allSelected = selected.length === 0;

  function toggleType(id: TaxTypeId) {
    if (selected.includes(id)) {
      onChange(selected.filter((item) => item !== id));
      return;
    }
    const next = [...selected, id];
    const activeAvailable = visibleOptions
      .filter((opt) => (counts[opt.id] ?? 0) > 0)
      .map((opt) => opt.id);
    if (
      activeAvailable.length > 0 &&
      activeAvailable.every((availId) => next.includes(availId))
    ) {
      onChange([]);
      return;
    }
    onChange(next);
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2 px-0.5">
        <span className="text-[11px] font-medium text-[var(--text-muted)]">
          Tipo de guia
        </span>
        {!allSelected && (
          <button
            type="button"
            onClick={() => onChange([])}
            className="text-[11px] font-medium text-[var(--blue)] hover:underline whitespace-nowrap"
          >
            Ver todos
          </button>
        )}
      </div>

      <div
        role="group"
        aria-label="Filtrar por tipo de taxa (seleção múltipla)"
        className="flex flex-wrap gap-1.5"
      >
        <button
          type="button"
          aria-pressed={allSelected}
          onClick={() => onChange([])}
          className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${
            allSelected
              ? 'bg-[var(--accent-primary)] font-semibold text-white'
              : 'bg-[var(--surface-subtle)] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
          }`}
        >
          <span>Todos</span>
          {totalCount > 0 && (
            <span
              className={`font-mono text-[10px] tabular-nums ${
                allSelected ? 'text-blue-100/90' : 'text-[var(--text-muted)]'
              }`}
            >
              {totalCount}
            </span>
          )}
        </button>

        {visibleOptions.map((opt) => {
          const isSelected = selected.includes(opt.id);
          const count = counts[opt.id] ?? 0;
          const isEmpty = count === 0 && !isSelected;

          return (
            <button
              key={opt.id}
              type="button"
              aria-pressed={isSelected}
              disabled={isEmpty && totalCount > 0}
              onClick={() => toggleType(opt.id)}
              title={
                isSelected
                  ? `Remover filtro ${opt.label}`
                  : `Filtrar ${opt.label} (pode combinar com outros)`
              }
              className={`inline-flex h-7 items-center gap-1 rounded-md px-2.5 text-[11px] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-[var(--accent-primary)] ${
                isSelected
                  ? 'bg-[var(--accent-primary)] font-semibold text-white'
                  : isEmpty && totalCount > 0
                    ? 'cursor-not-allowed bg-[var(--surface-subtle)]/55 font-normal text-[var(--text-muted)]/65'
                    : 'bg-[var(--surface-subtle)] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              <span>{opt.label}</span>
              {count > 0 && (
                <span
                  className={`font-mono text-[10px] tabular-nums ${
                    isSelected ? 'text-blue-100/90' : 'text-[var(--text-muted)]'
                  }`}
                >
                  {count}
                </span>
              )}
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
  selectedTaxTypes: TaxTypeId[];
  onSelectedTaxTypesChange: (next: TaxTypeId[]) => void;
  taxTypeCounts: Record<TaxTypeId, number>;
  collapsed: boolean;
  onToggleCollapse: () => void;
  onExpand: () => void;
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
  selectedTaxTypes,
  onSelectedTaxTypesChange,
  taxTypeCounts,
  collapsed,
  onToggleCollapse,
  onExpand,
  citySummaries,
  loadingCity,
  loadingCities = {},
  onlyOpenGuides = false,
  isCheckingOpenGuides = false,
}: MunicipiosPanelProps) {
  const awaitingMouseLeaveRef = useRef(false);

  function handleCollapseClick() {
    if (!collapsed) {
      awaitingMouseLeaveRef.current = true;
    } else {
      awaitingMouseLeaveRef.current = false;
    }
    onToggleCollapse();
  }

  function handleMouseEnter() {
    if (collapsed && !awaitingMouseLeaveRef.current) {
      onExpand();
    }
  }

  function handleMouseLeave() {
    awaitingMouseLeaveRef.current = false;
  }

  if (collapsed) {
    return (
      <aside
        aria-label="Cidades recolhido"
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        className="portal-menu-2 z-[5] hidden w-14 shrink-0 flex-col items-center border-r transition-[width] duration-200 ease-out md:flex md:h-full"
      >
        <div className="flex w-full items-center justify-center border-b border-[var(--border-subtle)] px-2 py-3">
          <button
            type="button"
            onClick={handleCollapseClick}
            aria-label="Expandir painel de cidades"
            title="Expandir painel de cidades"
            className="inline-flex items-center justify-center rounded-lg p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--blue)]"
          >
            <PanelLeftOpen className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>

        <button
          type="button"
          onClick={handleCollapseClick}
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

  const hasAnyFilter =
    ownershipFilter !== 'TODOS' ||
    selectedTaxTypes.length > 0 ||
    filterText.trim().length > 0;

  return (
    <aside
      aria-label="Cidades"
      onMouseEnter={handleMouseEnter}
      onMouseLeave={handleMouseLeave}
      className="portal-menu-2 z-[5] hidden w-60 shrink-0 flex-col border-r transition-[width] duration-200 ease-out md:flex md:h-full lg:w-68 xl:w-76"
    >
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3.5 py-3">
        <div className="flex items-baseline gap-2">
          <span className="text-[12.5px] font-bold tracking-tight text-[var(--text-primary)]">
            Cidades
          </span>
          <span className="font-mono text-[11.5px] tabular-nums text-[var(--text-muted)]">
            {filteredCities.length}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {hasAnyFilter && (
            <button
              type="button"
              onClick={() => {
                onFilterChange('');
                onOwnershipFilterChange('TODOS');
                onSelectedTaxTypesChange([]);
              }}
              className="rounded-md px-2 py-1 text-[11px] font-medium text-[var(--blue)] transition-colors hover:bg-[var(--accent-soft)] whitespace-nowrap"
            >
              Limpar
            </button>
          )}
          <button
            type="button"
            onClick={handleCollapseClick}
            aria-label="Recolher painel de cidades"
            title="Recolher painel de cidades"
            className="inline-flex shrink-0 items-center justify-center rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <PanelLeftClose className="h-4 w-4" strokeWidth={1.8} />
          </button>
        </div>
      </div>

      {/* Área de filtros limpa e unificada */}
      <div className="space-y-3 border-b border-[var(--border-subtle)] px-3 py-3">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]"
          />
          <input
            type="text"
            aria-label="Filtrar cidade ou UF"
            value={filterText}
            onChange={(e) => onFilterChange(e.target.value)}
            placeholder="Buscar cidade ou titular..."
            className="h-8 w-full rounded-lg bg-[var(--surface-subtle)] pr-7 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] transition-colors focus:bg-[var(--surface-card)] focus:ring-1 focus:ring-[var(--accent-primary)] focus:outline-none"
          />
          {filterText && (
            <button
              type="button"
              aria-label="Limpar busca"
              onClick={() => onFilterChange('')}
              className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-[var(--text-muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <OwnershipSegmentedFilter
          value={ownershipFilter}
          onChange={onOwnershipFilterChange}
          counts={ownershipCounts}
        />

        <TaxTypeMultiFilter
          selected={selectedTaxTypes}
          onChange={onSelectedTaxTypesChange}
          counts={taxTypeCounts}
        />
      </div>

      <nav
        aria-label="Lista de municípios"
        className="flex-1 space-y-0.5 overflow-y-auto px-2 py-2"
      >
        {filteredCities.length === 0 ? (
          <p className="mx-auto mt-6 max-w-[220px] p-2.5 text-center text-[12px] leading-relaxed text-[var(--text-muted)]">
            {onlyOpenGuides && isCheckingOpenGuides && !filterText.trim()
              ? 'Verificando guias nos portais...'
              : filterText.trim()
                ? (
                  <>
                    Nenhuma cidade encontrada para{' '}
                    <strong className="text-[var(--text-primary)]">{filterText}</strong>.
                  </>
                )
                : selectedTaxTypes.length > 0
                  ? 'Nenhuma cidade possui guias para os tipos selecionados.'
                  : ownershipFilter === 'PROPRIO'
                    ? 'Nenhuma cidade própria listada.'
                    : ownershipFilter === 'LOCADO'
                      ? 'Nenhuma cidade locada listada.'
                      : 'Nenhuma cidade disponível.'}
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
              ? `${qtdGuias} lanç. · parcial`
              : `${qtdGuias} ${qtdGuias === 1 ? 'guia' : 'guias'}`;

            return (
              <button
                key={city.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelectCity(city.id)}
                className={`group flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2.5 text-left transition-colors ${
                  isSelected
                    ? 'bg-[var(--accent-primary)] text-white'
                    : 'text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`truncate text-[13px] ${
                        isSelected
                          ? 'font-semibold text-white'
                          : 'font-medium text-[var(--text-primary)]'
                      }`}
                    >
                      {city.nome}/{city.uf}
                    </span>
                    <span
                      className={`shrink-0 font-mono text-[12px] tabular-nums ${
                        hasOverdue
                          ? isSelected
                            ? 'font-semibold text-red-200'
                            : 'font-semibold text-[var(--danger)]'
                          : isSelected
                            ? 'font-semibold text-white'
                            : isParcial
                              ? 'font-medium text-[var(--orange)]'
                              : valorTotal > 0
                                ? 'font-medium text-[var(--text-primary)]'
                                : 'font-normal text-[var(--text-muted)]'
                      }`}
                    >
                      {((city.id === 'florianopolis' && loadingCity) ||
                        Boolean(loadingCities[city.id])) &&
                      !summary
                        ? '...'
                        : formatBRL(valorTotal)}
                    </span>
                  </div>

                  <div
                    className={`flex items-center gap-x-1.5 text-[11px] leading-snug ${
                      isSelected ? 'text-blue-100/85' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <span
                      className={`font-mono whitespace-nowrap tabular-nums ${
                        !isSelected && isParcial ? 'text-[var(--orange)]' : ''
                      }`}
                    >
                      {guiasLabel}
                    </span>
                    {hasOverdue && (
                      <>
                        <span aria-hidden="true" className="opacity-55">·</span>
                        <span
                          className={`font-semibold whitespace-nowrap ${
                            isSelected ? 'text-red-200' : 'text-[var(--danger)]'
                          }`}
                        >
                          vencida
                        </span>
                      </>
                    )}
                    {valorTotal > 0 && titular && (
                      <>
                        <span aria-hidden="true" className="opacity-55">·</span>
                        <span className="truncate">{titular}</span>
                      </>
                    )}
                  </div>
                </div>

                <ChevronRight
                  className={`h-3.5 w-3.5 shrink-0 transition-transform ${
                    isSelected
                      ? 'text-blue-100'
                      : 'text-[var(--text-muted)] opacity-0 group-hover:translate-x-0.5 group-hover:opacity-75'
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
