import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpRight,
  CalendarClock,
  ChevronLeft,
  History,
  X,
} from 'lucide-react';
import { ALL_TITULARES, type CityEntry } from '../data/cities.ts';
import type {
  ConsultaGuiaResponse,
  ConsultaMunicipioResponse,
} from '../types/tributos.ts';
import {
  classifyTaxType,
  formatBRL,
  formatDateBR,
  formatTaxTypesLabel,
  matchesTaxTypes,
  parseDateFlexible,
  resolveBinaryDestinacao,
  resolveUnmaskedContribuinte,
  type OwnershipFilter,
  type TaxTypeId,
} from '../utils/formatters.ts';

interface VencimentosTabViewProps {
  cities: CityEntry[];
  floripaData: ConsultaGuiaResponse | null;
  liveMunicipios: Record<string, ConsultaMunicipioResponse | undefined>;
  ownershipFilter: OwnershipFilter;
  selectedTaxTypes?: TaxTypeId[];
  selectedCityId: string | null;
  loading: boolean;
  hasConsultedOnce: boolean;
  onToggleCity: (cityId: string) => void;
  onClearCity: () => void;
  onOpenCityInPagamento: (cityId: string) => void;
  onConsultar: () => void;
}

type Granularity = 'dia' | 'mes';
type TableFilter = 'todas' | 'com_atraso' | 'em_dia';

interface VencimentoGuiaItem {
  key: string;
  cityId: string;
  cidadeNomeUf: string;
  categoria: 'IPTU' | 'Taxas';
  taxType: TaxTypeId;
  tributo: string;
  parcela: string;
  cadastro: string;
  destinacao: 'PRÓPRIO' | 'LOCADO';
  valor: number;
  valorEncargos: number;
  vencimentoDate: Date | null;
  vencimentoBr: string;
  diffDays: number | null;
  status: 'VENCIDA' | 'HOJE' | 'A_VENCER' | 'SEM_DATA';
}

interface ChartBucket {
  key: string;
  label: string;
  fullLabel: string;
  sortTime: number;
  isPast: boolean;
  isToday: boolean;
  valor: number;
  qtdGuias: number;
  items: VencimentoGuiaItem[];
  cityBreakdown: Array<{ cityId: string; nomeUf: string; valor: number; qtd: number }>;
}

interface CityDueRow {
  cityId: string;
  nomeUf: string;
  totalValor: number;
  totalGuias: number;
  vencidoValor: number;
  vencidoQtd: number;
  aVencerValor: number;
  aVencerQtd: number;
  earliestDate: Date | null;
  earliestDiffDays: number | null;
  earliestFormatted: string;
  nextUpcomingDate: Date | null;
  nextUpcomingDiffDays: number | null;
  nextUpcomingFormatted: string;
  encargos: number;
}

const MONTH_SHORT_PT = [
  'jan',
  'fev',
  'mar',
  'abr',
  'mai',
  'jun',
  'jul',
  'ago',
  'set',
  'out',
  'nov',
  'dez',
];

function startOfDay(d: Date): Date {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function diffInDays(target: Date, baseToday: Date): number {
  return Math.round((startOfDay(target).getTime() - baseToday.getTime()) / 86_400_000);
}

function formatCompactBRL(value: number): string {
  const abs = Math.abs(value);
  if (abs === 0) return 'R$ 0';
  if (abs >= 1_000_000) {
    return `R$ ${(value / 1_000_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}M`;
  }
  if (abs >= 1_000) {
    return `R$ ${(value / 1_000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}k`;
  }
  return `R$ ${Math.round(value).toLocaleString('pt-BR')}`;
}

function formatShortDate(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}`;
}

function formatFullDateBR(d: Date): string {
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return `${dd}/${mm}/${d.getFullYear()}`;
}

function formatMonthLabel(d: Date): string {
  const m = MONTH_SHORT_PT[d.getMonth()] || '';
  const yy = String(d.getFullYear()).slice(-2);
  return `${m}/${yy}`;
}

function formatMonthFull(d: Date): string {
  const m = MONTH_SHORT_PT[d.getMonth()] || '';
  return `${m.charAt(0).toUpperCase()}${m.slice(1)}/${d.getFullYear()}`;
}

function formatPrazoLabel(diffDays: number | null): string {
  if (diffDays === null) return 'Sem data';
  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    return abs === 1 ? 'Vencida há 1d' : `Vencida há ${abs}d`;
  }
  if (diffDays === 0) return 'Vence hoje';
  if (diffDays === 1) return 'Vence amanhã';
  return `Em ${diffDays}d`;
}

function formatPercent(part: number, total: number): string {
  if (total <= 0) return '0%';
  const pct = (part / total) * 100;
  if (pct > 0 && pct < 1) return '<1%';
  return `${Math.round(pct)}%`;
}

function matchesOwnership(
  destinacao: 'PRÓPRIO' | 'LOCADO',
  filter: OwnershipFilter,
): boolean {
  if (filter === 'TODOS') return true;
  if (filter === 'PROPRIO') return destinacao === 'PRÓPRIO';
  return destinacao === 'LOCADO';
}

export function VencimentosTabView({
  cities,
  floripaData,
  liveMunicipios,
  ownershipFilter,
  selectedTaxTypes = [],
  selectedCityId,
  loading,
  hasConsultedOnce,
  onToggleCity,
  onClearCity,
  onOpenCityInPagamento,
  onConsultar,
}: VencimentosTabViewProps) {
  const [historyExpanded, setHistoryExpanded] = useState(false);
  const [granularityChoice, setGranularityChoice] = useState<Granularity | null>(null);
  const [tableFilter, setTableFilter] = useState<TableFilter>('todas');
  const [selectedBucketKey, setSelectedBucketKey] = useState<string | null>(null);

  const today = useMemo(() => startOfDay(new Date()), []);

  const allItems = useMemo<VencimentoGuiaItem[]>(() => {
    const list: VencimentoGuiaItem[] = [];

    if (floripaData) {
      const floripaCity = cities.find((c) => c.id === 'florianopolis');
      const resolved = resolveUnmaskedContribuinte({
        rawName: floripaData.imovel.nomeContribuinte,
        rawDoc: floripaData.imovel.cpfCnpjContribuinte,
        cityTitulares: floripaCity?.titulares,
        allTitulares: ALL_TITULARES,
      });
      const destinacao = resolveBinaryDestinacao({
        cpfCnpj: resolved.documento || floripaData.imovel.cpfCnpjContribuinte,
        nome: resolved.nome || floripaData.imovel.nomeContribuinte,
      });

      const guiasFloripa = [
        floripaData.guiaIptu
          ? { item: floripaData.guiaIptu, cat: 'IPTU' as const }
          : null,
        floripaData.guiaTcrs
          ? { item: floripaData.guiaTcrs, cat: 'Taxas' as const }
          : null,
      ].filter((x): x is NonNullable<typeof x> => Boolean(x));

      for (const { item, cat } of guiasFloripa) {
        const dt = parseDateFlexible(item.dataVencimento);
        const dDays = dt ? diffInDays(dt, today) : null;
        const status: VencimentoGuiaItem['status'] =
          dDays === null
            ? item.statusVencimento === 'VENCIDO'
              ? 'VENCIDA'
              : 'SEM_DATA'
            : dDays < 0
              ? 'VENCIDA'
              : dDays === 0
                ? 'HOJE'
                : 'A_VENCER';

        const tributoLabel = item.descricaoCredito || item.abreviatura || cat;

        list.push({
          key: `floripa-${cat}-${item.id}`,
          cityId: 'florianopolis',
          cidadeNomeUf: 'Florianópolis/SC',
          categoria: cat,
          taxType: classifyTaxType(tributoLabel, cat),
          tributo: tributoLabel,
          parcela: item.parcela || 'Cota Única',
          cadastro: floripaData.imovel.inscricaoImobiliariaFormatada || '—',
          destinacao,
          valor: Math.max(0, item.valorFinal ?? 0),
          valorEncargos: Math.max(
            0,
            (item.valorMulta ?? 0) + (item.valorJuro ?? 0) + (item.valorCorrecao ?? 0),
          ),
          vencimentoDate: dt ? startOfDay(dt) : null,
          vencimentoBr: dt ? formatFullDateBR(dt) : formatDateBR(item.dataVencimento),
          diffDays: dDays,
          status,
        });
      }
    }

    for (const [cityId, res] of Object.entries(liveMunicipios)) {
      if (!res) continue;
      const city = cities.find((c) => c.id === cityId);
      const nomeUf = city ? `${city.nome}/${city.uf}` : res.cityNomeUf || cityId;
      const fallbackCad = res.cadastroRetornado || res.identificadorConsultado || '—';

      for (let i = 0; i < res.guias.length; i++) {
        const g = res.guias[i];
        const valor = g.valor > 0 ? g.valor : Math.max(0, g.valorLancado ?? 0);
        if (valor <= 0) continue;

        const resolved = resolveUnmaskedContribuinte({
          rawName: g.contribuinte || res.contribuinte,
          rawDoc: g.cpfCnpj,
          cityTitulares: city?.titulares,
          allTitulares: ALL_TITULARES,
        });
        const destinacao = resolveBinaryDestinacao({
          cpfCnpj: resolved.documento || g.cpfCnpj,
          nome: resolved.nome || g.contribuinte || res.contribuinte,
        });

        const dt = parseDateFlexible(g.vencimentoIso || g.vencimento);
        const dDays = dt ? diffInDays(dt, today) : null;
        const looksOverdueText = /vencid|atraso/i.test(g.situacao || '');
        const status: VencimentoGuiaItem['status'] =
          dDays === null
            ? looksOverdueText
              ? 'VENCIDA'
              : 'SEM_DATA'
            : dDays < 0
              ? 'VENCIDA'
              : dDays === 0
                ? 'HOJE'
                : 'A_VENCER';

        const cat: 'IPTU' | 'Taxas' =
          g.categoria || (/\biptu\b/i.test(g.tributo) ? 'IPTU' : 'Taxas');
        const tributoLabel = g.tributo || cat;

        list.push({
          key: `${cityId}-${g.idDebito || g.guiaRecolhimento || i}-${g.cadastro || i}`,
          cityId,
          cidadeNomeUf: nomeUf,
          categoria: cat,
          taxType: classifyTaxType(tributoLabel, cat),
          tributo: tributoLabel,
          parcela: g.parcela || '—',
          cadastro: g.cadastro || fallbackCad,
          destinacao,
          valor,
          valorEncargos: Math.max(
            0,
            g.jurosMultaCorrecao ??
              (g.valorMulta ?? 0) + (g.valorJuros ?? 0) + (g.valorCorrecao ?? 0),
          ),
          vencimentoDate: dt ? startOfDay(dt) : null,
          vencimentoBr: dt
            ? formatFullDateBR(dt)
            : g.vencimento && g.vencimento !== '—'
              ? g.vencimento
              : '—',
          diffDays: dDays,
          status,
        });
      }
    }

    return list;
  }, [cities, floripaData, liveMunicipios, today]);

  const ownershipItems = useMemo(
    () =>
      allItems.filter(
        (item) =>
          matchesOwnership(item.destinacao, ownershipFilter) &&
          matchesTaxTypes(item.taxType, selectedTaxTypes),
      ),
    [allItems, ownershipFilter, selectedTaxTypes],
  );

  const scopeItems = useMemo(() => {
    if (!selectedCityId) return ownershipItems;
    return ownershipItems.filter((item) => item.cityId === selectedCityId);
  }, [ownershipItems, selectedCityId]);

  const selectedCityName = useMemo(() => {
    if (!selectedCityId) return null;
    const found = cities.find((c) => c.id === selectedCityId);
    return found ? `${found.nome}/${found.uf}` : selectedCityId;
  }, [cities, selectedCityId]);

  // Distinct date count determines crisp default granularity if user hasn't picked one
  const effectiveGranularity = useMemo<Granularity>(() => {
    if (granularityChoice) return granularityChoice;
    const uniqueDays = new Set(
      scopeItems
        .filter((i) => i.vencimentoDate)
        .map((i) => i.vencimentoDate!.toISOString().slice(0, 10)),
    );
    return uniqueDays.size > 12 ? 'mes' : 'dia';
  }, [granularityChoice, scopeItems]);

  // KPI metrics for current scope (all cities or selected city)
  const kpi = useMemo(() => {
    let vencidoValor = 0;
    let vencidoQtd = 0;
    const vencidoCities = new Set<string>();

    let aVencerValor = 0;
    let aVencerQtd = 0;
    const aVencerCities = new Set<string>();

    let semDataValor = 0;
    let semDataQtd = 0;

    let encargosTotal = 0;
    let proprioValor = 0;
    let locadoValor = 0;

    let next7Valor = 0;
    let next7Qtd = 0;
    let next30Valor = 0;
    let next30Qtd = 0;

    let nextDueItem: VencimentoGuiaItem | null = null;
    let earliestOverdueItem: VencimentoGuiaItem | null = null;

    for (const item of scopeItems) {
      encargosTotal += item.valorEncargos;
      if (item.destinacao === 'PRÓPRIO') proprioValor += item.valor;
      else locadoValor += item.valor;

      if (item.status === 'VENCIDA') {
        vencidoValor += item.valor;
        vencidoQtd += 1;
        vencidoCities.add(item.cityId);
        if (
          item.vencimentoDate &&
          (!earliestOverdueItem?.vencimentoDate ||
            item.vencimentoDate.getTime() < earliestOverdueItem.vencimentoDate.getTime())
        ) {
          earliestOverdueItem = item;
        }
      } else if (item.status === 'HOJE' || item.status === 'A_VENCER') {
        aVencerValor += item.valor;
        aVencerQtd += 1;
        aVencerCities.add(item.cityId);
        if (item.diffDays !== null) {
          if (item.diffDays >= 0 && item.diffDays <= 7) {
            next7Valor += item.valor;
            next7Qtd += 1;
          }
          if (item.diffDays >= 0 && item.diffDays <= 30) {
            next30Valor += item.valor;
            next30Qtd += 1;
          }
        }
        if (
          item.vencimentoDate &&
          (!nextDueItem?.vencimentoDate ||
            item.vencimentoDate.getTime() < nextDueItem.vencimentoDate.getTime())
        ) {
          nextDueItem = item;
        }
      } else {
        semDataValor += item.valor;
        semDataQtd += 1;
      }
    }

    const totalValor = vencidoValor + aVencerValor + semDataValor;
    const totalQtd = scopeItems.length;

    return {
      vencidoValor: Math.round(vencidoValor * 100) / 100,
      vencidoQtd,
      vencidoCidadesCount: vencidoCities.size,
      aVencerValor: Math.round(aVencerValor * 100) / 100,
      aVencerQtd,
      aVencerCidadesCount: aVencerCities.size,
      semDataValor: Math.round(semDataValor * 100) / 100,
      semDataQtd,
      totalValor: Math.round(totalValor * 100) / 100,
      totalQtd,
      encargosTotal: Math.round(encargosTotal * 100) / 100,
      proprioValor: Math.round(proprioValor * 100) / 100,
      locadoValor: Math.round(locadoValor * 100) / 100,
      next7Valor: Math.round(next7Valor * 100) / 100,
      next7Qtd,
      next30Valor: Math.round(next30Valor * 100) / 100,
      next30Qtd,
      nextDueItem,
      earliestOverdueItem,
    };
  }, [scopeItems]);

  // Buckets for chart (past vs today/future)
  const { pastBuckets, upcomingBuckets, peakBucket } = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        label: string;
        fullLabel: string;
        sortTime: number;
        isPast: boolean;
        isToday: boolean;
        valor: number;
        items: VencimentoGuiaItem[];
        cityMap: Map<string, { cityId: string; nomeUf: string; valor: number; qtd: number }>;
      }
    >();

    const currentMonthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    const todayKey = `${currentMonthKey}-${String(today.getDate()).padStart(2, '0')}`;

    for (const item of scopeItems) {
      if (!item.vencimentoDate) continue;
      const d = item.vencimentoDate;
      const yyyy = d.getFullYear();
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const dd = String(d.getDate()).padStart(2, '0');

      const isMonth = effectiveGranularity === 'mes';
      const key = isMonth ? `${yyyy}-${mm}` : `${yyyy}-${mm}-${dd}`;
      const label = isMonth ? formatMonthLabel(d) : formatShortDate(d);
      const fullLabel = isMonth ? formatMonthFull(d) : formatFullDateBR(d);
      const sortTime = isMonth
        ? new Date(yyyy, d.getMonth(), 1).getTime()
        : startOfDay(d).getTime();

      const isPast = isMonth ? key < currentMonthKey : key < todayKey;
      const isToday = isMonth ? key === currentMonthKey : key === todayKey;

      let entry = map.get(key);
      if (!entry) {
        entry = {
          key,
          label,
          fullLabel,
          sortTime,
          isPast,
          isToday,
          valor: 0,
          items: [],
          cityMap: new Map(),
        };
        map.set(key, entry);
      }

      entry.valor += item.valor;
      entry.items.push(item);

      const cEntry = entry.cityMap.get(item.cityId) ?? {
        cityId: item.cityId,
        nomeUf: item.cidadeNomeUf,
        valor: 0,
        qtd: 0,
      };
      cEntry.valor += item.valor;
      cEntry.qtd += 1;
      entry.cityMap.set(item.cityId, cEntry);
    }

    const sorted: ChartBucket[] = Array.from(map.values())
      .sort((a, b) => a.sortTime - b.sortTime)
      .map((entry) => ({
        key: entry.key,
        label: entry.label,
        fullLabel: entry.fullLabel,
        sortTime: entry.sortTime,
        isPast: entry.isPast,
        isToday: entry.isToday,
        valor: Math.round(entry.valor * 100) / 100,
        qtdGuias: entry.items.length,
        items: entry.items,
        cityBreakdown: Array.from(entry.cityMap.values()).sort((a, b) => b.valor - a.valor),
      }));

    const past = sorted.filter((b) => b.isPast);
    const upcoming = sorted.filter((b) => !b.isPast);

    let peak: ChartBucket | null = null;
    for (const b of sorted) {
      if (!peak || b.valor > peak.valor) peak = b;
    }

    return { pastBuckets: past, upcomingBuckets: upcoming, peakBucket: peak };
  }, [effectiveGranularity, scopeItems, today]);

  // If a month bucket is "current month", check if it actually contains overdue guides
  const pastSummary = useMemo(() => {
    const valor = Math.round(pastBuckets.reduce((acc, b) => acc + b.valor, 0) * 100) / 100;
    const qtd = pastBuckets.reduce((acc, b) => acc + b.qtdGuias, 0);
    return { valor, qtd, periods: pastBuckets.length };
  }, [pastBuckets]);

  // Reset bucket selection if scope/granularity changes and bucket no longer exists
  useEffect(() => {
    if (!selectedBucketKey) return;
    const exists = [...pastBuckets, ...upcomingBuckets].some(
      (b) => b.key === selectedBucketKey,
    );
    if (!exists) setSelectedBucketKey(null);
  }, [pastBuckets, upcomingBuckets, selectedBucketKey]);

  const selectedBucket = useMemo(() => {
    if (!selectedBucketKey) return null;
    return (
      [...pastBuckets, ...upcomingBuckets].find((b) => b.key === selectedBucketKey) ?? null
    );
  }, [pastBuckets, upcomingBuckets, selectedBucketKey]);

  // City ranking rows for current table view (strictly scoped to clicked bar when selected)
  const tableSourceItems = useMemo(
    () => (selectedBucket ? selectedBucket.items : ownershipItems),
    [selectedBucket, ownershipItems],
  );

  const cityRows = useMemo<CityDueRow[]>(() => {
    const map = new Map<string, CityDueRow>();

    for (const item of tableSourceItems) {
      let row = map.get(item.cityId);
      if (!row) {
        row = {
          cityId: item.cityId,
          nomeUf: item.cidadeNomeUf,
          totalValor: 0,
          totalGuias: 0,
          vencidoValor: 0,
          vencidoQtd: 0,
          aVencerValor: 0,
          aVencerQtd: 0,
          earliestDate: null,
          earliestDiffDays: null,
          earliestFormatted: '—',
          nextUpcomingDate: null,
          nextUpcomingDiffDays: null,
          nextUpcomingFormatted: '—',
          encargos: 0,
        };
        map.set(item.cityId, row);
      }

      row.totalValor += item.valor;
      row.totalGuias += 1;
      row.encargos += item.valorEncargos;

      if (item.status === 'VENCIDA') {
        row.vencidoValor += item.valor;
        row.vencidoQtd += 1;
      } else if (item.status === 'HOJE' || item.status === 'A_VENCER') {
        row.aVencerValor += item.valor;
        row.aVencerQtd += 1;
        if (
          item.vencimentoDate &&
          (!row.nextUpcomingDate ||
            item.vencimentoDate.getTime() < row.nextUpcomingDate.getTime())
        ) {
          row.nextUpcomingDate = item.vencimentoDate;
          row.nextUpcomingDiffDays = item.diffDays;
          row.nextUpcomingFormatted = formatFullDateBR(item.vencimentoDate);
        }
      }

      if (
        item.vencimentoDate &&
        (!row.earliestDate || item.vencimentoDate.getTime() < row.earliestDate.getTime())
      ) {
        row.earliestDate = item.vencimentoDate;
        row.earliestDiffDays = item.diffDays;
        row.earliestFormatted = formatFullDateBR(item.vencimentoDate);
      }
    }

    return Array.from(map.values())
      .map((r) => ({
        ...r,
        totalValor: Math.round(r.totalValor * 100) / 100,
        vencidoValor: Math.round(r.vencidoValor * 100) / 100,
        aVencerValor: Math.round(r.aVencerValor * 100) / 100,
        encargos: Math.round(r.encargos * 100) / 100,
      }))
      .sort((a, b) => {
        // Prioritize overdue first (oldest due date first), then soonest upcoming
        const aHasVenc = a.vencidoQtd > 0;
        const bHasVenc = b.vencidoQtd > 0;
        if (aHasVenc !== bHasVenc) return aHasVenc ? -1 : 1;
        if (a.earliestDate && b.earliestDate) {
          const diff = a.earliestDate.getTime() - b.earliestDate.getTime();
          if (diff !== 0) return diff;
        } else if (a.earliestDate || b.earliestDate) {
          return a.earliestDate ? -1 : 1;
        }
        return b.totalValor - a.totalValor;
      });
  }, [tableSourceItems]);

  const filteredCityRows = useMemo(() => {
    if (selectedBucket) return cityRows;
    if (tableFilter === 'com_atraso') return cityRows.filter((r) => r.vencidoQtd > 0);
    if (tableFilter === 'em_dia') return cityRows.filter((r) => r.vencidoQtd === 0);
    return cityRows;
  }, [cityRows, tableFilter, selectedBucket]);

  // Empty state before any data is loaded
  if (allItems.length === 0) {
    return (
      <div className="grid h-full place-items-center overflow-y-auto p-6">
        <section className="max-w-[460px] space-y-3 text-center">
          <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] text-[var(--blue)]">
            <CalendarClock className="h-5 w-5" strokeWidth={1.8} />
          </div>
          <h2 className="font-display text-[16px] font-semibold text-[var(--text-primary)]">
            {loading
              ? 'Carregando vencimentos...'
              : hasConsultedOnce
                ? 'Nenhuma guia em aberto encontrada'
                : 'Consulte as guias para ver os vencimentos'}
          </h2>
          <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
            {loading
              ? 'Consultando os portais municipais para montar o calendário de pagamentos e o histórico de atrasos.'
              : 'Aqui você acompanha os próximos vencimentos por período, o histórico de guias vencidas e o ranking das cidades.'}
          </p>
          {!loading && (
            <div className="pt-1">
              <button
                type="button"
                onClick={onConsultar}
                className="inline-flex h-9 items-center rounded-lg bg-[var(--accent-primary)] px-4 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
              >
                Consultar agora
              </button>
            </div>
          )}
        </section>
      </div>
    );
  }

  // Chart scaling logic
  const hasPast = pastBuckets.length > 0;
  const showCollapsedHistory = hasPast && !historyExpanded;
  const visiblePastBuckets = historyExpanded ? pastBuckets : [];
  const totalChartBuckets = [...visiblePastBuckets, ...upcomingBuckets];

  // Max Y ignores collapsed aggregate bar? No—if aggregate bar is shown separately as a dedicated left rail, upcoming bars keep crisp full resolution!
  const chartMaxRaw = Math.max(
    1,
    ...totalChartBuckets.map((b) => b.valor),
  );
  // Round Y ceiling nicely
  const magnitude = Math.pow(10, Math.floor(Math.log10(chartMaxRaw)));
  const norm = chartMaxRaw / magnitude;
  const niceMult = norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10;
  const yMax = niceMult * magnitude;

  const CHART_H = 244;
  const PAD_TOP = 28;
  const PAD_BOTTOM = 36;
  const PLOT_H = CHART_H - PAD_TOP - PAD_BOTTOM;

  const ownershipLabel =
    ownershipFilter === 'PROPRIO'
      ? 'Próprio'
      : ownershipFilter === 'LOCADO'
        ? 'Locado'
        : 'Próprio e Locado';

  const comAtrasoCount = cityRows.filter((r) => r.vencidoQtd > 0).length;
  const emDiaCount = cityRows.length - comAtrasoCount;

  return (
    <div className="portal-scroll-panel h-full overflow-y-auto bg-[var(--surface-card)]">
      <div className="flex min-h-full w-full flex-col px-5 py-6 @md:px-8 @md:py-7 @3xl:px-11 @3xl:py-8">
        {/* Topo aberto: título + resumo financeiro integrado sem caixas */}
        <header className="flex flex-col gap-5 pb-6 border-b border-[var(--border-subtle)] @lg:flex-row @lg:items-end @lg:justify-between @lg:gap-8">
          <div className="min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-2.5">
              <h1 className="font-display text-[22px] font-bold leading-tight tracking-tight text-[var(--text-primary)]">
                Vencimentos
              </h1>
              {selectedCityName && (
                <button
                  type="button"
                  onClick={onClearCity}
                  className="inline-flex h-6 items-center gap-1 rounded-md bg-[var(--accent-soft)] px-2 text-[11.5px] font-semibold text-[var(--blue)] transition-colors hover:opacity-85 whitespace-nowrap shrink-0"
                  title="Voltar para todas as cidades"
                >
                  <span>{selectedCityName}</span>
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <p className="text-[12.5px] text-[var(--text-muted)]">
              {ownershipLabel}
              {selectedTaxTypes.length > 0 && (
                <>
                  <span aria-hidden="true" className="mx-1.5 opacity-55">·</span>
                  {formatTaxTypesLabel(selectedTaxTypes)}
                </>
              )}
              <span aria-hidden="true" className="mx-1.5 opacity-55">·</span>
              Total{' '}
              <span className="font-mono font-medium tabular-nums text-[var(--text-secondary)]">
                {formatBRL(kpi.totalValor)}
              </span>
              <span aria-hidden="true" className="mx-1.5 opacity-55">·</span>
              {kpi.totalQtd} {kpi.totalQtd === 1 ? 'guia' : 'guias'}
            </p>
          </div>

          <div
            aria-label="Resumo de vencimentos"
            className="flex flex-wrap items-start gap-x-8 gap-y-4 shrink-0"
          >
            {/* Já vencido */}
            <button
              type="button"
              onClick={() => {
                if (hasPast) setHistoryExpanded((prev) => !prev);
              }}
              disabled={!hasPast}
              className={`group -mx-2 -my-1.5 rounded-lg px-2 py-1.5 text-left transition-colors ${
                hasPast ? 'hover:bg-[var(--surface-subtle)] cursor-pointer' : 'cursor-default'
              }`}
            >
              <span className="block text-[11.5px] font-medium text-[var(--text-muted)]">
                Já vencido
              </span>
              <span
                className={`mt-0.5 block font-mono text-[24px] font-semibold leading-none tracking-tight tabular-nums whitespace-nowrap ${
                  kpi.vencidoValor > 0 ? 'text-[var(--danger)]' : 'text-[var(--text-primary)]'
                }`}
              >
                {formatBRL(kpi.vencidoValor)}
              </span>
              <span className="mt-1.5 block text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">
                {kpi.vencidoQtd === 0
                  ? 'Em dia'
                  : `${kpi.vencidoQtd} ${kpi.vencidoQtd === 1 ? 'guia' : 'guias'}${
                      kpi.encargosTotal > 0 ? ` · +${formatBRL(kpi.encargosTotal)} encargos` : ''
                    }`}
              </span>
            </button>

            <div
              aria-hidden="true"
              className="hidden h-12 w-px self-center bg-[var(--border-subtle)] @sm:block"
            />

            {/* A vencer */}
            <div className="py-1.5">
              <span className="block text-[11.5px] font-medium text-[var(--text-muted)]">
                A vencer
              </span>
              <span className="mt-0.5 block font-mono text-[24px] font-semibold leading-none tracking-tight tabular-nums whitespace-nowrap text-[var(--text-primary)]">
                {formatBRL(kpi.aVencerValor)}
              </span>
              <span className="mt-1.5 block text-[11.5px] text-[var(--text-muted)] whitespace-nowrap">
                {kpi.aVencerQtd === 0
                  ? 'Nenhuma futura'
                  : `${kpi.aVencerQtd} ${kpi.aVencerQtd === 1 ? 'guia' : 'guias'}${
                      !selectedCityId
                        ? ` em ${kpi.aVencerCidadesCount} ${kpi.aVencerCidadesCount === 1 ? 'cidade' : 'cidades'}`
                        : ''
                    }`}
              </span>
            </div>
          </div>
        </header>

        {/* Área aberta do gráfico principal */}
        <section
          aria-label="Gráfico de vencimentos por período"
          className="pt-6 pb-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-4">
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 min-w-0">
              <h2 className="font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)] whitespace-nowrap">
                Por {effectiveGranularity === 'mes' ? 'mês' : 'dia'}
                {selectedCityName ? ` · ${selectedCityName}` : ''}
              </h2>
              <div className="hidden items-center gap-3.5 text-[11.5px] text-[var(--text-muted)] sm:flex">
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-[var(--danger)]" />
                  Vencido
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-[var(--orange)]" />
                  {effectiveGranularity === 'mes' ? 'Atual' : 'Hoje'}
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span aria-hidden="true" className="h-2 w-2 rounded-[2px] bg-[var(--accent-primary)]" />
                  A vencer
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2.5 shrink-0">
              {hasPast && historyExpanded && (
                <button
                  type="button"
                  onClick={() => setHistoryExpanded(false)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--surface-subtle)] px-3 text-[11.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
                >
                  <History className="h-3.5 w-3.5 shrink-0" strokeWidth={1.9} />
                  <span>Recolher histórico</span>
                </button>
              )}

              <div
                role="group"
                aria-label="Agrupar gráfico por dia ou mês"
                className="inline-flex items-center rounded-lg bg-[var(--surface-subtle)] p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={effectiveGranularity === 'dia'}
                  onClick={() => setGranularityChoice('dia')}
                  className={`h-7 rounded-[6px] px-3 text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                    effectiveGranularity === 'dia'
                      ? 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Dia
                </button>
                <button
                  type="button"
                  aria-pressed={effectiveGranularity === 'mes'}
                  onClick={() => setGranularityChoice('mes')}
                  className={`h-7 rounded-[6px] px-3 text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                    effectiveGranularity === 'mes'
                      ? 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  Mês
                </button>
              </div>
            </div>
          </div>

          {pastBuckets.length === 0 && upcomingBuckets.length === 0 ? (
            <div className="grid h-[200px] place-items-center text-center text-[13px] text-[var(--text-muted)]">
              Nenhuma guia com data de vencimento válida para o filtro atual.
            </div>
          ) : (
            <div className="flex items-stretch gap-4">
              {/* Rail recolhido de histórico vencido */}
              {showCollapsedHistory && (
                <button
                  type="button"
                  onClick={() => setHistoryExpanded(true)}
                  title="Expandir períodos vencidos para trás"
                  className="group flex w-[112px] shrink-0 flex-col items-start justify-center gap-1.5 rounded-xl bg-[var(--danger)]/6 px-3.5 py-4 text-left transition-colors hover:bg-[var(--danger)]/10 @md:w-[132px]"
                >
                  <span className="inline-flex items-center gap-0.5 text-[11px] font-semibold text-[var(--danger)]">
                    <ChevronLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" />
                    Histórico
                  </span>
                  <span className="font-mono text-[14px] font-semibold tabular-nums text-[var(--danger)] leading-tight">
                    {formatCompactBRL(pastSummary.valor)}
                  </span>
                  <span className="text-[11px] text-[var(--text-secondary)]">
                    {pastSummary.qtd} {pastSummary.qtd === 1 ? 'guia' : 'guias'} · {pastSummary.periods}p
                  </span>
                  <span className="mt-1 text-[11px] font-semibold text-[var(--danger)] group-hover:underline">
                    Expandir
                  </span>
                </button>
              )}

              {/* Área rolável das colunas */}
              {totalChartBuckets.length === 0 ? (
                <div className="flex min-h-[244px] flex-1 flex-col items-center justify-center rounded-xl bg-[var(--surface-subtle-alt)] px-6 text-center">
                  <p className="text-[13px] font-medium text-[var(--text-primary)]">
                    Nenhum vencimento futuro
                  </p>
                  <p className="mt-1 text-[12px] text-[var(--text-muted)]">
                    Clique em Histórico ao lado para ver as guias vencidas.
                  </p>
                </div>
              ) : (
                <div className="relative min-w-0 flex-1 overflow-x-auto pb-1">
                  {(() => {
                    const count = totalChartBuckets.length;
                    const yAxisW = 10;
                    const minColW = effectiveGranularity === 'dia' ? 58 : 68;
                    const chartInnerW = Math.max(520, count * minColW);
                    const totalW = yAxisW + chartInnerW + 10;
                    const colSlotW = chartInnerW / Math.max(count, 1);
                    const barW = Math.min(48, Math.max(18, colSlotW * 0.56));

                    const pastCountInView = visiblePastBuckets.length;
                    const dividerX =
                      historyExpanded && pastCountInView > 0
                        ? yAxisW + pastCountInView * colSlotW
                        : null;

                    return (
                      <div className="relative min-w-full" style={{ minWidth: `${totalW}px` }}>
                        <svg
                          role="img"
                          aria-label="Gráfico de barras de vencimentos por período"
                          viewBox={`0 0 ${totalW} ${CHART_H}`}
                          onClick={() => setSelectedBucketKey(null)}
                          className="block h-[244px] w-full overflow-visible"
                        >
                          {dividerX !== null && (
                            <rect
                              x={yAxisW}
                              y={PAD_TOP - 8}
                              width={Math.max(0, dividerX - yAxisW)}
                              height={PLOT_H + 8}
                              rx={8}
                              fill="var(--danger)"
                              opacity={0.04}
                            />
                          )}

                          <line
                            x1={yAxisW}
                            y1={PAD_TOP + PLOT_H}
                            x2={totalW - 8}
                            y2={PAD_TOP + PLOT_H}
                            stroke="var(--border-subtle)"
                            strokeWidth={1}
                          />

                          {dividerX !== null && (
                            <g>
                              <line
                                x1={dividerX}
                                y1={PAD_TOP - 10}
                                x2={dividerX}
                                y2={PAD_TOP + PLOT_H + 2}
                                stroke="var(--text-muted)"
                                strokeWidth={1.1}
                                strokeDasharray="4 4"
                              />
                              <text
                                x={dividerX}
                                y={PAD_TOP - 14}
                                textAnchor="middle"
                                fill="var(--text-secondary)"
                                fontSize={10}
                                fontWeight={600}
                              >
                                {effectiveGranularity === 'mes' ? 'Mês atual' : 'Hoje'}
                              </text>
                            </g>
                          )}

                          {totalChartBuckets.map((bucket, idx) => {
                            const cx = yAxisW + idx * colSlotW + colSlotW / 2;
                            const rawH = (bucket.valor / yMax) * PLOT_H;
                            const h = bucket.valor > 0 ? Math.max(4, rawH) : 0;
                            const y = PAD_TOP + PLOT_H - h;
                            const isSelected = selectedBucketKey === bucket.key;
                            const fill = bucket.isPast
                              ? 'var(--danger)'
                              : bucket.isToday
                                ? 'var(--orange)'
                                : 'var(--accent-primary)';

                            return (
                              <g
                                key={bucket.key}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setTableFilter('todas');
                                  setSelectedBucketKey((prev) =>
                                    prev === bucket.key ? null : bucket.key,
                                  );
                                }}
                                className="group cursor-pointer"
                              >
                                <rect
                                  x={yAxisW + idx * colSlotW}
                                  y={PAD_TOP - 6}
                                  width={colSlotW}
                                  height={PLOT_H + PAD_BOTTOM}
                                  fill="transparent"
                                />

                                <rect
                                  x={cx - colSlotW * 0.42}
                                  y={PAD_TOP - 4}
                                  width={colSlotW * 0.84}
                                  height={PLOT_H + 4}
                                  rx={8}
                                  fill={fill}
                                  opacity={isSelected ? 0.1 : 0}
                                  className="transition-opacity duration-150 group-hover:opacity-[0.05]"
                                />

                                <rect
                                  x={cx - barW / 2}
                                  y={y}
                                  width={barW}
                                  height={h}
                                  rx={5}
                                  ry={5}
                                  fill={fill}
                                  opacity={
                                    selectedBucketKey && !isSelected
                                      ? 0.34
                                      : bucket.isPast
                                        ? isSelected
                                          ? 0.96
                                          : 0.8
                                        : isSelected
                                          ? 1
                                          : 0.88
                                  }
                                  style={{ transition: 'opacity 150ms ease' }}
                                />

                                {bucket.valor > 0 && (
                                  <text
                                    x={cx}
                                    y={Math.max(12, y - 7)}
                                    textAnchor="middle"
                                    fill={
                                      isSelected ? 'var(--text-primary)' : 'var(--text-muted)'
                                    }
                                    fontSize={10.5}
                                    fontWeight={isSelected ? 600 : 500}
                                    className="font-mono tabular-nums"
                                  >
                                    {formatCompactBRL(bucket.valor)}
                                  </text>
                                )}

                                <text
                                  x={cx}
                                  y={CHART_H - 12}
                                  textAnchor="middle"
                                  fill={
                                    isSelected
                                      ? 'var(--text-primary)'
                                      : bucket.isPast
                                        ? 'var(--danger)'
                                        : bucket.isToday
                                          ? 'var(--orange)'
                                          : 'var(--text-secondary)'
                                  }
                                  fontSize={11}
                                  fontWeight={isSelected || bucket.isToday ? 600 : 500}
                                  className="font-mono tabular-nums"
                                >
                                  {bucket.label}
                                </text>
                              </g>
                            );
                          })}
                        </svg>
                      </div>
                    );
                  })()}
                </div>
              )}
            </div>
          )}

          {/* Detalhe aberto diretamente no fluxo ao clicar em uma barra (sem caixa aninhada) */}
          {selectedBucket && (
            <div className="mt-5 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5">
                <div className="flex flex-wrap items-center gap-x-2 text-[12.5px]">
                  <span className="font-semibold text-[var(--text-primary)]">
                    Guias de {selectedBucket.fullLabel}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                    {formatBRL(selectedBucket.valor)}
                  </span>
                  <span aria-hidden="true" className="text-[var(--text-muted)]">·</span>
                  <span className="text-[var(--text-muted)]">
                    {selectedBucket.qtdGuias}{' '}
                    {selectedBucket.qtdGuias === 1 ? 'guia' : 'guias'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedBucketKey(null)}
                  className="inline-flex items-center gap-1 text-[11.5px] font-medium text-[var(--blue)] hover:underline whitespace-nowrap"
                >
                  <X className="h-3.5 w-3.5" />
                  Fechar
                </button>
              </div>

              <div className="max-h-[220px] overflow-x-auto overflow-y-auto">
                <table className="w-full text-left text-[12.5px]">
                  <tbody className="divide-y divide-[var(--border-subtle)]">
                    {selectedBucket.items.map((it) => (
                      <tr key={it.key} className="hover:bg-[var(--surface-subtle-alt)]">
                        <td className="py-2.5 pr-4 font-medium whitespace-nowrap text-[var(--text-primary)]">
                          {it.cidadeNomeUf}
                        </td>
                        <td className="py-2.5 pr-4 whitespace-nowrap text-[var(--text-secondary)]">
                          <span
                            className="block max-w-[340px] truncate"
                            title={`${it.tributo} · ${it.parcela}`}
                          >
                            {it.tributo} · {it.parcela}
                          </span>
                        </td>
                        <td className="py-2.5 pr-4 whitespace-nowrap text-[var(--text-muted)]">
                          {it.destinacao === 'PRÓPRIO' ? 'Próprio' : 'Locado'}
                        </td>
                        <td className="py-2.5 pr-4 font-mono whitespace-nowrap tabular-nums text-[var(--text-secondary)]">
                          {it.vencimentoBr}
                        </td>
                        <td className="py-2.5 text-right font-mono font-semibold whitespace-nowrap tabular-nums text-[var(--text-primary)]">
                          {formatBRL(it.valor)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>

        {/* Lista aberta de Cidades (filtrada estritamente pelo período clicado quando ativo) */}
        <section
          aria-label="Cidades e vencimentos"
          className="mt-2 border-t border-[var(--border-subtle)] pt-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
            <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5 min-w-0">
              <h2 className="font-display text-[15px] font-semibold tracking-tight text-[var(--text-primary)]">
                Cidades
                {selectedBucket ? ` · ${selectedBucket.fullLabel}` : ''}
              </h2>
              {selectedBucket && (
                <span className="font-mono text-[12px] tabular-nums text-[var(--text-muted)]">
                  {formatBRL(selectedBucket.valor)} ({selectedBucket.qtdGuias}{' '}
                  {selectedBucket.qtdGuias === 1 ? 'guia' : 'guias'})
                </span>
              )}
            </div>

            {selectedBucket ? (
              <button
                type="button"
                onClick={() => setSelectedBucketKey(null)}
                className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--surface-subtle)] px-3 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
              >
                <X className="h-3.5 w-3.5" />
                <span>Ver todas</span>
              </button>
            ) : (
              <div
                role="group"
                aria-label="Filtrar cidades por situação"
                className="inline-flex items-center rounded-lg bg-[var(--surface-subtle)] p-0.5 shrink-0"
              >
                {(
                  [
                    { id: 'todas' as const, label: 'Todas', count: cityRows.length },
                    { id: 'com_atraso' as const, label: 'Com atraso', count: comAtrasoCount },
                    { id: 'em_dia' as const, label: 'Em dia', count: emDiaCount },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    aria-pressed={tableFilter === opt.id}
                    onClick={() => setTableFilter(opt.id)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-[6px] px-3 text-[11.5px] font-semibold transition-colors whitespace-nowrap ${
                      tableFilter === opt.id
                        ? 'bg-[var(--surface-card)] text-[var(--text-primary)] shadow-xs'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    <span>{opt.label}</span>
                    <span className="font-mono text-[10.5px] font-normal tabular-nums text-[var(--text-muted)]">
                      {opt.count}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-[13px]">
              <thead>
                <tr className="border-b border-[var(--border-subtle)] text-[11.5px] font-medium text-[var(--text-muted)]">
                  <th className="py-2.5 pr-4 whitespace-nowrap">Cidade</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">Vencido</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">A vencer</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">Próximo venc.</th>
                  <th className="px-3 py-2.5 text-center whitespace-nowrap">Total</th>
                  <th className="py-2.5 pl-3 text-right whitespace-nowrap" aria-label="Abrir cidade" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-subtle)]">
                {filteredCityRows.length === 0 ? (
                  <tr>
                    <td
                      colSpan={6}
                      className="py-10 text-center text-[13px] text-[var(--text-muted)]"
                    >
                      Nenhuma cidade para este filtro.
                    </td>
                  </tr>
                ) : (
                  filteredCityRows.map((row) => {
                    const isSelected = selectedCityId === row.cityId;
                    const isSoon =
                      row.nextUpcomingDiffDays !== null &&
                      row.nextUpcomingDiffDays >= 0 &&
                      row.nextUpcomingDiffDays <= 7;

                    return (
                      <tr
                        key={row.cityId}
                        onClick={() => onToggleCity(row.cityId)}
                        aria-selected={isSelected}
                        className={`cursor-pointer transition-colors ${
                          isSelected
                            ? 'bg-[var(--accent-soft)]'
                            : 'hover:bg-[var(--surface-subtle-alt)]'
                        }`}
                      >
                        <td className="py-3 pr-4 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              isSelected ? 'text-[var(--blue)]' : 'text-[var(--text-primary)]'
                            }`}
                          >
                            {row.nomeUf}
                          </span>
                        </td>

                        <td className="px-3 py-3 text-center font-mono text-[12.5px] whitespace-nowrap tabular-nums">
                          {row.vencidoQtd > 0 ? (
                            <span className="font-semibold text-[var(--danger)]">
                              {formatBRL(row.vencidoValor)}
                              <span className="ml-1.5 font-sans text-[11px] font-normal opacity-80">
                                ({row.vencidoQtd})
                              </span>
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)]">—</span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-center font-mono text-[12.5px] whitespace-nowrap tabular-nums">
                          {row.aVencerQtd > 0 ? (
                            <span className="font-medium text-[var(--text-primary)]">
                              {formatBRL(row.aVencerValor)}
                              <span className="ml-1.5 font-sans text-[11px] font-normal text-[var(--text-muted)]">
                                ({row.aVencerQtd})
                              </span>
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)]">—</span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-center text-[12.5px] whitespace-nowrap">
                          {row.nextUpcomingDate ? (
                            <span className="inline-flex items-baseline justify-center gap-2">
                              <span className="font-mono tabular-nums text-[var(--text-secondary)]">
                                {row.nextUpcomingFormatted}
                              </span>
                              <span
                                className={`text-[11px] ${
                                  isSoon
                                    ? 'font-semibold text-[var(--orange)]'
                                    : 'text-[var(--text-muted)]'
                                }`}
                              >
                                {formatPrazoLabel(row.nextUpcomingDiffDays).toLowerCase()}
                              </span>
                            </span>
                          ) : (
                            <span className="text-[var(--text-muted)]">—</span>
                          )}
                        </td>

                        <td className="px-3 py-3 text-center font-mono text-[13px] font-semibold whitespace-nowrap tabular-nums text-[var(--text-primary)]">
                          {formatBRL(row.totalValor)}
                        </td>

                        <td
                          className="py-3 pl-3 text-right whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <button
                            type="button"
                            onClick={() => onOpenCityInPagamento(row.cityId)}
                            className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--blue)] whitespace-nowrap"
                          >
                            <span>Abrir</span>
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
