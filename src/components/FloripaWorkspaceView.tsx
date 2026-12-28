import { useMemo, useState } from 'react';
import { AlertCircle } from 'lucide-react';
import {
  ALL_TITULARES,
  type ImovelPlanilha,
  type TitularVinculado,
} from '../data/cities.ts';
import type {
  ConsultaGuiaResponse,
  LancamentoItem,
} from '../types/tributos.ts';
import {
  buildFloripaBoletoShareKey,
  buildFloripaUnificadaShareKey,
  emitFloripaIndividual,
  emitFloripaUnificada,
} from '../utils/boletoEmit.ts';
import {
  analyzeDisponibilizacaoGuias,
  computeDueCountdown,
  formatDateBR,
  isEmissaoAposVencimento,
  resolveUnmaskedContribuinte,
} from '../utils/formatters.ts';
import { buildDirectPortalUrl } from '../utils/portalUrls.ts';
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

interface FloripaWorkspaceViewProps {
  loading: boolean;
  error: string | null;
  data: ConsultaGuiaResponse | null;
  titulares: TitularVinculado[];
  imoveis?: ImovelPlanilha[];
  sharedEmittedByShareKey?: Record<string, BoletoEmissaoResult>;
  onEmittedShare?: (shareKey: string, result: BoletoEmissaoResult) => void;
  onRetry: () => void;
}

function normalizeDestinacao(raw?: string): DestinacaoTipo {
  if (!raw) return 'PRÓPRIO';
  if (/locado/i.test(raw)) return 'LOCADO';
  if (/pr[oó]prio/i.test(raw)) return 'PRÓPRIO';
  return 'OUTRO';
}

export function FloripaWorkspaceView({
  loading,
  error,
  data,
  titulares,
  imoveis = [],
  sharedEmittedByShareKey,
  onEmittedShare,
  onRetry,
}: FloripaWorkspaceViewProps) {
  const [activeTab, setActiveTab] = useState<CityWorkspaceTabId>('resumo');
  const [destinacaoFilter, setDestinacaoFilter] = useState<DestinacaoFilter>(null);
  const [selectedBoletoKey, setSelectedBoletoKey] = useState<string | null>(null);

  const boletoState = useCityBoletoState({
    sharedEmittedByShareKey,
    onEmittedShare,
  });

  const primaryImovel = imoveis[0];
  const floripaDestinacao: DestinacaoTipo = normalizeDestinacao(primaryImovel?.destinacao);
  const floripaDestinacaoLabel =
    floripaDestinacao === 'LOCADO' ? 'Locado' : 'Próprio';
  const floripaImovelNome = primaryImovel?.nomeImovel || 'Imóvel em Florianópolis';

  const resolvedContribuinte = useMemo(() => {
    if (data?.imovel) {
      const resolved = resolveUnmaskedContribuinte({
        rawName: data.imovel.nomeContribuinte,
        rawDoc: data.imovel.cpfCnpjContribuinte,
        cityTitulares: titulares,
        allTitulares: ALL_TITULARES,
      });
      if (resolved.nome || resolved.documento) {
        return resolved;
      }
    }
    if (titulares[0]) {
      return { nome: titulares[0].titular, documento: titulares[0].documento };
    }
    return { nome: null, documento: null };
  }, [data, titulares]);

  const responsavelTexto = useMemo(() => {
    const { nome, documento } = resolvedContribuinte;
    if (nome && documento) return `${nome} (${documento})`;
    return nome || documento || null;
  }, [resolvedContribuinte]);

  const floripaPortalUrl = useMemo(() => {
    return (
      data?.portalUrl ||
      buildDirectPortalUrl(
        'florianopolis',
        data?.imovel.inscricaoImobiliariaFormatada || data?.inscricaoConsultada,
      )
    );
  }, [data]);

  const boletoOptions = useMemo<BoletoOptionItem[]>(() => {
    if (!data) return [];
    const list: BoletoOptionItem[] = [];

    if (data.guiaIptu) {
      const item = data.guiaIptu;
      const vencStr = formatDateBR(item.dataVencimento);
      const emissaoStr = item.dataLancamento ? formatDateBR(item.dataLancamento) : null;
      const encargos = item.valorMulta + item.valorJuro + item.valorCorrecao;
      list.push({
        key: `floripa-iptu-${item.id}`,
        shareKey: buildFloripaBoletoShareKey(item.id),
        categoria: 'IPTU',
        titulo: `IPTU — ${item.parcela}`,
        detalhe: `${item.descricaoCredito} · Venc. ${vencStr}`,
        valor: item.valorFinal,
        filename: `florianopolis-iptu-${item.ano}.pdf`,
        municipio: 'Florianópolis/SC',
        destinacao: floripaDestinacao,
        destinacaoLabel: floripaDestinacaoLabel,
        imovelNome: floripaImovelNome,
        endereco: data.imovel.enderecoFormatado,
        responsavel: responsavelTexto,
        cnpj: resolvedContribuinte.documento,
        titularNome: resolvedContribuinte.nome,
        vencimento: vencStr,
        vencimentoIso: item.dataVencimento,
        dataEmissao: emissaoStr,
        dataEmissaoIso: item.dataLancamento ?? null,
        cadastro: data.imovel.inscricaoImobiliariaFormatada,
        guiaRecolhimento: String(item.id),
        parcela: item.parcela,
        valorOriginal: item.valorLancado,
        valorDesconto: item.valorDesconto,
        valorMulta: item.valorMulta,
        valorJurosCorrecao: item.valorJuro + item.valorCorrecao,
        valorEncargos: encargos,
        portalUrl: floripaPortalUrl,
        evidencia: item.evidencia ?? null,
        onEmitir: () => emitFloripaIndividual(data, item),
      });
    }

    if (data.guiaTcrs) {
      const item = data.guiaTcrs;
      const vencStr = formatDateBR(item.dataVencimento);
      const emissaoStr = item.dataLancamento ? formatDateBR(item.dataLancamento) : null;
      const encargos = item.valorMulta + item.valorJuro + item.valorCorrecao;
      list.push({
        key: `floripa-tcrs-${item.id}`,
        shareKey: buildFloripaBoletoShareKey(item.id),
        categoria: 'Taxas',
        titulo: `Taxas (TCRS) — ${item.parcela}`,
        detalhe: `${item.descricaoCredito} · Venc. ${vencStr}`,
        valor: item.valorFinal,
        filename: `florianopolis-taxas-tcrs-${item.ano}.pdf`,
        municipio: 'Florianópolis/SC',
        destinacao: floripaDestinacao,
        destinacaoLabel: floripaDestinacaoLabel,
        imovelNome: floripaImovelNome,
        endereco: data.imovel.enderecoFormatado,
        responsavel: responsavelTexto,
        cnpj: resolvedContribuinte.documento,
        titularNome: resolvedContribuinte.nome,
        vencimento: vencStr,
        vencimentoIso: item.dataVencimento,
        dataEmissao: emissaoStr,
        dataEmissaoIso: item.dataLancamento ?? null,
        cadastro: data.imovel.inscricaoImobiliariaFormatada,
        guiaRecolhimento: String(item.id),
        parcela: item.parcela,
        valorOriginal: item.valorLancado,
        valorDesconto: item.valorDesconto,
        valorMulta: item.valorMulta,
        valorJurosCorrecao: item.valorJuro + item.valorCorrecao,
        valorEncargos: encargos,
        portalUrl: floripaPortalUrl,
        evidencia: item.evidencia ?? null,
        onEmitir: () => emitFloripaIndividual(data, item),
      });
    }

    if (data.guiaIptu && data.guiaTcrs && data.unificadaConvenioId) {
      const vencUnif = formatDateBR(data.guiaIptu.dataVencimento);
      const emissaoUnif = data.guiaIptu.dataLancamento
        ? formatDateBR(data.guiaIptu.dataLancamento)
        : null;
      list.push({
        key: `floripa-unificada-${data.guiaIptu.id}-${data.guiaTcrs.id}`,
        shareKey: buildFloripaUnificadaShareKey(data.guiaIptu.id, data.guiaTcrs.id),
        categoria: 'Unificado',
        titulo: 'Boleto Unificado (IPTU + Taxas)',
        detalhe: `Substitui as guias individuais · Venc. ${vencUnif}`,
        valor: data.valorTotal,
        filename: `florianopolis-unificado-iptu-taxas-${data.guiaIptu.ano}.pdf`,
        municipio: 'Florianópolis/SC',
        destinacao: floripaDestinacao,
        destinacaoLabel: floripaDestinacaoLabel,
        imovelNome: floripaImovelNome,
        endereco: data.imovel.enderecoFormatado,
        responsavel: responsavelTexto,
        cnpj: resolvedContribuinte.documento,
        titularNome: resolvedContribuinte.nome,
        vencimento: vencUnif,
        vencimentoIso: data.guiaIptu.dataVencimento,
        dataEmissao: emissaoUnif,
        dataEmissaoIso: data.guiaIptu.dataLancamento ?? null,
        cadastro: data.imovel.inscricaoImobiliariaFormatada,
        guiaRecolhimento: `${data.guiaIptu.id},${data.guiaTcrs.id}`,
        parcela: data.guiaIptu.parcela,
        valorOriginal: data.guiaIptu.valorLancado + data.guiaTcrs.valorLancado,
        valorDesconto: data.guiaIptu.valorDesconto + data.guiaTcrs.valorDesconto,
        valorMulta: data.guiaIptu.valorMulta + data.guiaTcrs.valorMulta,
        valorJurosCorrecao:
          data.guiaIptu.valorJuro +
          data.guiaIptu.valorCorrecao +
          data.guiaTcrs.valorJuro +
          data.guiaTcrs.valorCorrecao,
        valorEncargos:
          data.guiaIptu.valorMulta +
          data.guiaIptu.valorJuro +
          data.guiaIptu.valorCorrecao +
          data.guiaTcrs.valorMulta +
          data.guiaTcrs.valorJuro +
          data.guiaTcrs.valorCorrecao,
        portalUrl: floripaPortalUrl,
        evidencia: data.guiaIptu.evidencia ?? null,
        isUnifiedOption: true,
        onEmitir: () => emitFloripaUnificada(data),
      });
    }

    return list;
  }, [
    data,
    floripaDestinacao,
    floripaDestinacaoLabel,
    floripaImovelNome,
    floripaPortalUrl,
    resolvedContribuinte.documento,
    resolvedContribuinte.nome,
    responsavelTexto,
  ]);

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

  const proprioCount = floripaDestinacao === 'PRÓPRIO' && data ? 1 : 0;
  const locadoCount = floripaDestinacao === 'LOCADO' && data ? 1 : 0;

  const resumoMetrics = useMemo(() => {
    if (!data) return null;
    const itens = [data.guiaIptu, data.guiaTcrs].filter(Boolean) as LancamentoItem[];
    const valorInicial =
      Math.round(itens.reduce((acc, i) => acc + i.valorLancado, 0) * 100) / 100;
    const valorMulta =
      Math.round(itens.reduce((acc, i) => acc + i.valorMulta, 0) * 100) / 100;
    const valorJurosCorrecao =
      Math.round(itens.reduce((acc, i) => acc + i.valorJuro + i.valorCorrecao, 0) * 100) /
      100;
    const valorEncargos = Math.round((valorMulta + valorJurosCorrecao) * 100) / 100;
    const valorDesconto =
      Math.round(itens.reduce((acc, i) => acc + i.valorDesconto, 0) * 100) / 100;

    const iptuCount = data.guiaIptu ? 1 : 0;
    const taxasCount = data.guiaTcrs ? 1 : 0;
    const totalGuias = itens.length;
    const dueCountdown = computeDueCountdown(itens.map((i) => i.dataVencimento));
    const disponibilizacao = analyzeDisponibilizacaoGuias(
      itens.map((i) => ({
        tributo: i.descricaoCredito || i.abreviatura,
        parcela: i.parcela,
        cadastro: data.imovel.inscricaoImobiliariaFormatada,
        guiaRecolhimento: String(i.id),
        municipio: 'Florianópolis/SC',
        contribuinte: resolvedContribuinte.nome,
        documento: resolvedContribuinte.documento,
        portalUrl: floripaPortalUrl,
        vencimentoIso: i.dataVencimento,
        dataEmissaoIso: i.dataLancamento ?? null,
        valorOriginal: i.valorLancado,
        valorAtual: i.valorFinal,
        valorMulta: i.valorMulta,
        valorJurosCorrecao: i.valorJuro + i.valorCorrecao,
        valorEncargos: i.valorMulta + i.valorJuro + i.valorCorrecao,
        evidencia: i.evidencia ?? null,
      })),
    );

    return {
      valorInicial,
      valorMulta,
      valorJurosCorrecao,
      valorEncargos,
      valorDesconto,
      totalGuias,
      subtituloGuias: `${iptuCount} IPTU · ${taxasCount} Taxas`,
      dueCountdown,
      disponibilizacao,
    };
  }, [data, floripaPortalUrl, resolvedContribuinte.documento, resolvedContribuinte.nome]);

  const matchesResumoFilter =
    !destinacaoFilter || floripaDestinacao === destinacaoFilter;

  const individualItems = filteredBoletos.filter((i) => !i.isUnifiedOption);
  const individualCount = individualItems.length;
  const overdueEvidenciaItems = useMemo(
    () => getOverdueEvidenciaItems(filteredBoletos),
    [filteredBoletos],
  );
  const hasContestarAlerta = overdueEvidenciaItems.some((item) => {
    const lateDays = isEmissaoAposVencimento(
      item.dataEmissaoIso || item.dataEmissao,
      item.vencimentoIso || item.vencimento,
    );
    return lateDays !== null && lateDays > 0;
  });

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
            emissaoCount={individualCount}
            boletoCount={individualCount}
            evidenciaCount={overdueEvidenciaItems.length}
            hasContestarAlerta={hasContestarAlerta}
            subHeaderSlot={
              <DestinacaoFilterBar
                value={destinacaoFilter}
                onChange={setDestinacaoFilter}
                proprioCount={proprioCount}
                locadoCount={locadoCount}
              />
            }
          />

          {/* Erro */}
          {error && (
            <div className="p-4 @md:p-6">
              <div
                role="alert"
                className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/40 p-4 text-[var(--text)] @xl:flex-row @xl:items-center"
              >
                <div className="flex items-start gap-2.5">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
                  <div className="space-y-0.5">
                    <p className="text-[13px] font-medium">
                      Não foi possível consultar Florianópolis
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
          {loading && (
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
          {!loading && data && resumoMetrics && (
            <div key={activeTab} className="animate-panel-fade">
              {activeTab === 'resumo' && (
                matchesResumoFilter ? (
                  <GuiaResumoCard
                    embedded
                    destinacaoTag={destinacaoFilter ? floripaDestinacaoLabel : undefined}
                    tituloHeader={destinacaoFilter ? floripaImovelNome : undefined}
                    municipio="Florianópolis/SC"
                    valorTotal={data.valorTotal}
                    subtituloTotal={
                      !data.guiaIptu && !data.guiaTcrs
                        ? 'Sem guias em aberto'
                        : 'IPTU + Taxas (TCRS)'
                    }
                    totalGuias={resumoMetrics.totalGuias}
                    subtituloGuias={resumoMetrics.subtituloGuias}
                    dueCountdown={resumoMetrics.dueCountdown}
                    iptuLabel="IPTU"
                    valorIptu={data.guiaIptu ? data.guiaIptu.valorFinal : null}
                    subtituloIptu={
                      data.guiaIptu
                        ? `${data.guiaIptu.parcela} · Venc. ${formatDateBR(data.guiaIptu.dataVencimento)}`
                        : 'Sem débito em aberto'
                    }
                    taxasLabel="Taxas (TCRS)"
                    valorTaxas={data.guiaTcrs ? data.guiaTcrs.valorFinal : null}
                    subtituloTaxas={
                      data.guiaTcrs
                        ? `${data.guiaTcrs.parcela} · Venc. ${formatDateBR(data.guiaTcrs.dataVencimento)}`
                        : 'Sem débito em aberto'
                    }
                    valorInicial={resumoMetrics.valorInicial}
                    valorEncargos={resumoMetrics.valorEncargos}
                    valorMulta={resumoMetrics.valorMulta}
                    valorJurosCorrecao={resumoMetrics.valorJurosCorrecao}
                    valorDesconto={resumoMetrics.valorDesconto}
                    endereco={data.imovel.enderecoFormatado}
                    cadastroLabel="Inscrição Imobiliária"
                    cadastroValor={data.imovel.inscricaoImobiliariaFormatada}
                    cib={data.imovel.cib}
                    responsavelValor={responsavelTexto}
                    contribuinteDoc={resolvedContribuinte.documento}
                    sistemaOrigem="Prefeitura de Florianópolis · Portal Fazendário"
                    portalUrl={floripaPortalUrl}
                    disponibilizacao={resumoMetrics.disponibilizacao}
                    onOpenEvidenciaTab={() => handleChangeTab('evidencia')}
                  />
                ) : (
                  <div className="p-4 @md:p-6">
                    <section className="rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/35 p-8 text-center">
                      <p className="text-[14px] font-semibold text-[var(--text-primary)]">
                        Nenhuma guia encontrada para imóveis{' '}
                        {destinacaoFilter === 'PRÓPRIO' ? 'próprios' : 'locados'} em Florianópolis/SC
                      </p>
                      <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                        Os lançamentos em aberto pertencem a imóvel {floripaDestinacaoLabel.toLowerCase()}.
                      </p>
                    </section>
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
