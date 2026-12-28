import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Building2,
  ChevronDown,
  ChevronRight,
  Compass,
  Layers,
  MapPin,
  Maximize2,
  Minus,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  X,
} from 'lucide-react';
import {
  BRAZIL_STATES,
  CITY_MAP_POINTS,
  type BrazilStateGeo,
} from '../data/brazilMapData.ts';
import type { CityEntry, ImovelPlanilha } from '../data/cities.ts';
import type {
  ConsultaGuiaResponse,
  ConsultaMunicipioResponse,
  LancamentoItem,
} from '../types/tributos.ts';
import { computeDueCountdown, formatBRL } from '../utils/formatters.ts';

type MapFilterMode = 'TODAS' | 'PENDENTES' | 'EM_DIA' | 'PORTAIS_ATIVOS';
type VinculoFilter = 'TODOS' | 'PROPRIO' | 'LOCADO';
type DesapropriacaoFilter = 'TODOS' | 'NAO_DESAPROPRIADO' | 'DESAPROPRIADO';
type ZoomLevel = 'BRASIL' | 'ESTADO' | 'CIDADE';

type CityPaymentStatus =
  | 'PENDENTE_ATRASO'
  | 'PENDENTE_EM_DIA'
  | 'PAGO_PORTAL'
  | 'PAGO_PLANILHA'
  | 'PORTAL_AGUARDANDO'
  | 'CARTEIRA';

interface ImovelMapSummary {
  imovel: ImovelPlanilha;
  vinculo: 'PROPRIO' | 'LOCADO' | 'TERCEIROS' | 'VENDIDO';
  desapropriadoOuBaixado: boolean;
  desapropriacaoLabel: string;
  qtdGuias: number;
  valorPendente: number;
  hasOverdue: boolean;
}

interface MapaCityStats {
  city: CityEntry;
  point: { x: number; y: number; lat: number; lon: number; uf: string } | null;
  status: CityPaymentStatus;
  consultado: boolean;
  qtdGuias: number;
  valorPendente: number;
  hasOverdue: boolean;
  titular: string | null;
  imoveisCount: number;
  proprioCount: number;
  locadoCount: number;
  naoDesapropriadoCount: number;
  desapropriadoCount: number;
  imovelItems: ImovelMapSummary[];
}

interface MapaStateStats {
  geo: BrazilStateGeo;
  cities: MapaCityStats[];
  totalCities: number;
  connectedCities: number;
  consultedCities: number;
  pendingCities: number;
  overdueCities: number;
  paidCities: number;
  qtdGuias: number;
  valorPendente: number;
  imoveisCount: number;
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface MapaTabViewProps {
  cities: CityEntry[];
  floripaData: ConsultaGuiaResponse | null;
  liveMunicipios: Record<string, ConsultaMunicipioResponse | undefined>;
  globalSearch?: string;
}

interface ViewBoxRect {
  x: number;
  y: number;
  size: number;
}

const FULL_BRAZIL_BOX: ViewBoxRect = { x: 0, y: 0, size: 800 };

// Exact projection coefficients derived from IBGE BR map & municipality points
const PROJ_AX = 18.185393;
const PROJ_BX = 1389.160225;
const PROJ_AY = -18.761873;
const PROJ_BY = 132.904477;
const KM_PER_SVG_UNIT = 5.92318;

const GRATICULE_LONS = [-70, -60, -50, -40];
const GRATICULE_LATS = [0, -10, -20, -30];

function projectLon(lon: number): number {
  return PROJ_AX * lon + PROJ_BX;
}

function projectLat(lat: number): number {
  return PROJ_AY * lat + PROJ_BY;
}

function parseBrToIso(dateBr: string): string {
  const m = dateBr.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return '';
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function normalizeCadastroKey(raw: string | null | undefined): string {
  return (raw ?? '').replace(/[^a-zA-Z0-9]/g, '').replace(/^0+/, '').toLowerCase();
}

function classifyImovel(im: ImovelPlanilha): {
  vinculo: ImovelMapSummary['vinculo'];
  desapropriadoOuBaixado: boolean;
  desapropriacaoLabel: string;
} {
  const dest = (im.destinacao || '').trim();
  const sit = (im.situacao || '').trim();
  const nome = (im.nomeImovel || '').trim();

  let vinculo: ImovelMapSummary['vinculo'] = 'PROPRIO';
  if (/locad/i.test(dest)) vinculo = 'LOCADO';
  else if (/terceiro/i.test(dest)) vinculo = 'TERCEIROS';
  else if (/vendid/i.test(dest)) vinculo = 'VENDIDO';

  const hasExplicitDesaprop =
    /desaprop/i.test(dest) || /desaprop/i.test(sit) || /desaprop/i.test(nome);
  const isVendido = /vendid/i.test(dest) || /vendid/i.test(nome);
  const isEncerrado = /encerrad/i.test(sit);
  const desapropriadoOuBaixado = hasExplicitDesaprop || isVendido || isEncerrado;

  let desapropriacaoLabel = 'Não desapropriado';
  if (hasExplicitDesaprop) {
    desapropriacaoLabel = 'Desapropriado';
  } else if (isVendido && isEncerrado) {
    desapropriacaoLabel = 'Vendido / Encerrado';
  } else if (isVendido) {
    desapropriacaoLabel = 'Vendido (Baixado)';
  } else if (isEncerrado) {
    desapropriacaoLabel = 'Encerrado (Baixado)';
  }

  return { vinculo, desapropriadoOuBaixado, desapropriacaoLabel };
}

function computePathBounds(d: string): {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
} {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const regex = /[ML](-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(d)) !== null) {
    const x = Number.parseFloat(match[1]);
    const y = Number.parseFloat(match[2]);
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  if (!Number.isFinite(minX)) {
    return { minX: 0, minY: 0, maxX: 800, maxY: 800 };
  }
  return { minX, minY, maxX, maxY };
}

const STATE_BOUNDS_BY_UF: Record<
  string,
  { minX: number; minY: number; maxX: number; maxY: number }
> = Object.fromEntries(BRAZIL_STATES.map((s) => [s.uf, computePathBounds(s.d)]));

function getStatusLabel(status: CityPaymentStatus): string {
  switch (status) {
    case 'PENDENTE_ATRASO':
      return 'Atrasado';
    case 'PENDENTE_EM_DIA':
      return 'A vencer';
    case 'PAGO_PORTAL':
      return 'Pago (portal)';
    case 'PAGO_PLANILHA':
      return 'Pago (carteira)';
    case 'PORTAL_AGUARDANDO':
      return 'Sem conexão (aguardando consulta)';
    case 'CARTEIRA':
      return 'Sem conexão';
  }
}

function getStatusDotColor(status: CityPaymentStatus): string {
  switch (status) {
    case 'PENDENTE_ATRASO':
      return '#dc2626'; // Vermelho - Atrasado
    case 'PENDENTE_EM_DIA':
      return '#eab308'; // Amarelo - A vencer
    case 'PAGO_PORTAL':
    case 'PAGO_PLANILHA':
      return '#16a34a'; // Verde - Pago
    case 'PORTAL_AGUARDANDO':
    case 'CARTEIRA':
      return '#64748b'; // Cinza - Sem conexão
  }
}

function getStatusPriority(status: CityPaymentStatus): number {
  switch (status) {
    case 'CARTEIRA':
      return 1;
    case 'PORTAL_AGUARDANDO':
      return 2;
    case 'PAGO_PLANILHA':
      return 3;
    case 'PAGO_PORTAL':
      return 4;
    case 'PENDENTE_EM_DIA':
      return 5;
    case 'PENDENTE_ATRASO':
      return 6;
  }
}

function isPendingStatus(status: CityPaymentStatus): boolean {
  return status === 'PENDENTE_ATRASO' || status === 'PENDENTE_EM_DIA';
}

function isPaidStatus(status: CityPaymentStatus): boolean {
  return status === 'PAGO_PORTAL' || status === 'PAGO_PLANILHA';
}

function computeBubbleRadius(
  item: MapaCityStats,
  isSelected: boolean,
  isHovered: boolean,
): number {
  // Graduated proportional bubble radius (much larger and visually meaningful)
  let base: number;
  if (item.valorPendente > 0) {
    // Scale smoothly by pending amount + guide count (range ~8.5 to 17)
    base = Math.min(17, Math.max(8.5, 6.2 + Math.sqrt(item.valorPendente) * 0.042));
  } else if (item.imoveisCount > 0) {
    // Scale smoothly by property volume (range ~6.2 to 15.5)
    base = Math.min(15.5, Math.max(6.2, 5.2 + Math.sqrt(item.imoveisCount) * 0.85));
  } else {
    base = item.city.hasData ? 7.2 : 5.6;
  }
  if (isSelected) return Math.max(12, base + 3);
  if (isHovered) return base + 2;
  return base;
}

function computeScaleBar(viewBoxSize: number): {
  labelKm: string;
  barSvgUnits: number;
} {
  const totalKmWidth = viewBoxSize * KM_PER_SVG_UNIT;
  const targetKm = totalKmWidth * 0.19;
  const niceSteps = [10, 20, 25, 50, 100, 200, 250, 500, 1000, 1500, 2000];
  let best = niceSteps[0];
  for (const step of niceSteps) {
    if (step <= targetKm * 1.25) best = step;
  }
  return {
    labelKm: `${best.toLocaleString('pt-BR')} km`,
    barSvgUnits: best / KM_PER_SVG_UNIT,
  };
}

export function MapaTabView({
  cities,
  floripaData,
  liveMunicipios,
  globalSearch = '',
}: MapaTabViewProps) {
  const [filterMode, setFilterMode] = useState<MapFilterMode>('TODAS');
  const [vinculoFilter, setVinculoFilter] = useState<VinculoFilter>('TODOS');
  const [desapropFilter, setDesapropFilter] =
    useState<DesapropriacaoFilter>('TODOS');
  const [localSearch, setLocalSearch] = useState('');
  const [selectedUf, setSelectedUf] = useState<string | null>(null);
  const [selectedCityId, setSelectedCityId] = useState<string | null>(null);
  const [selectedImovelKey, setSelectedImovelKey] = useState<string | null>(null);
  const [zoomLevel, setZoomLevel] = useState<ZoomLevel>('BRASIL');
  const [zoomMultiplier, setZoomMultiplier] = useState<number>(1);
  const [hoveredCityId, setHoveredCityId] = useState<string | null>(null);
  const [hoveredUf, setHoveredUf] = useState<string | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [mobileListOpen, setMobileListOpen] = useState(false);

  const cityButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const cityStatsList = useMemo<MapaCityStats[]>(() => {
    return cities.map((city) => {
      const point = CITY_MAP_POINTS[city.id] ?? null;
      const imoveisCount = city.imoveis.length;
      const quitadosPlanilha = city.imoveis.filter(
        (im) => im.situacao === 'IPTU quitado e vigente',
      ).length;
      const aPagarPlanilha = city.imoveis.filter(
        (im) => im.situacao === 'Efetuar Pagamento',
      ).length;

      let consultado = false;
      let qtdGuias = 0;
      let valorPendente = 0;
      let hasOverdue = false;
      let titular: string | null = city.titulares[0]?.titular || null;
      let imovelItems: ImovelMapSummary[];

      if (city.id === 'florianopolis' && floripaData) {
        consultado = true;
        const guias: LancamentoItem[] = [
          floripaData.guiaIptu,
          floripaData.guiaTcrs,
        ].filter((g): g is LancamentoItem => g !== null);
        qtdGuias = guias.length;
        valorPendente =
          qtdGuias > 0 && floripaData.valorTotal > 0 ? floripaData.valorTotal : 0;
        const countdown = computeDueCountdown(guias.map((g) => g.dataVencimento));
        hasOverdue = Boolean(
          guias.some((g) => g.statusVencimento === 'VENCIDO') ||
            (countdown !== null && countdown.diffDays < 0),
        );
        titular = floripaData.imovel.nomeContribuinte || titular;
        const inscKey = normalizeCadastroKey(
          floripaData.imovel.inscricaoImobiliariaFormatada ||
            floripaData.inscricaoConsultada,
        );
        imovelItems = city.imoveis.map((im) => {
          const meta = classifyImovel(im);
          const matchesConsulted =
            Boolean(inscKey) &&
            normalizeCadastroKey(im.cadastroPrefeitura) === inscKey;
          return {
            imovel: im,
            ...meta,
            qtdGuias: matchesConsulted ? qtdGuias : 0,
            valorPendente: matchesConsulted ? valorPendente : 0,
            hasOverdue: matchesConsulted ? hasOverdue : false,
          };
        });
      } else {
        const live = liveMunicipios[city.id];
        if (live) {
          consultado = true;
          const hasOpen =
            live.status === 'COM_GUIAS' && live.valorAPagar > 0 && live.qtdGuias > 0;
          qtdGuias = hasOpen ? live.qtdGuias : 0;
          valorPendente = hasOpen ? live.valorAPagar : 0;
          const dates = live.guias
            .map((g) => g.vencimentoIso || parseBrToIso(g.vencimento))
            .filter(Boolean);
          const countdown = computeDueCountdown(dates);
          hasOverdue =
            hasOpen && Boolean(countdown !== null && countdown.diffDays < 0);
          titular = live.contribuinte || titular;

          const guidesByCad = new Map<
            string,
            { qtd: number; valor: number; dates: string[] }
          >();
          for (const g of live.guias) {
            const key = normalizeCadastroKey(g.cadastro || live.cadastroRetornado);
            if (!key) continue;
            const prev = guidesByCad.get(key) ?? { qtd: 0, valor: 0, dates: [] };
            prev.qtd += 1;
            prev.valor = Math.round((prev.valor + g.valor) * 100) / 100;
            const dt = g.vencimentoIso || parseBrToIso(g.vencimento);
            if (dt) prev.dates.push(dt);
            guidesByCad.set(key, prev);
          }

          imovelItems = city.imoveis.map((im) => {
            const meta = classifyImovel(im);
            const key = normalizeCadastroKey(im.cadastroPrefeitura);
            const match = key ? guidesByCad.get(key) : undefined;
            const imCd = match ? computeDueCountdown(match.dates) : null;
            return {
              imovel: im,
              ...meta,
              qtdGuias: match?.qtd ?? 0,
              valorPendente: match?.valor ?? 0,
              hasOverdue: Boolean(imCd !== null && imCd.diffDays < 0),
            };
          });
        } else {
          imovelItems = city.imoveis.map((imovel) => ({
            imovel,
            ...classifyImovel(imovel),
            qtdGuias: 0,
            valorPendente: 0,
            hasOverdue: false,
          }));
        }
      }

      const allQuitadosPlanilha =
        imoveisCount > 0 && quitadosPlanilha > 0 && aPagarPlanilha === 0;
      const status: CityPaymentStatus = consultado
        ? valorPendente > 0 && qtdGuias > 0
          ? hasOverdue
            ? 'PENDENTE_ATRASO'
            : 'PENDENTE_EM_DIA'
          : 'PAGO_PORTAL'
        : city.hasData
          ? 'PORTAL_AGUARDANDO'
          : allQuitadosPlanilha
            ? 'PAGO_PLANILHA'
            : 'CARTEIRA';

      const proprioCount = imovelItems.filter((i) => i.vinculo === 'PROPRIO').length;
      const locadoCount = imovelItems.filter((i) => i.vinculo === 'LOCADO').length;
      const desapropriadoCount = imovelItems.filter(
        (i) => i.desapropriadoOuBaixado,
      ).length;
      const naoDesapropriadoCount = imovelItems.length - desapropriadoCount;

      return {
        city,
        point,
        status,
        consultado,
        qtdGuias,
        valorPendente,
        hasOverdue,
        titular,
        imoveisCount,
        proprioCount,
        locadoCount,
        naoDesapropriadoCount,
        desapropriadoCount,
        imovelItems,
      };
    });
  }, [cities, floripaData, liveMunicipios]);

  const query = (localSearch || globalSearch).trim().toLowerCase();

  // Apply Vínculo (Próprio/Locado) + Desapropriado filters to each city's imóvel list
  const filteredCityViewMap = useMemo(() => {
    const map = new Map<
      string,
      {
        visible: boolean;
        filteredImoveis: ImovelMapSummary[];
      }
    >();
    const hasPropertyFilter =
      vinculoFilter !== 'TODOS' || desapropFilter !== 'TODOS';

    for (const item of cityStatsList) {
      let statusOk = true;
      if (filterMode === 'PENDENTES' && !isPendingStatus(item.status)) {
        statusOk = false;
      }
      if (filterMode === 'EM_DIA' && !isPaidStatus(item.status)) {
        statusOk = false;
      }
      if (filterMode === 'PORTAIS_ATIVOS' && !item.city.hasData) {
        statusOk = false;
      }

      const filteredImoveis = item.imovelItems.filter((im) => {
        if (vinculoFilter === 'PROPRIO' && im.vinculo !== 'PROPRIO') return false;
        if (vinculoFilter === 'LOCADO' && im.vinculo !== 'LOCADO') return false;
        if (
          desapropFilter === 'NAO_DESAPROPRIADO' &&
          im.desapropriadoOuBaixado
        ) {
          return false;
        }
        if (
          desapropFilter === 'DESAPROPRIADO' &&
          !im.desapropriadoOuBaixado
        ) {
          return false;
        }
        return true;
      });

      let propertyOk = true;
      if (hasPropertyFilter && filteredImoveis.length === 0) {
        propertyOk = false;
      }

      let searchOk = true;
      if (query) {
        const imoveisText = filteredImoveis
          .slice(0, 40)
          .map(
            (im) =>
              `${im.imovel.nomeImovel} ${im.imovel.cadastroPrefeitura} ${im.desapropriacaoLabel}`,
          )
          .join(' ');
        const hay =
          `${item.city.nome} ${item.city.uf} ${item.titular ?? ''} ${imoveisText}`.toLowerCase();
        if (!hay.includes(query)) searchOk = false;
      }

      map.set(item.city.id, {
        visible: statusOk && propertyOk && searchOk,
        filteredImoveis,
      });
    }
    return map;
  }, [cityStatsList, filterMode, vinculoFilter, desapropFilter, query]);

  const cityById = useMemo(
    () => new Map(cityStatsList.map((item) => [item.city.id, item])),
    [cityStatsList],
  );

  const stateStatsList = useMemo<MapaStateStats[]>(() => {
    const byUf = new Map<string, MapaCityStats[]>();
    for (const item of cityStatsList) {
      const list = byUf.get(item.city.uf) ?? [];
      list.push(item);
      byUf.set(item.city.uf, list);
    }

    return BRAZIL_STATES.map((geo) => {
      const stateCities = (byUf.get(geo.uf) ?? []).slice().sort((a, b) => {
        if (b.valorPendente !== a.valorPendente) return b.valorPendente - a.valorPendente;
        if (a.city.hasData !== b.city.hasData) return a.city.hasData ? -1 : 1;
        if (b.imoveisCount !== a.imoveisCount) return b.imoveisCount - a.imoveisCount;
        return a.city.nome.localeCompare(b.city.nome, 'pt-BR');
      });
      const valorPendente =
        Math.round(
          stateCities.reduce((acc, c) => acc + c.valorPendente, 0) * 100,
        ) / 100;
      const qtdGuias = stateCities.reduce((acc, c) => acc + c.qtdGuias, 0);
      const imoveisCount = stateCities.reduce((acc, c) => acc + c.imoveisCount, 0);
      return {
        geo,
        cities: stateCities,
        totalCities: stateCities.length,
        connectedCities: stateCities.filter((c) => c.city.hasData).length,
        consultedCities: stateCities.filter((c) => c.consultado).length,
        pendingCities: stateCities.filter((c) => isPendingStatus(c.status)).length,
        overdueCities: stateCities.filter((c) => c.status === 'PENDENTE_ATRASO').length,
        paidCities: stateCities.filter((c) => isPaidStatus(c.status)).length,
        qtdGuias,
        valorPendente,
        imoveisCount,
        bounds: STATE_BOUNDS_BY_UF[geo.uf] ?? {
          minX: 0,
          minY: 0,
          maxX: 800,
          maxY: 800,
        },
      };
    });
  }, [cityStatsList]);

  const stateByUf = useMemo(
    () => new Map(stateStatsList.map((s) => [s.geo.uf, s])),
    [stateStatsList],
  );

  const overview = useMemo(() => {
    const totalPendente =
      Math.round(
        cityStatsList.reduce((acc, c) => acc + c.valorPendente, 0) * 100,
      ) / 100;
    const totalGuias = cityStatsList.reduce((acc, c) => acc + c.qtdGuias, 0);
    const pendingCities = cityStatsList.filter((c) => isPendingStatus(c.status));
    const overdueCities = cityStatsList.filter(
      (c) => c.status === 'PENDENTE_ATRASO',
    );
    const overdueTotal =
      Math.round(
        overdueCities.reduce((acc, c) => acc + c.valorPendente, 0) * 100,
      ) / 100;
    const paidPortalCities = cityStatsList.filter(
      (c) => c.status === 'PAGO_PORTAL',
    ).length;
    const paidPlanilhaCities = cityStatsList.filter(
      (c) => c.status === 'PAGO_PLANILHA',
    ).length;
    const consultedCount = cityStatsList.filter((c) => c.consultado).length;
    const activeStates = stateStatsList.filter((s) => s.totalCities > 0).length;
    const totalImoveis = cityStatsList.reduce((acc, c) => acc + c.imoveisCount, 0);
    const proprioTotal = cityStatsList.reduce((acc, c) => acc + c.proprioCount, 0);
    const locadoTotal = cityStatsList.reduce((acc, c) => acc + c.locadoCount, 0);
    const desapropriadoTotal = cityStatsList.reduce(
      (acc, c) => acc + c.desapropriadoCount,
      0,
    );
    const naoDesapropriadoTotal = totalImoveis - desapropriadoTotal;

    return {
      totalPendente,
      totalGuias,
      pendingCount: pendingCities.length,
      overdueCount: overdueCities.length,
      overdueTotal,
      paidCount: paidPortalCities + paidPlanilhaCities,
      paidPortalCities,
      consultedCount,
      activeStates,
      totalImoveis,
      proprioTotal,
      locadoTotal,
      desapropriadoTotal,
      naoDesapropriadoTotal,
    };
  }, [cityStatsList, stateStatsList]);

  const hierarchyStates = useMemo(() => {
    return stateStatsList
      .map((state) => {
        const filteredCities = state.cities.filter((c) => {
          const viewInfo = filteredCityViewMap.get(c.city.id);
          if (viewInfo?.visible) return true;
          if (query) {
            const stateMatches = `${state.geo.uf} ${state.geo.nome}`
              .toLowerCase()
              .includes(query);
            if (!stateMatches) return false;
            // Respect status + property filters even when searching by state name
            if (filterMode === 'PENDENTES' && !isPendingStatus(c.status)) return false;
            if (filterMode === 'EM_DIA' && !isPaidStatus(c.status)) return false;
            if (filterMode === 'PORTAIS_ATIVOS' && !c.city.hasData) return false;
            if (
              (vinculoFilter !== 'TODOS' || desapropFilter !== 'TODOS') &&
              (viewInfo?.filteredImoveis.length ?? 0) === 0
            ) {
              return false;
            }
            return true;
          }
          return false;
        });

        const filteredImoveisTotal = filteredCities.reduce(
          (acc, c) =>
            acc + (filteredCityViewMap.get(c.city.id)?.filteredImoveis.length ?? 0),
          0,
        );

        return {
          state,
          filteredCities,
          filteredImoveisTotal,
        };
      })
      .filter((entry) => entry.filteredCities.length > 0)
      .sort((a, b) => {
        if (b.state.valorPendente !== a.state.valorPendente) {
          return b.state.valorPendente - a.state.valorPendente;
        }
        if (b.filteredCities.length !== a.filteredCities.length) {
          return b.filteredCities.length - a.filteredCities.length;
        }
        return a.state.geo.uf.localeCompare(b.state.geo.uf);
      });
  }, [
    stateStatsList,
    filteredCityViewMap,
    query,
    filterMode,
    vinculoFilter,
    desapropFilter,
  ]);

  const selectedCity = selectedCityId ? cityById.get(selectedCityId) ?? null : null;
  const hoveredCity = hoveredCityId ? cityById.get(hoveredCityId) ?? null : null;
  const selectedState = selectedUf ? stateByUf.get(selectedUf) ?? null : null;
  const hoveredState = hoveredUf ? stateByUf.get(hoveredUf) ?? null : null;

  // Target viewBox rect for smooth ArcGIS-style zoom transitions
  const targetBox = useMemo<ViewBoxRect>(() => {
    let base: ViewBoxRect = FULL_BRAZIL_BOX;
    if (zoomLevel === 'CIDADE' && selectedCity?.point) {
      const size = 124;
      const cx = selectedCity.point.x;
      const cy = selectedCity.point.y;
      base = {
        x: Math.max(0, Math.min(800 - size, cx - size / 2)),
        y: Math.max(0, Math.min(800 - size, cy - size / 2)),
        size,
      };
    } else if (
      (zoomLevel === 'ESTADO' || zoomLevel === 'CIDADE') &&
      selectedState
    ) {
      const { minX, minY, maxX, maxY } = selectedState.bounds;
      const bw = Math.max(85, maxX - minX);
      const bh = Math.max(85, maxY - minY);
      const pad = Math.max(26, Math.max(bw, bh) * 0.24);
      const size = Math.min(800, Math.max(bw, bh) + pad * 2);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      base = {
        x: Math.max(0, Math.min(800 - size, cx - size / 2)),
        y: Math.max(0, Math.min(800 - size, cy - size / 2)),
        size,
      };
    }

    if (zoomMultiplier === 1) return base;
    const centerX = base.x + base.size / 2;
    const centerY = base.y + base.size / 2;
    const nextSize = Math.max(52, Math.min(800, base.size / zoomMultiplier));
    return {
      x: Math.max(0, Math.min(800 - nextSize, centerX - nextSize / 2)),
      y: Math.max(0, Math.min(800 - nextSize, centerY - nextSize / 2)),
      size: nextSize,
    };
  }, [zoomLevel, selectedCity, selectedState, zoomMultiplier]);

  const [animBox, setAnimBox] = useState<ViewBoxRect>(targetBox);
  const animBoxRef = useRef<ViewBoxRect>(targetBox);

  useEffect(() => {
    const prefersReduced =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      animBoxRef.current = targetBox;
      setAnimBox(targetBox);
      return;
    }

    const from = animBoxRef.current;
    if (
      Math.abs(from.x - targetBox.x) < 0.2 &&
      Math.abs(from.y - targetBox.y) < 0.2 &&
      Math.abs(from.size - targetBox.size) < 0.2
    ) {
      animBoxRef.current = targetBox;
      setAnimBox(targetBox);
      return;
    }

    let rafId = 0;
    const duration = 260;
    const startTime = performance.now();

    function step(now: number) {
      const elapsed = now - startTime;
      const t = Math.min(1, elapsed / duration);
      const ease = 1 - Math.pow(1 - t, 3);
      const next: ViewBoxRect = {
        x: from.x + (targetBox.x - from.x) * ease,
        y: from.y + (targetBox.y - from.y) * ease,
        size: from.size + (targetBox.size - from.size) * ease,
      };
      animBoxRef.current = next;
      setAnimBox(next);
      if (t < 1) {
        rafId = window.requestAnimationFrame(step);
      }
    }

    rafId = window.requestAnimationFrame(step);
    return () => window.cancelAnimationFrame(rafId);
  }, [targetBox]);

  const activeViewBox = `${animBox.x.toFixed(1)} ${animBox.y.toFixed(1)} ${animBox.size.toFixed(1)} ${animBox.size.toFixed(1)}`;
  const zoomScale = animBox.size / 800;
  const scaleBar = useMemo(() => computeScaleBar(animBox.size), [animBox.size]);

  // Visible city pins:
  // RULE: If a city is selected, ONLY that city's pin is visible (hide all others!).
  // Otherwise show matching pins ordered from largest/background to smallest/highest-priority on top.
  const visibleCityDots = useMemo(() => {
    return cityStatsList
      .filter((item) => {
        if (!item.point) return false;
        if (selectedCityId) {
          return item.city.id === selectedCityId;
        }
        return filteredCityViewMap.get(item.city.id)?.visible ?? true;
      })
      .slice()
      .sort((a, b) => {
        const aTop = a.city.id === hoveredCityId ? 1 : 0;
        const bTop = b.city.id === hoveredCityId ? 1 : 0;
        if (aTop !== bTop) return aTop - bTop;
        // Larger bubbles behind smaller bubbles so smaller ones aren't covered,
        // while urgent statuses stay high priority
        const priDiff = getStatusPriority(a.status) - getStatusPriority(b.status);
        if (priDiff !== 0) return priDiff;
        return b.imoveisCount - a.imoveisCount;
      });
  }, [cityStatsList, selectedCityId, hoveredCityId, filteredCityViewMap]);

  function handleSelectState(uf: string) {
    if (selectedUf === uf && selectedCityId === null && zoomLevel === 'ESTADO') {
      setSelectedUf(null);
      setSelectedCityId(null);
      setSelectedImovelKey(null);
      setZoomLevel('BRASIL');
      setZoomMultiplier(1);
      return;
    }
    setSelectedUf(uf);
    setSelectedCityId(null);
    setSelectedImovelKey(null);
    setZoomLevel('ESTADO');
    setZoomMultiplier(1);
  }

  function handleSelectCity(item: MapaCityStats, scrollList = false) {
    if (selectedCityId === item.city.id && zoomLevel === 'CIDADE') {
      setSelectedCityId(null);
      setSelectedImovelKey(null);
      setSelectedUf(item.city.uf);
      setZoomLevel('ESTADO');
      setZoomMultiplier(1);
      return;
    }
    setSelectedUf(item.city.uf);
    setSelectedCityId(item.city.id);
    setSelectedImovelKey(null);
    setZoomLevel(item.point ? 'CIDADE' : 'ESTADO');
    setZoomMultiplier(1);
    if (scrollList) {
      window.setTimeout(() => {
        cityButtonRefs.current[item.city.id]?.scrollIntoView({
          behavior: 'smooth',
          block: 'nearest',
        });
      }, 60);
    }
  }

  function handleResetZoomToBrazil() {
    setZoomLevel('BRASIL');
    setZoomMultiplier(1);
    setSelectedCityId(null);
    setSelectedImovelKey(null);
    setSelectedUf(null);
  }

  function getStateFill(state: MapaStateStats): string {
    const isSelected = selectedUf === state.geo.uf;
    const isHovered = hoveredUf === state.geo.uf;

    if (state.totalCities === 0) {
      return isHovered
        ? 'color-mix(in srgb, var(--surface-subtle) 90%, var(--surface-canvas))'
        : 'color-mix(in srgb, var(--surface-subtle) 65%, var(--surface-canvas))';
    }
    if (isSelected) {
      return 'color-mix(in srgb, var(--accent-soft) 95%, var(--surface-card))';
    }
    if (isHovered) {
      return 'color-mix(in srgb, var(--accent-soft) 60%, var(--surface-card))';
    }
    return 'var(--surface-card)';
  }

  const totalCitiesFiltered = useMemo(
    () => hierarchyStates.reduce((acc, s) => acc + s.filteredCities.length, 0),
    [hierarchyStates],
  );

  // Smart tooltip coordinates (flips left/up near edges so pin stays clear)
  const hoveredTooltipPos = useMemo(() => {
    if (!hoveredCity?.point) return null;
    const px = ((hoveredCity.point.x - animBox.x) / animBox.size) * 100;
    const py = ((hoveredCity.point.y - animBox.y) / animBox.size) * 100;
    if (px < -5 || px > 105 || py < -5 || py > 105) return null;
    const alignRight = px > 58;
    const alignAbove = py > 66;
    return {
      left: `${Math.min(96, Math.max(4, px))}%`,
      top: `${Math.min(94, Math.max(6, py))}%`,
      transform: `translate(${alignRight ? 'calc(-100% - 14px)' : '14px'}, ${
        alignAbove ? 'calc(-100% - 12px)' : '-50%'
      })`,
    };
  }, [hoveredCity, animBox]);

  const activeCoordReadout = useMemo(() => {
    if (hoveredCity?.point) {
      return `${hoveredCity.point.lat.toFixed(4)}°, ${hoveredCity.point.lon.toFixed(4)}°`;
    }
    if (selectedCity?.point) {
      return `${selectedCity.point.lat.toFixed(4)}°, ${selectedCity.point.lon.toFixed(4)}°`;
    }
    return 'SIRGAS 2000 · Brasil';
  }, [hoveredCity, selectedCity]);

  const renderHierarchyTree = (attachRefs: boolean) => {
    if (hierarchyStates.length === 0) {
      return (
        <div className="p-5 text-center text-xs leading-relaxed text-[var(--text-secondary)]">
          Nenhum estado, cidade ou imóvel encontrado para os filtros aplicados.
        </div>
      );
    }

    return hierarchyStates.map(({ state, filteredCities, filteredImoveisTotal }) => {
      const isStateExpanded = selectedUf === state.geo.uf || query.length > 0;
      const displayStateImoveis =
        vinculoFilter !== 'TODOS' || desapropFilter !== 'TODOS'
          ? filteredImoveisTotal
          : state.imoveisCount;

      return (
        <div key={state.geo.uf}>
          {/* Nível 1: Estado */}
          <button
            type="button"
            aria-expanded={isStateExpanded}
            onMouseEnter={() => setHoveredUf(state.geo.uf)}
            onMouseLeave={() =>
              setHoveredUf((prev) => (prev === state.geo.uf ? null : prev))
            }
            onClick={() => handleSelectState(state.geo.uf)}
            className={`flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left transition-colors ${
              selectedUf === state.geo.uf
                ? 'bg-[var(--accent-soft)]'
                : 'hover:bg-[var(--surface-hover)]'
            }`}
          >
            <div className="flex min-w-0 flex-1 items-center gap-1.5">
              {isStateExpanded ? (
                <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--blue)]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
              )}
              <span className="inline-flex h-5 w-6.5 shrink-0 items-center justify-center rounded border border-[var(--border-primary)] bg-[var(--surface-card)] font-mono text-[10px] font-bold text-[var(--text)]">
                {state.geo.uf}
              </span>
              <div className="min-w-0 flex-1">
                <p className="truncate text-[12px] font-semibold text-[var(--text)]">
                  {state.geo.nome}
                </p>
                <p className="truncate text-[10px] text-[var(--muted)] tabular-nums">
                  {filteredCities.length}{' '}
                  {filteredCities.length === 1 ? 'cidade' : 'cidades'} ·{' '}
                  {displayStateImoveis}{' '}
                  {displayStateImoveis === 1 ? 'imóvel' : 'imóveis'}
                </p>
              </div>
            </div>

            <div className="shrink-0 text-right">
              <p
                className={`font-mono text-[11px] font-semibold tabular-nums ${
                  state.overdueCities > 0
                    ? 'text-[var(--danger)]'
                    : state.valorPendente > 0
                      ? 'text-[#ca8a04] dark:text-[#facc15]'
                      : state.paidCities > 0
                        ? 'text-[var(--emerald)]'
                        : 'text-[var(--text-secondary)]'
                }`}
              >
                {state.valorPendente > 0
                  ? formatBRL(state.valorPendente)
                  : state.consultedCities > 0
                    ? 'R$ 0,00'
                    : '—'}
              </p>
              <p className="font-mono text-[10px] text-[var(--muted)] tabular-nums">
                {state.qtdGuias > 0
                  ? `${state.qtdGuias} ${state.qtdGuias === 1 ? 'guia' : 'guias'}`
                  : state.paidCities > 0
                    ? 'Pago'
                    : 'Sem conexão'}
              </p>
            </div>
          </button>

          {/* Nível 2: Cidades do Estado */}
          {isStateExpanded && (
            <div className="divide-y divide-[var(--border-subtle)] border-t border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]">
              {filteredCities.map((item) => {
                const isCityExpanded = selectedCityId === item.city.id;
                const dotColor = getStatusDotColor(item.status);
                const viewInfo = filteredCityViewMap.get(item.city.id);
                const cityFilteredImoveis =
                  viewInfo?.filteredImoveis ?? item.imovelItems;
                const displayCityImoveis =
                  vinculoFilter !== 'TODOS' || desapropFilter !== 'TODOS'
                    ? cityFilteredImoveis.length
                    : item.imoveisCount;

                return (
                  <div key={item.city.id}>
                    <button
                      ref={(el) => {
                        if (attachRefs) {
                          cityButtonRefs.current[item.city.id] = el;
                        }
                      }}
                      type="button"
                      aria-expanded={isCityExpanded}
                      onMouseEnter={() => setHoveredCityId(item.city.id)}
                      onMouseLeave={() =>
                        setHoveredCityId((prev) =>
                          prev === item.city.id ? null : prev,
                        )
                      }
                      onClick={() => handleSelectCity(item, false)}
                      className={`flex w-full items-center justify-between gap-2 py-2 pr-3 pl-5.5 text-left transition-colors ${
                        isCityExpanded
                          ? 'bg-[var(--surface-card)]'
                          : 'hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-1.5">
                        {isCityExpanded ? (
                          <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--blue)]" />
                        ) : (
                          <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                        )}
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: dotColor }}
                        />
                        <span className="truncate text-[11.5px] font-semibold text-[var(--text)]">
                          {item.city.nome}
                        </span>
                      </div>

                      <div className="shrink-0 text-right">
                        <span
                          className={`font-mono text-[11px] font-semibold tabular-nums ${
                            item.valorPendente > 0
                              ? item.hasOverdue
                                ? 'text-[var(--danger)]'
                                : 'text-[#ca8a04] dark:text-[#facc15]'
                              : isPaidStatus(item.status)
                                ? 'text-[var(--emerald)]'
                                : 'text-[var(--muted)]'
                          }`}
                        >
                          {item.valorPendente > 0
                            ? formatBRL(item.valorPendente)
                            : item.consultado
                              ? 'R$ 0,00'
                              : '—'}
                        </span>
                      </div>
                    </button>

                    {/* Expansão compacta abaixo do nome da cidade */}
                    {isCityExpanded && (
                      <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-card)] py-2 pr-3 pl-7">
                        <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] px-2 py-1.5">
                          <div className="min-w-0">
                            <span className="block text-[9.5px] text-[var(--muted)]">
                              Imóveis
                            </span>
                            <span className="font-mono text-[11.5px] font-semibold tabular-nums text-[var(--text)]">
                              {displayCityImoveis}
                            </span>
                          </div>
                          <div className="min-w-0 border-l border-[var(--border-subtle)] pl-1.5">
                            <span className="block text-[9.5px] text-[var(--muted)]">
                              Guias
                            </span>
                            <span className="font-mono text-[11.5px] font-semibold tabular-nums text-[var(--text)]">
                              {item.consultado ? item.qtdGuias : '—'}
                            </span>
                          </div>
                          <div className="min-w-0 border-l border-[var(--border-subtle)] pl-1.5">
                            <span className="block text-[9.5px] text-[var(--muted)]">
                              Valor
                            </span>
                            <span
                              className={`block truncate font-mono text-[11.5px] font-semibold tabular-nums ${
                                item.valorPendente > 0
                                  ? item.hasOverdue
                                    ? 'text-[var(--danger)]'
                                    : 'text-[#ca8a04] dark:text-[#facc15]'
                                  : item.consultado
                                    ? 'text-[var(--emerald)]'
                                    : 'text-[var(--text)]'
                              }`}
                            >
                              {item.valorPendente > 0
                                ? formatBRL(item.valorPendente)
                                : item.consultado
                                  ? 'R$ 0,00'
                                  : '—'}
                            </span>
                          </div>
                        </div>

                        {/* Nível 3: Lista de Imóveis (Próprio/Locado + Desapropriação) */}
                        {cityFilteredImoveis.length > 0 && (
                          <div className="mt-2 divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)]">
                            {cityFilteredImoveis.map((imItem, idx) => {
                              const imKey = `${item.city.id}-${imItem.imovel.cadastroPrefeitura || idx}-${idx}`;
                              const isImExpanded = selectedImovelKey === imKey;
                              return (
                                <div key={imKey}>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSelectedImovelKey((prev) =>
                                        prev === imKey ? null : imKey,
                                      );
                                      if (item.point) {
                                        setZoomLevel('CIDADE');
                                      }
                                    }}
                                    className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left transition-colors hover:bg-[var(--surface-hover)]"
                                  >
                                    <div className="flex min-w-0 flex-1 items-start gap-1.5">
                                      <Building2 className="mt-0.5 h-3 w-3 shrink-0 text-[var(--muted)]" />
                                      <div className="min-w-0 flex-1">
                                        <p className="truncate text-[11px] font-medium text-[var(--text)]">
                                          {imItem.imovel.nomeImovel}
                                        </p>
                                        <p className="truncate text-[9.5px] text-[var(--muted)] tabular-nums">
                                          <span className="font-mono">
                                            {imItem.imovel.cadastroPrefeitura
                                              ? `Cad. ${imItem.imovel.cadastroPrefeitura}`
                                              : 'Sem cadastro'}
                                          </span>
                                          {' · '}
                                          <span className="font-medium text-[var(--text-secondary)]">
                                            {imItem.vinculo === 'LOCADO'
                                              ? 'Locado'
                                              : imItem.vinculo === 'PROPRIO'
                                                ? 'Próprio'
                                                : imItem.vinculo === 'TERCEIROS'
                                                  ? 'Terceiros'
                                                  : 'Vendido'}
                                          </span>
                                          {' · '}
                                          <span
                                            className={
                                              imItem.desapropriadoOuBaixado
                                                ? 'font-semibold text-[var(--text-secondary)]'
                                                : 'text-[var(--emerald)]'
                                            }
                                          >
                                            {imItem.desapropriacaoLabel}
                                          </span>
                                        </p>
                                      </div>
                                    </div>

                                    <div className="shrink-0 text-right">
                                      {imItem.valorPendente > 0 ? (
                                        <>
                                          <p
                                            className={`font-mono text-[10.5px] font-semibold tabular-nums ${
                                              imItem.hasOverdue
                                                ? 'text-[var(--danger)]'
                                                : 'text-[#ca8a04] dark:text-[#facc15]'
                                            }`}
                                          >
                                            {formatBRL(imItem.valorPendente)}
                                          </p>
                                          <p className="font-mono text-[9px] text-[var(--muted)] tabular-nums">
                                            {imItem.qtdGuias}{' '}
                                            {imItem.qtdGuias === 1
                                              ? 'guia'
                                              : 'guias'}
                                          </p>
                                        </>
                                      ) : (
                                        <span className="font-mono text-[10px] text-[var(--muted)]">
                                          {item.consultado ? 'R$ 0,00' : '—'}
                                        </span>
                                      )}
                                    </div>
                                  </button>

                                  {isImExpanded && (
                                    <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] px-2 py-1.5 text-[10px] text-[var(--muted)]">
                                      <p className="truncate">
                                        Matrícula:{' '}
                                        <span className="font-mono text-[var(--text)]">
                                          {imItem.imovel.matricula || '—'}
                                        </span>
                                        {' · '}Processo:{' '}
                                        <span className="font-mono text-[var(--text)]">
                                          {imItem.imovel.codigoProcesso || '—'}
                                        </span>
                                      </p>
                                      {imItem.imovel.centroCusto && (
                                        <p className="mt-0.5 truncate">
                                          Centro de custo:{' '}
                                          <span className="text-[var(--text)]">
                                            {imItem.imovel.centroCusto}
                                          </span>
                                        </p>
                                      )}
                                    </div>
                                  )}
                                </div>
                              );
                            })}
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
    });
  };

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden md:flex-row">
      {/* Menu 2 Lateral (Estados, Cidades e Imóveis) — mesmo padrão da aba Pagamento */}
      {panelCollapsed ? (
        <aside
          aria-label="Estados e cidades recolhido"
          className="portal-menu-2 z-[5] hidden w-14 shrink-0 flex-col items-center border-r transition-[width] duration-200 ease-out md:flex md:h-full"
        >
          <div className="flex w-full items-center justify-center border-b border-[var(--border-primary)] px-2 py-3">
            <button
              type="button"
              onClick={() => setPanelCollapsed(false)}
              aria-label="Expandir painel de estados e cidades"
              title="Expandir painel de estados e cidades"
              className="inline-flex items-center justify-center rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--blue)]"
            >
              <PanelLeftOpen className="h-4 w-4" strokeWidth={1.8} />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPanelCollapsed(false)}
            aria-label="Abrir lista de estados, cidades e imóveis"
            title="Abrir lista de estados, cidades e imóveis"
            className="flex w-full flex-1 flex-col items-center gap-3 pt-4 text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <MapPin className="h-4 w-4 shrink-0 text-[var(--blue)]" strokeWidth={1.8} />
            <span className="[writing-mode:vertical-rl] rotate-180 text-[11px] font-bold tracking-[0.08em] uppercase">
              Estados e Cidades
            </span>
          </button>
        </aside>
      ) : (
        <aside
          aria-label="Estados, Cidades e Imóveis"
          className="portal-menu-2 z-[5] hidden w-60 shrink-0 flex-col border-r transition-[width] duration-200 ease-out md:flex md:h-full lg:w-68 xl:w-76"
        >
          <div className="flex items-center justify-between gap-2 border-b border-[var(--border-primary)] px-3 py-3">
            <div className="flex min-w-0 items-center gap-2 px-1">
              <span className="truncate text-xs font-bold tracking-wider text-[var(--text-secondary)] uppercase">
                Estados e Cidades
              </span>
              <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums text-[var(--text-primary)]">
                {totalCitiesFiltered}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              {selectedUf && (
                <button
                  type="button"
                  onClick={handleResetZoomToBrazil}
                  title="Recolher seleção e voltar ao Brasil"
                  aria-label="Recolher seleção e voltar ao Brasil"
                  className="inline-flex items-center justify-center rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--blue)]"
                >
                  <X className="h-3.5 w-3.5" strokeWidth={1.8} />
                </button>
              )}
              <button
                type="button"
                onClick={() => setPanelCollapsed(true)}
                aria-label="Recolher painel de estados e cidades"
                title="Recolher painel de estados e cidades"
                className="inline-flex items-center justify-center rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] p-1.5 text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--blue)]"
              >
                <PanelLeftClose className="h-4 w-4" strokeWidth={1.8} />
              </button>
            </div>
          </div>

          <div className="border-b border-[var(--border-subtle)] px-3 py-2.5">
            <input
              type="search"
              aria-label="Filtrar estado, cidade ou imóvel"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Filtrar estado, cidade ou imóvel..."
              className="h-8 w-full rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
            />
          </div>

          <div className="portal-scroll-panel flex-1 divide-y divide-[var(--border-subtle)] overflow-y-auto">
            {renderHierarchyTree(true)}
          </div>
        </aside>
      )}

      {/* Área Principal do Mapa (com largura total ampliada) */}
      <div className="portal-scroll-panel @container min-h-0 min-w-0 flex-1 overflow-y-auto p-3 @md:p-4 @3xl:p-5">
        <div className="mx-auto flex w-full max-w-[1440px] flex-col gap-3 md:h-full">
          {/* Faixa de indicadores */}
          <section
            aria-label="Resumo nacional do mapa"
            className="grid shrink-0 grid-cols-2 gap-3 rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] px-4 py-3 @2xl:grid-cols-4 @2xl:gap-4"
          >
            <div className="min-w-0">
              <p className="text-[11px] font-medium text-[var(--muted)]">Valor Pendente</p>
              <p className="mt-0.5 font-mono text-[15px] @md:text-[16px] font-semibold leading-tight whitespace-nowrap tabular-nums text-[var(--text)]">
                {overview.consultedCount > 0 || overview.totalPendente > 0
                  ? formatBRL(overview.totalPendente)
                  : '—'}
              </p>
              <p className="mt-0.5 truncate text-[10.5px] text-[var(--muted)]">
                {overview.consultedCount > 0
                  ? `${overview.totalGuias} ${overview.totalGuias === 1 ? 'guia' : 'guias'} em ${overview.pendingCount} ${overview.pendingCount === 1 ? 'cidade' : 'cidades'}`
                  : 'Aguardando consulta nos portais'}
              </p>
            </div>

            <div className="min-w-0 border-l border-[var(--border-subtle)] pl-3">
              <p className="text-[11px] font-medium text-[var(--muted)]">
                Próprio / Locado
              </p>
              <p className="mt-0.5 font-mono text-[15px] @md:text-[16px] font-semibold leading-tight whitespace-nowrap tabular-nums text-[var(--text)]">
                {overview.proprioTotal.toLocaleString('pt-BR')}{' '}
                <span className="font-sans text-[11px] font-medium text-[var(--text-secondary)]">
                  próprios
                </span>{' '}
                · {overview.locadoTotal}{' '}
                <span className="font-sans text-[11px] font-medium text-[var(--text-secondary)]">
                  locados
                </span>
              </p>
              <p className="mt-0.5 truncate text-[10.5px] text-[var(--muted)] tabular-nums">
                {overview.totalImoveis.toLocaleString('pt-BR')} imóveis cadastrados
              </p>
            </div>

            <div className="min-w-0 border-t border-[var(--border-subtle)] pt-2.5 @2xl:border-t-0 @2xl:border-l @2xl:pt-0 @2xl:pl-3">
              <p className="text-[11px] font-medium text-[var(--muted)]">
                Desapropriados / Baixados
              </p>
              <p className="mt-0.5 font-mono text-[15px] @md:text-[16px] font-semibold leading-tight whitespace-nowrap tabular-nums text-[var(--text)]">
                {overview.desapropriadoTotal}{' '}
                <span className="font-sans text-[11px] font-medium text-[var(--text-secondary)]">
                  baixados
                </span>
              </p>
              <p className="mt-0.5 truncate text-[10.5px] text-[var(--muted)] tabular-nums">
                {overview.naoDesapropriadoTotal.toLocaleString('pt-BR')} não desapropriados
              </p>
            </div>

            <div className="min-w-0 border-t border-l border-[var(--border-subtle)] pt-2.5 pl-3 @2xl:border-t-0 @2xl:pt-0">
              <p className="text-[11px] font-medium text-[var(--muted)]">
                Pago / Em Atraso
              </p>
              <p className="mt-0.5 font-mono text-[15px] @md:text-[16px] font-semibold leading-tight whitespace-nowrap tabular-nums">
                <span className="text-[var(--emerald)]">{overview.paidCount} em dia</span>
                {overview.overdueCount > 0 ? (
                  <span className="text-[var(--danger)]">
                    {' · '}
                    {overview.overdueCount} venc.
                  </span>
                ) : null}
              </p>
              <p className="mt-0.5 truncate text-[10.5px] text-[var(--muted)]">
                {overview.activeStates} UFs · {cities.length} municípios
              </p>
            </div>
          </section>

          {/* Mapa Cartográfico estilo ArcGIS em largura total */}
          <section
            aria-label="Mapa geográfico estilo ArcGIS"
            className="flex min-h-[430px] flex-1 flex-col overflow-hidden rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] @2xl:min-h-[520px]"
          >
            {/* Barra de Filtros GIS */}
            <div className="flex flex-col gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] px-3.5 py-2.5 @3xl:flex-row @3xl:items-center @3xl:justify-between">
                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    role="group"
                    aria-label="Filtrar vínculo do imóvel"
                    className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface-card)] p-0.5"
                  >
                    {(
                      [
                        { id: 'TODOS', label: 'Todos' },
                        { id: 'PROPRIO', label: `Próprio (${overview.proprioTotal})` },
                        { id: 'LOCADO', label: `Locado (${overview.locadoTotal})` },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={vinculoFilter === opt.id}
                        onClick={() => setVinculoFilter(opt.id)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          vinculoFilter === opt.id
                            ? 'bg-[var(--accent-primary)] text-white'
                            : 'text-[var(--muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div
                    role="group"
                    aria-label="Filtrar desapropriação"
                    className="inline-flex items-center gap-0.5 rounded-lg border border-[var(--border)] bg-[var(--surface-card)] p-0.5"
                  >
                    {(
                      [
                        { id: 'TODOS', label: 'Situação: Todas' },
                        {
                          id: 'NAO_DESAPROPRIADO',
                          label: 'Não desapropriados',
                        },
                        {
                          id: 'DESAPROPRIADO',
                          label: `Desaprop. / Vendidos (${overview.desapropriadoTotal})`,
                        },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={desapropFilter === opt.id}
                        onClick={() => setDesapropFilter(opt.id)}
                        className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          desapropFilter === opt.id
                            ? 'bg-[var(--blue-bg)] text-[var(--blue)]'
                            : 'text-[var(--muted)] hover:text-[var(--text)]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

              {/* Segunda linha / lateral compacta: camada de status das guias */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div
                  role="group"
                  aria-label="Camada de status das guias"
                  className="no-scrollbar inline-flex max-w-full items-center gap-0.5 overflow-x-auto rounded-lg border border-[var(--border)] bg-[var(--surface-card)] p-0.5"
                >
                  <span className="inline-flex items-center gap-1 px-2 text-[10.5px] font-semibold text-[var(--muted)] whitespace-nowrap">
                    <Layers className="h-3 w-3" />
                    <span>Camada:</span>
                  </span>
                  {(
                    [
                      { id: 'TODAS', label: `Todas (${cities.length})` },
                      { id: 'PENDENTES', label: `Pendentes (${overview.pendingCount})` },
                      { id: 'EM_DIA', label: `Em dia (${overview.paidCount})` },
                      { id: 'PORTAIS_ATIVOS', label: 'Portais (10)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={filterMode === opt.id}
                      onClick={() => setFilterMode(opt.id)}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                        filterMode === opt.id
                          ? 'bg-[var(--blue-bg)] text-[var(--blue)]'
                          : 'text-[var(--muted)] hover:text-[var(--text)]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {selectedCity && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedCityId(null);
                      setSelectedImovelKey(null);
                      setZoomLevel(selectedUf ? 'ESTADO' : 'BRASIL');
                      setZoomMultiplier(1);
                    }}
                    className="inline-flex h-6 items-center gap-1 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-2 text-[11px] font-medium text-[var(--blue)] hover:bg-[var(--surface-hover)] whitespace-nowrap"
                  >
                    <X className="h-3 w-3" />
                    <span>Mostrar todas as cidades</span>
                  </button>
                )}
              </div>
            </div>

            {/* Palco Cartográfico ArcGIS (Oceano + Grade de Coordenadas + Brasil) */}
            <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-[color-mix(in_srgb,var(--blue-bg)_55%,var(--surface-canvas))] p-2 @md:p-3">
              {/* HUD Topo-Esquerda: Controles de Zoom ArcGIS (+ / - / Home) + Breadcrumb */}
              <div className="absolute top-2.5 left-2.5 z-10 flex items-start gap-2">
                <div
                  role="group"
                  aria-label="Controles de zoom do mapa"
                  className="flex flex-col overflow-hidden rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]/95 shadow-sm backdrop-blur-xs"
                >
                  <button
                    type="button"
                    onClick={() =>
                      setZoomMultiplier((prev) => Math.min(6, +(prev * 1.45).toFixed(2)))
                    }
                    title="Aproximar mapa"
                    aria-label="Aproximar mapa"
                    className="flex h-7 w-7 items-center justify-center border-b border-[var(--border-subtle)] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setZoomMultiplier((prev) => Math.max(1, +(prev / 1.45).toFixed(2)))
                    }
                    title="Afastar mapa"
                    aria-label="Afastar mapa"
                    className="flex h-7 w-7 items-center justify-center border-b border-[var(--border-subtle)] text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <Minus className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={handleResetZoomToBrazil}
                    title="Enquadrar Brasil inteiro"
                    aria-label="Enquadrar Brasil inteiro"
                    className="flex h-7 w-7 items-center justify-center text-[var(--blue)] transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>
                </div>

                {zoomLevel !== 'BRASIL' && (
                  <nav
                    aria-label="Navegação de zoom no mapa"
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]/95 px-2.5 py-1 text-[11.5px] shadow-sm backdrop-blur-xs"
                  >
                    <button
                      type="button"
                      onClick={handleResetZoomToBrazil}
                      className="font-medium text-[var(--blue)] hover:underline whitespace-nowrap"
                    >
                      Brasil
                    </button>
                    {selectedState && (
                      <>
                        <span className="text-[var(--muted)]">/</span>
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedCityId(null);
                            setSelectedImovelKey(null);
                            setZoomLevel('ESTADO');
                            setZoomMultiplier(1);
                          }}
                          className={`whitespace-nowrap ${
                            zoomLevel === 'ESTADO'
                              ? 'font-semibold text-[var(--text)]'
                              : 'font-medium text-[var(--blue)] hover:underline'
                          }`}
                        >
                          {selectedState.geo.uf}
                        </button>
                      </>
                    )}
                    {zoomLevel === 'CIDADE' && selectedCity && (
                      <>
                        <span className="text-[var(--muted)]">/</span>
                        <span className="max-w-[140px] truncate font-semibold text-[var(--text)]">
                          {selectedCity.city.nome}
                        </span>
                      </>
                    )}
                  </nav>
                )}
              </div>

              {/* HUD Base-Esquerda: Bússola Norte + Barra de Escala ArcGIS + Coordenadas */}
              <div className="pointer-events-none absolute bottom-2.5 left-2.5 z-10 flex flex-col gap-1 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]/92 px-2.5 py-1.5 text-[10px] shadow-xs backdrop-blur-xs">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-0.5 font-bold text-[var(--text)]">
                    <Compass className="h-3 w-3 text-[var(--blue)]" />
                    <span>N</span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <div
                      className="h-1.5 border-x border-b border-[var(--text-primary)]"
                      style={{
                        width: `${Math.max(28, Math.min(86, (scaleBar.barSvgUnits / animBox.size) * 340))}px`,
                      }}
                    />
                    <span className="font-mono font-semibold text-[var(--text)] tabular-nums">
                      {scaleBar.labelKm}
                    </span>
                  </div>
                </div>
                <div className="font-mono text-[9.5px] text-[var(--muted)] tabular-nums">
                  {hoveredState && !hoveredCity
                    ? `${hoveredState.geo.nome} (${hoveredState.geo.uf}) · ${hoveredState.totalCities} cid.`
                    : activeCoordReadout}
                </div>
              </div>

              {/* HUD Base-Direita: Legenda Cartográfica Compacta (Bolinhas Proporcionais + Cores) */}
              <div className="pointer-events-none absolute right-2.5 bottom-2.5 z-10 hidden max-w-[190px] rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]/92 p-2.5 text-[10px] shadow-xs backdrop-blur-xs sm:block">
                <p className="mb-1.5 font-bold tracking-wider text-[var(--text-secondary)] uppercase">
                  Legenda GIS
                </p>
                <div className="space-y-1 text-[var(--text-secondary)]">
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#dc2626]" />
                    <span>Atrasado</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#eab308]" />
                    <span>A vencer</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#16a34a]" />
                    <span>Pago</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-[#64748b]" />
                    <span>Sem conexão</span>
                  </div>
                </div>
                <div className="mt-2 border-t border-[var(--border-subtle)] pt-1.5">
                  <p className="mb-1 text-[9.5px] font-semibold text-[var(--muted)]">
                    Tamanho = Imóveis / Valor
                  </p>
                  <div className="flex items-end gap-2 text-[9px] font-mono text-[var(--muted)]">
                    <span className="inline-flex flex-col items-center">
                      <span className="h-2 w-2 rounded-full border border-[var(--text-muted)] bg-[var(--text-muted)]/25" />
                      <span>1</span>
                    </span>
                    <span className="inline-flex flex-col items-center">
                      <span className="h-3.5 w-3.5 rounded-full border border-[var(--text-muted)] bg-[var(--text-muted)]/25" />
                      <span>15</span>
                    </span>
                    <span className="inline-flex flex-col items-center">
                      <span className="h-5 w-5 rounded-full border border-[var(--text-muted)] bg-[var(--text-muted)]/25" />
                      <span>50+</span>
                    </span>
                  </div>
                </div>
              </div>

              {/* SVG Mapa do Brasil */}
              <div className="relative aspect-square h-full max-h-[440px] w-full max-w-[780px] select-none @md:max-h-[560px] @3xl:max-h-full">
                <svg
                  viewBox={activeViewBox}
                  role="img"
                  aria-label="Mapa do Brasil estilo ArcGIS com estados e gráfico de bolinhas por cidade"
                  className="h-full w-full"
                >
                  <defs>
                    <filter
                      id="br-land-shadow"
                      x="-6%"
                      y="-6%"
                      width="112%"
                      height="112%"
                    >
                      <feDropShadow
                        dx="0"
                        dy="3"
                        stdDeviation="4"
                        floodColor="#0f172a"
                        floodOpacity="0.14"
                      />
                    </filter>
                  </defs>

                  {/* Grade Geográfica (Gratícula Lat/Lon ArcGIS) */}
                  <g className="pointer-events-none">
                    {GRATICULE_LONS.map((lon) => {
                      const gx = projectLon(lon);
                      return (
                        <g key={`lon-${lon}`}>
                          <line
                            x1={gx}
                            y1={0}
                            x2={gx}
                            y2={800}
                            stroke="var(--text-muted)"
                            strokeOpacity={0.2}
                            strokeWidth={0.75}
                            strokeDasharray="3 3"
                            vectorEffect="non-scaling-stroke"
                          />
                          {zoomLevel === 'BRASIL' && (
                            <text
                              x={gx + 3}
                              y={14}
                              fontSize={8.5 * zoomScale}
                              fill="var(--text-muted)"
                              fillOpacity={0.55}
                            >
                              {Math.abs(lon)}°W
                            </text>
                          )}
                        </g>
                      );
                    })}
                    {GRATICULE_LATS.map((lat) => {
                      const gy = projectLat(lat);
                      return (
                        <g key={`lat-${lat}`}>
                          <line
                            x1={0}
                            y1={gy}
                            x2={800}
                            y2={gy}
                            stroke="var(--text-muted)"
                            strokeOpacity={0.2}
                            strokeWidth={0.75}
                            strokeDasharray="3 3"
                            vectorEffect="non-scaling-stroke"
                          />
                          {zoomLevel === 'BRASIL' && (
                            <text
                              x={6}
                              y={gy - 3}
                              fontSize={8.5 * zoomScale}
                              fill="var(--text-muted)"
                              fillOpacity={0.55}
                            >
                              {lat === 0 ? '0°' : `${Math.abs(lat)}°S`}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>

                  {/* Contornos dos 27 Estados com sombra de elevação */}
                  <g filter="url(#br-land-shadow)">
                    {stateStatsList.map((state) => {
                      const isSelected = selectedUf === state.geo.uf;
                      const isHovered = hoveredUf === state.geo.uf;
                      const hasCities = state.totalCities > 0;
                      return (
                        <path
                          key={state.geo.uf}
                          d={state.geo.d}
                          fill={getStateFill(state)}
                          stroke={
                            isSelected
                              ? 'var(--accent-primary)'
                              : isHovered
                                ? 'var(--blue)'
                                : hasCities
                                  ? 'var(--border-primary)'
                                  : 'var(--text-muted)'
                          }
                          strokeOpacity={
                            isSelected
                              ? 1
                              : isHovered
                                ? 0.9
                                : hasCities
                                  ? 0.95
                                  : 0.4
                          }
                          strokeWidth={
                            isSelected
                              ? 2.2
                              : isHovered
                                ? 1.7
                                : hasCities
                                  ? 1.3
                                  : 0.9
                          }
                          vectorEffect="non-scaling-stroke"
                          strokeLinejoin="round"
                          onMouseEnter={() => setHoveredUf(state.geo.uf)}
                          onMouseLeave={() =>
                            setHoveredUf((prev) =>
                              prev === state.geo.uf ? null : prev,
                            )
                          }
                          onClick={() => handleSelectState(state.geo.uf)}
                          className="cursor-pointer transition-colors duration-150"
                        />
                      );
                    })}
                  </g>

                  {/* Siglas dos Estados (UFs) */}
                  <g className="pointer-events-none">
                    {stateStatsList.map((state) => {
                      const isSelected = selectedUf === state.geo.uf;
                      const hasCities = state.totalCities > 0;
                      if (zoomLevel === 'CIDADE' && !isSelected) return null;
                      const fontSize = (hasCities ? 10 : 8.5) * zoomScale;
                      return (
                        <g key={`lbl-${state.geo.uf}`}>
                          {state.geo.hasExternalLabel && zoomLevel === 'BRASIL' && (
                            <line
                              x1={state.geo.anchorX}
                              y1={state.geo.anchorY}
                              x2={state.geo.labelX}
                              y2={state.geo.labelY}
                              stroke="var(--text-muted)"
                              strokeOpacity={0.45}
                              strokeWidth={0.8}
                              vectorEffect="non-scaling-stroke"
                            />
                          )}
                          <text
                            x={
                              zoomLevel === 'BRASIL'
                                ? state.geo.labelX
                                : state.geo.anchorX
                            }
                            y={
                              zoomLevel === 'BRASIL'
                                ? state.geo.labelY
                                : state.geo.anchorY
                            }
                            textAnchor="middle"
                            dominantBaseline="central"
                            fontSize={fontSize}
                            fontWeight={isSelected ? 700 : hasCities ? 600 : 500}
                            fill={
                              isSelected
                                ? 'var(--accent-primary)'
                                : hasCities
                                  ? 'var(--text-secondary)'
                                  : 'var(--text-muted)'
                            }
                            fillOpacity={isSelected ? 0.92 : hasCities ? 0.65 : 0.32}
                            stroke="var(--surface-card)"
                            strokeWidth={2.2 * zoomScale}
                            paintOrder="stroke"
                          >
                            {state.geo.uf}
                          </text>
                        </g>
                      );
                    })}
                  </g>

                  {/* Gráfico de Bolinhas Proporcionais das Cidades (se cidade selecionada, somente ela aparece) */}
                  <g>
                    {visibleCityDots.map((item) => {
                      if (!item.point) return null;
                      const isSelected = selectedCityId === item.city.id;
                      const isHovered = hoveredCityId === item.city.id;
                      const color = getStatusDotColor(item.status);
                      const baseR = computeBubbleRadius(item, isSelected, isHovered);
                      const r = baseR * zoomScale;

                      const viewInfo = filteredCityViewMap.get(item.city.id);
                      const filteredCount =
                        vinculoFilter !== 'TODOS' || desapropFilter !== 'TODOS'
                          ? (viewInfo?.filteredImoveis.length ?? item.imoveisCount)
                          : item.imoveisCount;
                      const badgeNumber =
                        item.qtdGuias > 0
                          ? item.qtdGuias
                          : filteredCount > 0
                            ? filteredCount
                            : null;

                      const showInnerNumber =
                        badgeNumber !== null &&
                        (isSelected || baseR >= 8.2);
                      const showCityLabel =
                        isSelected ||
                        isHovered ||
                        (zoomLevel === 'ESTADO' &&
                          selectedUf === item.city.uf &&
                          (isPendingStatus(item.status) || item.city.hasData));

                      return (
                        <g
                          key={item.city.id}
                          onMouseEnter={() => setHoveredCityId(item.city.id)}
                          onMouseLeave={() =>
                            setHoveredCityId((prev) =>
                              prev === item.city.id ? null : prev,
                            )
                          }
                          onClick={(e) => {
                            e.stopPropagation();
                            handleSelectCity(item, true);
                          }}
                          className="cursor-pointer"
                        >
                          {/* Área de clique ampliada */}
                          <circle
                            cx={item.point.x}
                            cy={item.point.y}
                            r={Math.max(11, baseR + 4) * zoomScale}
                            fill="transparent"
                          />

                          {/* Anel de alvo GIS quando selecionado ou em foco */}
                          {(isSelected ||
                            isHovered ||
                            item.status === 'PENDENTE_ATRASO') && (
                            <circle
                              cx={item.point.x}
                              cy={item.point.y}
                              r={r + (isSelected ? 7 : 4.5) * zoomScale}
                              fill={color}
                              fillOpacity={isSelected ? 0.16 : 0.14}
                              stroke={color}
                              strokeOpacity={isSelected ? 0.55 : 0.3}
                              strokeWidth={1.1 * zoomScale}
                            />
                          )}

                          {/* Bolinha proporcional principal */}
                          <circle
                            cx={item.point.x}
                            cy={item.point.y}
                            r={r}
                            fill={color}
                            fillOpacity={isSelected || isHovered ? 0.96 : 0.84}
                            stroke="var(--surface-card)"
                            strokeWidth={(isSelected ? 2.4 : 1.4) * zoomScale}
                          />

                          {/* Número interno em bolinhas maiores / selecionadas */}
                          {showInnerNumber && (
                            <text
                              x={item.point.x}
                              y={item.point.y}
                              textAnchor="middle"
                              dominantBaseline="central"
                              fontSize={Math.min(9.5, baseR * 0.72) * zoomScale}
                              fontWeight={700}
                              fill={
                                item.status === 'PENDENTE_EM_DIA'
                                  ? '#0f172a'
                                  : '#ffffff'
                              }
                              className="pointer-events-none font-mono tabular-nums"
                            >
                              {badgeNumber}
                            </text>
                          )}

                          {showCityLabel && (
                            <text
                              x={item.point.x}
                              y={item.point.y - r - 5 * zoomScale}
                              textAnchor="middle"
                              fontSize={(isSelected ? 11 : 8.5) * zoomScale}
                              fontWeight={isSelected ? 700 : 600}
                              fill="var(--text-primary)"
                              stroke="var(--surface-card)"
                              strokeWidth={2.6 * zoomScale}
                              paintOrder="stroke"
                              className="pointer-events-none"
                            >
                              {item.city.nome}
                            </text>
                          )}
                        </g>
                      );
                    })}
                  </g>
                </svg>

                {/* Tooltip flutuante ao passar o mouse em uma bolinha */}
                {hoveredCity && hoveredCity.point && hoveredTooltipPos && (
                  <div
                    role="status"
                    className="pointer-events-none absolute z-20 w-56 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]/95 p-2.5 shadow-lg backdrop-blur-xs"
                    style={{
                      left: hoveredTooltipPos.left,
                      top: hoveredTooltipPos.top,
                      transform: hoveredTooltipPos.transform,
                    }}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate text-[12px] font-bold text-[var(--text-primary)]">
                        {hoveredCity.city.nome}/{hoveredCity.city.uf}
                      </p>
                      <span
                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                        style={{
                          backgroundColor: getStatusDotColor(hoveredCity.status),
                        }}
                      />
                    </div>
                    <p className="mt-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                      {getStatusLabel(hoveredCity.status)}
                    </p>
                    <div className="mt-1.5 grid grid-cols-3 gap-1.5 border-t border-[var(--border-subtle)] pt-1.5 text-[11px]">
                      <div>
                        <span className="block text-[9.5px] text-[var(--muted)]">
                          Imóveis
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-[var(--text)]">
                          {hoveredCity.imoveisCount}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9.5px] text-[var(--muted)]">
                          Guias
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-[var(--text)]">
                          {hoveredCity.consultado ? hoveredCity.qtdGuias : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[9.5px] text-[var(--muted)]">
                          Valor
                        </span>
                        <span className="font-mono font-semibold tabular-nums text-[var(--text)]">
                          {hoveredCity.valorPendente > 0
                            ? formatBRL(hoveredCity.valorPendente)
                            : hoveredCity.consultado
                              ? 'R$ 0,00'
                              : '—'}
                        </span>
                      </div>
                    </div>
                    {hoveredCity.imoveisCount > 0 && (
                      <p className="mt-1.5 border-t border-[var(--border-subtle)] pt-1 text-[10px] text-[var(--muted)] tabular-nums">
                        Próp: {hoveredCity.proprioCount} · Loc: {hoveredCity.locadoCount} ·{' '}
                        {hoveredCity.desapropriadoCount > 0
                          ? `Baix/Desaprop: ${hoveredCity.desapropriadoCount}`
                          : 'Não desapropriados'}
                      </p>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Legenda compacta apenas para mobile (< sm), pois sm+ usa HUD no próprio mapa */}
            <div className="flex flex-wrap items-center gap-x-3.5 gap-y-1 border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 py-2 text-[10.5px] text-[var(--text-secondary)] sm:hidden">
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#dc2626]" />
                <span>Atrasado</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#eab308]" />
                <span>A vencer</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#16a34a]" />
                <span>Pago</span>
              </span>
              <span className="inline-flex items-center gap-1">
                <span className="h-2.5 w-2.5 rounded-full bg-[#64748b]" />
                <span>Sem conexão</span>
              </span>
            </div>
          </section>

          {/* Versão mobile (< md) recolhível de Estados, Cidades e Imóveis */}
          <section className="overflow-hidden rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] md:hidden">
            <button
              type="button"
              aria-expanded={mobileListOpen}
              onClick={() => setMobileListOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left"
            >
              <div className="flex items-center gap-2">
                <MapPin className="h-4 w-4 text-[var(--blue)]" />
                <span className="text-[12.5px] font-semibold text-[var(--text)]">
                  Estados, Cidades e Imóveis
                </span>
                <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-1.5 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-[var(--text-primary)]">
                  {totalCitiesFiltered}
                </span>
              </div>
              {mobileListOpen ? (
                <ChevronDown className="h-4 w-4 text-[var(--muted)]" />
              ) : (
                <ChevronRight className="h-4 w-4 text-[var(--muted)]" />
              )}
            </button>

            {mobileListOpen && (
              <div className="border-t border-[var(--border-subtle)]">
                <div className="border-b border-[var(--border-subtle)] px-3 py-2">
                  <input
                    type="search"
                    aria-label="Filtrar estado, cidade ou imóvel no celular"
                    value={localSearch}
                    onChange={(e) => setLocalSearch(e.target.value)}
                    placeholder="Filtrar estado, cidade ou imóvel..."
                    className="h-8 w-full rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] px-2.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                </div>
                <div className="max-h-[420px] divide-y divide-[var(--border-subtle)] overflow-y-auto">
                  {renderHierarchyTree(false)}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
