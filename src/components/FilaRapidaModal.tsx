import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  ListChecks,
  Loader2,
  RotateCcw,
  Upload,
  X,
} from 'lucide-react';
import type { CityConsultaInfo } from '../data/consultasFalhas.ts';
import type { MemorialDocumentAnalysis } from '../types/memorial.ts';

export type FilaRapidaStatus = 'BAIXOU' | 'SEM_DEBITO' | 'FORA_DO_AR';
export type FilaRapidaMode = 'prioritarias' | 'maiores' | 'todas';

export const FILA_RAPIDA_STORAGE_KEY = 'consultas_fila_rapida_v1';
const MEMORIAL_STORAGE_KEY = 'memorial_ia_analyses_v1';

const PRIORITY_IDS = new Set([
  'varzea-grande-mt',
  'ribeirao-das-neves-mg',
  'itabuna-ba',
  'carambei-pr',
]);

interface QuickTextParseResult {
  valores: string[];
  datas: string[];
  linhasDigitaveis: string[];
}

interface ParsedGuiaSummary {
  fileName: string;
  municipioUf: string | null;
  inscricao: string | null;
  valor: string | null;
  vencimento: string | null;
  linhaDigitavel: string | null;
  pixCopiaECola: string | null;
  savedToMemorial: boolean;
}

interface FilaRapidaModalProps {
  open: boolean;
  failedCities: CityConsultaInfo[];
  progressMap: Record<string, FilaRapidaStatus>;
  initialCityId?: string | null;
  onUpdateProgress: (cityId: string, status: FilaRapidaStatus | null) => void;
  onResetProgress: () => void;
  onClose: () => void;
}

function getSafeHref(rawUrl: string | null | undefined): string | null {
  if (!rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const idx = result.indexOf(',');
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

function parsePastedText(text: string): QuickTextParseResult {
  const valores = Array.from(
    new Set(text.match(/R\$\s?\d{1,3}(?:\.\d{3})*,\d{2}/g) ?? []),
  ).slice(0, 6);
  const datas = Array.from(
    new Set(text.match(/\b\d{2}\/\d{2}\/\d{4}\b/g) ?? []),
  ).slice(0, 6);

  const lineCandidates = new Set<string>();
  const spacedArrec =
    text.match(/\b\d{11}[-\s]\d\s+\d{11}[-\s]\d\s+\d{11}[-\s]\d\s+\d{11}[-\s]\d\b/g) ?? [];
  const spacedBoleto =
    text.match(/\b\d{5}\.?\d{5}\s+\d{5}\.?\d{6}\s+\d{5}\.?\d{6}\s+\d\s+\d{14}\b/g) ?? [];
  const rawDigits = text.match(/\b\d{47,48}\b/g) ?? [];
  for (const m of [...spacedArrec, ...spacedBoleto, ...rawDigits]) {
    lineCandidates.add(m.replace(/\s+/g, ' ').trim());
  }

  return {
    valores,
    datas,
    linhasDigitaveis: Array.from(lineCandidates).slice(0, 3),
  };
}

export function FilaRapidaModal({
  open,
  failedCities,
  progressMap,
  initialCityId = null,
  onUpdateProgress,
  onResetProgress,
  onClose,
}: FilaRapidaModalProps) {
  const [mode, setMode] = useState<FilaRapidaMode>('prioritarias');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedIdent, setSelectedIdent] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [readerOpen, setReaderOpen] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [parsedGuia, setParsedGuia] = useState<ParsedGuiaSummary | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const queue = useMemo(() => {
    const withLink = failedCities.filter((c) => Boolean(getSafeHref(c.portalUrl)));
    if (initialCityId) {
      const target = failedCities.find((c) => c.city.id === initialCityId);
      return target ? [target] : [];
    }
    if (mode === 'prioritarias') {
      return withLink
        .filter((c) => PRIORITY_IDS.has(c.city.id))
        .sort((a, b) => a.city.nome.localeCompare(b.city.nome, 'pt-BR'));
    }
    if (mode === 'maiores') {
      return [...withLink].sort((a, b) => {
        if (b.imoveis.length !== a.imoveis.length) return b.imoveis.length - a.imoveis.length;
        return a.city.nome.localeCompare(b.city.nome, 'pt-BR');
      });
    }
    return [...withLink].sort((a, b) => a.city.nome.localeCompare(b.city.nome, 'pt-BR'));
  }, [failedCities, mode, initialCityId]);

  const safeIndex = queue.length === 0 ? 0 : Math.min(currentIndex, queue.length - 1);
  const current = queue[safeIndex] ?? null;

  const identOptions = useMemo(() => {
    if (!current) return [];
    const items: Array<{ label: string; value: string }> = [];
    const seen = new Set<string>();
    for (const tit of current.titularesLista) {
      if (tit.documento && !seen.has(tit.documento)) {
        seen.add(tit.documento);
        items.push({ label: `CNPJ/CPF · ${tit.documento}`, value: tit.documento });
      }
      if (items.length >= 10) break;
    }
    for (const im of current.imoveis) {
      if (im.cadastroPrefeitura && !seen.has(im.cadastroPrefeitura)) {
        seen.add(im.cadastroPrefeitura);
        items.push({ label: `Cad. · ${im.cadastroPrefeitura}`, value: im.cadastroPrefeitura });
      }
      if (items.length >= 16) break;
    }
    return items;
  }, [current]);

  useEffect(() => {
    if (!open) return;
    setCurrentIndex(0);
    setUploadError(null);
    setParsedGuia(null);
    setPasteText('');
  }, [open, mode, initialCityId]);

  useEffect(() => {
    setSelectedIdent(identOptions[0]?.value ?? '');
  }, [current?.city.id, identOptions]);

  const quickParsed = useMemo(() => parsePastedText(pasteText), [pasteText]);

  if (!open) return null;

  const completedInQueue = queue.filter((c) => Boolean(progressMap[c.city.id])).length;
  const pct = queue.length > 0 ? Math.round((completedInQueue / queue.length) * 100) : 0;
  const safeHref = current ? getSafeHref(current.portalUrl) : null;
  const currentStatus = current ? progressMap[current.city.id] : undefined;

  async function copyValue(key: string, value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1500);
    } catch {
      // Área de transferência indisponível neste contexto
    }
  }

  function markAndAdvance(status: FilaRapidaStatus) {
    if (!current) return;
    onUpdateProgress(current.city.id, status);
    if (queue.length > 1) {
      const nextPendingIdx = queue.findIndex(
        (c, idx) => idx > safeIndex && !progressMap[c.city.id] && c.city.id !== current.city.id,
      );
      if (nextPendingIdx >= 0) {
        setCurrentIndex(nextPendingIdx);
      } else if (safeIndex < queue.length - 1) {
        setCurrentIndex(safeIndex + 1);
      }
    }
  }

  async function handleGuiaUpload(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setUploading(true);
    setUploadError(null);
    setParsedGuia(null);
    try {
      const mimeType =
        file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');
      const base64Data = await fileToBase64(file);
      const response = await fetch('/api/memorial/ler-guia-ia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName: file.name,
          mimeType,
          base64Data,
          sourceLabel: current ? `${current.city.nome}/${current.city.uf}` : 'Fila Rápida',
        }),
      });
      const analysis = (await response.json()) as MemorialDocumentAnalysis & { error?: string };
      if (!response.ok) {
        throw new Error(analysis.error || 'Não foi possível ler o arquivo.');
      }

      let savedToMemorial = false;
      try {
        const existingRaw = localStorage.getItem(MEMORIAL_STORAGE_KEY);
        const existing = existingRaw ? (JSON.parse(existingRaw) as unknown[]) : [];
        const nextList = Array.isArray(existing) ? [analysis, ...existing] : [analysis];
        localStorage.setItem(MEMORIAL_STORAGE_KEY, JSON.stringify(nextList));
        savedToMemorial = true;
      } catch {
        savedToMemorial = false;
      }

      setParsedGuia({
        fileName: analysis.fileName || file.name,
        municipioUf: analysis.fields.municipioUf?.value ?? null,
        inscricao: analysis.fields.inscricaoImobiliaria?.value ?? null,
        valor: analysis.fields.valorLiquido?.value ?? analysis.fields.valorIntegral?.value ?? null,
        vencimento: analysis.fields.dataVencimento?.value ?? null,
        linhaDigitavel: analysis.fields.linhaDigitavel?.value ?? null,
        pixCopiaECola: analysis.fields.pixCopiaECola?.value ?? null,
        savedToMemorial,
      });

      if (current) {
        onUpdateProgress(current.city.id, 'BAIXOU');
      }
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Falha ao analisar a guia.');
    } finally {
      setUploading(false);
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fila rápida de consulta"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[92vh] w-full max-w-[640px] flex-col overflow-hidden rounded-xl border border-[var(--border)] bg-[var(--surface)] shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <ListChecks className="h-4.5 w-4.5 text-[var(--accent-primary)]" />
            <h2 className="text-[15px] font-semibold text-[var(--text)]">
              Fila rápida (100% no navegador)
            </h2>
          </div>
          <button
            type="button"
            aria-label="Fechar"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--muted)] hover:bg-[var(--surface-hover)] hover:text-[var(--text)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="space-y-4 overflow-y-auto px-5 py-4 text-[12.5px]">
          {/* Mode selector + progress */}
          {!initialCityId && (
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {(
                [
                  {
                    key: 'prioritarias',
                    title: '4 prioritárias',
                    sub: 'VG, Rib. das Neves, Itabuna, Carambeí',
                  },
                  {
                    key: 'maiores',
                    title: 'Maiores por CNPJ',
                    sub: 'Nova Mutum, Mineiros, F. Beltrão...',
                  },
                  {
                    key: 'todas',
                    title: 'Todas com link',
                    sub: 'Ordem alfabética completa',
                  },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.key}
                  type="button"
                  onClick={() => setMode(opt.key)}
                  className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                    mode === opt.key
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-primary)]/8 ring-1 ring-[var(--accent-primary)]/25'
                      : 'border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--surface-hover)]'
                  }`}
                >
                  <p className="text-[12px] font-semibold text-[var(--text)]">{opt.title}</p>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--muted)]">{opt.sub}</p>
                </button>
              ))}
            </div>
          )}

          {/* Barra de progresso */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11.5px] text-[var(--muted)]">
              <span className="font-mono tabular-nums">
                {completedInQueue}/{queue.length} concluídas ({pct}%)
              </span>
              {completedInQueue > 0 && (
                <button
                  type="button"
                  onClick={onResetProgress}
                  className="inline-flex items-center gap-1 font-medium text-[var(--muted)] hover:text-[var(--text)]"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Zerar</span>
                </button>
              )}
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
              <div
                className="h-full rounded-full bg-[var(--emerald)] transition-all"
                style={{ width: `${pct}%` }}
              />
            </div>
          </div>

          {/* Cidade ativa */}
          {!current ? (
            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-raised)]/40 p-6 text-center text-[var(--muted)]">
              Nenhuma cidade com link direto neste filtro.
            </div>
          ) : (
            <div className="space-y-3 rounded-lg border border-[var(--border)] bg-[var(--surface-raised)]/35 p-4">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-[11px] font-semibold text-[var(--muted)] tabular-nums">
                      #{safeIndex + 1}/{queue.length}
                    </span>
                    <h3 className="text-[16px] font-semibold text-[var(--text)]">
                      {current.city.nome}/{current.city.uf}
                    </h3>
                    {currentStatus && (
                      <span
                        className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10.5px] font-semibold ${
                          currentStatus === 'BAIXOU' || currentStatus === 'SEM_DEBITO'
                            ? 'border-[var(--emerald)]/35 bg-[var(--emerald)]/10 text-[var(--emerald)]'
                            : 'border-[var(--danger)]/35 bg-[var(--danger)]/10 text-[var(--danger)]'
                        }`}
                      >
                        <CheckCircle2 className="h-3 w-3" />
                        {currentStatus === 'BAIXOU'
                          ? 'Guia baixada'
                          : currentStatus === 'SEM_DEBITO'
                            ? 'Sem débito'
                            : 'Fora do ar'}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 font-mono text-[11px] text-[var(--muted)] tabular-nums">
                    {current.titularesLista.length} CNPJ
                    {current.titularesLista.length === 1 ? '' : 's'} · {current.imoveis.length}{' '}
                    {current.imoveis.length === 1 ? 'imóvel' : 'imóveis'} · {current.motivoCurto}
                  </p>
                </div>

                {queue.length > 1 && (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Cidade anterior"
                      disabled={safeIndex <= 0}
                      onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="Próxima cidade"
                      disabled={safeIndex >= queue.length - 1}
                      onClick={() => setCurrentIndex((i) => Math.min(queue.length - 1, i + 1))}
                      className="inline-flex h-7 w-7 items-center justify-center rounded border border-[var(--border)] bg-[var(--surface)] text-[var(--text)] hover:bg-[var(--surface-hover)] disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                )}
              </div>

              {/* Selecionar CNPJ/Cadastro */}
              {identOptions.length > 0 && (
                <div className="space-y-1.5">
                  <span className="text-[11px] font-medium text-[var(--muted)]">
                    Dado para colar (Ctrl+V) no portal
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {identOptions.map((opt) => {
                      const active = selectedIdent === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          onClick={() => {
                            setSelectedIdent(opt.value);
                            void copyValue(`chip-${opt.value}`, opt.value);
                          }}
                          className={`inline-flex items-center gap-1 rounded border px-2 py-1 font-mono text-[11px] tabular-nums transition-colors ${
                            active
                              ? 'border-[var(--blue)] bg-[var(--blue-bg)] text-[var(--blue)] font-semibold'
                              : 'border-[var(--border)] bg-[var(--surface)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                          }`}
                        >
                          {copiedKey === `chip-${opt.value}` ? (
                            <Check className="h-3 w-3 text-[var(--emerald)]" />
                          ) : (
                            <Copy className="h-3 w-3 opacity-60" />
                          )}
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Ação principal: Copiar + Abrir */}
              <div className="flex flex-wrap items-center gap-2 pt-1">
                {safeHref && (
                  <a
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      if (selectedIdent) void copyValue('main-open', selectedIdent);
                    }}
                    className="inline-flex h-9 items-center gap-2 rounded-lg bg-[var(--accent-primary)] px-4 text-[12.5px] font-semibold text-white hover:bg-[var(--accent-hover)]"
                  >
                    <ExternalLink className="h-4 w-4" />
                    <span>
                      {copiedKey === 'main-open'
                        ? 'Copiado e aberto!'
                        : selectedIdent
                          ? 'Copiar + Abrir portal'
                          : 'Abrir portal'}
                    </span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => markAndAdvance('BAIXOU')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-[var(--emerald)]/40 bg-[var(--emerald)]/10 px-3 text-[12px] font-semibold text-[var(--emerald)] hover:bg-[var(--emerald)]/18"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>Guia baixada</span>
                </button>

                <button
                  type="button"
                  onClick={() => markAndAdvance('SEM_DEBITO')}
                  className="inline-flex h-9 items-center rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 text-[12px] font-medium text-[var(--text)] hover:bg-[var(--surface-hover)]"
                >
                  Sem débito
                </button>

                <button
                  type="button"
                  onClick={() => markAndAdvance('FORA_DO_AR')}
                  className="inline-flex h-9 items-center rounded-lg border border-[var(--danger)]/35 bg-[var(--danger)]/8 px-3 text-[12px] font-medium text-[var(--danger)] hover:bg-[var(--danger)]/15"
                >
                  Fora do ar
                </button>
              </div>
            </div>
          )}

          {/* Leitor rápido de guia (PDF/Imagem/Texto) */}
          <div className="overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)]">
            <button
              type="button"
              onClick={() => setReaderOpen((prev) => !prev)}
              className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-[12.5px] font-semibold text-[var(--text)] hover:bg-[var(--surface-hover)]"
            >
              <span className="inline-flex items-center gap-2">
                <FileText className="h-4 w-4 text-[var(--blue)]" />
                <span>Extrair dados da guia baixada (PDF, imagem ou texto)</span>
              </span>
              <span className="text-[11px] font-normal text-[var(--muted)]">
                {readerOpen ? 'Ocultar' : 'Abrir'}
              </span>
            </button>

            {readerOpen && (
              <div className="space-y-3 border-t border-[var(--border)] p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={uploading}
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--blue)] px-3 text-[12px] font-semibold text-white hover:opacity-90 disabled:opacity-55"
                  >
                    {uploading ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Upload className="h-3.5 w-3.5" />
                    )}
                    <span>{uploading ? 'Lendo guia...' : 'Enviar PDF ou imagem'}</span>
                  </button>
                  <span className="text-[11px] text-[var(--muted)]">
                    Lê valor, vencimento e linha digitável e salva também no Memorial.
                  </span>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="application/pdf,image/*"
                    onChange={(e) => void handleGuiaUpload(e)}
                    className="hidden"
                  />
                </div>

                {uploadError && (
                  <p className="text-[11.5px] font-medium text-[var(--danger)]">{uploadError}</p>
                )}

                {parsedGuia && (
                  <div className="space-y-1.5 rounded-md border border-[var(--emerald)]/35 bg-[var(--emerald)]/8 p-3 text-[12px]">
                    <p className="font-semibold text-[var(--emerald)]">
                      {parsedGuia.fileName}{' '}
                      {parsedGuia.savedToMemorial ? '· salvo no Memorial' : ''}
                    </p>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11.5px]">
                      <span>
                        Valor: <strong className="font-mono">{parsedGuia.valor || '—'}</strong>
                      </span>
                      <span>
                        Venc.:{' '}
                        <strong className="font-mono">{parsedGuia.vencimento || '—'}</strong>
                      </span>
                      <span>
                        Inscrição:{' '}
                        <strong className="font-mono">{parsedGuia.inscricao || '—'}</strong>
                      </span>
                      <span>
                        Cidade: <strong>{parsedGuia.municipioUf || '—'}</strong>
                      </span>
                    </div>
                    {parsedGuia.linhaDigitavel && (
                      <div className="flex items-center justify-between gap-2 pt-1">
                        <span className="truncate font-mono text-[11px] text-[var(--text)]">
                          {parsedGuia.linhaDigitavel}
                        </span>
                        <button
                          type="button"
                          onClick={() => void copyValue('linha', parsedGuia.linhaDigitavel!)}
                          className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px] font-medium"
                        >
                          {copiedKey === 'linha' ? (
                            <Check className="h-3 w-3 text-[var(--emerald)]" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                          <span>{copiedKey === 'linha' ? 'Copiado' : 'Copiar'}</span>
                        </button>
                      </div>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="text-[11px] font-medium text-[var(--muted)]">
                    Ou cole aqui o texto copiado da guia/tela (leitura instantânea)
                  </label>
                  <textarea
                    rows={3}
                    value={pasteText}
                    onChange={(e) => setPasteText(e.target.value)}
                    placeholder="Cole o texto do boleto ou da tela do portal..."
                    className="w-full rounded-md border border-[var(--border-primary)] bg-[var(--page)] p-2 text-[12px] text-[var(--text)] placeholder:text-[var(--muted)] focus:border-[var(--accent-primary)] focus:outline-none"
                  />
                  {(quickParsed.valores.length > 0 ||
                    quickParsed.datas.length > 0 ||
                    quickParsed.linhasDigitaveis.length > 0) && (
                    <div className="space-y-1 rounded-md border border-[var(--border)] bg-[var(--surface-raised)]/50 p-2.5 text-[11.5px]">
                      {quickParsed.valores.length > 0 && (
                        <p>
                          Valores:{' '}
                          <strong className="font-mono">{quickParsed.valores.join(' · ')}</strong>
                        </p>
                      )}
                      {quickParsed.datas.length > 0 && (
                        <p>
                          Datas:{' '}
                          <strong className="font-mono">{quickParsed.datas.join(' · ')}</strong>
                        </p>
                      )}
                      {quickParsed.linhasDigitaveis.map((linha) => (
                        <div key={linha} className="flex items-center justify-between gap-2">
                          <span className="truncate font-mono">{linha}</span>
                          <button
                            type="button"
                            onClick={() => void copyValue(`txt-${linha}`, linha)}
                            className="inline-flex shrink-0 items-center gap-1 rounded border border-[var(--border)] bg-[var(--surface)] px-2 py-0.5 text-[11px]"
                          >
                            {copiedKey === `txt-${linha}` ? (
                              <Check className="h-3 w-3 text-[var(--emerald)]" />
                            ) : (
                              <Copy className="h-3 w-3" />
                            )}
                            <span>{copiedKey === `txt-${linha}` ? 'Copiado' : 'Copiar'}</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
