import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  MapPin,
  RefreshCw,
  Search,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  ALL_TITULARES,
  CITIES,
  type CityEntry,
  type ImovelPlanilha,
} from '../data/cities.ts';
import type {
  ConsultaGuiaResponse,
  ConsultaMunicipioResponse,
  LancamentoItem,
} from '../types/tributos.ts';
import {
  buildContestarInfo,
  buildFloripaBoletoShareKey,
  buildMunicipioBoletoShareKey,
  emitFloripaIndividual,
  emitMunicipalBoleto,
  resolvePagamentoSituacao,
  type SituacaoPagamento,
} from '../utils/boletoEmit.ts';
import {
  downloadDossieHtml,
  type EvidenciaContestacaoItem,
  formatConsultadoEmBR,
} from '../utils/evidenciaDossie.ts';
import {
  computeDueCountdown,
  formatBRL,
  formatCpfCnpj,
  formatDateBR,
  isEmissaoAposVencimento,
  resolveUnmaskedContribuinte,
} from '../utils/formatters.ts';
import { buildDirectPortalUrl } from '../utils/portalUrls.ts';
import type { BoletoEmissaoResult } from './BoletosChecklistSection.tsx';
import { EvidenciaModal } from './EvidenciaModal.tsx';

interface DownloadTabViewProps {
  data: ConsultaGuiaResponse | null;
  liveMunicipios?: Record<string, ConsultaMunicipioResponse | undefined>;
  loading: boolean;
  error: string | null;
  globalSearch: string;
  selectedCity?: CityEntry | null;
  openCities?: CityEntry[];
  onSelectCity?: (cityId: string) => void;
  onClearCity?: () => void;
  sharedEmittedByShareKey?: Record<string, BoletoEmissaoResult>;
  onEmittedShare?: (shareKey: string, result: BoletoEmissaoResult) => void;
  onRefresh: () => void;
}

type CategoriaFiltro = 'TODAS' | 'IPTU' | 'TAXAS';

interface StandardizedRow {
  rowKey: string;
  cityId: string;
  boletoShareKey: string;
  canEmitBoleto: boolean;
  emitBoleto?: () => Promise<BoletoEmissaoResult>;
  cidade: string;
  uf: string;
  categoria: 'IPTU' | 'Taxas';
  tipoLancamento: string;
  tributo: string;
  descricao: string;
  inscricao: string;
  cib: string;
  matricula: string;
  numeroGuia: string;
  contribuinte: string;
  cpfCnpj: string;
  destinacao: string;
  endereco: string;
  exercicio: number;
  parcela: string;
  dataEmissaoBr: string;
  vencimentoIso: string;
  vencimentoBr: string;
  statusVencimento: 'Vencida' | 'Vence hoje' | 'A vencer' | '—';
  diasAteVencimento: number | null;
  vencimentoHeadline: string;
  vencimentoTone: 'danger' | 'warning' | 'normal';
  diasAposVencimento: number | null;
  valorLancado: number;
  descontoPercentual: number;
  valorDesconto: number;
  valorMulta: number;
  valorJurosCorrecao: number;
  encargosAtraso: number;
  valorFinal: number;
  situacaoPagamento: SituacaoPagamento;
  situacaoPortal: string;
  contestar: boolean;
  observacao: string;
  sistemaOrigem: string;
  consultadoEmIso: string;
  consultadoEmBr: string;
  registroPortal: string;
  hashSha256: string;
  portalUrl: string | null;
  evidenciaItem: EvidenciaContestacaoItem;
}

const AUTO_CODE_LIMIT = 25;
const AUTO_CODE_CONCURRENCY = 2;

function normalizeCadastroForMatch(raw?: string | null): string {
  if (!raw) return '';
  return raw.trim().toLowerCase().replace(/\s+/g, '').replace(/^0+/, '');
}

function findImovelForCadastro(
  imoveis: ImovelPlanilha[] | undefined,
  cadastro?: string | null,
): ImovelPlanilha | null {
  if (!imoveis || imoveis.length === 0) return null;
  const target = normalizeCadastroForMatch(cadastro);
  if (target) {
    const exact = imoveis.find(
      (im) => normalizeCadastroForMatch(im.cadastroPrefeitura) === target,
    );
    if (exact) return exact;
  }
  if (imoveis.length === 1) return imoveis[0];
  return null;
}

function formatDestinacaoLabel(raw?: string | null): string {
  if (!raw) return '—';
  if (/pr[oó]prio/i.test(raw)) return 'Próprio';
  if (/locado/i.test(raw)) return 'Locado';
  if (/terceiro/i.test(raw)) return 'Terceiros';
  if (/vendido/i.test(raw)) return 'Vendido';
  return raw.trim();
}

function resolveDueStatusMeta(rawDate: string | null | undefined): {
  statusVencimento: 'Vencida' | 'Vence hoje' | 'A vencer' | '—';
  diasAteVencimento: number | null;
  vencimentoHeadline: string;
  vencimentoTone: 'danger' | 'warning' | 'normal';
} {
  const info = computeDueCountdown([rawDate]);
  if (!info) {
    return {
      statusVencimento: '—',
      diasAteVencimento: null,
      vencimentoHeadline: '—',
      vencimentoTone: 'normal',
    };
  }
  const statusVencimento =
    info.diffDays < 0 ? 'Vencida' : info.diffDays === 0 ? 'Vence hoje' : 'A vencer';
  return {
    statusVencimento,
    diasAteVencimento: info.diffDays,
    vencimentoHeadline: info.headline,
    vencimentoTone: info.tone,
  };
}

function toStandardizedRow(
  item: LancamentoItem,
  categoria: 'IPTU' | 'Taxas',
  data: ConsultaGuiaResponse,
): StandardizedRow {
  const dataEmissaoBr = item.dataLancamento ? formatDateBR(item.dataLancamento) : 'Não informada';
  const vencimentoBr = formatDateBR(item.dataVencimento);
  const diasAposVencimento = isEmissaoAposVencimento(
    item.dataLancamento ?? null,
    item.dataVencimento,
  );
  const valorMulta = Math.max(0, item.valorMulta ?? 0);
  const valorJurosCorrecao = Math.max(0, (item.valorJuro ?? 0) + (item.valorCorrecao ?? 0));
  const encargosAtraso = Math.max(0, valorMulta + valorJurosCorrecao);
  const floripaCity = CITIES.find((c) => c.id === 'florianopolis');
  const imovelMatch = findImovelForCadastro(
    floripaCity?.imoveis,
    data.imovel.inscricaoImobiliariaFormatada,
  );
  const resolvedContrib = resolveUnmaskedContribuinte({
    rawName: data.imovel.nomeContribuinte,
    rawDoc: data.imovel.cpfCnpjContribuinte,
    cityTitulares: floripaCity?.titulares,
    allTitulares: ALL_TITULARES,
  });
  const cpfCnpj = resolvedContrib.documento || formatCpfCnpj(data.imovel.cpfCnpjContribuinte);
  const contribuinte = resolvedContrib.nome || data.imovel.nomeContribuinte || '—';
  const destinacao = formatDestinacaoLabel(imovelMatch?.destinacao || 'PRÓPRIO');

  const situacaoPagamento = resolvePagamentoSituacao(item.situacao, item.valorFinal);
  const { contestar, observacao } = buildContestarInfo({
    diasAposVencimento,
    dataEmissaoBr,
    vencimentoBr,
    encargosAtraso,
  });

  const dueMeta = resolveDueStatusMeta(item.dataVencimento);
  const numeroGuia = item.codigoReferente?.trim() || String(item.id);
  const tipoLancamento =
    item.tipo === 'COTA_UNICA'
      ? 'Cota Única'
      : item.numeroParcela && item.totalParcelas
        ? `Parcela (${String(item.numeroParcela).padStart(2, '0')}/${String(item.totalParcelas).padStart(2, '0')})`
        : 'Parcela';
  const situacaoPortal = item.evidencia?.situacaoPortal || item.situacao || 'ABERTO';
  const sistemaOrigem = item.evidencia?.sistema || 'Betha Cidadão Digital (Tributos Floripa)';
  const consultadoEmIso = item.evidencia?.consultadoEm || data.consultadoEm || '';
  const consultadoEmBr = formatConsultadoEmBR(consultadoEmIso);
  const registroPortal =
    item.evidencia?.registroId || item.evidencia?.protocoloSessao || `id=${item.id}`;
  const hashSha256 = item.evidencia?.hashSha256 || '—';
  const portalUrl =
    item.evidencia?.portalPaginaUrl ||
    data.portalUrl ||
    buildDirectPortalUrl('florianopolis', data.imovel.inscricaoImobiliariaFormatada);

  const evidenciaItem: EvidenciaContestacaoItem = {
    municipio: 'Florianópolis/SC',
    tributo: item.descricaoCredito || item.abreviatura,
    parcela: item.parcela,
    cadastro: data.imovel.inscricaoImobiliariaFormatada,
    guiaRecolhimento: numeroGuia,
    contribuinte,
    documento: cpfCnpj,
    dataEmissao: dataEmissaoBr === 'Não informada' ? null : dataEmissaoBr,
    vencimento: vencimentoBr,
    diasAposVencimento,
    disponibilizadaAposVencimento: diasAposVencimento !== null && diasAposVencimento > 0,
    valorOriginal: item.valorLancado,
    valorAtual: item.valorFinal,
    valorMulta,
    valorJurosCorrecao,
    valorEncargos: encargosAtraso,
    portalUrl,
    evidencia: item.evidencia ?? null,
  };

  return {
    rowKey: `${data.imovel.inscricaoImobiliariaFormatada}-${item.id}`,
    cityId: 'florianopolis',
    boletoShareKey: buildFloripaBoletoShareKey(item.id),
    canEmitBoleto: Boolean(item.convenioId),
    emitBoleto: item.convenioId ? () => emitFloripaIndividual(data, item) : undefined,
    cidade: 'Florianópolis',
    uf: 'SC',
    categoria,
    tipoLancamento,
    tributo: item.abreviatura,
    descricao: item.descricaoCredito,
    inscricao: data.imovel.inscricaoImobiliariaFormatada,
    cib: data.imovel.cib || '—',
    matricula: data.imovel.matricula || imovelMatch?.matricula || '—',
    numeroGuia,
    contribuinte,
    cpfCnpj,
    destinacao,
    endereco: data.imovel.enderecoFormatado.replace(/\s+/g, ' ').trim() || '—',
    exercicio: item.ano,
    parcela: item.parcela,
    dataEmissaoBr,
    vencimentoIso: item.dataVencimento,
    vencimentoBr,
    ...dueMeta,
    diasAposVencimento,
    valorLancado: item.valorLancado,
    descontoPercentual: item.descontoPercentual ?? 0,
    valorDesconto: item.valorDesconto,
    valorMulta,
    valorJurosCorrecao,
    encargosAtraso,
    valorFinal: item.valorFinal,
    situacaoPagamento,
    situacaoPortal,
    contestar,
    observacao,
    sistemaOrigem,
    consultadoEmIso,
    consultadoEmBr,
    registroPortal,
    hashSha256,
    portalUrl,
    evidenciaItem,
  };
}

function escapeCsvCell(value: string | number): string {
  const str = String(value);
  if (str.includes(';') || str.includes('"') || str.includes('\n')) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function formatDecimalBR(value: number): string {
  return value.toFixed(2).replace('.', ',');
}

function buildCsvContent(
  rows: StandardizedRow[],
  emittedByShareKey: Record<string, BoletoEmissaoResult>,
): string {
  const headers = [
    'Cidade',
    'UF',
    'Categoria',
    'Tipo_Lancamento',
    'Tributo',
    'Descricao',
    'Inscricao_Imobiliaria',
    'CIB',
    'Matricula',
    'Numero_Guia',
    'Razao_Social_Titular',
    'CPF_CNPJ',
    'Locado_Proprio',
    'Endereco',
    'Exercicio',
    'Parcela',
    'Data_Disponibilizacao',
    'Data_Vencimento',
    'Status_Vencimento',
    'Dias_Ate_Vencimento',
    'Dias_Apos_Vencimento',
    'Valor_Original',
    'Desconto_Percentual',
    'Valor_Desconto',
    'Valor_Multa',
    'Valor_Juros_Correcao',
    'Multa_Juros_Atraso',
    'Valor_Guia',
    'Cod_Boleto',
    'Situacao',
    'Situacao_Portal',
    'Contestar',
    'Observacao',
    'Sistema_Origem',
    'Data_Hora_Consulta',
    'Registro_Portal',
    'Hash_SHA256',
    'Portal_URL',
  ];

  const lines = [
    headers.join(';'),
    ...rows.map((r) => {
      const codBoleto = emittedByShareKey[r.boletoShareKey]?.linhaDigitavel || '—';
      return [
        r.cidade,
        r.uf,
        r.categoria,
        r.tipoLancamento,
        r.tributo,
        r.descricao,
        r.inscricao,
        r.cib,
        r.matricula,
        r.numeroGuia,
        r.contribuinte,
        r.cpfCnpj,
        r.destinacao,
        r.endereco,
        r.exercicio,
        r.parcela,
        r.dataEmissaoBr,
        r.vencimentoBr,
        r.statusVencimento,
        r.diasAteVencimento !== null ? r.diasAteVencimento : '—',
        r.diasAposVencimento !== null && r.diasAposVencimento > 0 ? r.diasAposVencimento : 0,
        formatDecimalBR(r.valorLancado),
        r.descontoPercentual > 0 ? `${String(r.descontoPercentual).replace('.', ',')}%` : '0%',
        formatDecimalBR(r.valorDesconto),
        formatDecimalBR(r.valorMulta),
        formatDecimalBR(r.valorJurosCorrecao),
        formatDecimalBR(r.encargosAtraso),
        formatDecimalBR(r.valorFinal),
        codBoleto,
        r.situacaoPagamento,
        r.situacaoPortal,
        r.contestar ? 'Sim' : 'Não',
        r.observacao,
        r.sistemaOrigem,
        r.consultadoEmBr,
        r.registroPortal,
        r.hashSha256,
        r.portalUrl || '—',
      ]
        .map(escapeCsvCell)
        .join(';');
    }),
  ];

  // BOM UTF-8 para abertura correta de acentos no Excel em pt-BR
  return `\uFEFF${lines.join('\r\n')}`;
}

export function DownloadTabView({
  data,
  liveMunicipios = {},
  loading,
  error,
  globalSearch,
  selectedCity = null,
  openCities = [],
  onSelectCity,
  onClearCity,
  sharedEmittedByShareKey = {},
  onEmittedShare,
  onRefresh,
}: DownloadTabViewProps) {
  const [categoriaFiltro, setCategoriaFiltro] = useState<CategoriaFiltro>('TODAS');
  const [localSearch, setLocalSearch] = useState('');
  const [emittingKeys, setEmittingKeys] = useState<Record<string, boolean>>({});
  const [boletoErrorByKey, setBoletoErrorByKey] = useState<Record<string, string>>({});
  const [copiedBoletoKey, setCopiedBoletoKey] = useState<string | null>(null);
  const [selectedEvidencia, setSelectedEvidencia] = useState<EvidenciaContestacaoItem | null>(null);

  const autoAttemptedRef = useRef<Set<string>>(new Set());
  const inflightRef = useRef<Map<string, Promise<void>>>(new Map());
  const copyTimerRef = useRef<number | null>(null);

  const sharedRef = useRef(sharedEmittedByShareKey);
  sharedRef.current = sharedEmittedByShareKey;
  const onEmittedShareRef = useRef(onEmittedShare);
  onEmittedShareRef.current = onEmittedShare;

  const allRows = useMemo<StandardizedRow[]>(() => {
    const list: StandardizedRow[] = [];
    if (data) {
      if (data.guiaIptu) {
        list.push(toStandardizedRow(data.guiaIptu, 'IPTU', data));
      }
      if (data.guiaTcrs) {
        list.push(toStandardizedRow(data.guiaTcrs, 'Taxas', data));
      }
    }
    for (const [cityId, res] of Object.entries(liveMunicipios)) {
      const hasDisplayableGuias =
        res &&
        res.guias.length > 0 &&
        (res.status === 'COM_GUIAS' || res.status === 'BLOQUEIO_EMISSAO');
      if (!hasDisplayableGuias) continue;
      const [cidadePart, ufPart] = res.cityNomeUf.split('/');
      const cityObj = CITIES.find((c) => c.id === cityId);
      const fallbackCad = res.cadastroRetornado || cityObj?.inscricaoPadrao || '';

      for (let i = 0; i < res.guias.length; i++) {
        const g = res.guias[i];
        const descTotal = g.valorDesconto ?? 0;
        const lancado = g.valorLancado ?? g.valor;
        const pctDesc =
          lancado > 0 && descTotal > 0 ? Math.round((descTotal / lancado) * 1000) / 10 : 0;
        const dataEmissaoBr =
          g.dataEmissao ||
          (g.dataEmissaoIso ? formatDateBR(g.dataEmissaoIso) : 'Não informada');
        const diasAposVencimento = isEmissaoAposVencimento(
          g.dataEmissaoIso || g.dataEmissao,
          g.vencimentoIso || g.vencimento,
        );
        const encargos = Math.max(0, g.jurosMultaCorrecao ?? 0);
        const valorMulta = Math.max(0, g.valorMulta ?? 0);
        const rawJurosCorrecao = Math.max(0, (g.valorJuros ?? 0) + (g.valorCorrecao ?? 0));
        const valorJurosCorrecao =
          rawJurosCorrecao > 0 ? rawJurosCorrecao : Math.max(0, encargos - valorMulta);

        const inscricao = g.cadastro || res.cadastroRetornado || res.identificadorConsultado;
        const imovelMatch = findImovelForCadastro(cityObj?.imoveis, inscricao);
        const resolvedContrib = resolveUnmaskedContribuinte({
          rawName: g.contribuinte || res.contribuinte || cityObj?.titulares[0]?.titular,
          rawDoc: g.cpfCnpj,
          cityTitulares: cityObj?.titulares,
          allTitulares: ALL_TITULARES,
        });
        const contribuinte = resolvedContrib.nome || g.contribuinte || res.contribuinte || '—';
        const cpfCnpj = resolvedContrib.documento || g.cpfCnpj || '—';
        const destinacao = formatDestinacaoLabel(imovelMatch?.destinacao);

        const situacaoPagamento = resolvePagamentoSituacao(g.situacao, g.valor);
        const { contestar, observacao: contestarObs } = buildContestarInfo({
          diasAposVencimento,
          dataEmissaoBr,
          vencimentoBr: g.vencimento,
          encargosAtraso: encargos,
        });
        const observacao = g.parcialBloqueado
          ? g.descricao || 'Valor parcial identificado no portal; emissão de boleto bloqueada sem login.'
          : contestarObs;

        const dueMeta = resolveDueStatusMeta(g.vencimentoIso || g.vencimento);
        const numeroGuia =
          g.guiaRecolhimento?.trim() || (g.idDebito ? String(g.idDebito) : '—');
        const tipoLancamento = /\b[úu]nica\b/i.test(g.parcela) ? 'Cota Única' : 'Parcela';
        const situacaoPortal = g.evidencia?.situacaoPortal || g.situacao || 'Em aberto';
        const sistemaOrigem = g.evidencia?.sistema || res.sistema || 'Portal Municipal';
        const consultadoEmIso = g.evidencia?.consultadoEm || res.consultadoEm || '';
        const consultadoEmBr = formatConsultadoEmBR(consultadoEmIso);
        const registroPortal =
          g.evidencia?.registroId ||
          g.evidencia?.protocoloSessao ||
          (g.guiaRecolhimento
            ? `guia=${g.guiaRecolhimento}`
            : g.idDebito
              ? `idDebito=${g.idDebito}`
              : '—');
        const hashSha256 = g.evidencia?.hashSha256 || '—';
        const portalUrl =
          g.evidencia?.portalPaginaUrl ||
          g.portalUrl ||
          buildDirectPortalUrl(cityId, inscricao) ||
          res.portalUrl ||
          null;

        const evidenciaItem: EvidenciaContestacaoItem = {
          municipio: res.cityNomeUf,
          tributo: g.tributo,
          parcela: g.parcela,
          cadastro: inscricao,
          guiaRecolhimento: g.guiaRecolhimento ?? null,
          contribuinte,
          documento: cpfCnpj,
          dataEmissao: dataEmissaoBr === 'Não informada' ? null : dataEmissaoBr,
          vencimento: g.vencimento,
          diasAposVencimento,
          disponibilizadaAposVencimento: diasAposVencimento !== null && diasAposVencimento > 0,
          valorOriginal: lancado,
          valorAtual: g.valor,
          valorMulta,
          valorJurosCorrecao,
          valorEncargos: encargos,
          portalUrl,
          evidencia: g.evidencia ?? null,
        };

        const boletoShareKey = buildMunicipioBoletoShareKey({
          cityId,
          idDebito: g.idDebito,
          guiaRecolhimento: g.guiaRecolhimento,
          cadastro: g.cadastro || fallbackCad,
          tributo: g.tributo,
          parcela: g.parcela,
          vencimento: g.vencimento,
        });
        const canEmitBoleto = Boolean(g.podeEmitirBoleto);

        list.push({
          rowKey: `${cityId}-${g.cadastro || res.cadastroRetornado || 'cad'}-${g.guiaRecolhimento || i}-${i}`,
          cityId,
          boletoShareKey,
          canEmitBoleto,
          emitBoleto: canEmitBoleto
            ? () => emitMunicipalBoleto(cityId, g, fallbackCad)
            : undefined,
          cidade: cidadePart || res.cityNomeUf,
          uf: ufPart || '—',
          categoria: g.categoria || (/\biptu\b/i.test(g.tributo) ? 'IPTU' : 'Taxas'),
          tipoLancamento,
          tributo: g.tributo,
          descricao: g.descricao || g.tributo,
          inscricao,
          cib: '—',
          matricula: imovelMatch?.matricula || '—',
          numeroGuia,
          contribuinte,
          cpfCnpj,
          destinacao,
          endereco: (g.endereco || res.endereco || '—').replace(/\s+/g, ' ').trim(),
          exercicio: g.exercicio ?? new Date().getFullYear(),
          parcela: g.parcela,
          dataEmissaoBr,
          vencimentoIso: g.vencimentoIso || '',
          vencimentoBr: g.vencimento,
          ...dueMeta,
          diasAposVencimento,
          valorLancado: lancado,
          descontoPercentual: pctDesc,
          valorDesconto: descTotal,
          valorMulta,
          valorJurosCorrecao,
          encargosAtraso: encargos,
          valorFinal: g.valor,
          situacaoPagamento,
          situacaoPortal,
          contestar,
          observacao,
          sistemaOrigem,
          consultadoEmIso,
          consultadoEmBr,
          registroPortal,
          hashSha256,
          portalUrl,
          evidenciaItem,
        });
      }
    }
    return list;
  }, [data, liveMunicipios]);

  const filteredRows = useMemo(() => {
    const query = (localSearch || globalSearch).trim().toLowerCase();
    return allRows.filter((row) => {
      if (selectedCity && row.cityId !== selectedCity.id) return false;
      if (categoriaFiltro === 'IPTU' && row.categoria !== 'IPTU') return false;
      if (categoriaFiltro === 'TAXAS' && row.categoria !== 'Taxas') return false;
      if (query) {
        const codBoleto = sharedEmittedByShareKey[row.boletoShareKey]?.linhaDigitavel || '';
        const contestarLabel = row.contestar ? 'sim contestar' : 'nao';
        const text =
          `${row.cidade} ${row.categoria} ${row.tipoLancamento} ${row.tributo} ${row.descricao} ${row.inscricao} ${row.cib} ${row.numeroGuia} ${row.contribuinte} ${row.destinacao} ${row.endereco} ${row.parcela} ${row.vencimentoBr} ${row.statusVencimento} ${row.vencimentoHeadline} ${codBoleto} ${row.situacaoPagamento} ${row.situacaoPortal} ${contestarLabel} ${row.observacao} ${row.sistemaOrigem} ${row.registroPortal} ${row.hashSha256}`.toLowerCase();
        if (!text.includes(query)) return false;
      }
      return true;
    });
  }, [
    allRows,
    categoriaFiltro,
    globalSearch,
    localSearch,
    selectedCity,
    sharedEmittedByShareKey,
  ]);

  const fetchRowBoletoCode = useCallback((row: StandardizedRow, force = false): Promise<void> => {
    if (!row.canEmitBoleto || !row.emitBoleto) return Promise.resolve();
    const key = row.boletoShareKey;
    if (!force && sharedRef.current[key]?.linhaDigitavel) return Promise.resolve();

    const existing = inflightRef.current.get(key);
    if (existing) return existing;

    setBoletoErrorByKey((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
    setEmittingKeys((prev) => ({ ...prev, [key]: true }));

    const promise = row
      .emitBoleto()
      .then((res) => {
        onEmittedShareRef.current?.(key, res);
      })
      .catch((err) => {
        const message =
          err instanceof Error ? err.message : 'Falha ao obter código do boleto.';
        setBoletoErrorByKey((prev) => ({ ...prev, [key]: message }));
      })
      .finally(() => {
        inflightRef.current.delete(key);
        setEmittingKeys((prev) => {
          if (!prev[key]) return prev;
          const next = { ...prev };
          delete next[key];
          return next;
        });
      });

    inflightRef.current.set(key, promise);
    return promise;
  }, []);

  // Preenche automaticamente o Cód. do Boleto das linhas exibidas que suportam emissão direta
  useEffect(() => {
    const queue = filteredRows
      .filter(
        (row) =>
          row.canEmitBoleto &&
          !sharedRef.current[row.boletoShareKey] &&
          !autoAttemptedRef.current.has(row.boletoShareKey),
      )
      .slice(0, AUTO_CODE_LIMIT);

    if (queue.length === 0) return;

    let cancelled = false;
    let cursor = 0;

    async function worker() {
      while (!cancelled && cursor < queue.length) {
        const current = queue[cursor++];
        if (autoAttemptedRef.current.has(current.boletoShareKey)) continue;
        autoAttemptedRef.current.add(current.boletoShareKey);
        await fetchRowBoletoCode(current);
      }
    }

    const workers = Array.from(
      { length: Math.min(AUTO_CODE_CONCURRENCY, queue.length) },
      () => worker(),
    );
    void Promise.all(workers);

    return () => {
      cancelled = true;
    };
  }, [fetchRowBoletoCode, filteredRows]);

  const contestableCount = useMemo(
    () => filteredRows.filter((r) => r.contestar).length,
    [filteredRows],
  );

  function handleDownloadCsv() {
    if (filteredRows.length === 0) return;
    const csv = buildCsvContent(filteredRows, sharedEmittedByShareKey);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    const cityPart = selectedCity ? `-${selectedCity.id}` : '';
    const suffix =
      categoriaFiltro === 'IPTU' ? 'iptu' : categoriaFiltro === 'TAXAS' ? 'taxas' : 'todas-guias';
    link.href = url;
    link.download = `guias-padronizadas${cityPart}-${suffix}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  }

  async function handleCopyBoletoCode(rowKey: string, code: string) {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedBoletoKey(rowKey);
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedBoletoKey(null), 1800);
    } catch {
      // Clipboard blocked in restricted frames
    }
  }

  return (
    <>
      <div className="portal-scroll-panel @container h-full overflow-y-auto p-3.5 @md:p-6 @3xl:p-8">
        <div className="mx-auto max-w-[1360px] space-y-5">
          {/* Cabeçalho */}
          <div className="flex flex-col justify-between gap-4 border-b border-[var(--border)] pb-5 @2xl:flex-row @2xl:items-end">
            <div className="min-w-0 space-y-1">
              <p className="text-[12px] text-[var(--muted)]">
                Estrutura padronizada · Uma linha por guia (IPTU e Taxas separados) com auditoria e evidências
              </p>
              <div className="flex flex-wrap items-center gap-2.5">
                <h1 className="text-[20px] font-semibold tracking-tight text-[var(--text)] @md:text-[22px]">
                  Download de Guias
                </h1>
                {selectedCity && (
                  <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2.5 py-0.5 text-[12px] font-semibold text-[var(--blue)]">
                    <MapPin className="h-3 w-3 shrink-0" />
                    <span>
                      {selectedCity.nome}/{selectedCity.uf}
                    </span>
                    {onClearCity && (
                      <button
                        type="button"
                        onClick={onClearCity}
                        title="Mostrar todas as cidades"
                        aria-label="Remover filtro de cidade"
                        className="ml-0.5 rounded p-0.5 hover:bg-[var(--blue)]/10"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    )}
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleDownloadCsv}
                disabled={filteredRows.length === 0 || loading}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-[var(--accent-primary)] px-4 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Baixar CSV ({filteredRows.length})</span>
              </button>
            </div>
          </div>

          {/* Seletor de cidades compacto em telas menores (< md), onde o Menu 2 lateral fica oculto */}
          {openCities.length > 0 && onSelectCity && (
            <div className="flex flex-wrap items-center gap-2 md:hidden">
              <label htmlFor="download-mobile-city" className="text-[11px] font-semibold text-[var(--muted)] uppercase">
                Cidade:
              </label>
              <select
                id="download-mobile-city"
                value={selectedCity?.id ?? ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    onClearCity?.();
                  } else {
                    onSelectCity(val);
                  }
                }}
                className="h-8 flex-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-2.5 text-[12px] text-[var(--text)] focus:border-[var(--blue)] focus:outline-none"
              >
                <option value="">Todas as cidades ({openCities.length})</option>
                {openCities.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome}/{c.uf}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Barra de filtros (Todas / IPTU / Taxas + contadores + busca) */}
          <div className="flex flex-col justify-between gap-3 @xl:flex-row @xl:items-center">
            <div className="flex min-w-0 flex-wrap items-center gap-3">
              <div
                role="group"
                aria-label="Filtrar por tipo de guia"
                className="no-scrollbar inline-flex max-w-full items-center gap-0.5 overflow-x-auto overflow-y-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] p-0.5"
              >
                {(
                  [
                    { id: 'TODAS', label: 'Todas (IPTU + Taxas)' },
                    { id: 'IPTU', label: 'Somente IPTU' },
                    { id: 'TAXAS', label: 'Somente Taxas' },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setCategoriaFiltro(tab.id)}
                    className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      categoriaFiltro === tab.id
                        ? 'bg-[var(--blue-bg)] text-[var(--blue)]'
                        : 'text-[var(--muted)] hover:text-[var(--text)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <span className="font-mono text-[12px] tabular-nums text-[var(--muted)]">
                  {filteredRows.length} {filteredRows.length === 1 ? 'linha' : 'linhas'}
                </span>
                {contestableCount > 0 && (
                  <span className="inline-flex items-center rounded border border-[var(--orange)]/40 bg-[var(--orange)]/10 px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--orange)]">
                    {contestableCount} para contestar
                  </span>
                )}
                {selectedCity && onClearCity && (
                  <button
                    type="button"
                    onClick={onClearCity}
                    className="text-[11.5px] font-medium text-[var(--blue)] hover:underline whitespace-nowrap"
                  >
                    Mostrar todas as cidades
                  </button>
                )}
              </div>
            </div>

            <div className="relative @xl:ml-auto">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
              <input
                type="search"
                value={localSearch}
                onChange={(e) => setLocalSearch(e.target.value)}
                placeholder="Filtrar colunas..."
                aria-label="Filtrar tabela padronizada"
                className="h-8 w-full rounded-[7px] border border-[var(--border)] bg-[var(--surface)] pl-8 pr-3 text-[12px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--blue)] focus:outline-none @xl:w-64"
              />
            </div>
          </div>

          {/* Erro */}
          {error && (
            <div
              role="alert"
              className="flex flex-col justify-between gap-3 rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4 @xl:flex-row @xl:items-center"
            >
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--danger)]" />
                <div className="space-y-0.5">
                  <p className="text-[13px] font-medium text-[var(--text)]">
                    Não foi possível carregar as guias para download
                  </p>
                  <p className="text-[12px] text-[var(--muted)]">{error}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={onRefresh}
                className="h-8 rounded-md border border-[var(--border)] bg-[var(--surface-raised)] px-3 text-[12px] text-[var(--text)] hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
              >
                Tentar novamente
              </button>
            </div>
          )}

          {/* Loading skeleton */}
          {loading && (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] p-4">
              <div className="animate-pulse space-y-3">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-9 rounded bg-[var(--surface-raised)]" />
                ))}
              </div>
            </div>
          )}

          {/* Tabela padronizada única */}
          {!loading && !error && (
            <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
              {filteredRows.length === 0 ? (
                <div className="px-6 py-10 text-center text-[13px] text-[var(--muted)]">
                  Nenhuma guia disponível para os filtros selecionados.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full border-collapse text-left text-[12px]">
                    <thead>
                      <tr className="bg-[var(--table-head)] text-[11px] font-semibold tracking-[0.03em] text-white uppercase">
                        <th className="sticky left-0 z-10 bg-[var(--table-head)] px-3.5 py-2.5 whitespace-nowrap">
                          Cidade
                        </th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Categoria</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Tipo</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Tributo</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Descrição</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Inscrição</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">CIB</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Matrícula</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Nº da Guia</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Razão Social / Titular</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">CPF / CNPJ</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Locado / Próprio</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Endereço</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Exercício</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Parcela</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Data de Disponibilização</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Data de Vencimento</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Status Vencimento</th>
                        <th className="px-3 py-2.5 text-right whitespace-nowrap">Dias Pós-Venc.</th>
                        <th className="px-3 py-2.5 text-right whitespace-nowrap">Original</th>
                        <th className="px-3 py-2.5 text-right whitespace-nowrap">Desconto</th>
                        <th className="px-3 py-2.5 text-right whitespace-nowrap">Multa</th>
                        <th className="px-3 py-2.5 text-right whitespace-nowrap">Juros / Correção</th>
                        <th className="px-3.5 py-2.5 text-right whitespace-nowrap">Valor da Guia</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Cód. do Boleto</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Situação</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Situação no Portal</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Contestar</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Observação</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Sistema / Consulta</th>
                        <th className="px-3 py-2.5 whitespace-nowrap">Hash SHA-256 / Reg.</th>
                        <th className="px-3.5 py-2.5 whitespace-nowrap">Evidência / Portal</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border)]">
                      {filteredRows.map((row) => {
                        const emitted = sharedEmittedByShareKey[row.boletoShareKey];
                        const codBoleto = emitted?.linhaDigitavel || null;
                        const isEmittingCode = Boolean(emittingKeys[row.boletoShareKey]);
                        const codeError = boletoErrorByKey[row.boletoShareKey];
                        const isCopied = copiedBoletoKey === row.rowKey;

                        return (
                          <tr
                            key={row.rowKey}
                            className="group transition-colors hover:bg-[var(--surface-hover)]"
                          >
                            <td className="sticky left-0 z-10 bg-[var(--surface)] px-3.5 py-3 font-medium text-[var(--text)] whitespace-nowrap group-hover:bg-[var(--surface-hover)]">
                              {row.cidade} · {row.uf}
                            </td>
                            <td className="px-3 py-3 text-[var(--text)] whitespace-nowrap">
                              {row.categoria}
                            </td>
                            <td className="px-3 py-3 text-[var(--muted)] whitespace-nowrap">
                              {row.tipoLancamento}
                            </td>
                            <td className="px-3 py-3 font-medium text-[var(--blue)] whitespace-nowrap">
                              {row.tributo}
                            </td>
                            <td className="px-3 py-3 text-[var(--muted)] whitespace-nowrap">
                              {row.descricao}
                            </td>
                            <td className="px-3 py-3 font-mono tabular-nums text-[var(--text)] whitespace-nowrap">
                              {row.inscricao}
                            </td>
                            <td className="px-3 py-3 font-mono text-[var(--muted)] whitespace-nowrap">
                              {row.cib}
                            </td>
                            <td className="px-3 py-3 font-mono tabular-nums text-[var(--muted)] whitespace-nowrap">
                              {row.matricula}
                            </td>
                            <td className="px-3 py-3 font-mono tabular-nums text-[var(--text)] whitespace-nowrap">
                              {row.numeroGuia}
                            </td>
                            <td className="px-3 py-3 font-medium text-[var(--text)] whitespace-nowrap">
                              {row.contribuinte}
                            </td>
                            <td className="px-3 py-3 font-mono tabular-nums text-[var(--muted)] whitespace-nowrap">
                              {row.cpfCnpj}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                  row.destinacao === 'Locado'
                                    ? 'border-[var(--blue-border)] bg-[var(--blue-bg)] text-[var(--blue)]'
                                    : row.destinacao === 'Próprio'
                                      ? 'border-[var(--emerald)]/35 bg-[var(--emerald)]/10 text-[var(--emerald)]'
                                      : 'border-[var(--border-primary)] bg-[var(--surface-raised)] text-[var(--muted)]'
                                }`}
                              >
                                {row.destinacao}
                              </span>
                            </td>
                            <td
                              title={row.endereco}
                              className="max-w-[240px] truncate px-3 py-3 text-[var(--muted)] whitespace-nowrap"
                            >
                              {row.endereco}
                            </td>
                            <td className="px-3 py-3 font-mono tabular-nums text-[var(--muted)] whitespace-nowrap">
                              {row.exercicio}
                            </td>
                            <td className="px-3 py-3 text-[var(--text)] whitespace-nowrap">
                              {row.parcela}
                            </td>
                            <td
                              title={
                                row.dataEmissaoBr === 'Não informada'
                                  ? 'O portal oficial desta prefeitura não informa a data de disponibilização na consulta pública.'
                                  : undefined
                              }
                              className={`px-3 py-3 whitespace-nowrap ${
                                row.contestar
                                  ? 'font-mono font-semibold tabular-nums text-[var(--orange)]'
                                  : row.dataEmissaoBr === 'Não informada'
                                    ? 'text-[11.5px] text-[var(--muted)]'
                                    : 'font-mono tabular-nums text-[var(--text)]'
                              }`}
                            >
                              {row.dataEmissaoBr}
                            </td>
                            <td className="px-3 py-3 font-mono tabular-nums text-[var(--text)] whitespace-nowrap">
                              {row.vencimentoBr}
                            </td>
                            <td className="px-3 py-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center rounded border px-2 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                                  row.vencimentoTone === 'danger'
                                    ? 'border-[var(--danger)]/40 bg-[var(--danger)]/10 text-[var(--danger)]'
                                    : row.vencimentoTone === 'warning'
                                      ? 'border-[var(--orange)]/40 bg-[var(--orange)]/10 text-[var(--orange)]'
                                      : 'border-[var(--border-primary)] bg-[var(--surface-raised)] text-[var(--text)]'
                                }`}
                              >
                                {row.vencimentoHeadline}
                              </span>
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {row.diasAposVencimento !== null && row.diasAposVencimento > 0 ? (
                                <span className="font-semibold text-[var(--orange)]">
                                  +{row.diasAposVencimento}d
                                </span>
                              ) : (
                                <span className="text-[var(--muted)]">—</span>
                              )}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--muted)] whitespace-nowrap">
                              {formatBRL(row.valorLancado)}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--emerald)] whitespace-nowrap">
                              {row.valorDesconto > 0
                                ? `- ${formatBRL(row.valorDesconto)} (${row.descontoPercentual}%)`
                                : '—'}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--orange)] whitespace-nowrap">
                              {row.valorMulta > 0 ? `+ ${formatBRL(row.valorMulta)}` : '—'}
                            </td>
                            <td className="px-3 py-3 text-right font-mono tabular-nums text-[var(--orange)] whitespace-nowrap">
                              {row.valorJurosCorrecao > 0
                                ? `+ ${formatBRL(row.valorJurosCorrecao)}`
                                : '—'}
                            </td>
                            <td className="px-3.5 py-3 text-right font-mono font-semibold tabular-nums text-[var(--text)] whitespace-nowrap">
                              {formatBRL(row.valorFinal)}
                            </td>

                            {/* Cód. do Boleto */}
                            <td className="px-3 py-3 whitespace-nowrap">
                              {isEmittingCode ? (
                                <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--muted)]">
                                  <RefreshCw className="h-3 w-3 animate-spin text-[var(--blue)]" />
                                  <span>Consultando...</span>
                                </span>
                              ) : codBoleto ? (
                                <div className="flex items-center gap-1.5">
                                  <span
                                    title={codBoleto}
                                    className="max-w-[200px] select-all truncate font-mono text-[11.5px] tabular-nums text-[var(--text)]"
                                  >
                                    {codBoleto}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopyBoletoCode(row.rowKey, codBoleto)}
                                    title="Copiar código do boleto"
                                    className={`inline-flex h-6 items-center gap-1 rounded border px-1.5 text-[10.5px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                      isCopied
                                        ? 'border-[var(--emerald)]/50 bg-[var(--emerald)]/10 text-[var(--emerald)]'
                                        : 'border-[var(--border-primary)] bg-[var(--surface-raised)] text-[var(--text-secondary)] hover:text-[var(--text)]'
                                    }`}
                                  >
                                    {isCopied ? (
                                      <Check className="h-3 w-3" />
                                    ) : (
                                      <Copy className="h-3 w-3 text-[var(--blue)]" />
                                    )}
                                    <span>{isCopied ? 'Copiado' : 'Copiar'}</span>
                                  </button>
                                </div>
                              ) : !row.canEmitBoleto ? (
                                <span className="text-[11px] text-[var(--muted)]">
                                  {row.situacaoPortal.toLowerCase().includes('parcial')
                                    ? 'Requer login'
                                    : 'Indisponível'}
                                </span>
                              ) : (
                                <button
                                  type="button"
                                  title={codeError || 'Obter código do boleto'}
                                  onClick={() => {
                                    autoAttemptedRef.current.add(row.boletoShareKey);
                                    void fetchRowBoletoCode(row, true);
                                  }}
                                  className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-primary)] bg-[var(--surface-raised)] px-2 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] whitespace-nowrap"
                                >
                                  <Copy className="h-3 w-3 text-[var(--blue)]" />
                                  <span>{codeError ? 'Tentar novamente' : 'Obter código'}</span>
                                </button>
                              )}
                            </td>

                            {/* Situação (Pendente / Paga) */}
                            <td className="px-3 py-3 whitespace-nowrap">
                              <span
                                className={`inline-flex items-center rounded border px-2 py-0.5 text-[11px] font-semibold ${
                                  row.situacaoPagamento === 'Paga'
                                    ? 'border-[var(--emerald)]/40 bg-[var(--emerald)]/10 text-[var(--emerald)]'
                                    : 'border-[var(--border-primary)] bg-[var(--surface-raised)] text-[var(--text)]'
                                }`}
                              >
                                {row.situacaoPagamento}
                              </span>
                            </td>

                            {/* Situação original do Portal */}
                            <td
                              title={row.situacaoPortal}
                              className="max-w-[180px] truncate px-3 py-3 text-[11.5px] text-[var(--muted)] whitespace-nowrap"
                            >
                              {row.situacaoPortal}
                            </td>

                            {/* Contestar */}
                            <td className="px-3 py-3 whitespace-nowrap">
                              {row.contestar ? (
                                <span className="inline-flex items-center gap-1 rounded border border-[var(--orange)]/45 bg-[var(--orange)]/10 px-2 py-0.5 text-[11px] font-semibold text-[var(--orange)]">
                                  Sim
                                </span>
                              ) : (
                                <span className="text-[11.5px] text-[var(--muted)]">Não</span>
                              )}
                            </td>

                            {/* Observação */}
                            <td
                              title={row.observacao !== '—' ? row.observacao : undefined}
                              className={`max-w-[320px] truncate px-3 py-3 whitespace-nowrap ${
                                row.contestar
                                  ? 'text-[11.5px] text-[var(--text)]'
                                  : 'text-[var(--muted)]'
                              }`}
                            >
                              {row.observacao}
                            </td>

                            {/* Sistema / Data-hora da consulta */}
                            <td className="px-3 py-3 whitespace-nowrap">
                              <div className="space-y-0.5">
                                <p
                                  title={row.sistemaOrigem}
                                  className="max-w-[200px] truncate text-[11.5px] font-medium text-[var(--text)]"
                                >
                                  {row.sistemaOrigem}
                                </p>
                                <p className="font-mono text-[10.5px] tabular-nums text-[var(--muted)]">
                                  {row.consultadoEmBr}
                                </p>
                              </div>
                            </td>

                            {/* Hash SHA-256 / Registro */}
                            <td className="px-3 py-3 whitespace-nowrap">
                              <div className="space-y-0.5 font-mono text-[10.5px] text-[var(--muted)]">
                                <p
                                  title={row.hashSha256}
                                  className="max-w-[140px] truncate text-[var(--text)]"
                                >
                                  {row.hashSha256 !== '—'
                                    ? `${row.hashSha256.slice(0, 14)}…`
                                    : '—'}
                                </p>
                                <p title={row.registroPortal} className="max-w-[160px] truncate">
                                  {row.registroPortal}
                                </p>
                              </div>
                            </td>

                            {/* Ações: Ver Evidência / Dossiê (.html) / Portal */}
                            <td className="px-3.5 py-3 whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setSelectedEvidencia(row.evidenciaItem)}
                                  title="Abrir detalhes da evidência e passo a passo no portal"
                                  className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                                    row.contestar
                                      ? 'border-[var(--orange)]/45 bg-[var(--orange)]/10 text-[var(--orange)] hover:bg-[var(--orange)]/15'
                                      : 'border-[var(--border-primary)] bg-[var(--surface-raised)] text-[var(--blue)] hover:bg-[var(--surface-hover)]'
                                  }`}
                                >
                                  <ShieldCheck className="h-3 w-3" />
                                  <span>Evidência</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => downloadDossieHtml(row.evidenciaItem)}
                                  title="Baixar comprovante de auditoria (.html)"
                                  className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-primary)] bg-[var(--surface-raised)] px-2 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
                                >
                                  <FileText className="h-3 w-3 text-[var(--blue)]" />
                                  <span>Dossiê</span>
                                </button>

                                {row.portalUrl && (
                                  <a
                                    href={row.portalUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    title="Abrir portal oficial da prefeitura"
                                    className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-primary)] bg-[var(--surface-raised)] px-2 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)] whitespace-nowrap shrink-0"
                                  >
                                    <ExternalLink className="h-3 w-3" />
                                    <span>Portal</span>
                                  </a>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}

          {/* Nota de validação do esquema unificado */}
          <p className="text-[12px] leading-relaxed text-[var(--muted)]">
            IPTU e Taxas compartilham as mesmas colunas no CSV e na tabela: Tipo de Lançamento,
            Nº da Guia, Status e Dias de Vencimento, Dias Pós-Vencimento, Multa e Juros/Correção separados,
            Situação (Pendente/Paga e do Portal), Sistema de Origem, Data/Hora da Consulta, Registro, Hash SHA-256 e URL do Portal.
          </p>
        </div>
      </div>

      <EvidenciaModal
        item={selectedEvidencia}
        onClose={() => setSelectedEvidencia(null)}
      />
    </>
  );
}
