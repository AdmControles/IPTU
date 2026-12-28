import { useMemo, useState } from 'react';
import { AlertCircle, AlertTriangle, ExternalLink } from 'lucide-react';
import { ALL_TITULARES, type CityEntry, type ImovelPlanilha } from '../data/cities.ts';
import {
  analyzeDisponibilizacaoGuias,
  computeDueCountdown,
  isEmissaoAposVencimento,
  resolveUnmaskedContribuinte,
} from '../utils/formatters.ts';
import { buildDirectPortalUrl } from '../utils/portalUrls.ts';
import type {
  ConsultaMunicipioResponse,
  GuiaMunicipioItem,
} from '../types/tributos.ts';
import {
  buildMunicipioBoletoShareKey,
  emitMunicipalBoleto,
} from '../utils/boletoEmit.ts';
import { BoletoViewerSection } from './BoletoViewerSection.tsx';
import {
  BoletosChecklistSection,
  type BoletoEmissaoResult,
  type BoletoOptionItem,
  type DestinacaoTipo,
} from './BoletosChecklistSection.tsx';
import {
  CityWorkspaceTabs,
  type CityWorkspaceTabId,
  useCityBoletoState,
} from './CityWorkspaceTabs.tsx';
import {
  DestinacaoFilterBar,
  type DestinacaoFilter,
} from './DestinacaoFilterBar.tsx';
import {
  EvidenciaTabView,
  getOverdueEvidenciaItems,
} from './EvidenciaTabView.tsx';
import { GuiaResumoCard } from './GuiaResumoCard.tsx';

interface PortalMunicipioWorkspaceViewProps {
  city: CityEntry;
  liveData: ConsultaMunicipioResponse | null;
  loading: boolean;
  error: string | null;
  sharedEmittedByShareKey?: Record<string, BoletoEmissaoResult>;
  onEmittedShare?: (shareKey: string, result: BoletoEmissaoResult) => void;
  onRetry: () => void;
}

interface EnrichedGuia {
  guia: GuiaMunicipioItem;
  cadastroNorm: string;
  cadastroDisplay: string;
  destinacao: DestinacaoTipo;
  destinacaoLabel: string;
  imovelNome: string;
  responsavel: string | null;
  cnpj: string | null;
  titularNome: string | null;
  endereco: string | null;
}

function normalizeCadastro(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().toLowerCase().replace(/\s+/g, '').replace(/^0+/, '');
}

function normalizeDestinacao(raw?: string | null): DestinacaoTipo {
  if (!raw) return 'OUTRO';
  if (/pr[oó]prio/i.test(raw)) return 'PRÓPRIO';
  if (/locado/i.test(raw)) return 'LOCADO';
  return 'OUTRO';
}

function findImovelForCadastro(
  imoveis: ImovelPlanilha[],
  cadastro?: string | null,
): ImovelPlanilha | null {
  if (imoveis.length === 0) return null;
  const target = normalizeCadastro(cadastro);
  if (target) {
    const exact = imoveis.find(
      (im) => normalizeCadastro(im.cadastroPrefeitura) === target,
    );
    if (exact) return exact;
  }
  if (imoveis.length === 1) return imoveis[0];
  return null;
}

function resolveGuiaContribuinte(
  guia: GuiaMunicipioItem,
  liveData: ConsultaMunicipioResponse | null,
  city: CityEntry,
): { responsavel: string | null; cnpj: string | null; titularNome: string | null } {
  const resolved = resolveUnmaskedContribuinte({
    rawName: guia.contribuinte || liveData?.contribuinte || city.titulares[0]?.titular,
    rawDoc: guia.cpfCnpj,
    cityTitulares: city.titulares,
    allTitulares: ALL_TITULARES,
  });

  const nome = resolved.nome;
  const documento = resolved.documento;
  let responsavel: string | null = null;
  if (nome && documento && !nome.includes(documento)) {
    responsavel = `${nome} (${documento})`;
  } else {
    responsavel = nome || documento;
  }

  return {
    responsavel,
    cnpj: documento,
    titularNome: nome,
  };
}

function computeResumoStats(
  items: GuiaMunicipioItem[],
  context?: {
    municipio?: string | null;
    defaultContribuinte?: string | null;
    defaultDocumento?: string | null;
    defaultPortalUrl?: string | null;
    enrichedByGuia?: Map<
      GuiaMunicipioItem,
      { titularNome: string | null; cnpj: string | null; cadastroDisplay: string }
    >;
  },
) {
  const iptuGuias = items.filter(
    (g) => (g.categoria || (/\biptu\b/i.test(g.tributo) ? 'IPTU' : 'Taxas')) === 'IPTU',
  );
  const taxasGuias = items.filter(
    (g) => (g.categoria || (/\biptu\b/i.test(g.tributo) ? 'IPTU' : 'Taxas')) === 'Taxas',
  );

  const valorTotal =
    Math.round(items.reduce((acc, g) => acc + g.valor, 0) * 100) / 100;
  const valorIptu =
    Math.round(iptuGuias.reduce((acc, g) => acc + g.valor, 0) * 100) / 100;
  const valorTaxas =
    Math.round(taxasGuias.reduce((acc, g) => acc + g.valor, 0) * 100) / 100;
  const valorInicial =
    Math.round(items.reduce((acc, g) => acc + (g.valorLancado ?? g.valor), 0) * 100) / 100;
  const valorEncargos =
    Math.round(
      items.reduce((acc, g) => acc + Math.max(0, g.jurosMultaCorrecao ?? 0), 0) * 100,
    ) / 100;
  const valorMulta =
    Math.round(items.reduce((acc, g) => acc + Math.max(0, g.valorMulta ?? 0), 0) * 100) / 100;
  const valorJurosCorrecao =
    Math.round(Math.max(0, valorEncargos - valorMulta) * 100) / 100;
  const valorDesconto =
    Math.round(items.reduce((acc, g) => acc + Math.max(0, g.valorDesconto ?? 0), 0) * 100) /
    100;

  const dueCountdown = computeDueCountdown(
    items.map((g) => g.vencimentoIso || g.vencimento),
  );

  const disponibilizacao = analyzeDisponibilizacaoGuias(
    items.map((g) => {
      const enr = context?.enrichedByGuia?.get(g);
      const encargos = Math.max(0, g.jurosMultaCorrecao ?? 0);
      const multa = Math.max(0, g.valorMulta ?? 0);
      const jurosCorrecao =
        (g.valorJuros ?? 0) + (g.valorCorrecao ?? 0) || Math.max(0, encargos - multa);
      return {
        tributo: g.tributo,
        parcela: g.parcela,
        cadastro: enr?.cadastroDisplay || g.cadastro || null,
        guiaRecolhimento: g.guiaRecolhimento ?? null,
        municipio: context?.municipio ?? null,
        contribuinte: enr?.titularNome || g.contribuinte || context?.defaultContribuinte || null,
        documento: enr?.cnpj || g.cpfCnpj || context?.defaultDocumento || null,
        portalUrl: g.portalUrl || context?.defaultPortalUrl || null,
        vencimento: g.vencimento,
        vencimentoIso: g.vencimentoIso ?? null,
        dataEmissao: g.dataEmissao ?? null,
        dataEmissaoIso: g.dataEmissaoIso ?? null,
        valorOriginal: g.valorLancado ?? g.valor,
        valorAtual: g.valor,
        valorMulta: multa,
        valorJurosCorrecao: jurosCorrecao,
        valorEncargos: encargos,
        evidencia: g.evidencia ?? null,
      };
    }),
  );

  return {
    iptuGuias,
    taxasGuias,
    totalGuias: items.length,
    subtituloGuias: `${iptuGuias.length} IPTU · ${taxasGuias.length} Taxas`,
    dueCountdown,
    disponibilizacao,
    valorTotal,
    valorIptu,
    valorTaxas,
    valorInicial,
    valorEncargos,
    valorMulta,
    valorJurosCorrecao,
    valorDesconto,
  };
}

export function PortalMunicipioWorkspaceView({
  city,
  liveData,
  loading,
  error,
  sharedEmittedByShareKey,
  onEmittedShare,
  onRetry,
}: PortalMunicipioWorkspaceViewProps) {
  const [activeTab, setActiveTab] = useState<CityWorkspaceTabId>('resumo');
  const [destinacaoFilter, setDestinacaoFilter] = useState<DestinacaoFilter>(null);
  const [selectedBoletoKey, setSelectedBoletoKey] = useState<string | null>(null);

  const boletoState = useCityBoletoState({
    sharedEmittedByShareKey,
    onEmittedShare,
  });

  const guias = useMemo(() => liveData?.guias ?? [], [liveData]);

  const enrichedGuias = useMemo<EnrichedGuia[]>(() => {
    const fallbackCad = liveData?.cadastroRetornado || city.inscricaoPadrao || '—';
    return guias.map((guia) => {
      const cad = guia.cadastro?.trim() || fallbackCad;
      const imovelMatch = findImovelForCadastro(city.imoveis, cad);
      const dest = normalizeDestinacao(imovelMatch?.destinacao);
      const destLabel =
        dest === 'PRÓPRIO'
          ? 'Próprio'
          : dest === 'LOCADO'
            ? 'Locado'
            : imovelMatch?.destinacao || 'Imóvel';

      const contrib = resolveGuiaContribuinte(guia, liveData, city);
      return {
        guia,
        cadastroNorm: normalizeCadastro(cad) || cad,
        cadastroDisplay: cad,
        destinacao: dest,
        destinacaoLabel: destLabel,
        imovelNome: imovelMatch?.nomeImovel || `Cadastro ${cad}`,
        responsavel: contrib.responsavel,
        cnpj: contrib.cnpj,
        titularNome: contrib.titularNome,
        endereco: guia.endereco?.trim() || liveData?.endereco?.trim() || null,
      };
    });
  }, [city, guias, liveData]);

  const distinctProprioCount = useMemo(() => {
    const set = new Set(
      enrichedGuias.filter((g) => g.destinacao === 'PRÓPRIO').map((g) => g.cadastroNorm),
    );
    return set.size;
  }, [enrichedGuias]);

  const distinctLocadoCount = useMemo(() => {
    const set = new Set(
      enrichedGuias.filter((g) => g.destinacao === 'LOCADO').map((g) => g.cadastroNorm),
    );
    return set.size;
  }, [enrichedGuias]);

  const filteredEnrichedGuias = useMemo(() => {
    if (!destinacaoFilter) return enrichedGuias;
    return enrichedGuias.filter((g) => g.destinacao === destinacaoFilter);
  }, [destinacaoFilter, enrichedGuias]);

  const enrichedByGuia = useMemo(() => {
    const map = new Map<
      GuiaMunicipioItem,
      { titularNome: string | null; cnpj: string | null; cadastroDisplay: string }
    >();
    for (const item of enrichedGuias) {
      map.set(item.guia, {
        titularNome: item.titularNome,
        cnpj: item.cnpj,
        cadastroDisplay: item.cadastroDisplay,
      });
    }
    return map;
  }, [enrichedGuias]);

  const municipioLabel = `${city.nome}/${city.uf}`;

  // Grupos separados por imóvel/cadastro quando filtro Próprio ou Locado estiver ativo
  const separatedGroups = useMemo(() => {
    const map = new Map<string, EnrichedGuia[]>();
    for (const item of filteredEnrichedGuias) {
      const list = map.get(item.cadastroNorm) ?? [];
      list.push(item);
      map.set(item.cadastroNorm, list);
    }
    return Array.from(map.entries()).map(([key, items]) => ({
      key,
      items,
      stats: computeResumoStats(
        items.map((x) => x.guia),
        {
          municipio: municipioLabel,
          defaultContribuinte: liveData?.contribuinte ?? null,
          defaultPortalUrl: liveData?.portalUrl ?? null,
          enrichedByGuia,
        },
      ),
      first: items[0],
      responsaveis: Array.from(
        new Set(items.map((x) => x.responsavel).filter(Boolean) as string[]),
      ),
      enderecos: Array.from(
        new Set(items.map((x) => x.endereco).filter(Boolean) as string[]),
      ),
    }));
  }, [enrichedByGuia, filteredEnrichedGuias, liveData?.contribuinte, liveData?.portalUrl, municipioLabel]);

  // Estatísticas unificadas quando nenhum filtro está selecionado
  const unifiedStats = useMemo(
    () =>
      computeResumoStats(guias, {
        municipio: municipioLabel,
        defaultContribuinte: liveData?.contribuinte ?? null,
        defaultPortalUrl: liveData?.portalUrl ?? null,
        enrichedByGuia,
      }),
    [enrichedByGuia, guias, liveData?.contribuinte, liveData?.portalUrl, municipioLabel],
  );

  const unifiedResponsaveis = useMemo(
    () =>
      Array.from(
        new Set(enrichedGuias.map((x) => x.responsavel).filter(Boolean) as string[]),
      ).join(' · '),
    [enrichedGuias],
  );

  const unifiedEnderecos = useMemo(
    () =>
      Array.from(
        new Set(enrichedGuias.map((x) => x.endereco).filter(Boolean) as string[]),
      ).join(' · '),
    [enrichedGuias],
  );

  const unifiedCadastros = useMemo(() => {
    const cads = Array.from(
      new Set(enrichedGuias.map((x) => x.cadastroDisplay).filter((c) => c && c !== '—')),
    );
    return cads.length > 0
      ? cads.join(', ')
      : liveData?.cadastroRetornado || liveData?.identificadorConsultado || '—';
  }, [enrichedGuias, liveData]);

  const boletoOptions = useMemo<BoletoOptionItem[]>(() => {
    if (!liveData || enrichedGuias.length === 0) return [];

    const ordered = [...enrichedGuias].sort((a, b) => {
      const catA =
        a.guia.categoria || (/\biptu\b/i.test(a.guia.tributo) ? 'IPTU' : 'Taxas');
      const catB =
        b.guia.categoria || (/\biptu\b/i.test(b.guia.tributo) ? 'IPTU' : 'Taxas');
      if (catA === catB) return 0;
      return catA === 'IPTU' ? -1 : 1;
    });

    const fallbackCad = liveData.cadastroRetornado || city.inscricaoPadrao || '';

    return ordered.map((item, idx) => {
      const { guia } = item;
      const cat: 'IPTU' | 'Taxas' =
        guia.categoria || (/\biptu\b/i.test(guia.tributo) ? 'IPTU' : 'Taxas');
      const cadLabel = item.cadastroDisplay || fallbackCad || '—';
      const atrasoTag =
        guia.jurosMultaCorrecao && guia.jurosMultaCorrecao > 0 ? ' · Em atraso' : '';

      const itemPortalUrl =
        guia.portalUrl ||
        buildDirectPortalUrl(city.id, cadLabel || fallbackCad) ||
        liveData.portalUrl;

      const encargos = Math.max(0, guia.jurosMultaCorrecao ?? 0);
      const multa = Math.max(0, guia.valorMulta ?? 0);
      const jurosCorrecao =
        (guia.valorJuros ?? 0) + (guia.valorCorrecao ?? 0) || Math.max(0, encargos - multa);

      const cadForShare = guia.cadastro || fallbackCad;
      return {
        key: `${city.id}-${guia.idDebito || guia.guiaRecolhimento || idx}-${cadLabel}`,
        shareKey: buildMunicipioBoletoShareKey({
          cityId: city.id,
          idDebito: guia.idDebito,
          guiaRecolhimento: guia.guiaRecolhimento,
          cadastro: cadForShare,
          tributo: guia.tributo,
          parcela: guia.parcela,
          vencimento: guia.vencimento,
        }),
        categoria: cat,
        titulo: `${cat} — ${guia.tributo}`,
        detalhe: `Cad. ${cadLabel} · ${guia.parcela} · Venc. ${guia.vencimento}${atrasoTag}`,
        valor: guia.valor,
        filename: `${city.id}-${cat.toLowerCase()}-cad-${cadLabel}.pdf`,
        municipio: municipioLabel,
        destinacao: item.destinacao,
        destinacaoLabel: item.destinacaoLabel,
        imovelNome: item.imovelNome,
        endereco: item.endereco,
        responsavel: item.responsavel,
        cnpj: item.cnpj,
        titularNome: item.titularNome,
        vencimento: guia.vencimento,
        vencimentoIso: guia.vencimentoIso ?? null,
        dataEmissao: guia.dataEmissao ?? null,
        dataEmissaoIso: guia.dataEmissaoIso ?? null,
        cadastro: cadLabel,
        guiaRecolhimento: guia.guiaRecolhimento ?? null,
        parcela: guia.parcela,
        valorOriginal: guia.valorLancado ?? guia.valor,
        valorDesconto: guia.valorDesconto ?? 0,
        valorMulta: multa,
        valorJurosCorrecao: jurosCorrecao,
        valorEncargos: encargos,
        portalUrl: itemPortalUrl,
        evidencia: guia.evidencia ?? null,
        parcialSemEmissao: Boolean(guia.parcialBloqueado || !guia.podeEmitirBoleto),
        onEmitir: () => {
          if (!guia.podeEmitirBoleto) {
            return Promise.resolve({
              pdfProxyUrl: null,
              fallbackUrl: itemPortalUrl,
            });
          }
          return emitMunicipalBoleto(city.id, guia, fallbackCad);
        },
      };
    });
  }, [city.id, city.inscricaoPadrao, enrichedGuias, liveData, municipioLabel]);

  const mergedEmittedByKey = useMemo(() => {
    if (!sharedEmittedByShareKey) return boletoState.emittedByKey;
    const next: Record<string, BoletoEmissaoResult> = { ...boletoState.emittedByKey };
    for (const item of boletoOptions) {
      const shareKey = item.shareKey || item.key;
      const shared = sharedEmittedByShareKey[shareKey];
      if (shared && !next[item.key]) {
        next[item.key] = shared;
      }
    }
    return next;
  }, [boletoOptions, boletoState.emittedByKey, sharedEmittedByShareKey]);

  const filteredBoletos = useMemo(() => {
    if (!destinacaoFilter) return boletoOptions;
    return boletoOptions.filter((item) => item.destinacao === destinacaoFilter);
  }, [boletoOptions, destinacaoFilter]);

  const overdueEvidenciaItems = useMemo(
    () => getOverdueEvidenciaItems(filteredBoletos),
    [filteredBoletos],
  );
  const hasContestarAlerta = useMemo(
    () =>
      overdueEvidenciaItems.some((item) => {
        const lateDays = isEmissaoAposVencimento(
          item.dataEmissaoIso || item.dataEmissao,
          item.vencimentoIso || item.vencimento,
        );
        return lateDays !== null && lateDays > 0;
      }),
    [overdueEvidenciaItems],
  );

  function handleChangeTab(nextTab: CityWorkspaceTabId) {
    if (nextTab !== 'boleto') {
      setSelectedBoletoKey(null);
    }
    setActiveTab(nextTab);
  }

  return (
    <div className="portal-scroll-panel @container h-full overflow-y-auto p-3.5 @md:p-6 @3xl:p-7">
      <div className="mx-auto max-w-[1220px]">
        {/* Tela unificada estilo Portal: Abas Google no topo + Linha de filtros abaixo + Conteúdo da tela */}
        <div className="overflow-hidden rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] shadow-xs">
          <CityWorkspaceTabs
            activeTab={activeTab}
            onChangeTab={handleChangeTab}
            emissaoCount={filteredBoletos.length}
            boletoCount={filteredBoletos.length}
            evidenciaCount={overdueEvidenciaItems.length}
            hasContestarAlerta={hasContestarAlerta}
            subHeaderSlot={
              <DestinacaoFilterBar
                value={destinacaoFilter}
                onChange={setDestinacaoFilter}
                proprioCount={distinctProprioCount}
                locadoCount={distinctLocadoCount}
              />
            }
          />

          {/* Erro */}
          {error && (
            <div className="p-4 @md:p-6">
              <div
                role="alert"
                className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/40 p-4 @xl:flex-row @xl:items-center"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
                  <div className="space-y-0.5">
                    <p className="text-[13px] font-medium text-[var(--text)]">
                      Não foi possível consultar {city.nome}/{city.uf}
                    </p>
                    <p className="text-[12px] text-[var(--muted)]">{error}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onRetry}
                  className="h-8 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
                >
                  Tentar novamente
                </button>
              </div>
            </div>
          )}

          {/* Loading skeleton */}
          {loading && !liveData && (
            <div className="p-6">
              <div className="animate-pulse space-y-5">
                <div className="grid grid-cols-1 gap-6 @md:grid-cols-2 @3xl:grid-cols-4">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="space-y-2">
                      <div className="h-3 w-20 rounded bg-[var(--surface-raised)]" />
                      <div className="h-7 w-28 rounded bg-[var(--surface-raised)]" />
                    </div>
                  ))}
                </div>
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-4">
                  <div className="h-3.5 w-3/4 rounded bg-[var(--surface-raised)]" />
                  <div className="h-3.5 w-48 rounded bg-[var(--surface-raised)]" />
                </div>
              </div>
            </div>
          )}

          {/* Conteúdo da tela selecionada */}
          {liveData && (
            <div key={activeTab} className="animate-panel-fade">
              {liveData.status === 'BLOQUEIO_EMISSAO' &&
                (liveData.valorDevidoTotal > 0 || guias.length > 0) && (
                  <div className="flex flex-col justify-between gap-2.5 border-b border-[var(--orange)]/35 bg-[var(--orange)]/8 px-4 py-3 @md:px-6 @xl:flex-row @xl:items-center">
                    <div className="flex min-w-0 items-start gap-2.5">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--orange)]" />
                      <div className="min-w-0 space-y-0.5">
                        <p className="text-[12.5px] font-semibold text-[var(--text-primary)]">
                          Valores parciais identificados (emissão de boleto bloqueada sem login)
                        </p>
                        <p className="text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                          {liveData.mensagemPortal}
                        </p>
                      </div>
                    </div>
                    {liveData.portalUrl && (
                      <a
                        href={liveData.portalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--orange)]/45 bg-[var(--surface-card)] px-3 text-[12px] font-semibold text-[var(--orange)] transition-colors hover:bg-[var(--orange)]/10 whitespace-nowrap shrink-0 self-start @xl:self-auto"
                      >
                        <span>Abrir portal autenticado</span>
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                )}

              {activeTab === 'resumo' && (
                destinacaoFilter === null ? (
                  <GuiaResumoCard
                    embedded
                    municipio={municipioLabel}
                    valorTotal={
                      liveData.valorAPagar > 0
                        ? liveData.valorAPagar
                        : unifiedStats.valorTotal || liveData.valorDevidoTotal
                    }
                    subtituloTotal={
                      liveData.status === 'BLOQUEIO_EMISSAO'
                        ? 'Saldo parcial identificado (emissão requer login)'
                        : 'Valor consolidado em aberto'
                    }
                    totalGuias={unifiedStats.totalGuias || liveData.qtdGuias}
                    subtituloGuias={unifiedStats.subtituloGuias}
                    dueCountdown={unifiedStats.dueCountdown}
                    valorIptu={unifiedStats.iptuGuias.length > 0 ? unifiedStats.valorIptu : null}
                    subtituloIptu={
                      unifiedStats.iptuGuias.length > 0
                        ? `${unifiedStats.iptuGuias.length} ${
                            unifiedStats.iptuGuias.length === 1 ? 'guia' : 'guias'
                          } · ${
                            unifiedStats.iptuGuias[0].vencimento !== '—'
                              ? `Venc. ${unifiedStats.iptuGuias[0].vencimento}`
                              : unifiedStats.iptuGuias[0].parcela
                          }`
                        : 'Sem débito em aberto'
                    }
                    valorTaxas={unifiedStats.taxasGuias.length > 0 ? unifiedStats.valorTaxas : null}
                    subtituloTaxas={
                      unifiedStats.taxasGuias.length > 0
                        ? `${unifiedStats.taxasGuias.length} ${
                            unifiedStats.taxasGuias.length === 1 ? 'guia' : 'guias'
                          } · ${
                            unifiedStats.taxasGuias[0].vencimento !== '—'
                              ? `Venc. ${unifiedStats.taxasGuias[0].vencimento}`
                              : unifiedStats.taxasGuias[0].parcela
                          }`
                        : 'Sem débito em aberto'
                    }
                    valorInicial={unifiedStats.valorInicial}
                    valorEncargos={unifiedStats.valorEncargos}
                    valorMulta={unifiedStats.valorMulta}
                    valorJurosCorrecao={unifiedStats.valorJurosCorrecao}
                    valorDesconto={unifiedStats.valorDesconto}
                    endereco={unifiedEnderecos || liveData.endereco}
                    cadastroLabel="Cadastros"
                    cadastroValor={unifiedCadastros}
                    responsavelValor={unifiedResponsaveis || liveData.contribuinte}
                    sistemaOrigem={liveData.sistema}
                    portalUrl={
                      enrichedGuias[0]?.guia.portalUrl ||
                      buildDirectPortalUrl(
                        city.id,
                        enrichedGuias[0]?.cadastroDisplay || liveData.identificadorConsultado,
                      ) ||
                      liveData.portalUrl
                    }
                    disponibilizacao={unifiedStats.disponibilizacao}
                    onOpenEvidenciaTab={() => handleChangeTab('evidencia')}
                  />
                ) : separatedGroups.length === 0 ? (
                  <div className="p-4 @md:p-6">
                    <section className="rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/35 p-8 text-center">
                      <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                        Nenhuma guia encontrada para imóveis{' '}
                        {destinacaoFilter === 'PRÓPRIO' ? 'próprios' : 'locados'} em{' '}
                        {city.nome}/{city.uf}
                      </p>
                      <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                        Remova o filtro ou alterne entre Próprio e Locado para visualizar os demais imóveis.
                      </p>
                    </section>
                  </div>
                ) : (
                  <div className="space-y-4 p-4 @md:p-6">
                    {separatedGroups.map((group) => (
                      <GuiaResumoCard
                        key={group.key}
                        embedded={separatedGroups.length === 1}
                        destinacaoTag={`${group.first.destinacaoLabel} · Cadastro ${group.first.cadastroDisplay}`}
                        tituloHeader={group.first.imovelNome}
                        municipio={municipioLabel}
                        valorTotal={group.stats.valorTotal}
                        subtituloTotal={
                          liveData.status === 'BLOQUEIO_EMISSAO'
                            ? 'Saldo parcial identificado (emissão requer login)'
                            : 'Valor em aberto do imóvel'
                        }
                        totalGuias={group.stats.totalGuias}
                        subtituloGuias={group.stats.subtituloGuias}
                        dueCountdown={group.stats.dueCountdown}
                        valorIptu={
                          group.stats.iptuGuias.length > 0 ? group.stats.valorIptu : null
                        }
                        subtituloIptu={
                          group.stats.iptuGuias.length > 0
                            ? `${group.stats.iptuGuias.length} ${
                                group.stats.iptuGuias.length === 1 ? 'guia' : 'guias'
                              } · ${
                                group.stats.iptuGuias[0].vencimento !== '—'
                                  ? `Venc. ${group.stats.iptuGuias[0].vencimento}`
                                  : group.stats.iptuGuias[0].parcela
                              }`
                            : 'Sem débito em aberto'
                        }
                        valorTaxas={
                          group.stats.taxasGuias.length > 0 ? group.stats.valorTaxas : null
                        }
                        subtituloTaxas={
                          group.stats.taxasGuias.length > 0
                            ? `${group.stats.taxasGuias.length} ${
                                group.stats.taxasGuias.length === 1 ? 'guia' : 'guias'
                              } · ${
                                group.stats.taxasGuias[0].vencimento !== '—'
                                  ? `Venc. ${group.stats.taxasGuias[0].vencimento}`
                                  : group.stats.taxasGuias[0].parcela
                              }`
                            : 'Sem débito em aberto'
                        }
                        valorInicial={group.stats.valorInicial}
                        valorEncargos={group.stats.valorEncargos}
                        valorMulta={group.stats.valorMulta}
                        valorJurosCorrecao={group.stats.valorJurosCorrecao}
                        valorDesconto={group.stats.valorDesconto}
                        endereco={group.enderecos.join(' · ') || liveData.endereco}
                        cadastroLabel="Cadastro"
                        cadastroValor={group.first.cadastroDisplay}
                        responsavelValor={
                          group.responsaveis.join(' · ') || liveData.contribuinte
                        }
                        sistemaOrigem={liveData.sistema}
                        portalUrl={
                          group.first.guia.portalUrl ||
                          buildDirectPortalUrl(city.id, group.first.cadastroDisplay) ||
                          liveData.portalUrl
                        }
                        disponibilizacao={group.stats.disponibilizacao}
                        onOpenEvidenciaTab={() => handleChangeTab('evidencia')}
                      />
                    ))}
                  </div>
                )
              )}

              {activeTab === 'emissao' && (
                <div className="p-4 @md:p-6">
                  <BoletosChecklistSection
                    items={filteredBoletos}
                    emittedByKey={mergedEmittedByKey}
                    downloadedKeys={boletoState.downloadedKeys}
                    errorByKey={boletoState.errorByKey}
                    emittingKey={boletoState.emittingKey}
                    emittingKeys={boletoState.emittingKeys}
                    downloadingKey={boletoState.downloadingKey}
                    batchRunning={boletoState.batchRunning}
                    batchStatus={boletoState.batchStatus}
                    onEnsureEmitted={boletoState.ensureEmitted}
                    onDownloadOne={boletoState.downloadOne}
                    onDownloadList={boletoState.downloadList}
                    onOpenBoletoTab={(key) => {
                      setSelectedBoletoKey(key);
                      setActiveTab('boleto');
                    }}
                  />
                </div>
              )}

              {activeTab === 'boleto' && (
                <div className="p-4 @md:p-6">
                  <BoletoViewerSection
                    items={filteredBoletos}
                    selectedKey={selectedBoletoKey}
                    onSelectKey={setSelectedBoletoKey}
                    emittedByKey={mergedEmittedByKey}
                    errorByKey={boletoState.errorByKey}
                    emittingKey={boletoState.emittingKey}
                    emittingKeys={boletoState.emittingKeys}
                    onEnsureEmitted={boletoState.ensureEmitted}
                  />
                </div>
              )}

              {activeTab === 'evidencia' && (
                <div className="p-4 @md:p-6">
                  <EvidenciaTabView items={filteredBoletos} />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
