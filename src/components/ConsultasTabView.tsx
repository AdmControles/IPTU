import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  ListChecks,
  Loader2,
  RefreshCw,
  Search,
  ServerOff,
  ShieldAlert,
} from 'lucide-react';
import {
  FILA_RAPIDA_STORAGE_KEY,
  FilaRapidaModal,
  type FilaRapidaStatus,
} from './FilaRapidaModal.tsx';
import type { CityEntry } from '../data/cities.ts';
import {
  buildFailureCatalog,
  type CityConsultaInfo,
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

type StatusBucketKey =
  | 'TODAS'
  | 'FUNCIONANDO'
  | 'FORA_DO_AR'
  | 'CAPTCHA'
  | 'LOGIN'
  | 'WAF'
  | 'SEM_MODULO'
  | 'SEM_CADASTRO'
  | 'OUTROS';

interface DiagnosticRecordView {
  cityId: string;
  finishedAt: string;
  durationMs: number;
  attempts: number;
  httpStatus: number | null;
  challengeType: string;
  domStatus: 'OK' | 'DOM_ALTERADO' | 'NAO_APLICAVEL';
  outcome: string;
  requiresHumanIntervention: boolean;
  summary: string;
  portalUrl?: string | null;
}

interface ProviderStatusItemView {
  id: string;
  nome: string;
  configurado: boolean;
  cityIds: string[];
  faltandoEnvVars: string[];
}

interface BucketMeta {
  key: Exclude<StatusBucketKey, 'TODAS'>;
  shortLabel: string;
  groupTitle: string;
  accent: 'emerald' | 'danger' | 'orange' | 'blue' | 'muted';
  order: number;
}

const BUCKET_META: Record<Exclude<StatusBucketKey, 'TODAS'>, BucketMeta> = {
  FUNCIONANDO: {
    key: 'FUNCIONANDO',
    shortLabel: 'Funcionando',
    groupTitle: 'Funcionando (com acesso)',
    accent: 'emerald',
    order: 0,
  },
  FORA_DO_AR: {
    key: 'FORA_DO_AR',
    shortLabel: 'Fora do ar',
    groupTitle: 'Site fora do ar / instável',
    accent: 'danger',
    order: 1,
  },
  CAPTCHA: {
    key: 'CAPTCHA',
    shortLabel: 'CAPTCHA',
    groupTitle: 'Não passam do CAPTCHA',
    accent: 'orange',
    order: 2,
  },
  LOGIN: {
    key: 'LOGIN',
    shortLabel: 'Exige login',
    groupTitle: 'Exige login / Gov.br',
    accent: 'blue',
    order: 3,
  },
  WAF: {
    key: 'WAF',
    shortLabel: 'Bloqueio WAF',
    groupTitle: 'Bloqueado por firewall (HTTP 403)',
    accent: 'muted',
    order: 4,
  },
  SEM_MODULO: {
    key: 'SEM_MODULO',
    shortLabel: 'Sem módulo',
    groupTitle: 'Sem módulo online ativo',
    accent: 'muted',
    order: 5,
  },
  SEM_CADASTRO: {
    key: 'SEM_CADASTRO',
    shortLabel: 'Sem cadastro',
    groupTitle: 'Falta Nº Cadastro na planilha',
    accent: 'orange',
    order: 6,
  },
  OUTROS: {
    key: 'OUTROS',
    shortLabel: 'Outros',
    groupTitle: 'Outros / verificar',
    accent: 'muted',
    order: 7,
  },
};

function getSafeExternalHref(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function classifyBucket(
  item: CityConsultaInfo,
  rec?: DiagnosticRecordView,
): Exclude<StatusBucketKey, 'TODAS'> {
  if (
    rec &&
    (rec.outcome === 'TIMEOUT_OU_REDE' ||
      rec.outcome === 'INDISPONIVEL_MANUTENCAO' ||
      (rec.httpStatus !== null && rec.httpStatus >= 500))
  ) {
    return 'FORA_DO_AR';
  }

  switch (item.motivoCategoria) {
    case 'Timeout / portal indisponível via servidor':
    case 'Erro de conexão / verificação no portal':
      return 'FORA_DO_AR';
    case 'Bloqueio por CAPTCHA / reCAPTCHA':
      return 'CAPTCHA';
    case 'Exige login / Gov.br ou sessão autenticada':
      return 'LOGIN';
    case 'Bloqueio de WAF / HTTP 403':
      return 'WAF';
    case 'Portal sem módulo de guias online ativo':
      return 'SEM_MODULO';
    case 'Sem Nº Cadastro Prefeitura (Inscrição)':
    case 'Sem CNPJ/CPF ou Inscrição cadastrada':
    case 'Cadastro não localizado no portal':
      return 'SEM_CADASTRO';
    default:
      return 'OUTROS';
  }
}

function getInlineStatusBadge(
  bucket: Exclude<StatusBucketKey, 'TODAS'>,
  rec?: DiagnosticRecordView,
): { label: string; className: string } | null {
  if (rec) {
    if (rec.outcome === 'TIMEOUT_OU_REDE') {
      return {
        label: 'Fora do ar',
        className: 'border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)]',
      };
    }
    if (rec.outcome === 'INDISPONIVEL_MANUTENCAO') {
      return {
        label: 'Manutenção / fora do ar',
        className: 'border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)]',
      };
    }
    if (rec.outcome === 'BLOQUEADO_WAF' || rec.httpStatus === 403) {
      return {
        label: 'HTTP 403 (WAF)',
        className: 'border-[var(--border-primary)] bg-[var(--surface-raised)] text-[var(--text-secondary)]',
      };
    }
    if (rec.httpStatus !== null) {
      const cls =
        rec.httpStatus >= 500
          ? 'border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)]'
          : rec.httpStatus >= 200 && rec.httpStatus < 400
            ? 'border-[var(--emerald)]/35 bg-[var(--emerald)]/10 text-[var(--emerald)]'
            : 'border-[var(--orange)]/35 bg-[var(--orange)]/10 text-[var(--orange)]';
      return {
        label: `HTTP ${rec.httpStatus} · ${rec.durationMs}ms`,
        className: cls,
      };
    }
  }

  if (bucket === 'FORA_DO_AR') {
    return {
      label: 'Fora do ar',
      className: 'border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)]',
    };
  }
  return null;
}

function accentCountClass(accent: BucketMeta['accent']): string {
  if (accent === 'emerald') return 'text-[var(--emerald)]';
  if (accent === 'danger') return 'text-[var(--danger)]';
  if (accent === 'orange') return 'text-[var(--orange)]';
  if (accent === 'blue') return 'text-[var(--blue)]';
  return 'text-[var(--text)]';
}

function accentDotClass(accent: BucketMeta['accent']): string {
  if (accent === 'emerald') return 'bg-[var(--emerald)]';
  if (accent === 'danger') return 'bg-[var(--danger)]';
  if (accent === 'orange') return 'bg-[var(--orange)]';
  if (accent === 'blue') return 'bg-[var(--blue)]';
  return 'bg-[var(--muted)]';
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
  const [bucketFilter, setBucketFilter] = useState<StatusBucketKey>('TODAS');
  const [filterText, setFilterText] = useState('');
  const [expandedGroups, setExpandedGroups] = useState<Record<string, boolean>>({});
  const [expandedCities, setExpandedCities] = useState<Record<string, boolean>>({});
  const [diagRecords, setDiagRecords] = useState<Record<string, DiagnosticRecordView>>({});
  const [diagLoadingCity, setDiagLoadingCity] = useState<Record<string, boolean>>({});
  const [diagErrorCity, setDiagErrorCity] = useState<Record<string, string>>({});
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [toolsOpen, setToolsOpen] = useState(false);
  const [providersList, setProvidersList] = useState<ProviderStatusItemView[]>([]);
  const [collectorLoading, setCollectorLoading] = useState(false);
  const [failoverLoading, setFailoverLoading] = useState(false);
  const [routeActionMsg, setRouteActionMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [filaOpen, setFilaOpen] = useState(false);
  const [filaCityId, setFilaCityId] = useState<string | null>(null);
  const [filaProgress, setFilaProgress] = useState<Record<string, FilaRapidaStatus>>(() => {
    try {
      const raw = localStorage.getItem(FILA_RAPIDA_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
        ? (parsed as Record<string, FilaRapidaStatus>)
        : {};
    } catch {
      return {};
    }
  });

  function updateFilaProgress(cityId: string, status: FilaRapidaStatus | null) {
    setFilaProgress((prev) => {
      const next = { ...prev };
      if (status) {
        next[cityId] = status;
      } else {
        delete next[cityId];
      }
      try {
        localStorage.setItem(FILA_RAPIDA_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Ignora erro de cota do localStorage
      }
      return next;
    });
  }

  function resetFilaProgress() {
    setFilaProgress({});
    try {
      localStorage.removeItem(FILA_RAPIDA_STORAGE_KEY);
    } catch {
      // Ignora erro do localStorage
    }
  }

  useEffect(() => {
    let active = true;
    fetch('/api/automacao/catalogo')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          payload: {
            cidades?: Array<{
              spec: { cityId: string };
              ultimaExecucao: DiagnosticRecordView | null;
            }>;
          } | null,
        ) => {
          if (!active || !payload?.cidades) return;
          const nextRecs: Record<string, DiagnosticRecordView> = {};
          for (const item of payload.cidades) {
            if (item.ultimaExecucao) nextRecs[item.spec.cityId] = item.ultimaExecucao;
          }
          setDiagRecords(nextRecs);
        },
      )
      .catch(() => {});

    fetch('/api/automacao/provedores')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { provedores?: ProviderStatusItemView[] } | null) => {
        if (!active || !payload?.provedores) return;
        setProvidersList(payload.provedores);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1600);
    } catch {
      // Clipboard indisponível no contexto
    }
  }

  async function handleVerifyPortal(cityId: string) {
    setDiagLoadingCity((prev) => ({ ...prev, [cityId]: true }));
    setDiagErrorCity((prev) => {
      const next = { ...prev };
      delete next[cityId];
      return next;
    });
    try {
      const res = await fetch('/api/automacao/diagnosticar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cityId }),
      });
      const payload = (await res.json()) as {
        record?: DiagnosticRecordView;
        error?: string;
      };
      if (!res.ok || !payload.record) {
        throw new Error(payload.error || 'Falha ao testar.');
      }
      setDiagRecords((prev) => ({ ...prev, [cityId]: payload.record! }));
    } catch (err) {
      setDiagErrorCity((prev) => ({
        ...prev,
        [cityId]: err instanceof Error ? err.message : 'Site fora do ar ou erro de conexão.',
      }));
    } finally {
      setDiagLoadingCity((prev) => ({ ...prev, [cityId]: false }));
    }
  }

  async function handleDownloadBrazilQueue() {
    setCollectorLoading(true);
    setRouteActionMsg(null);
    try {
      const res = await fetch('/api/automacao/coletor/fila');
      if (!res.ok) throw new Error('Falha ao gerar fila.');
      const payload = (await res.json()) as { totalCidades?: number };
      const blob = new Blob([JSON.stringify(payload, null, 2)], {
        type: 'application/json;charset=utf-8',
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = 'fila-coletor-br.json';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
      setRouteActionMsg({
        ok: true,
        text: `Fila baixada (${payload.totalCidades ?? 0} cidades).`,
      });
    } catch (err) {
      setRouteActionMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao baixar fila.',
      });
    } finally {
      setCollectorLoading(false);
    }
  }

  async function handleRunFailoverBatch() {
    setFailoverLoading(true);
    setRouteActionMsg(null);
    try {
      const res = await fetch('/api/automacao/verificar-failover', { method: 'POST' });
      const payload = (await res.json()) as {
        verificados?: number;
        error?: string;
        resultados?: Array<{
          cityId: string;
          ok: boolean;
          result?: { record?: DiagnosticRecordView };
        }>;
      };
      if (!res.ok) throw new Error(payload.error || 'Falha ao reverificar.');
      if (Array.isArray(payload.resultados)) {
        setDiagRecords((prev) => {
          const next = { ...prev };
          for (const item of payload.resultados!) {
            if (item.ok && item.result?.record) {
              next[item.cityId] = item.result.record;
            }
          }
          return next;
        });
      }
      setRouteActionMsg({
        ok: true,
        text: `${payload.verificados ?? 0} rotas reverificadas.`,
      });
    } catch (err) {
      setRouteActionMsg({
        ok: false,
        text: err instanceof Error ? err.message : 'Erro ao reverificar.',
      });
    } finally {
      setFailoverLoading(false);
    }
  }

  const { cityConsultas } = useMemo(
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

  const workingCities = useMemo(
    () => cityConsultas.filter((item) => item.acessoStatus === 'COM_ACESSO'),
    [cityConsultas],
  );

  const failedCities = useMemo(
    () => cityConsultas.filter((item) => item.acessoStatus === 'SEM_ACESSO'),
    [cityConsultas],
  );

  const partialValueCities = useMemo(
    () => failedCities.filter((c) => c.hasValorParcial && c.valorTotal > 0),
    [failedCities],
  );

  const bucketed = useMemo(
    () => [
      ...workingCities.map((item) => ({
        item,
        bucket: 'FUNCIONANDO' as Exclude<StatusBucketKey, 'TODAS'>,
        record: undefined as DiagnosticRecordView | undefined,
      })),
      ...failedCities.map((item) => ({
        item,
        bucket: classifyBucket(item, diagRecords[item.city.id]),
        record: diagRecords[item.city.id],
      })),
    ],
    [workingCities, failedCities, diagRecords],
  );

  const bucketCounts = useMemo(() => {
    const counts: Record<Exclude<StatusBucketKey, 'TODAS'>, number> = {
      FUNCIONANDO: 0,
      FORA_DO_AR: 0,
      CAPTCHA: 0,
      LOGIN: 0,
      WAF: 0,
      SEM_MODULO: 0,
      SEM_CADASTRO: 0,
      OUTROS: 0,
    };
    for (const entry of bucketed) {
      counts[entry.bucket] += 1;
    }
    return counts;
  }, [bucketed]);

  const normalizedFilter = (filterText || globalSearch).trim().toLowerCase();

  const visibleGroups = useMemo(() => {
    const map = new Map<
      Exclude<StatusBucketKey, 'TODAS'>,
      {
        meta: BucketMeta;
        entries: typeof bucketed;
        imoveisCount: number;
        cnpjsCount: number;
      }
    >();

    for (const entry of bucketed) {
      if (bucketFilter === 'TODAS' && entry.bucket === 'FUNCIONANDO' && !normalizedFilter) {
        continue;
      }
      if (bucketFilter !== 'TODAS' && entry.bucket !== bucketFilter) continue;

      if (normalizedFilter) {
        const { item } = entry;
        const titularesText = item.titularesLista
          .map((t) => `${t.documento} ${t.titular}`)
          .join(' ');
        const imoveisText = item.imoveis
          .slice(0, 40)
          .map((im) => `${im.cadastroPrefeitura} ${im.nomeImovel}`)
          .join(' ');
        const haystack = [
          item.city.nome,
          item.city.uf,
          `${item.city.nome}/${item.city.uf}`,
          item.portalUrl ?? '',
          item.portalReferencia,
          BUCKET_META[entry.bucket].groupTitle,
          titularesText,
          imoveisText,
        ]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(normalizedFilter)) continue;
      }

      const cur = map.get(entry.bucket) ?? {
        meta: BUCKET_META[entry.bucket],
        entries: [],
        imoveisCount: 0,
        cnpjsCount: 0,
      };
      cur.entries.push(entry);
      cur.imoveisCount += entry.item.imoveis.length;
      cur.cnpjsCount += entry.item.titularesLista.length;
      map.set(entry.bucket, cur);
    }

    return Array.from(map.values())
      .map((g) => ({
        ...g,
        entries: g.entries.sort((a, b) =>
          a.item.city.nome.localeCompare(b.item.city.nome, 'pt-BR'),
        ),
      }))
      .sort((a, b) => a.meta.order - b.meta.order);
  }, [bucketed, bucketFilter, normalizedFilter]);

  const autoExpandGroups = bucketFilter !== 'TODAS' || Boolean(normalizedFilter);

  function toggleGroup(key: string) {
    setExpandedGroups((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  function toggleCity(cityId: string) {
    setExpandedCities((prev) => ({ ...prev, [cityId]: !prev[cityId] }));
  }

  const counterCards: Array<{
    key: StatusBucketKey;
    label: string;
    count: number;
    accent: BucketMeta['accent'];
  }> = [
    { key: 'FUNCIONANDO', label: 'Funcionando', count: bucketCounts.FUNCIONANDO, accent: 'emerald' },
    { key: 'FORA_DO_AR', label: 'Fora do ar', count: bucketCounts.FORA_DO_AR, accent: 'danger' },
    { key: 'CAPTCHA', label: 'CAPTCHA', count: bucketCounts.CAPTCHA, accent: 'orange' },
    { key: 'LOGIN', label: 'Exige login', count: bucketCounts.LOGIN, accent: 'blue' },
    { key: 'WAF', label: 'WAF / 403', count: bucketCounts.WAF, accent: 'muted' },
    { key: 'SEM_MODULO', label: 'Sem módulo', count: bucketCounts.SEM_MODULO, accent: 'muted' },
    { key: 'SEM_CADASTRO', label: 'Sem cadastro', count: bucketCounts.SEM_CADASTRO, accent: 'orange' },
  ];
  if (bucketCounts.OUTROS > 0) {
    counterCards.push({
      key: 'OUTROS',
      label: 'Outros',
      count: bucketCounts.OUTROS,
      accent: 'muted',
    });
  }

  const configuredProviders = providersList.filter((p) => p.configurado).length;

  return (
    <div className="@container h-full overflow-y-auto bg-[var(--page)] p-3.5 @md:p-6 @3xl:p-7">
      <div className="mx-auto max-w-[980px] space-y-4">
        {/* Cabeçalho direto */}
        <header className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
          <div className="flex flex-wrap items-baseline gap-2.5">
            <h1 className="text-[20px] font-semibold tracking-tight text-[var(--text)]">
              Consultas
            </h1>
            <span className="font-mono text-[12.5px] tabular-nums text-[var(--emerald)] font-medium">
              {workingCities.length} funcionando
            </span>
            <span className="text-[var(--muted)]">·</span>
            <span className="font-mono text-[12.5px] tabular-nums text-[var(--muted)]">
              {failedCities.length} sem acesso
            </span>
            <span className="text-[var(--muted)]">·</span>
            <span className="font-mono text-[12.5px] tabular-nums text-[var(--muted)]">
              {cityConsultas.length} total
            </span>
          </div>

          <div className="flex w-full items-center gap-2 @xl:w-auto">
            <div className="relative min-w-0 flex-1 @xl:w-[290px]">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 text-[var(--muted)]" />
              <input
                type="search"
                aria-label="Buscar cidade, CNPJ ou link"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
                placeholder="Buscar cidade, CNPJ ou link..."
                className="h-9 w-full rounded-lg border border-[var(--border-primary)] bg-[var(--surface)] pr-3 pl-8 text-[12.5px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--accent-primary)] focus:outline-none"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                setFilaCityId(null);
                setFilaOpen(true);
              }}
              className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3 text-[12.5px] font-semibold text-white hover:bg-[var(--accent-hover)]"
            >
              <ListChecks className="h-4 w-4" />
              <span>Fila rápida</span>
            </button>
          </div>
        </header>

        {/* Contadores diretos e clicáveis */}
        <section
          aria-label="Resumo por status"
          className="grid grid-cols-2 gap-2 @md:grid-cols-4 @3xl:grid-cols-7"
        >
          {counterCards.map((card) => {
            const active = bucketFilter === card.key;
            const isWorking = card.key === 'FUNCIONANDO';
            return (
              <button
                key={card.key}
                type="button"
                aria-pressed={active}
                onClick={() =>
                  setBucketFilter((prev) => (prev === card.key ? 'TODAS' : card.key))
                }
                className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                  active
                    ? isWorking
                      ? 'border-[var(--emerald)] bg-[var(--emerald)]/8 ring-1 ring-[var(--emerald)]/30'
                      : 'border-[var(--accent-primary)] bg-[var(--surface)] ring-1 ring-[var(--accent-primary)]/30'
                    : isWorking
                      ? 'border-[var(--emerald)]/35 bg-[var(--surface)] hover:bg-[var(--emerald)]/5'
                      : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                }`}
              >
                <div className="flex items-center gap-1.5">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${accentDotClass(card.accent)}`} />
                  <span className="truncate text-[11.5px] font-medium text-[var(--muted)]">
                    {card.label}
                  </span>
                </div>
                <p
                  className={`mt-1 font-mono text-[22px] leading-none font-semibold tabular-nums ${accentCountClass(
                    card.accent,
                  )}`}
                >
                  {card.count}
                </p>
              </button>
            );
          })}
        </section>

        {/* Filtro ativo */}
        {bucketFilter !== 'TODAS' && (
          <div className="flex items-center justify-between text-[12px] text-[var(--muted)]">
            <span>
              Mostrando:{' '}
              <strong className="text-[var(--text)]">
                {BUCKET_META[bucketFilter].groupTitle}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => setBucketFilter('TODAS')}
              className="font-medium text-[var(--blue)] hover:underline"
            >
              Ver pendentes ({failedCities.length})
            </button>
          </div>
        )}

        {/* Valores parciais (compacto, 1 linha) */}
        {partialValueCities.length > 0 && (
          <div className="space-y-1.5">
            {partialValueCities.map((item) => (
              <div
                key={item.city.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--orange)]/35 bg-[var(--orange)]/8 px-3.5 py-2"
              >
                <span className="text-[12.5px] text-[var(--text)]">
                  <strong>
                    {item.city.nome}/{item.city.uf}
                  </strong>{' '}
                  · valor parcial:{' '}
                  <span className="font-mono font-semibold text-[var(--orange)]">
                    {formatBRL(item.valorTotal)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => onOpenCityInPagamento(item.city.id)}
                  className="inline-flex items-center gap-1 rounded bg-[var(--accent-primary)] px-2.5 py-1 text-[11.5px] font-semibold text-white hover:bg-[var(--accent-hover)]"
                >
                  <span>Pagamento</span>
                  <ArrowRight className="h-3 w-3" />
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Grupos enxutos */}
        {visibleGroups.length === 0 ? (
          <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-4 py-8 text-center text-[13px] text-[var(--muted)]">
            Nenhuma cidade encontrada.
          </div>
        ) : (
          <section aria-label="Cidades por status" className="space-y-2.5">
            {visibleGroups.map((group) => {
              const isOpen = autoExpandGroups || Boolean(expandedGroups[group.meta.key]);
              const isDownGroup = group.meta.key === 'FORA_DO_AR';
              const isWorkingGroup = group.meta.key === 'FUNCIONANDO';

              return (
                <div
                  key={group.meta.key}
                  className={`overflow-hidden rounded-lg border bg-[var(--surface)] ${
                    isDownGroup
                      ? 'border-[var(--danger)]/35'
                      : isWorkingGroup
                        ? 'border-[var(--emerald)]/35'
                        : 'border-[var(--border)]'
                  }`}
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => toggleGroup(group.meta.key)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[var(--surface-hover)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      {isOpen ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text)]" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--muted)]" />
                      )}
                      {isWorkingGroup ? (
                        <CheckCircle2 className="h-4 w-4 shrink-0 text-[var(--emerald)]" />
                      ) : isDownGroup ? (
                        <ServerOff className="h-4 w-4 shrink-0 text-[var(--danger)]" />
                      ) : group.meta.key === 'CAPTCHA' ? (
                        <ShieldAlert className="h-4 w-4 shrink-0 text-[var(--orange)]" />
                      ) : (
                        <span
                          className={`h-2.5 w-2.5 shrink-0 rounded-full ${accentDotClass(
                            group.meta.accent,
                          )}`}
                        />
                      )}
                      <h2 className="truncate text-[13.5px] font-semibold text-[var(--text)]">
                        {group.meta.groupTitle}
                      </h2>
                      <span
                        className={`rounded border px-1.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
                          isWorkingGroup
                            ? 'border-[var(--emerald)]/35 bg-[var(--emerald)]/10 text-[var(--emerald)]'
                            : isDownGroup
                              ? 'border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)]'
                              : 'border-[var(--border)] bg-[var(--surface-raised)] text-[var(--text)]'
                        }`}
                      >
                        {group.entries.length}
                      </span>
                    </div>

                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[var(--muted)]">
                      {group.cnpjsCount} CNPJ{group.cnpjsCount === 1 ? '' : 's'} ·{' '}
                      {group.imoveisCount.toLocaleString('pt-BR')}{' '}
                      {group.imoveisCount === 1 ? 'imóvel' : 'imóveis'}
                    </span>
                  </button>

                  {isOpen && (
                    <div className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
                      {group.entries.map(({ item, bucket, record }) => {
                        const isCityOpen = Boolean(expandedCities[item.city.id]);
                        const safeHref = getSafeExternalHref(
                          record?.portalUrl || item.portalUrl,
                        );
                        const displayUrl = safeHref || item.portalReferencia;
                        const statusBadge = getInlineStatusBadge(bucket, record);
                        const isVerifying = Boolean(diagLoadingCity[item.city.id]);
                        const diagErr = diagErrorCity[item.city.id];
                        const copyId = `url-${item.city.id}`;
                        const cadastrosComNumero = item.imoveis.filter((im) =>
                          Boolean(im.cadastroPrefeitura),
                        );

                        return (
                          <div key={item.city.id} className="bg-[var(--surface)]">
                            <div className="flex items-center justify-between gap-2 px-4 py-2.5 pl-9 transition-colors hover:bg-[var(--surface-hover)]">
                              <button
                                type="button"
                                aria-expanded={isCityOpen}
                                onClick={() => toggleCity(item.city.id)}
                                className="flex min-w-0 flex-1 items-center gap-2 text-left"
                              >
                                {isCityOpen ? (
                                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-[var(--text)]" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5 shrink-0 text-[var(--muted)]" />
                                )}
                                <span className="truncate text-[13px] font-medium text-[var(--text)]">
                                  {item.city.nome}/{item.city.uf}
                                </span>
                                {(filaProgress[item.city.id] === 'BAIXOU' ||
                                  filaProgress[item.city.id] === 'SEM_DEBITO') && (
                                  <CheckCircle2
                                    aria-label="Marcada como concluída na fila rápida"
                                    className="h-3.5 w-3.5 shrink-0 text-[var(--emerald)]"
                                  />
                                )}
                                {statusBadge && (
                                  <span
                                    className={`hidden rounded border px-1.5 py-0.5 font-mono text-[10.5px] font-medium tabular-nums @md:inline-flex ${statusBadge.className}`}
                                  >
                                    {statusBadge.label}
                                  </span>
                                )}
                              </button>

                              <div className="flex shrink-0 items-center gap-3">
                                <span className="font-mono text-[11px] tabular-nums text-[var(--muted)]">
                                  {item.titularesLista.length} CNPJ
                                  {item.titularesLista.length === 1 ? '' : 's'}
                                  {item.imoveis.length > 0
                                    ? ` · ${item.imoveis.length} im.`
                                    : ''}
                                </span>
                                {safeHref && (
                                  <a
                                    href={safeHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    aria-label={`Abrir link de ${item.city.nome}/${item.city.uf}`}
                                    className="rounded p-1 text-[var(--blue)] hover:bg-[var(--blue-bg)]"
                                  >
                                    <ExternalLink className="h-3.5 w-3.5" />
                                  </a>
                                )}
                              </div>
                            </div>

                            {isCityOpen && (
                              <div className="space-y-3 border-t border-[var(--border)] bg-[var(--surface-raised)]/45 px-4 py-3 pl-14">
                                {/* Caminho / link usado */}
                                <div className="space-y-1">
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="text-[11px] font-medium text-[var(--muted)]">
                                      Caminho / link usado
                                    </span>
                                    <div className="flex items-center gap-1.5">
                                      {safeHref && (
                                        <button
                                          type="button"
                                          onClick={() => void handleCopy(copyId, safeHref)}
                                          className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                                        >
                                          {copiedKey === copyId ? (
                                            <Check className="h-3 w-3 text-[var(--emerald)]" />
                                          ) : (
                                            <Copy className="h-3 w-3" />
                                          )}
                                          <span>
                                            {copiedKey === copyId ? 'Copiado' : 'Copiar'}
                                          </span>
                                        </button>
                                      )}
                                      {bucket === 'FUNCIONANDO' ? (
                                        <button
                                          type="button"
                                          onClick={() => onOpenCityInPagamento(item.city.id)}
                                          className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)]"
                                        >
                                          <span>Pagamento</span>
                                          <ArrowRight className="h-3 w-3" />
                                        </button>
                                      ) : (
                                        safeHref && (
                                          <>
                                            <button
                                              type="button"
                                              disabled={isVerifying}
                                              onClick={() => void handleVerifyPortal(item.city.id)}
                                              className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 text-[11px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-55"
                                            >
                                              {isVerifying ? (
                                                <Loader2 className="h-3 w-3 animate-spin" />
                                              ) : (
                                                <Activity className="h-3 w-3" />
                                              )}
                                              <span>{isVerifying ? 'Testando...' : 'Testar'}</span>
                                            </button>
                                            <button
                                              type="button"
                                              onClick={() => {
                                                setFilaCityId(item.city.id);
                                                setFilaOpen(true);
                                              }}
                                              className="inline-flex h-6 items-center gap-1 rounded bg-[var(--accent-primary)] px-2 text-[11px] font-semibold text-white hover:bg-[var(--accent-hover)]"
                                            >
                                              <ListChecks className="h-3 w-3" />
                                              <span>Fila</span>
                                            </button>
                                          </>
                                        )
                                      )}
                                    </div>
                                  </div>

                                  {safeHref ? (
                                    <a
                                      href={safeHref}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex max-w-full items-center gap-1.5 font-mono text-[12px] text-[var(--blue)] hover:underline break-all"
                                    >
                                      <span>{safeHref}</span>
                                      <ExternalLink className="h-3 w-3 shrink-0" />
                                    </a>
                                  ) : (
                                    <p className="text-[12px] text-[var(--text-secondary)]">
                                      {displayUrl}
                                    </p>
                                  )}

                                  {diagErr && (
                                    <p className="text-[11px] font-medium text-[var(--danger)]">
                                      {diagErr}
                                    </p>
                                  )}
                                </div>

                                {/* CNPJs / CPFs */}
                                {item.titularesLista.length > 0 && (
                                  <div className="overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface)]">
                                    <div className="border-b border-[var(--border)] bg-[var(--surface-raised)]/70 px-3 py-1 text-[11px] font-medium text-[var(--muted)]">
                                      CNPJs / CPFs ({item.titularesLista.length})
                                    </div>
                                    <div className="max-h-44 divide-y divide-[var(--border)] overflow-y-auto">
                                      {item.titularesLista.map((tit, idx) => (
                                        <div
                                          key={`${tit.documento}-${idx}`}
                                          className="flex flex-col justify-between gap-0.5 px-3 py-1.5 text-[12px] @xl:flex-row @xl:items-center"
                                        >
                                          <span className="truncate text-[var(--text)]">
                                            {tit.titular}
                                          </span>
                                          <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--text-secondary)]">
                                            {tit.documento}
                                          </span>
                                        </div>
                                      ))}
                                    </div>
                                  </div>
                                )}

                                {/* Inscrições / Cadastros (somente se houver) */}
                                {cadastrosComNumero.length > 0 && (
                                  <div className="overflow-hidden rounded-md border border-[var(--border)] bg-[var(--surface)]">
                                    <div className="border-b border-[var(--border)] bg-[var(--surface-raised)]/70 px-3 py-1 text-[11px] font-medium text-[var(--muted)]">
                                      Nº Cadastro Prefeitura ({cadastrosComNumero.length})
                                    </div>
                                    <div className="max-h-40 divide-y divide-[var(--border)] overflow-y-auto">
                                      {cadastrosComNumero.map((im, idx) => (
                                        <div
                                          key={`${im.cadastroPrefeitura}-${idx}`}
                                          className="flex flex-col justify-between gap-0.5 px-3 py-1.5 text-[12px] @xl:flex-row @xl:items-center"
                                        >
                                          <span className="truncate text-[var(--text)]">
                                            {im.nomeImovel || 'Imóvel'}
                                          </span>
                                          <span className="shrink-0 font-mono text-[11.5px] tabular-nums text-[var(--text-secondary)]">
                                            {im.cadastroPrefeitura}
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

        {/* Rodapé discreto para failover e coletor BR */}
        <footer className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
          <button
            type="button"
            aria-expanded={toolsOpen}
            onClick={() => setToolsOpen((prev) => !prev)}
            className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-[12px] text-[var(--muted)] hover:bg-[var(--surface-hover)]"
          >
            <span className="inline-flex items-center gap-1.5 font-medium text-[var(--text-secondary)]">
              {toolsOpen ? (
                <ChevronDown className="h-3.5 w-3.5" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5" />
              )}
              APIs e fila para rede BR
            </span>
            <span className="font-mono text-[11px] tabular-nums">
              {configuredProviders}/{providersList.length} APIs ativas
            </span>
          </button>

          {toolsOpen && (
            <div className="flex flex-col justify-between gap-2.5 border-t border-[var(--border)] px-4 py-3 @xl:flex-row @xl:items-center">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--muted)]">
                {providersList.map((prov) => (
                  <span key={prov.id} className="inline-flex items-center gap-1">
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        prov.configurado ? 'bg-[var(--emerald)]' : 'bg-[var(--muted)]/50'
                      }`}
                    />
                    <span className="text-[var(--text-secondary)]">{prov.nome}</span>
                    <span className="font-mono text-[10.5px]">({prov.cityIds.length})</span>
                  </span>
                ))}
                {routeActionMsg && (
                  <span
                    className={`font-medium ${
                      routeActionMsg.ok ? 'text-[var(--emerald)]' : 'text-[var(--danger)]'
                    }`}
                  >
                    {routeActionMsg.text}
                  </span>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={failoverLoading}
                  onClick={() => void handleRunFailoverBatch()}
                  className="inline-flex h-7 items-center gap-1.5 rounded border border-[var(--border-primary)] bg-[var(--surface)] px-2.5 text-[11.5px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-55"
                >
                  {failoverLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <RefreshCw className="h-3 w-3" />
                  )}
                  <span>Reverificar rotas</span>
                </button>
                <button
                  type="button"
                  disabled={collectorLoading}
                  onClick={() => void handleDownloadBrazilQueue()}
                  className="inline-flex h-7 items-center gap-1.5 rounded bg-[var(--blue)] px-2.5 text-[11.5px] font-semibold text-white hover:opacity-90 disabled:opacity-55"
                >
                  {collectorLoading ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <Download className="h-3 w-3" />
                  )}
                  <span>Baixar fila BR</span>
                </button>
              </div>
            </div>
          )}
        </footer>
      </div>

      <FilaRapidaModal
        open={filaOpen}
        failedCities={failedCities}
        progressMap={filaProgress}
        initialCityId={filaCityId}
        onUpdateProgress={updateFilaProgress}
        onResetProgress={resetFilaProgress}
        onClose={() => setFilaOpen(false)}
      />
    </div>
  );
}
