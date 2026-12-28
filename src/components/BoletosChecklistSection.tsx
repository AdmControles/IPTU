import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Layers,
  QrCode,
  RefreshCw,
} from 'lucide-react';
import type { GuiaEvidenciaPortal } from '../types/tributos.ts';
import type { EvidenciaContestacaoItem } from '../utils/evidenciaDossie.ts';
import { formatBRL, isEmissaoAposVencimento } from '../utils/formatters.ts';
import { downloadBoletoPdfFile } from './CityWorkspaceTabs.tsx';

export type DestinacaoTipo = 'PRÓPRIO' | 'LOCADO' | 'OUTRO';

export interface BoletoEmissaoResult {
  pdfProxyUrl: string | null;
  fallbackUrl?: string | null;
  linhaDigitavel?: string | null;
  qrCodePix?: string | null;
}

export interface BoletoOptionItem {
  key: string;
  shareKey?: string;
  categoria: 'IPTU' | 'Taxas' | 'Unificado';
  titulo: string;
  detalhe: string;
  valor: number;
  filename: string;
  municipio?: string | null;
  destinacao?: DestinacaoTipo;
  destinacaoLabel?: string;
  imovelNome?: string;
  endereco?: string | null;
  responsavel?: string | null;
  cnpj?: string | null;
  titularNome?: string | null;
  vencimento?: string | null;
  vencimentoIso?: string | null;
  dataEmissao?: string | null;
  dataEmissaoIso?: string | null;
  cadastro?: string;
  guiaRecolhimento?: string | null;
  parcela?: string | null;
  valorOriginal?: number | null;
  valorDesconto?: number | null;
  valorMulta?: number | null;
  valorJurosCorrecao?: number | null;
  valorEncargos?: number | null;
  portalUrl?: string | null;
  evidencia?: GuiaEvidenciaPortal | null;
  isUnifiedOption?: boolean;
  parcialSemEmissao?: boolean;
  onEmitir: () => Promise<BoletoEmissaoResult>;
}

export function buildEvidenciaFromBoletoItem(
  item: BoletoOptionItem,
  lateDays: number | null,
): EvidenciaContestacaoItem {
  return {
    municipio: item.municipio ?? null,
    tributo: item.titulo,
    parcela: item.parcela ?? null,
    cadastro: item.cadastro ?? null,
    guiaRecolhimento: item.guiaRecolhimento ?? null,
    contribuinte: item.titularNome || item.responsavel || null,
    documento: item.cnpj ?? null,
    dataEmissao: item.dataEmissao ?? null,
    vencimento: item.vencimento ?? null,
    diasAposVencimento: lateDays,
    disponibilizadaAposVencimento: lateDays !== null && lateDays > 0,
    valorOriginal: item.valorOriginal ?? item.valor,
    valorAtual: item.valor,
    valorMulta: item.valorMulta ?? 0,
    valorJurosCorrecao: item.valorJurosCorrecao ?? 0,
    valorEncargos: item.valorEncargos ?? 0,
    portalUrl: item.portalUrl ?? null,
    evidencia: item.evidencia ?? null,
  };
}

interface BoletosChecklistSectionProps {
  items: BoletoOptionItem[];
  emittedByKey?: Record<string, BoletoEmissaoResult>;
  downloadedKeys?: Record<string, boolean>;
  errorByKey?: Record<string, string>;
  emittingKey?: string | null;
  emittingKeys?: Record<string, boolean>;
  downloadingKey?: string | null;
  batchRunning?: boolean;
  batchStatus?: { done: number; total: number } | null;
  onEnsureEmitted?: (item: BoletoOptionItem, force?: boolean) => Promise<BoletoEmissaoResult>;
  onDownloadOne?: (item: BoletoOptionItem) => Promise<void>;
  onDownloadList?: (items: BoletoOptionItem[]) => Promise<void>;
  onOpenBoletoTab?: (key: string) => void;
}

const AUTO_CODE_LIMIT = 14;
const AUTO_CODE_CONCURRENCY = 2;

export function BoletosChecklistSection({
  items,
  emittedByKey: controlledEmitted,
  downloadedKeys: controlledDownloaded,
  errorByKey: controlledErrors,
  emittingKey: controlledEmittingKey,
  emittingKeys: controlledEmittingKeys,
  downloadingKey: controlledDownloadingKey,
  batchRunning: controlledBatchRunning,
  batchStatus: controlledBatchStatus,
  onEnsureEmitted,
  onDownloadOne,
  onDownloadList,
  onOpenBoletoTab,
}: BoletosChecklistSectionProps) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});
  const [localDownloadingKey, setLocalDownloadingKey] = useState<string | null>(null);
  const [localEmittingKeys, setLocalEmittingKeys] = useState<Record<string, boolean>>({});
  const [localBatchRunning, setLocalBatchRunning] = useState(false);
  const [localBatchStatus, setLocalBatchStatus] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [localEmittedByKey, setLocalEmittedByKey] = useState<Record<string, BoletoEmissaoResult>>(
    {},
  );
  const [localDownloadedKeys, setLocalDownloadedKeys] = useState<Record<string, boolean>>({});
  const [localErrorByKey, setLocalErrorByKey] = useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const autoAttemptedRef = useRef<Set<string>>(new Set());
  const copyFeedbackTimerRef = useRef<number | null>(null);

  const emittedByKey = controlledEmitted ?? localEmittedByKey;
  const downloadedKeys = controlledDownloaded ?? localDownloadedKeys;
  const errorByKey = controlledErrors ?? localErrorByKey;
  const emittingKey = controlledEmittingKey ?? null;
  const emittingKeys = controlledEmittingKeys ?? localEmittingKeys;
  const downloadingKey =
    controlledDownloadingKey !== undefined ? controlledDownloadingKey : localDownloadingKey;
  const batchRunning =
    controlledBatchRunning !== undefined ? controlledBatchRunning : localBatchRunning;
  const batchStatus =
    controlledBatchStatus !== undefined ? controlledBatchStatus : localBatchStatus;

  const unifiedItems = useMemo(
    () => items.filter((item) => Boolean(item.isUnifiedOption)),
    [items],
  );
  const individualItems = useMemo(
    () => items.filter((item) => !item.isUnifiedOption),
    [items],
  );

  const emissibleIndividualItems = useMemo(
    () => individualItems.filter((item) => !item.parcialSemEmissao),
    [individualItems],
  );

  const validIndividualKeys = useMemo(
    () => new Set(emissibleIndividualItems.map((item) => item.key)),
    [emissibleIndividualItems],
  );
  const activeSelectedKeys = useMemo(
    () => selectedKeys.filter((k) => validIndividualKeys.has(k)),
    [selectedKeys, validIndividualKeys],
  );

  const totalIndividuais = useMemo(
    () =>
      Math.round(individualItems.reduce((acc, item) => acc + item.valor, 0) * 100) / 100,
    [individualItems],
  );

  const latestEmitStateRef = useRef({
    emittedByKey,
    errorByKey,
    emittingKeys,
    emittingKey,
  });
  latestEmitStateRef.current = {
    emittedByKey,
    errorByKey,
    emittingKeys,
    emittingKey,
  };

  async function ensureItemEmitted(item: BoletoOptionItem, force = false): Promise<BoletoEmissaoResult> {
    if (onEnsureEmitted) {
      return onEnsureEmitted(item, force);
    }
    const existing = !force ? localEmittedByKey[item.key] : undefined;
    if (existing) return existing;

    setLocalErrorByKey((prev) => {
      if (!(item.key in prev)) return prev;
      const next = { ...prev };
      delete next[item.key];
      return next;
    });
    setLocalEmittingKeys((prev) => ({ ...prev, [item.key]: true }));
    try {
      const res = await item.onEmitir();
      setLocalEmittedByKey((prev) => ({ ...prev, [item.key]: res }));
      return res;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao consultar códigos da guia.';
      setLocalErrorByKey((prev) => ({ ...prev, [item.key]: msg }));
      throw err;
    } finally {
      setLocalEmittingKeys((prev) => {
        const next = { ...prev };
        delete next[item.key];
        return next;
      });
    }
  }

  const ensureEmittedRef = useRef(ensureItemEmitted);
  ensureEmittedRef.current = ensureItemEmitted;

  // Pré-consulta silenciosa dos primeiros códigos para permitir cópia imediata na linha minimizada
  useEffect(() => {
    if (items.length === 0) return;
    const {
      emittedByKey: currEmitted,
      errorByKey: currErrors,
      emittingKeys: currEmittingKeys,
      emittingKey: currEmittingKey,
    } = latestEmitStateRef.current;

    const prioritized = [...unifiedItems, ...individualItems];
    const queue = prioritized
      .slice(0, AUTO_CODE_LIMIT)
      .filter(
        (item) =>
          !item.parcialSemEmissao &&
          !currEmitted[item.key] &&
          !currErrors[item.key] &&
          !currEmittingKeys[item.key] &&
          currEmittingKey !== item.key &&
          !autoAttemptedRef.current.has(item.key),
      );

    if (queue.length === 0) return;

    let cancelled = false;
    let cursor = 0;

    async function worker() {
      while (!cancelled && cursor < queue.length) {
        const current = queue[cursor++];
        if (autoAttemptedRef.current.has(current.key)) continue;
        autoAttemptedRef.current.add(current.key);
        try {
          await ensureEmittedRef.current(current);
        } catch {
          // Erro exibido se usuário expandir ou tentar copiar
        }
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
  }, [individualItems, items, unifiedItems]);

  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/35 p-8 text-center">
        <p className="text-[14px] font-semibold text-[var(--text-primary)]">
          Nenhuma guia disponível neste filtro
        </p>
        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
          Altere ou remova o filtro de tipo de imóvel para listar as guias disponíveis.
        </p>
      </div>
    );
  }

  const allSelected =
    emissibleIndividualItems.length > 0 &&
    emissibleIndividualItems.every((item) => activeSelectedKeys.includes(item.key));

  function toggleOne(key: string) {
    setSelectedKeys((prev) =>
      prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
    );
  }

  function toggleAll() {
    if (allSelected) {
      setSelectedKeys([]);
    } else {
      setSelectedKeys(emissibleIndividualItems.map((i) => i.key));
    }
  }

  function toggleExpand(item: BoletoOptionItem) {
    setExpandedKeys((prev) => {
      const nextOpen = !prev[item.key];
      if (
        nextOpen &&
        !item.parcialSemEmissao &&
        !emittedByKey[item.key] &&
        !autoAttemptedRef.current.has(item.key)
      ) {
        autoAttemptedRef.current.add(item.key);
        void ensureItemEmitted(item).catch(() => {});
      }
      return { ...prev, [item.key]: nextOpen };
    });
  }

  async function processSingleItemLocal(item: BoletoOptionItem): Promise<void> {
    setLocalErrorByKey((prev) => {
      const next = { ...prev };
      delete next[item.key];
      return next;
    });

    const cached = localEmittedByKey[item.key];
    const emitted = cached ?? (await item.onEmitir());
    if (!cached) {
      setLocalEmittedByKey((prev) => ({ ...prev, [item.key]: emitted }));
    }

    if (!emitted.pdfProxyUrl) {
      throw new Error('Link direto de PDF indisponível para esta guia no momento.');
    }

    await downloadBoletoPdfFile(emitted.pdfProxyUrl, item.filename);
    setLocalDownloadedKeys((prev) => ({ ...prev, [item.key]: true }));
  }

  async function handleDownloadOne(item: BoletoOptionItem) {
    if (onDownloadOne) {
      await onDownloadOne(item);
      return;
    }
    if (localDownloadingKey || localBatchRunning) return;
    setLocalDownloadingKey(item.key);
    try {
      await processSingleItemLocal(item);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Erro ao baixar boleto PDF.';
      setLocalErrorByKey((prev) => ({ ...prev, [item.key]: message }));
    } finally {
      setLocalDownloadingKey(null);
    }
  }

  async function handleDownloadList(targetItems: BoletoOptionItem[]) {
    if (onDownloadList) {
      await onDownloadList(targetItems);
      return;
    }
    if (targetItems.length === 0 || localBatchRunning || localDownloadingKey) return;
    setLocalBatchRunning(true);
    setLocalBatchStatus({ done: 0, total: targetItems.length });

    let done = 0;
    for (const item of targetItems) {
      setLocalDownloadingKey(item.key);
      try {
        await processSingleItemLocal(item);
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Erro ao baixar boleto PDF.';
        setLocalErrorByKey((prev) => ({ ...prev, [item.key]: message }));
      } finally {
        done += 1;
        setLocalBatchStatus({ done, total: targetItems.length });
      }
      if (done < targetItems.length) {
        await new Promise((resolve) => window.setTimeout(resolve, 300));
      }
    }

    setLocalDownloadingKey(null);
    setLocalBatchRunning(false);
    setLocalBatchStatus(null);
  }

  async function handleCopyText(copyKey: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(copyKey);
      if (copyFeedbackTimerRef.current) {
        window.clearTimeout(copyFeedbackTimerRef.current);
      }
      copyFeedbackTimerRef.current = window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Clipboard blocked
    }
  }

  async function handleEmitAndCopy(item: BoletoOptionItem, field: 'boleto' | 'pix') {
    const existing = emittedByKey[item.key];
    if (existing) {
      const value = field === 'boleto' ? existing.linhaDigitavel : existing.qrCodePix;
      if (value) {
        await handleCopyText(`${item.key}-${field}`, value);
      }
      return;
    }

    try {
      autoAttemptedRef.current.add(item.key);
      const emitted = await ensureItemEmitted(item);
      const value = field === 'boleto' ? emitted.linhaDigitavel : emitted.qrCodePix;
      if (value) {
        await handleCopyText(`${item.key}-${field}`, value);
      }
    } catch {
      // Erro exibido na expansão
    }
  }

  function renderExpandedPaymentDrawer(
    item: BoletoOptionItem,
    options: { downloadLabel: string },
  ) {
    const emitted = emittedByKey[item.key];
    const isEmitting = Boolean(emittingKeys[item.key]) || emittingKey === item.key;
    const rowError = errorByKey[item.key];
    const isDownloading = downloadingKey === item.key;
    const isDownloaded = Boolean(downloadedKeys[item.key]);
    const boletoCopied = copiedId === `${item.key}-boleto`;
    const pixCopied = copiedId === `${item.key}-pix`;
    const lateDays = isEmissaoAposVencimento(
      item.dataEmissaoIso || item.dataEmissao,
      item.vencimentoIso || item.vencimento,
    );

    return (
      <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/55 px-4 py-3.5 @md:px-5 space-y-3">
        {/* Linha detalhada da guia */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-[var(--text-secondary)]">
          <span>{item.detalhe}</span>
          {item.destinacaoLabel && <span>· {item.destinacaoLabel}</span>}
          {item.dataEmissao && (
            <span
              className={
                lateDays !== null && lateDays > 0
                  ? 'font-semibold text-[var(--orange)]'
                  : ''
              }
            >
              · Emissão {item.dataEmissao}
              {lateDays !== null && lateDays > 0 ? ` (${lateDays}d após venc.)` : ''}
            </span>
          )}
          {item.responsavel && <span>· {item.responsavel}</span>}
        </div>

        {/* Cód. do Boleto + PIX Copia e Cola lado a lado (ou aviso de valor parcial) */}
        {item.parcialSemEmissao ? (
          <div className="flex flex-col justify-between gap-2.5 rounded-md border border-[var(--orange)]/40 bg-[var(--orange)]/8 px-3.5 py-2.5 @xl:flex-row @xl:items-center">
            <div className="min-w-0 space-y-0.5">
              <p className="text-[11.5px] font-semibold text-[var(--orange)]">
                Valor parcial identificado — emissão de boleto bloqueada sem login
              </p>
              <p className="text-[11.5px] text-[var(--text-secondary)]">
                O portal municipal retornou o valor lançado para conferência, mas exige sessão autenticada do contribuinte para gerar linha digitável, PIX ou PDF.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {onOpenBoletoTab && (
                <button
                  type="button"
                  onClick={() => onOpenBoletoTab(item.key)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 text-[12px] font-medium text-[var(--blue)] transition-colors hover:bg-[var(--accent-soft)] whitespace-nowrap shrink-0"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Leitura da Guia</span>
                </button>
              )}
              {item.portalUrl && (
                <a
                  href={item.portalUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--blue-border)] bg-[var(--blue-bg)] px-3 text-[12px] font-semibold text-[var(--blue)] transition-colors hover:brightness-110 whitespace-nowrap shrink-0"
                >
                  <span>Abrir Portal</span>
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-2 @xl:grid-cols-2">
              <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                    Cód. do Boleto
                  </p>
                  <p
                    title={emitted?.linhaDigitavel || undefined}
                    className="truncate font-mono text-[11.5px] tabular-nums text-[var(--text-primary)] select-all"
                  >
                    {isEmitting && !emitted
                      ? 'Consultando...'
                      : emitted
                        ? emitted.linhaDigitavel || 'Indisponível'
                        : 'Não gerado'}
                  </p>
                </div>
                {(emitted?.linhaDigitavel || !emitted) && (
                  <button
                    type="button"
                    disabled={isEmitting && !emitted}
                    onClick={() => void handleEmitAndCopy(item, 'boleto')}
                    className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-55 ${
                      boletoCopied
                        ? 'border-[var(--emerald)]/50 bg-[var(--emerald)]/10 text-[var(--emerald)]'
                        : 'border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {isEmitting && !emitted ? (
                      <RefreshCw className="h-3 w-3 animate-spin text-[var(--blue)]" />
                    ) : boletoCopied ? (
                      <Check className="h-3 w-3 text-[var(--emerald)]" />
                    ) : (
                      <Copy className="h-3 w-3 text-[var(--blue)]" />
                    )}
                    <span>
                      {isEmitting && !emitted
                        ? 'Buscando'
                        : boletoCopied
                          ? 'Copiado'
                          : emitted?.linhaDigitavel
                            ? 'Copiar'
                            : 'Obter'}
                    </span>
                  </button>
                )}
              </div>

              <div className="flex min-w-0 items-center justify-between gap-2 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="text-[10px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
                    PIX Copia e Cola
                  </p>
                  <p
                    title={emitted?.qrCodePix || undefined}
                    className="truncate font-mono text-[11.5px] text-[var(--text-primary)] select-all"
                  >
                    {isEmitting && !emitted
                      ? 'Consultando...'
                      : emitted
                        ? emitted.qrCodePix || 'Sem PIX'
                        : 'Não gerado'}
                  </p>
                </div>
                {(emitted?.qrCodePix || !emitted) && (
                  <button
                    type="button"
                    disabled={isEmitting && !emitted}
                    onClick={() => void handleEmitAndCopy(item, 'pix')}
                    className={`inline-flex h-7 items-center gap-1 rounded border px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-55 ${
                      pixCopied
                        ? 'border-[var(--emerald)]/50 bg-[var(--emerald)]/10 text-[var(--emerald)]'
                        : 'border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                    }`}
                  >
                    {isEmitting && !emitted ? (
                      <RefreshCw className="h-3 w-3 animate-spin text-[var(--blue)]" />
                    ) : pixCopied ? (
                      <Check className="h-3 w-3 text-[var(--emerald)]" />
                    ) : (
                      <QrCode className="h-3 w-3 text-[var(--blue)]" />
                    )}
                    <span>
                      {isEmitting && !emitted
                        ? 'Buscando'
                        : pixCopied
                          ? 'Copiado'
                          : emitted?.qrCodePix
                            ? 'Copiar PIX'
                            : 'Obter'}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* Ações da guia: Leitura da Guia e Baixar PDF */}
            <div className="flex flex-wrap items-center justify-end gap-2">
              {onOpenBoletoTab && (
                <button
                  type="button"
                  onClick={() => onOpenBoletoTab(item.key)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 text-[12px] font-medium text-[var(--blue)] transition-colors hover:bg-[var(--accent-soft)] whitespace-nowrap shrink-0"
                >
                  <FileText className="h-3.5 w-3.5" />
                  <span>Leitura da Guia</span>
                </button>
              )}

              <button
                type="button"
                disabled={batchRunning || Boolean(downloadingKey)}
                onClick={() => void handleDownloadOne(item)}
                className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3.5 text-[12px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {isDownloading ? (
                  <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                ) : isDownloaded ? (
                  <Check className="h-3.5 w-3.5" />
                ) : (
                  <Download className="h-3.5 w-3.5" />
                )}
                <span>
                  {isDownloading
                    ? 'Baixando...'
                    : isDownloaded
                      ? 'PDF baixado'
                      : options.downloadLabel}
                </span>
              </button>
            </div>
          </>
        )}

        {rowError && (
          <div className="flex items-center gap-1.5 text-[11.5px] text-[var(--danger)]">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1 truncate" title={rowError}>
              {rowError}
            </span>
            <button
              type="button"
              onClick={() => {
                autoAttemptedRef.current.add(item.key);
                void ensureItemEmitted(item, true).catch(() => {});
              }}
              className="font-semibold underline hover:no-underline whitespace-nowrap shrink-0"
            >
              Repetir
            </button>
          </div>
        )}
      </div>
    );
  }

  const selectedItems = emissibleIndividualItems.filter((item) =>
    activeSelectedKeys.includes(item.key),
  );

  return (
    <section
      aria-label="Guias para pagamento"
      className="@container overflow-hidden rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]"
    >
      {/* 1. Topo da caixa única: Boleto Unificado (IPTU + Taxas) como caixa suspensa */}
      {unifiedItems.length > 0 && (
        <div className="border-b border-[var(--border-primary)]">
          <div className="divide-y divide-[var(--accent-border)]/50">
            {unifiedItems.map((item) => {
              const isExpanded = Boolean(expandedKeys[item.key]);

              return (
                <div key={item.key} className="bg-[var(--accent-soft)]/30">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpand(item)}
                    className="flex w-full items-center justify-between gap-3 px-4 py-3.5 text-left transition-colors hover:bg-[var(--accent-soft)]/55 @md:px-5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--blue)]" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--blue)]" />
                      )}
                      <Layers className="h-4 w-4 shrink-0 text-[var(--blue)]" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-[13px] font-bold text-[var(--blue)]">
                          {item.titulo}
                        </p>
                        <p className="truncate text-[11.5px] text-[var(--text-secondary)]">
                          {item.detalhe}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="font-mono text-[14px] font-semibold whitespace-nowrap tabular-nums text-[var(--text-primary)]">
                        {formatBRL(item.valor)}
                      </span>
                      <span className="text-[11.5px] font-semibold text-[var(--blue)] whitespace-nowrap">
                        {isExpanded ? 'Recolher' : 'Expandir'}
                      </span>
                    </div>
                  </button>

                  {isExpanded &&
                    renderExpandedPaymentDrawer(item, {
                      downloadLabel: 'Baixar Unificado',
                    })}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* 2. Abaixo na mesma caixa visual: Lista minimizada de Guias Individuais */}
      {individualItems.length > 0 && (
        <div>
          {/* Cabeçalho da lista de guias individuais (sem barra de pesquisa) */}
          <div className="flex flex-col justify-between gap-2.5 border-b border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/60 px-4 py-2.5 @xl:flex-row @xl:items-center @md:px-5">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-[13px] font-bold text-[var(--text-primary)]">
                {unifiedItems.length > 0
                  ? `Guias Individuais (${individualItems.length})`
                  : `Guias (${individualItems.length})`}
              </h2>
              <span className="font-mono text-[12px] font-semibold whitespace-nowrap tabular-nums text-[var(--blue)]">
                Total: {formatBRL(totalIndividuais)}
              </span>
            </div>

            {emissibleIndividualItems.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <label className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded border border-[var(--border-primary)] bg-[var(--surface-card)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0">
                  <input
                    type="checkbox"
                    checked={allSelected}
                    onChange={toggleAll}
                    disabled={batchRunning}
                    className="h-3.5 w-3.5 cursor-pointer rounded border-[var(--border-primary)] accent-[var(--accent-primary)]"
                  />
                  <span>Selecionar</span>
                </label>

                <button
                  type="button"
                  disabled={activeSelectedKeys.length === 0 || batchRunning || Boolean(downloadingKey)}
                  onClick={() => void handleDownloadList(selectedItems)}
                  className="inline-flex h-7 items-center justify-center gap-1.5 rounded border border-[var(--blue-border)] bg-[var(--blue-bg)] px-2.5 text-[11px] font-semibold text-[var(--blue)] transition-colors hover:brightness-105 disabled:cursor-not-allowed disabled:opacity-45 whitespace-nowrap shrink-0"
                >
                  {batchRunning ? (
                    <RefreshCw className="h-3 w-3 animate-spin" />
                  ) : (
                    <Download className="h-3 w-3" />
                  )}
                  <span className="tabular-nums">
                    {batchRunning && batchStatus
                      ? `${batchStatus.done}/${batchStatus.total}...`
                      : `Baixar (${activeSelectedKeys.length})`}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={
                    emissibleIndividualItems.length === 0 || batchRunning || Boolean(downloadingKey)
                  }
                  onClick={() => {
                    setSelectedKeys(emissibleIndividualItems.map((item) => item.key));
                    void handleDownloadList(emissibleIndividualItems);
                  }}
                  className="inline-flex h-7 items-center justify-center gap-1.5 rounded bg-[var(--accent-primary)] px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-55 whitespace-nowrap shrink-0"
                >
                  {batchRunning ? (
                    <RefreshCw className="h-3 w-3 animate-spin" />
                  ) : (
                    <Download className="h-3 w-3" />
                  )}
                  <span className="tabular-nums">
                    {batchRunning && batchStatus
                      ? `Baixando ${batchStatus.done}/${batchStatus.total}...`
                      : emissibleIndividualItems.length === 1
                        ? 'Baixar PDF (1)'
                        : `Baixar todas (${emissibleIndividualItems.length})`}
                  </span>
                </button>
              </div>
            ) : (
              <span className="inline-flex items-center rounded border border-[var(--orange)]/40 bg-[var(--orange)]/10 px-2.5 py-1 text-[11px] font-medium text-[var(--orange)] whitespace-nowrap shrink-0">
                Somente valores parciais · Emissão requer login
              </span>
            )}
          </div>

          {/* Linhas minimizadas (1 linha: Nome + CNPJ + Valor Total + Copiar Cód. Boleto) */}
          <div className="divide-y divide-[var(--border-subtle)]">
            {individualItems.map((item) => {
              const isChecked = activeSelectedKeys.includes(item.key);
              const isExpanded = Boolean(expandedKeys[item.key]);
              const emitted = emittedByKey[item.key];
              const isEmitting = Boolean(emittingKeys[item.key]) || emittingKey === item.key;
              const boletoCopied = copiedId === `${item.key}-boleto`;
              const displayNome = item.titularNome
                ? `${item.titulo} · ${item.titularNome}`
                : item.titulo;
              const displayCnpj = item.cnpj || '—';

              return (
                <div key={item.key}>
                  {/* Linha única clicável para expandir */}
                  <div
                    role="button"
                    tabIndex={0}
                    aria-expanded={isExpanded}
                    onClick={() => toggleExpand(item)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleExpand(item);
                      }
                    }}
                    className="flex cursor-pointer items-center justify-between gap-2.5 px-4 py-2.5 transition-colors hover:bg-[var(--surface-hover)]/50 @md:px-5"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      {!item.parcialSemEmissao && (
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => toggleOne(item.key)}
                          disabled={batchRunning}
                          aria-label={`Selecionar ${item.titulo}`}
                          className="h-3.5 w-3.5 shrink-0 cursor-pointer rounded border-[var(--border-primary)] accent-[var(--accent-primary)]"
                        />
                      )}
                      {isExpanded ? (
                        <ChevronDown className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                      ) : (
                        <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                      )}
                      <span
                        title={displayNome}
                        className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-[var(--text-primary)]"
                      >
                        {displayNome}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="hidden font-mono text-[11.5px] tabular-nums text-[var(--text-muted)] whitespace-nowrap @md:inline">
                        {displayCnpj}
                      </span>

                      <span className="font-mono text-[12.5px] font-semibold tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                        {formatBRL(item.valor)}
                      </span>

                      {item.parcialSemEmissao ? (
                        <span className="inline-flex h-7 items-center rounded border border-[var(--orange)]/40 bg-[var(--orange)]/10 px-2 text-[11px] font-semibold text-[var(--orange)] whitespace-nowrap shrink-0">
                          Parcial · Requer login
                        </span>
                      ) : (
                        <button
                          type="button"
                          disabled={isEmitting && !emitted}
                          onClick={(e) => {
                            e.stopPropagation();
                            void handleEmitAndCopy(item, 'boleto');
                          }}
                          title={
                            emitted?.linhaDigitavel
                              ? 'Copiar código do boleto'
                              : 'Consultar e copiar código do boleto'
                          }
                          className={`inline-flex h-7 items-center gap-1 rounded border px-2 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 disabled:opacity-55 ${
                            boletoCopied
                              ? 'border-[var(--emerald)]/50 bg-[var(--emerald)]/10 text-[var(--emerald)]'
                              : 'border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] text-[var(--text-primary)] hover:bg-[var(--surface-hover)]'
                          }`}
                        >
                          {isEmitting && !emitted ? (
                            <RefreshCw className="h-3 w-3 animate-spin text-[var(--blue)]" />
                          ) : boletoCopied ? (
                            <Check className="h-3 w-3 text-[var(--emerald)]" />
                          ) : (
                            <Copy className="h-3 w-3 text-[var(--blue)]" />
                          )}
                          <span>
                            {isEmitting && !emitted
                              ? 'Buscando...'
                              : boletoCopied
                                ? 'Copiado'
                                : emitted && !emitted.linhaDigitavel
                                  ? 'Sem código'
                                  : 'Copiar cód. boleto'}
                          </span>
                        </button>
                      )}
                    </div>
                  </div>

                  {isExpanded &&
                    renderExpandedPaymentDrawer(item, {
                      downloadLabel: 'Baixar PDF',
                    })}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </section>
  );
}
