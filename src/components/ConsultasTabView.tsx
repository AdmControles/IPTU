import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Database,
  ExternalLink,
  Search,
  Webhook,
} from 'lucide-react';
import type { CityEntry } from '../data/cities.ts';
import {
  buildFailureCatalog,
  getMotivoGroupMeta,
  type CityConsultaInfo,
  type EstrategiaAcao,
} from '../data/consultasFalhas.ts';
import type {
  ConsultaGuiaResponse,
  ConsultaMunicipioResponse,
} from '../types/tributos.ts';
import { formatBRL } from '../utils/formatters.ts';

interface ConsultasTabViewProps {
  cities: CityEntry[];
  floripaData: ConsultaGuiaResponse | null;
  floripaLoading: boolean;
  floripaLiveError: string | null;
  liveMunicipios?: Record<string, ConsultaMunicipioResponse | undefined>;
  liveMunicipioErrors?: Record<string, string | undefined>;
  globalSearch?: string;
  onOpenCityInPagamento: (cityId: string) => void;
}

type EstrategiaFilter = 'TODAS' | EstrategiaAcao;

interface FailureGroupView {
  motivo: string;
  estrategia: EstrategiaAcao;
  estrategiaLabel: string;
  resumoGrupo: string;
  cidades: CityConsultaInfo[];
  imoveisCount: number;
  cnpjsCount: number;
  semInscricaoCount: number;
  parcialCount: number;
  valorParcialTotal: number;
}

export function ConsultasTabView({
  cities,
  floripaData,
  floripaLoading,
  floripaLiveError,
  liveMunicipios = {},
  liveMunicipioErrors = {},
  globalSearch = '',
  onOpenCityInPagamento,
}: ConsultasTabViewProps) {
  const [estrategiaFilter, setEstrategiaFilter] = useState<EstrategiaFilter>('TODAS');
  const [filterText, setFilterText] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [expandedCities, setExpandedCities] = useState<Record<string, boolean>>({});

  const { cityConsultas, overview } = useMemo(
    () =>
      buildFailureCatalog(
        cities,
        floripaData,
        floripaLoading,
        floripaLiveError,
        liveMunicipios,
        liveMunicipioErrors,
      ),
    [cities, floripaData, floripaLoading, floripaLiveError, liveMunicipios, liveMunicipioErrors],
  );

  // Mantém somente as cidades que não deram certo
  const failedCities = useMemo(
    () => cityConsultas.filter((item) => item.acessoStatus === 'SEM_ACESSO'),
    [cityConsultas],
  );

  const partialValueCities = useMemo(
    () => failedCities.filter((c) => c.hasValorParcial && c.valorTotal > 0),
    [failedCities],
  );

  const countParaApi = useMemo(
    () => failedCities.filter((c) => c.estrategia === 'TENTAR_API').length,
    [failedCities],
  );

  const countBuscarDados = useMemo(
    () => failedCities.filter((c) => c.estrategia === 'BUSCAR_DADOS').length,
    [failedCities],
  );

  const normalizedFilter = (filterText || globalSearch).trim().toLowerCase();

  const filteredCities = useMemo(() => {
    return failedCities.filter((item) => {
      if (estrategiaFilter !== 'TODAS' && item.estrategia !== estrategiaFilter) {
        return false;
      }
      if (!normalizedFilter) return true;

      const titularesText = item.titularesLista
        .map((t) => `${t.documento} ${t.titular}`)
        .join(' ');
      const imoveisText = item.imoveis
        .slice(0, 40)
        .map((im) => `${im.cadastroPrefeitura} ${im.nomeImovel}`)
        .join(' ');

      return `${item.city.nome}/${item.city.uf} ${item.motivoCategoria} ${item.motivoCurto} ${item.estrategiaLabel} ${item.requisitoParaLiberar} ${item.portalReferencia} ${titularesText} ${imoveisText}`
        .toLowerCase()
        .includes(normalizedFilter);
    });
  }, [failedCities, estrategiaFilter, normalizedFilter]);

  const failureGroups = useMemo<FailureGroupView[]>(() => {
    const grouped = new Map<string, CityConsultaInfo[]>();
    for (const item of filteredCities) {
      const list = grouped.get(item.motivoCategoria) ?? [];
      list.push(item);
      grouped.set(item.motivoCategoria, list);
    }

    const orderIdx = new Map(overview.motivoBreakdown.map((m, i) => [m.motivo, i]));

    return Array.from(grouped.entries())
      .map(([motivo, cidades]) => {
        const sorted = [...cidades].sort((a, b) => {
          if (Boolean(a.hasValorParcial) !== Boolean(b.hasValorParcial)) {
            return a.hasValorParcial ? -1 : 1;
          }
          if (a.hasInscricao !== b.hasInscricao) {
            return a.hasInscricao ? 1 : -1;
          }
          return a.city.nome.localeCompare(b.city.nome, 'pt-BR');
        });

        const meta = getMotivoGroupMeta(motivo);
        let imoveisCount = 0;
        let cnpjsCount = 0;
        let semInscricaoCount = 0;
        let parcialCount = 0;
        let valorParcialTotal = 0;

        for (const c of sorted) {
          imoveisCount += c.imoveis.length;
          cnpjsCount += c.titularesLista.length;
          if (!c.hasInscricao) semInscricaoCount += 1;
          if (c.hasValorParcial && c.valorTotal > 0) {
            parcialCount += 1;
            valorParcialTotal = Math.round((valorParcialTotal + c.valorTotal) * 100) / 100;
          }
        }

        return {
          motivo,
          estrategia: meta.estrategia,
          estrategiaLabel: meta.estrategiaLabel,
          resumoGrupo: meta.resumoGrupo,
          cidades: sorted,
          imoveisCount,
          cnpjsCount,
          semInscricaoCount,
          parcialCount,
          valorParcialTotal,
        };
      })
      .sort(
        (a, b) =>
          (orderIdx.get(a.motivo) ?? 999) - (orderIdx.get(b.motivo) ?? 999) ||
          b.cidades.length - a.cidades.length,
      );
  }, [filteredCities, overview.motivoBreakdown]);

  const hasAutoExpandFilter = Boolean(normalizedFilter);
  const allGroupsExpanded =
    failureGroups.length > 0 &&
    failureGroups.every((g) => Boolean(expandedGroups[g.motivo]));

  function toggleGroup(motivo: string) {
    setExpandedGroups((prev) => ({
      ...prev,
      [motivo]: !prev[motivo],
    }));
  }

  function toggleCity(cityId: string) {
    setExpandedCities((prev) => ({
      ...prev,
      [cityId]: !prev[cityId],
    }));
  }

  function handleToggleAllGroups() {
    if (allGroupsExpanded) {
      setExpandedGroups({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const g of failureGroups) {
      next[g.motivo] = true;
    }
    setExpandedGroups(next);
  }

  return (
    <div className="@container h-full overflow-y-auto bg-[var(--page)] p-3.5 @md:p-6 @3xl:p-8">
      <div className="mx-auto max-w-[1040px] space-y-5">
        {/* Cabeçalho */}
        <header className="border-b border-[var(--border)] pb-4">
          <p className="text-[12px] text-[var(--muted)]">
            Somente municípios sem acesso automático · separados por grupo de falha e próxima ação
          </p>
          <h1 className="mt-1 text-[20px] font-semibold tracking-tight text-[var(--text)] @md:text-[22px]">
            Consultas sem acesso ({failedCities.length})
          </h1>
        </header>

        {/* Mapa rápido: Total vs Tentar API vs Buscar mais dados */}
        <section
          aria-label="Mapeamento entre API e falta de dados"
          className="grid grid-cols-1 gap-3 @md:grid-cols-3"
        >
          <button
            type="button"
            onClick={() => setEstrategiaFilter('TODAS')}
            className={`rounded-lg border p-4 text-left transition-colors ${
              estrategiaFilter === 'TODAS'
                ? 'border-[var(--accent-primary)] bg-[var(--surface)] ring-1 ring-[var(--accent-primary)]/25'
                : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <p className="text-[12px] text-[var(--muted)]">Total que não deu certo</p>
            <p className="mt-1 font-mono text-[24px] font-semibold tabular-nums text-[var(--text)]">
              {failedCities.length}{' '}
              <span className="text-[13px] font-normal text-[var(--muted)]">cidades</span>
            </p>
            <p className="mt-1 text-[11.5px] text-[var(--muted)]">
              {overview.imoveisSemAcesso.toLocaleString('pt-BR')} imóveis ·{' '}
              {overview.cnpjsSemAcesso} CNPJs/CPFs
            </p>
          </button>

          <button
            type="button"
            onClick={() => setEstrategiaFilter('TENTAR_API')}
            className={`rounded-lg border p-4 text-left transition-colors ${
              estrategiaFilter === 'TENTAR_API'
                ? 'border-[var(--blue)] bg-[var(--blue-bg)]/50 ring-1 ring-[var(--blue)]/25'
                : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-medium text-[var(--blue)]">Tentar via API / portal</p>
              <Webhook className="h-4 w-4 text-[var(--blue)]" />
            </div>
            <p className="mt-1 font-mono text-[24px] font-semibold tabular-nums text-[var(--text)]">
              {countParaApi}{' '}
              <span className="text-[13px] font-normal text-[var(--muted)]">cidades</span>
            </p>
            <p className="mt-1 text-[11.5px] text-[var(--muted)]">
              Já têm Nº Cadastro · bloqueio por CAPTCHA, login, timeout ou WAF
            </p>
          </button>

          <button
            type="button"
            onClick={() => setEstrategiaFilter('BUSCAR_DADOS')}
            className={`rounded-lg border p-4 text-left transition-colors ${
              estrategiaFilter === 'BUSCAR_DADOS'
                ? 'border-[var(--orange)] bg-[var(--orange)]/8 ring-1 ring-[var(--orange)]/25'
                : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-medium text-[var(--orange)]">Buscar mais dados</p>
              <Database className="h-4 w-4 text-[var(--orange)]" />
            </div>
            <p className="mt-1 font-mono text-[24px] font-semibold tabular-nums text-[var(--text)]">
              {countBuscarDados}{' '}
              <span className="text-[13px] font-normal text-[var(--muted)]">cidades</span>
            </p>
            <p className="mt-1 text-[11.5px] text-[var(--muted)]">
              Falta Nº Cadastro Prefeitura (Inscrição) na planilha importada
            </p>
          </button>
        </section>

        {/* Valores parciais capturados mesmo em consulta bloqueada (ex.: Campo Grande/MS) */}
        {partialValueCities.length > 0 && (
          <section
            aria-label="Cidades bloqueadas com valores parciais identificados"
            className="rounded-lg border border-[var(--orange)]/40 bg-[var(--orange)]/8 p-4 space-y-2.5"
          >
            <div>
              <h2 className="text-[13px] font-semibold text-[var(--text)]">
                Sem emissão completa, mas com valores identificados ({partialValueCities.length})
              </h2>
              <p className="text-[11.5px] text-[var(--muted)]">
                Os valores parciais encontrados foram enviados para{' '}
                <strong className="text-[var(--text)]">Pagamento de Guias</strong>.
              </p>
            </div>

            <div className="grid gap-2">
              {partialValueCities.map((item) => (
                <div
                  key={item.city.id}
                  className="flex flex-col justify-between gap-2 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3.5 py-2.5 @xl:flex-row @xl:items-center"
                >
                  <div className="min-w-0 space-y-0.5">
                    <p className="text-[13px] font-semibold text-[var(--text)]">
                      {item.city.nome}/{item.city.uf}
                    </p>
                    <p className="text-[11.5px] text-[var(--muted)]">
                      Extrato:{' '}
                      <span className="font-mono font-semibold text-[var(--orange)]">
                        {formatBRL(item.valorTotal)}
                      </span>
                      {item.valorParcialIptu ? (
                        <>
                          {' '}
                          · IPTU lançado:{' '}
                          <span className="font-mono font-semibold text-[var(--text)]">
                            {formatBRL(item.valorParcialIptu)}
                          </span>
                        </>
                      ) : null}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenCityInPagamento(item.city.id)}
                    className="inline-flex items-center gap-1.5 self-start rounded bg-[var(--accent-primary)] px-3 py-1.5 text-[11.5px] font-semibold text-white hover:bg-[var(--accent-hover)] whitespace-nowrap @xl:self-auto"
                  >
                    <span>Ver em Pagamento</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Barra de busca e filtro */}
        <div className="flex flex-col gap-2.5 @xl:flex-row @xl:items-center @xl:justify-between">
          <div className="relative min-w-0 flex-1 @xl:max-w-[380px]">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
            <input
              type="search"
              aria-label="Filtrar cidade, CNPJ, cadastro ou motivo"
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              placeholder="Buscar cidade, UF, CNPJ/CPF ou cadastro..."
              className="h-9 w-full rounded-lg border border-[var(--border-primary)] bg-[var(--surface)] pr-3 pl-8 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Filtrar por tipo de ação"
              className="inline-flex rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5"
            >
              <button
                type="button"
                aria-pressed={estrategiaFilter === 'TODAS'}
                onClick={() => setEstrategiaFilter('TODAS')}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                  estrategiaFilter === 'TODAS'
                    ? 'bg-[var(--blue-bg)] text-[var(--blue)] font-semibold'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                Todos ({failedCities.length})
              </button>
              <button
                type="button"
                aria-pressed={estrategiaFilter === 'TENTAR_API'}
                onClick={() => setEstrategiaFilter('TENTAR_API')}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                  estrategiaFilter === 'TENTAR_API'
                    ? 'bg-[var(--blue-bg)] text-[var(--blue)] font-semibold'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                Tentar API ({countParaApi})
              </button>
              <button
                type="button"
                aria-pressed={estrategiaFilter === 'BUSCAR_DADOS'}
                onClick={() => setEstrategiaFilter('BUSCAR_DADOS')}
                className={`rounded-md px-2.5 py-1 text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                  estrategiaFilter === 'BUSCAR_DADOS'
                    ? 'bg-[var(--orange)]/12 text-[var(--orange)] font-semibold'
                    : 'text-[var(--muted)] hover:text-[var(--text)]'
                }`}
              >
                Buscar dados ({countBuscarDados})
              </button>
            </div>

            {failureGroups.length > 0 && !hasAutoExpandFilter && (
              <button
                type="button"
                onClick={handleToggleAllGroups}
                className="h-8 rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[11.5px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] whitespace-nowrap"
              >
                {allGroupsExpanded ? 'Recolher grupos' : 'Expandir grupos'}
              </button>
            )}
          </div>
        </div>

        {/* Grupos de falha (fechados por padrão; clique no grupo abre as cidades e o motivo) */}
        {failureGroups.length === 0 ? (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-8 text-center">
            <p className="text-[13px] text-[var(--muted)]">
              Nenhuma cidade sem acesso encontrada para o filtro atual.
            </p>
          </div>
        ) : (
          <section aria-label="Grupos de motivos sem acesso" className="space-y-3">
            {failureGroups.map((group) => {
              const isOpen = hasAutoExpandFilter || Boolean(expandedGroups[group.motivo]);
              const isBuscarDados = group.estrategia === 'BUSCAR_DADOS';

              return (
                <div
                  key={group.motivo}
                  className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]"
                >
                  {/* Cabeçalho clicável do grupo */}
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleGroup(group.motivo)}
                    className="flex w-full flex-col justify-between gap-2.5 bg-[var(--surface)] px-4 py-3.5 text-left transition-colors hover:bg-[var(--surface-hover)] @xl:flex-row @xl:items-center"
                  >
                    <div className="flex min-w-0 flex-1 items-start gap-2.5">
                      {isOpen ? (
                        <ChevronDown className="mt-0.5 h-4 w-4 shrink-0 text-[var(--text)]" />
                      ) : (
                        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-[var(--muted)]" />
                      )}

                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h2 className="text-[14px] font-semibold text-[var(--text)]">
                            {group.motivo}
                          </h2>
                          <span className="rounded border border-[var(--border)] bg-[var(--surface-raised)] px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--text)]">
                            {group.cidades.length}{' '}
                            {group.cidades.length === 1 ? 'cidade' : 'cidades'}
                          </span>
                          <span
                            className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              isBuscarDados
                                ? 'border-[var(--orange)]/40 bg-[var(--orange)]/10 text-[var(--orange)]'
                                : 'border-[var(--blue-border)] bg-[var(--blue-bg)] text-[var(--blue)]'
                            }`}
                          >
                            {group.estrategiaLabel}
                          </span>
                          {group.parcialCount > 0 && (
                            <span className="rounded border border-[var(--orange)]/40 bg-[var(--orange)]/10 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--orange)]">
                              {group.parcialCount} c/ valor parcial ({formatBRL(group.valorParcialTotal)})
                            </span>
                          )}
                        </div>

                        <p className="text-[12px] leading-relaxed text-[var(--muted)]">
                          {group.resumoGrupo}
                          {!isBuscarDados && group.semInscricaoCount > 0 && (
                            <span className="font-medium text-[var(--orange)]">
                              {' '}
                              Atenção: {group.semInscricaoCount}{' '}
                              {group.semInscricaoCount === 1
                                ? 'cidade deste grupo também está'
                                : 'cidades deste grupo também estão'}{' '}
                              sem Nº Cadastro Prefeitura.
                            </span>
                          )}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 pl-6 font-mono text-[11px] tabular-nums text-[var(--muted)] shrink-0 @xl:pl-0">
                      <span>{group.imoveisCount.toLocaleString('pt-BR')} imóveis</span>
                      <span>·</span>
                      <span>{group.cnpjsCount} CNPJs/CPFs</span>
                    </div>
                  </button>

                  {/* Lista de cidades do grupo (abre ao clicar no grupo) */}
                  {isOpen && (
                    <div className="divide-y divide-[var(--border)] border-t border-[var(--border)] bg-[var(--surface-subtle-alt)]">
                      {group.cidades.map((item) => {
                        const isCityOpen = Boolean(expandedCities[item.city.id]);
                        const canPay =
                          Boolean(item.city.connectorId) &&
                          Boolean(item.hasValorParcial) &&
                          item.valorTotal > 0;
                        const needsData = !item.hasInscricao || item.estrategia === 'BUSCAR_DADOS';

                        return (
                          <div key={item.city.id} className="bg-[var(--surface)]">
                            <div className="flex flex-col justify-between gap-2 px-4 py-3 transition-colors hover:bg-[var(--surface-hover)] @xl:flex-row @xl:items-center">
                              <button
                                type="button"
                                aria-expanded={isCityOpen}
                                onClick={() => toggleCity(item.city.id)}
                                className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
                              >
                                {isCityOpen ? (
                                  <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--text)]" />
                                ) : (
                                  <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                                )}

                                <div className="min-w-0 flex-1 space-y-1">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span className="text-[13px] font-semibold text-[var(--text)]">
                                      {item.city.nome}/{item.city.uf}
                                    </span>

                                    <span
                                      className={`rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-medium ${
                                        item.hasInscricao
                                          ? 'border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text)]'
                                          : 'border-[var(--orange)]/40 bg-[var(--orange)]/10 text-[var(--orange)]'
                                      }`}
                                    >
                                      {item.hasInscricao
                                        ? `${item.qtdImoveisComCadastro || 1} ${
                                            (item.qtdImoveisComCadastro || 1) === 1
                                              ? 'cadastro'
                                              : 'cadastros'
                                          }`
                                        : 'Falta Nº Cadastro'}
                                    </span>

                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${
                                        needsData
                                          ? 'border-[var(--orange)]/35 bg-[var(--orange)]/8 text-[var(--orange)]'
                                          : 'border-[var(--blue-border)] bg-[var(--blue-bg)] text-[var(--blue)]'
                                      }`}
                                    >
                                      {item.estrategiaLabel}
                                    </span>

                                    {item.hasValorParcial && item.valorTotal > 0 && (
                                      <span className="rounded border border-[var(--orange)]/45 bg-[var(--orange)]/10 px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-[var(--orange)]">
                                        Valor parcial: {formatBRL(item.valorTotal)}
                                      </span>
                                    )}
                                  </div>

                                  <p className="text-[12px] text-[var(--text-secondary)]">
                                    <span className="font-medium text-[var(--muted)]">Motivo:</span>{' '}
                                    {item.motivoCurto}
                                  </p>
                                  <p className="text-[11.5px] text-[var(--muted)]">
                                    <span className="font-medium">O que falta / ação:</span>{' '}
                                    {item.requisitoParaLiberar}
                                  </p>
                                </div>
                              </button>

                              <div className="flex flex-wrap items-center gap-2 pl-6 shrink-0 @xl:pl-0">
                                <span className="font-mono text-[11px] tabular-nums text-[var(--muted)] whitespace-nowrap">
                                  {item.imoveis.length}{' '}
                                  {item.imoveis.length === 1 ? 'imóvel' : 'imóveis'} ·{' '}
                                  {item.titularesLista.length}{' '}
                                  {item.titularesLista.length === 1 ? 'CNPJ/CPF' : 'CNPJs/CPFs'}
                                </span>
                                {canPay && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenCityInPagamento(item.city.id)}
                                    className="inline-flex items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)] whitespace-nowrap"
                                  >
                                    <span>Pagamento</span>
                                    <ArrowRight className="h-3 w-3" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => toggleCity(item.city.id)}
                                  className="rounded border border-[var(--border)] bg-[var(--surface-raised)] px-2.5 py-1 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] whitespace-nowrap"
                                >
                                  {isCityOpen ? 'Ocultar' : 'Ver dados'}
                                </button>
                              </div>
                            </div>

                            {/* Detalhe expandido da cidade */}
                            {isCityOpen && (
                              <div className="space-y-3 border-t border-[var(--border)] bg-[var(--surface-raised)]/55 px-4 py-3.5 pl-10">
                                <div className="flex items-start gap-2.5">
                                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--orange)]" />
                                  <p className="text-[12.5px] leading-relaxed text-[var(--text)]">
                                    {item.motivoDetalhado}
                                  </p>
                                </div>

                                <div className="grid grid-cols-1 gap-3 border-t border-[var(--border)] pt-3 @xl:grid-cols-2">
                                  <div className="min-w-0">
                                    <p className="text-[11px] text-[var(--muted)]">Portal / Origem</p>
                                    {item.portalUrl ? (
                                      <a
                                        href={item.portalUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className="mt-0.5 inline-flex max-w-full items-center gap-1.5 text-[12.5px] font-medium text-[var(--blue)] hover:underline break-all"
                                      >
                                        <span>{item.portalReferencia}</span>
                                        <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                                      </a>
                                    ) : (
                                      <p className="mt-0.5 text-[12.5px] font-medium text-[var(--text)] break-words">
                                        {item.portalReferencia}
                                      </p>
                                    )}
                                  </div>

                                  <div className="min-w-0">
                                    <p className="text-[11px] text-[var(--muted)]">
                                      O que falta para liberar
                                    </p>
                                    <p className="mt-0.5 text-[12.5px] font-medium text-[var(--text)] break-words">
                                      {item.requisitoParaLiberar}
                                    </p>
                                  </div>
                                </div>

                                {item.titularesLista.length > 0 && (
                                  <div className="overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface)]">
                                    <div className="border-b border-[var(--border)] bg-[var(--surface-raised)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text)]">
                                      CNPJs / CPFs vinculados ({item.titularesLista.length})
                                    </div>
                                    <div className="max-h-44 divide-y divide-[var(--border)] overflow-y-auto">
                                      {item.titularesLista.map((tit, idx) => (
                                        <div
                                          key={`${tit.documento}-${idx}`}
                                          className="flex flex-col justify-between gap-1 px-3 py-2 text-[12px] @xl:flex-row @xl:items-center"
                                        >
                                          <span className="truncate font-medium text-[var(--text)]">
                                            {tit.titular}
                                          </span>
                                          <span className="font-mono text-[11.5px] tabular-nums text-[var(--muted)] shrink-0">
                                            {tit.documento}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {item.imoveis.length > 0 && (
                                  <div className="overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface)]">
                                    <div className="border-b border-[var(--border)] bg-[var(--surface-raised)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text)]">
                                      Imóveis e Nº Cadastro Prefeitura ({item.imoveis.length})
                                    </div>
                                    <div className="max-h-52 divide-y divide-[var(--border)] overflow-y-auto">
                                      {item.imoveis.map((im, idx) => (
                                        <div
                                          key={`${im.cadastroPrefeitura}-${im.matricula}-${idx}`}
                                          className="flex flex-col justify-between gap-1 px-3 py-2 text-[12px] @xl:flex-row @xl:items-center"
                                        >
                                          <div className="min-w-0">
                                            <p className="truncate font-medium text-[var(--text)]">
                                              {im.nomeImovel}
                                            </p>
                                            <p className="text-[11px] text-[var(--muted)]">
                                              {im.situacao || '—'} · Matrícula: {im.matricula || '—'}
                                            </p>
                                          </div>
                                          <span
                                            className={`font-mono text-[11.5px] tabular-nums shrink-0 ${
                                              im.cadastroPrefeitura
                                                ? 'text-[var(--text)]'
                                                : 'font-medium text-[var(--orange)]'
                                            }`}
                                          >
                                            {im.cadastroPrefeitura || 'Sem cadastro'}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </section>
        )}
      </div>
    </div>
  );
}
