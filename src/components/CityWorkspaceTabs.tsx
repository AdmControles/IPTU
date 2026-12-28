import { useCallback, useRef, useState, type ReactNode } from 'react';
import { FileCheck2, FileText, LayoutList, ShieldCheck } from 'lucide-react';
import type {
  BoletoEmissaoResult,
  BoletoOptionItem,
} from './BoletosChecklistSection.tsx';

export type CityWorkspaceTabId = 'resumo' | 'emissao' | 'boleto' | 'evidencia';

interface CityWorkspaceTabsProps {
  activeTab: CityWorkspaceTabId;
  onChangeTab: (tab: CityWorkspaceTabId) => void;
  emissaoCount: number;
  boletoCount: number;
  evidenciaCount?: number;
  hasContestarAlerta?: boolean;
  subHeaderSlot?: ReactNode;
}

export function CityWorkspaceTabs({
  activeTab,
  onChangeTab,
  emissaoCount,
  boletoCount,
  evidenciaCount,
  hasContestarAlerta = false,
  subHeaderSlot,
}: CityWorkspaceTabsProps) {
  const tabs: Array<{
    id: CityWorkspaceTabId;
    label: string;
    count?: number;
    alert?: boolean;
    icon: typeof LayoutList;
  }> = [
    { id: 'resumo', label: 'Resumo', icon: LayoutList },
    { id: 'emissao', label: 'Guias', count: emissaoCount, icon: FileCheck2 },
    { id: 'boleto', label: 'Leitura da Guia', count: boletoCount, icon: FileText },
    {
      id: 'evidencia',
      label: 'Evidências',
      count: evidenciaCount,
      alert: hasContestarAlerta,
      icon: ShieldCheck,
    },
  ];

  return (
    <header className="bg-[var(--surface-card)]">
      {/* Linha 1: Navegação estilo Google dedicada integralmente às abas */}
      <div className="border-b border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/45 px-3 pt-1.5 @md:px-6">
        <nav
          role="tablist"
          aria-label="Navegação da cidade"
          className="no-scrollbar flex items-stretch gap-1 overflow-x-auto overflow-y-hidden @sm:gap-2"
        >
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => onChangeTab(tab.id)}
                className={`group relative inline-flex h-11 items-center gap-2 rounded-t-lg px-3.5 text-[13px] transition-colors duration-150 whitespace-nowrap shrink-0 @sm:px-4 ${
                  selected
                    ? 'bg-[var(--surface-card)] font-semibold text-[var(--blue)]'
                    : 'font-medium text-[var(--text-muted)] hover:bg-[var(--surface-hover)]/75 hover:text-[var(--text-primary)]'
                }`}
              >
                <Icon
                  className={`h-4 w-4 shrink-0 transition-colors ${
                    selected
                      ? 'text-[var(--blue)]'
                      : tab.alert
                        ? 'text-[var(--orange)]'
                        : 'text-[var(--text-muted)] group-hover:text-[var(--text-primary)]'
                  }`}
                  strokeWidth={selected ? 2.1 : 1.8}
                />
                <span>{tab.label}</span>
                {typeof tab.count === 'number' && (tab.id !== 'evidencia' || tab.count > 0) && (
                  <span
                    className={`font-mono text-[11.5px] tabular-nums ${
                      tab.alert
                        ? 'font-semibold text-[var(--orange)]'
                        : selected
                          ? 'font-semibold text-[var(--blue)]'
                          : 'text-[var(--text-muted)]'
                    }`}
                  >
                    ({tab.count})
                  </span>
                )}
                {selected && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-2 bottom-0 h-[2.5px] rounded-t-full bg-[var(--blue)]"
                  />
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Linha 2: Filtros de Imóvel posicionados na linha abaixo */}
      {subHeaderSlot && (
        <div className="border-b border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/25 px-4 py-2.5 @md:px-6">
          {subHeaderSlot}
        </div>
      )}
    </header>
  );
}

export async function downloadBoletoPdfFile(
  pdfUrl: string,
  filename: string,
): Promise<void> {
  const separator = pdfUrl.includes('?') ? '&' : '?';
  const urlWithName = `${pdfUrl}${separator}filename=${encodeURIComponent(filename)}`;
  const response = await fetch(urlWithName);
  if (!response.ok) {
    let message = 'Não foi possível baixar o boleto PDF oficial.';
    try {
      const payload = (await response.json()) as { error?: string };
      if (payload?.error) message = payload.error;
    } catch {
      // Ignore JSON parse failures
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 2500);
}

export function buildInlinePdfUrl(
  pdfUrl: string | null | undefined,
  filename: string,
): string | null {
  if (!pdfUrl) return null;
  const separator = pdfUrl.includes('?') ? '&' : '?';
  return `${pdfUrl}${separator}inline=1&filename=${encodeURIComponent(filename)}`;
}

export interface UseCityBoletoStateOptions {
  sharedEmittedByShareKey?: Record<string, BoletoEmissaoResult>;
  onEmittedShare?: (shareKey: string, result: BoletoEmissaoResult) => void;
}

export function useCityBoletoState(options?: UseCityBoletoStateOptions) {
  const [emittedByKey, setEmittedByKey] = useState<Record<string, BoletoEmissaoResult>>({});
  const [downloadedKeys, setDownloadedKeys] = useState<Record<string, boolean>>({});
  const [errorByKey, setErrorByKey] = useState<Record<string, string>>({});
  const [emittingKey, setEmittingKey] = useState<string | null>(null);
  const [emittingKeys, setEmittingKeys] = useState<Record<string, boolean>>({});
  const [downloadingKey, setDownloadingKey] = useState<string | null>(null);
  const [batchRunning, setBatchRunning] = useState(false);
  const [batchStatus, setBatchStatus] = useState<{ done: number; total: number } | null>(null);

  const emittedRef = useRef<Record<string, BoletoEmissaoResult>>({});
  const inflightRef = useRef<Map<string, Promise<BoletoEmissaoResult>>>(new Map());
  const sharedRef = useRef(options?.sharedEmittedByShareKey);
  sharedRef.current = options?.sharedEmittedByShareKey;
  const onEmittedShareRef = useRef(options?.onEmittedShare);
  onEmittedShareRef.current = options?.onEmittedShare;

  const ensureEmitted = useCallback(
    async (item: BoletoOptionItem, force = false): Promise<BoletoEmissaoResult> => {
      const shareKey = item.shareKey || item.key;
      const sharedCached = !force ? sharedRef.current?.[shareKey] : undefined;
      if (sharedCached) {
        if (!emittedRef.current[item.key]) {
          emittedRef.current[item.key] = sharedCached;
          setEmittedByKey((prev) =>
            prev[item.key] ? prev : { ...prev, [item.key]: sharedCached },
          );
        }
        return sharedCached;
      }

      if (!force && emittedRef.current[item.key]) {
        return emittedRef.current[item.key];
      }

      const existing = inflightRef.current.get(item.key);
      if (existing) {
        return existing;
      }

      setErrorByKey((prev) => {
        if (!(item.key in prev)) return prev;
        const next = { ...prev };
        delete next[item.key];
        return next;
      });
      setEmittingKey(item.key);
      setEmittingKeys((prev) => ({ ...prev, [item.key]: true }));

      const promise = item
        .onEmitir()
        .then((res) => {
          emittedRef.current[item.key] = res;
          setEmittedByKey((prev) => ({ ...prev, [item.key]: res }));
          onEmittedShareRef.current?.(shareKey, res);
          return res;
        })
        .catch((err) => {
          const message =
            err instanceof Error ? err.message : 'Erro ao emitir boleto oficial.';
          setErrorByKey((prev) => ({ ...prev, [item.key]: message }));
          throw err;
        })
        .finally(() => {
          inflightRef.current.delete(item.key);
          setEmittingKey((prev) => (prev === item.key ? null : prev));
          setEmittingKeys((prev) => {
            if (!prev[item.key]) return prev;
            const next = { ...prev };
            delete next[item.key];
            return next;
          });
        });

      inflightRef.current.set(item.key, promise);
      return promise;
    },
    [],
  );

  const downloadOne = useCallback(
    async (item: BoletoOptionItem) => {
      if (downloadingKey || batchRunning) return;
      setDownloadingKey(item.key);
      try {
        const emitted = await ensureEmitted(item);
        if (!emitted.pdfProxyUrl) {
          throw new Error('Link direto de PDF indisponível para esta guia no momento.');
        }
        await downloadBoletoPdfFile(emitted.pdfProxyUrl, item.filename);
        setDownloadedKeys((prev) => ({ ...prev, [item.key]: true }));
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Erro ao baixar boleto PDF.';
        setErrorByKey((prev) => ({ ...prev, [item.key]: message }));
      } finally {
        setDownloadingKey(null);
      }
    },
    [batchRunning, downloadingKey, ensureEmitted],
  );

  const downloadList = useCallback(
    async (targetItems: BoletoOptionItem[]) => {
      if (targetItems.length === 0 || batchRunning || downloadingKey) return;
      setBatchRunning(true);
      setBatchStatus({ done: 0, total: targetItems.length });

      let done = 0;
      for (const item of targetItems) {
        setDownloadingKey(item.key);
        try {
          const emitted = await ensureEmitted(item);
          if (!emitted.pdfProxyUrl) {
            throw new Error('Link direto de PDF indisponível para esta guia.');
          }
          await downloadBoletoPdfFile(emitted.pdfProxyUrl, item.filename);
          setDownloadedKeys((prev) => ({ ...prev, [item.key]: true }));
        } catch (err) {
          const message =
            err instanceof Error ? err.message : 'Erro ao baixar boleto PDF.';
          setErrorByKey((prev) => ({ ...prev, [item.key]: message }));
        } finally {
          done += 1;
          setBatchStatus({ done, total: targetItems.length });
        }
        if (done < targetItems.length) {
          await new Promise((resolve) => window.setTimeout(resolve, 300));
        }
      }

      setDownloadingKey(null);
      setBatchRunning(false);
      setBatchStatus(null);
    },
    [batchRunning, downloadingKey, ensureEmitted],
  );

  return {
    emittedByKey,
    downloadedKeys,
    errorByKey,
    emittingKey,
    emittingKeys,
    downloadingKey,
    batchRunning,
    batchStatus,
    ensureEmitted,
    downloadOne,
    downloadList,
  };
}
