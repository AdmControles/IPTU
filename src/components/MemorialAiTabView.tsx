import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Database,
  Download,
  Edit3,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  History,
  Lock,
  Printer,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  XCircle,
} from 'lucide-react';
import {
  MEMORIAL_ANNUAL_FRANCHISE_LIMIT,
  MEMORIAL_FIELD_SPECS,
  MEMORIAL_PILOT_TARGET_COUNT,
  MEMORIAL_SLA_AUTO_RATE,
  MEMORIAL_SLA_CRITICAL_ACCURACY,
  MEMORIAL_SLA_GENERAL_ACCURACY,
  type MemorialDocumentAnalysis,
  type MemorialDocumentOverallStatus,
  type MemorialFieldCategory,
  type MemorialFieldKey,
} from '../types/memorial.ts';
import { formatBRL, formatDateBR } from '../utils/formatters.ts';
import {
  buildMemorialCsvExport,
  evaluateMemorialDocument,
  parseNumericMonetary,
} from '../utils/memorialValidator.ts';
import type { BoletoEmissaoResult } from './BoletosChecklistSection.tsx';

const STORAGE_KEY = 'memorial_ia_analyses_v1';

interface MemorialAiTabViewProps {
  globalSearch?: string;
  sharedEmittedByShareKey?: Record<string, BoletoEmissaoResult>;
}

type StatusFilter = 'TODOS' | MemorialDocumentOverallStatus;

interface SessionFileCache {
  mimeType: string;
  base64Data: string;
  objectUrl: string;
  fileName: string;
}

function fileToBase64(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Falha ao ler arquivo local.'));
    reader.readAsDataURL(file);
  });
}

function getStatusBadgeMeta(status: MemorialDocumentOverallStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'APROVADO_AUTO':
      return {
        label: 'Aprovado Auto',
        className: 'border-emerald-500/30 bg-emerald-500/10 text-[var(--emerald)]',
      };
    case 'APROVADO_REVISADO':
      return {
        label: 'Aprovado c/ Revisão',
        className: 'border-[var(--blue-border)] bg-[var(--blue-bg)] text-[var(--blue)]',
      };
    case 'BLOQUEADO_REVISAO':
      return {
        label: 'Bloqueio Preventivo',
        className: 'border-amber-500/35 bg-amber-500/10 text-[var(--orange)]',
      };
    case 'REJEITADO':
      return {
        label: 'Rejeitado (Sem Cobrança)',
        className: 'border-red-500/30 bg-red-500/10 text-[var(--danger)]',
      };
  }
}

function formatDateTimeBR(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatFieldDisplayValue(
  key: MemorialFieldKey,
  value: string | null,
  valueType: 'text' | 'currency' | 'date' | 'integer' | 'enum',
): string {
  if (!value) return 'NÃO RECONHECIDO';
  if (valueType === 'currency') {
    const num = parseNumericMonetary(value);
    return num !== null ? formatBRL(num) : value;
  }
  if (valueType === 'date') {
    return formatDateBR(value);
  }
  if (key === 'tipoOpcao') {
    if (value === 'COTA_UNICA') return 'Cota Única';
    if (value === 'PARCELA') return 'Parcelamento / Parcela';
  }
  return value;
}

export function MemorialAiTabView({
  globalSearch = '',
  sharedEmittedByShareKey = {},
}: MemorialAiTabViewProps) {
  const [documents, setDocuments] = useState<MemorialDocumentAnalysis[]>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved) as MemorialDocumentAnalysis[];
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });

  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('TODOS');
  const [localSearch, setLocalSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'TODAS' | MemorialFieldCategory>('TODAS');
  const [processingFiles, setProcessingFiles] = useState<string[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [editingFieldKey, setEditingFieldKey] = useState<MemorialFieldKey | null>(null);
  const [editingValue, setEditingValue] = useState('');
  const [editingNote, setEditingNote] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const sessionFilesRef = useRef<Record<string, SessionFileCache>>({});

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(documents.slice(0, 120)));
    } catch {
      // Ignore quota exceeded
    }
  }, [documents]);

  useEffect(() => {
    if (documents.length === 0) {
      setSelectedDocId(null);
      return;
    }
    if (!selectedDocId || !documents.some((d) => d.id === selectedDocId)) {
      setSelectedDocId(documents[0].id);
    }
  }, [documents, selectedDocId]);

  useEffect(() => {
    return () => {
      Object.values(sessionFilesRef.current).forEach((entry) => {
        URL.revokeObjectURL(entry.objectUrl);
      });
    };
  }, []);

  const availableEmittedPdfs = useMemo(() => {
    return Object.entries(sharedEmittedByShareKey)
      .filter(([, res]) => Boolean(res?.pdfProxyUrl))
      .map(([shareKey, res]) => ({
        shareKey,
        label: shareKey.replace(/[:_]+/g, ' · '),
        url: res.pdfProxyUrl!,
      }));
  }, [sharedEmittedByShareKey]);

  const metrics = useMemo(() => {
    const totalProcessed = documents.length;
    const franchiseConsumed = documents.filter((d) => d.consumesFranchise).length;
    const franchiseRemaining = Math.max(0, MEMORIAL_ANNUAL_FRANCHISE_LIMIT - franchiseConsumed);
    const pilotCount = documents.filter((d) => d.overallStatus !== 'REJEITADO').length;
    const autoApprovedCount = documents.filter((d) => d.overallStatus === 'APROVADO_AUTO').length;
    const blockedCount = documents.filter((d) => d.overallStatus === 'BLOQUEADO_REVISAO').length;
    const rejectedCount = documents.filter((d) => d.overallStatus === 'REJEITADO').length;

    const validDocs = documents.filter((d) => d.overallStatus !== 'REJEITADO');
    const avgCriticalAcc =
      validDocs.length > 0
        ? validDocs.reduce((acc, d) => acc + d.criticalAccuracyPct, 0) / validDocs.length
        : 0;
    const avgGeneralAcc =
      validDocs.length > 0
        ? validDocs.reduce((acc, d) => acc + d.generalAccuracyPct, 0) / validDocs.length
        : 0;
    const autoRate =
      validDocs.length > 0 ? (autoApprovedCount / validDocs.length) * 100 : 0;

    return {
      totalProcessed,
      franchiseConsumed,
      franchiseRemaining,
      pilotCount,
      autoApprovedCount,
      blockedCount,
      rejectedCount,
      avgCriticalAcc,
      avgGeneralAcc,
      autoRate,
    };
  }, [documents]);

  const normalizedQuery = (localSearch || globalSearch).trim().toLowerCase();

  const filteredDocuments = useMemo(() => {
    return documents.filter((doc) => {
      if (statusFilter !== 'TODOS' && doc.overallStatus !== statusFilter) return false;
      if (!normalizedQuery) return true;
      const haystack = [
        doc.fileName,
        doc.sha256Hash,
        doc.fields.municipioUf?.value,
        doc.fields.inscricaoImobiliaria?.value,
        doc.fields.contribuinte?.value,
        doc.matchedProperty?.nomeImovel,
        doc.matchedProperty?.codigoProcesso,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    });
  }, [documents, statusFilter, normalizedQuery]);

  const selectedDoc = useMemo(
    () => documents.find((d) => d.id === selectedDocId) ?? null,
    [documents, selectedDocId],
  );

  const selectedSessionFile = selectedDoc ? sessionFilesRef.current[selectedDoc.id] ?? null : null;

  const processSingleFile = useCallback(
    async (file: File | Blob, fileName: string, sourceLabel: string, replaceDocId?: string) => {
      const mimeType = file.type || (fileName.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/png');
      const base64Data = await fileToBase64(file);

      const response = await fetch('/api/memorial/ler-guia-ia', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          fileName,
          mimeType,
          base64Data,
          sourceLabel,
          isReprocess: Boolean(replaceDocId),
        }),
      });

      const payload = (await response.json()) as MemorialDocumentAnalysis & { error?: string };
      if (!response.ok) {
        throw new Error(payload.error || `Falha ao analisar "${fileName}".`);
      }

      const objectUrl = URL.createObjectURL(file);
      sessionFilesRef.current[payload.id] = {
        mimeType,
        base64Data,
        objectUrl,
        fileName,
      };

      setDocuments((prev) => {
        if (replaceDocId) {
          const old = prev.find((d) => d.id === replaceDocId);
          const merged: MemorialDocumentAnalysis = {
            ...payload,
            reprocessCount: (old?.reprocessCount ?? 0) + 1,
            auditTrail: [...(old?.auditTrail ?? []), ...payload.auditTrail],
          };
          return [merged, ...prev.filter((d) => d.id !== replaceDocId)];
        }
        return [payload, ...prev];
      });
      setSelectedDocId(payload.id);
    },
    [],
  );

  async function handleFilesSelected(fileList: FileList | File[]) {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setUploadError(null);
    const names = files.map((f) => f.name);
    setProcessingFiles((prev) => [...prev, ...names]);

    for (const file of files) {
      try {
        await processSingleFile(file, file.name, 'Upload manual (PDF/Imagem)');
      } catch (err) {
        setUploadError(err instanceof Error ? err.message : `Erro ao processar ${file.name}.`);
      } finally {
        setProcessingFiles((prev) => prev.filter((n) => n !== file.name));
      }
    }
  }

  async function handleAnalyzeEmittedPortalPdf(entry: { shareKey: string; label: string; url: string }) {
    setUploadError(null);
    const tempName = `${entry.label}.pdf`;
    setProcessingFiles((prev) => [...prev, tempName]);
    try {
      const resp = await fetch(entry.url);
      if (!resp.ok) {
        throw new Error('Não foi possível baixar o PDF emitido para leitura por IA.');
      }
      const blob = await resp.blob();
      await processSingleFile(
        blob,
        `${entry.shareKey.replace(/[^a-zA-Z0-9_-]/g, '_')}.pdf`,
        `Portal municipal emitido · ${entry.label}`,
      );
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Erro ao carregar PDF do portal.');
    } finally {
      setProcessingFiles((prev) => prev.filter((n) => n !== tempName));
    }
  }

  async function handleReprocessSelected() {
    if (!selectedDoc) return;
    const cached = sessionFilesRef.current[selectedDoc.id];
    if (!cached) {
      setUploadError(
        'O binário original não está mais na memória da sessão atual. Envie o arquivo novamente para reprocessar.',
      );
      return;
    }

    setUploadError(null);
    setProcessingFiles((prev) => [...prev, cached.fileName]);
    try {
      const byteChars = atob(cached.base64Data);
      const byteNumbers = new Array<number>(byteChars.length);
      for (let i = 0; i < byteChars.length; i++) {
        byteNumbers[i] = byteChars.charCodeAt(i);
      }
      const blob = new Blob([new Uint8Array(byteNumbers)], { type: cached.mimeType });
      await processSingleFile(blob, cached.fileName, selectedDoc.sourceLabel, selectedDoc.id);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Falha ao reprocessar documento.');
    } finally {
      setProcessingFiles((prev) => prev.filter((n) => n !== cached.fileName));
    }
  }

  function handleSaveFieldRevision(doc: MemorialDocumentAnalysis, key: MemorialFieldKey) {
    const trimmed = editingValue.trim();
    const newVal = trimmed === '' ? null : trimmed;

    const updatedFields = {
      ...doc.fields,
      [key]: {
        ...doc.fields[key],
        value: newVal,
        status: newVal ? ('REVISADO_HUMANO' as const) : ('NAO_RECONHECIDO' as const),
        confidence: newVal ? 100 : 0,
        reviewNote: editingNote.trim() || 'Ajustado manualmente na conferência (Humano no circuito).',
      },
    };

    const evaluated = evaluateMemorialDocument(
      updatedFields,
      doc.overallStatus === 'REJEITADO' ? undefined : doc.overallStatus,
    );

    const newEvent = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      timestampIso: new Date().toISOString(),
      action: 'REVISAO_HUMANA' as const,
      actor: 'Analista Real Estate',
      detail: `Campo "${doc.fields[key].label}" revisado: "${doc.fields[key].aiOriginalValue ?? 'NÃO RECONHECIDO'}" → "${newVal ?? 'NÃO RECONHECIDO'}"${editingNote.trim() ? ` (${editingNote.trim()})` : ''}.`,
      consumesFranchise: false,
    };

    const nextConsumes =
      evaluated.overallStatus === 'APROVADO_AUTO' || evaluated.overallStatus === 'APROVADO_REVISADO';

    setDocuments((prev) =>
      prev.map((d) =>
        d.id === doc.id
          ? {
              ...d,
              fields: evaluated.fields,
              validations: evaluated.validations,
              matchedProperty: evaluated.matchedProperty,
              criticalAccuracyPct: evaluated.criticalAccuracyPct,
              generalAccuracyPct: evaluated.generalAccuracyPct,
              unrecognizedCount: evaluated.unrecognizedCount,
              blockingReasonCount: evaluated.blockingReasonCount,
              overallStatus: evaluated.overallStatus,
              consumesFranchise: nextConsumes,
              auditTrail: [...d.auditTrail, newEvent],
            }
          : d,
      ),
    );
    setEditingFieldKey(null);
    setEditingValue('');
    setEditingNote('');
  }

  function handleApproveManually(doc: MemorialDocumentAnalysis) {
    const newEvent = {
      id: `${Date.now()}-approve`,
      timestampIso: new Date().toISOString(),
      action: 'APROVACAO_MANUAL' as const,
      actor: 'Analista Real Estate',
      detail:
        doc.blockingReasonCount > 0
          ? `Aprovação formal com ressalva (${doc.blockingReasonCount} pendência(s) assumida(s) na conferência).`
          : 'Conferência concluída e guia homologada para provisionamento/pagamento.',
      consumesFranchise: true,
    };

    setDocuments((prev) =>
      prev.map((d) =>
        d.id === doc.id
          ? {
              ...d,
              overallStatus: 'APROVADO_REVISADO',
              consumesFranchise: true,
              auditTrail: [...d.auditTrail, newEvent],
            }
          : d,
      ),
    );
  }

  function handleRejectReading(doc: MemorialDocumentAnalysis) {
    const newEvent = {
      id: `${Date.now()}-reject`,
      timestampIso: new Date().toISOString(),
      action: 'REJEICAO_LEITURA' as const,
      actor: 'Analista Real Estate',
      detail: 'Leitura rejeitada por divergência/qualidade insuficiente — não faturável (0 consumo de franquia).',
      consumesFranchise: false,
    };

    setDocuments((prev) =>
      prev.map((d) =>
        d.id === doc.id
          ? {
              ...d,
              overallStatus: 'REJEITADO',
              consumesFranchise: false,
              auditTrail: [...d.auditTrail, newEvent],
            }
          : d,
      ),
    );
  }

  function handleExportCsv() {
    if (documents.length === 0) return;
    const csv = buildMemorialCsvExport(documents);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `memorial-leitura-ia-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleExportJson() {
    if (documents.length === 0) return;
    const payload = {
      memorialVersao: '1.0 | 25/08/2026',
      exportadoEmIso: new Date().toISOString(),
      resumoFranquia: {
        limiteAnual: MEMORIAL_ANNUAL_FRANCHISE_LIMIT,
        consumoEfetivo: metrics.franchiseConsumed,
        saldoRestante: metrics.franchiseRemaining,
        pilotoHomologacao: `${metrics.pilotCount}/${MEMORIAL_PILOT_TARGET_COUNT}`,
        acuraciaCriticosPct: Number(metrics.avgCriticalAcc.toFixed(1)),
        automacaoSemIntervencaoPct: Number(metrics.autoRate.toFixed(1)),
      },
      documentos: documents,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `memorial-auditoria-ia-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  function handlePrintReport() {
    window.print();
  }

  async function handleCopy(id: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      // Clipboard blocked
    }
  }

  const pilotPct = Math.min(100, (metrics.pilotCount / MEMORIAL_PILOT_TARGET_COUNT) * 100);
  const franchisePct = Math.min(
    100,
    (metrics.franchiseConsumed / MEMORIAL_ANNUAL_FRANCHISE_LIMIT) * 100,
  );

  return (
    <div className="flex h-full flex-col overflow-y-auto bg-[var(--surface-canvas)] p-4 sm:p-6">
      <div className="mx-auto w-full max-w-[1440px] space-y-5">
        {/* Cabeçalho e Ações de Exportação */}
        <section className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4 sm:p-5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--accent-border)] bg-[var(--accent-soft)] px-2 py-0.5 text-[11px] font-bold tracking-wide text-[var(--blue)] uppercase">
                <Sparkles className="h-3.5 w-3.5" />
                Memorial Técnico · Escopo IA 2026
              </span>
              <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-secondary)]">
                Motor: gemini-4-hydrogen
              </span>
            </div>
            <h1 className="font-display text-lg font-bold text-[var(--text-primary)] sm:text-xl">
              Leitura Estruturada de Guias por IA, Validação &amp; Homologação
            </h1>
            <p className="max-w-3xl text-xs leading-relaxed text-[var(--text-secondary)]">
              Extração auditável do Dicionário Mínimo (22 campos) para guias de IPTU em PDF ou
              imagem — inclusive guias baixadas manualmente de portais com CAPTCHA/login — com trava
              para não inferir campos ausentes, validação determinística, hash SHA-256 e controle de
              franquia por entrega efetiva.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={documents.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-[var(--emerald)]" />
              Exportar CSV
            </button>
            <button
              type="button"
              onClick={handleExportJson}
              disabled={documents.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5 text-[var(--blue)]" />
              JSON + SHA-256
            </button>
            <button
              type="button"
              onClick={handlePrintReport}
              disabled={documents.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle)] px-3 text-xs font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] disabled:cursor-not-allowed disabled:opacity-45"
            >
              <Printer className="h-3.5 w-3.5" />
              Relatório PDF
            </button>
            {documents.length > 0 && (
              confirmClear ? (
                <div className="inline-flex items-center gap-1 rounded-lg border border-red-500/35 bg-red-500/10 px-2 py-1">
                  <span className="text-[11px] font-medium text-[var(--danger)]">Confirmar?</span>
                  <button
                    type="button"
                    onClick={() => {
                      setDocuments([]);
                      setSelectedDocId(null);
                      setConfirmClear(false);
                    }}
                    className="rounded bg-[var(--danger)] px-2 py-0.5 text-[11px] font-semibold text-white"
                  >
                    Limpar
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="px-1.5 text-[11px] text-[var(--text-secondary)] hover:underline"
                  >
                    Cancelar
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-primary)] px-2.5 text-xs font-medium text-[var(--text-muted)] transition-colors hover:border-red-500/40 hover:text-[var(--danger)]"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Limpar fila
                </button>
              )
            )}
          </div>
        </section>

        {/* KPIs de Governança, Franquia e ANS do Memorial */}
        <section
          aria-label="Indicadores de Governança e ANS do Memorial"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
        >
          <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span className="font-semibold">Franquia Anual de Leituras IA</span>
              <span className="font-mono text-[11px]">Seção 4</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">
                {metrics.franchiseConsumed}
                <span className="text-xs font-normal text-[var(--text-muted)]">
                  {' '}
                  / {MEMORIAL_ANNUAL_FRANCHISE_LIMIT.toLocaleString('pt-BR')}
                </span>
              </span>
              <span className="text-xs font-semibold text-[var(--emerald)]">
                Saldo: {metrics.franchiseRemaining.toLocaleString('pt-BR')}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--accent-primary)] transition-all"
                style={{ width: `${franchisePct}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              Rejeitadas ({metrics.rejectedCount}) e bloqueadas ({metrics.blockedCount}) não consomem franquia.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span className="font-semibold">Acurácia Campos Críticos</span>
              <span className="font-mono text-[11px]">Meta ≥ {MEMORIAL_SLA_CRITICAL_ACCURACY}%</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span
                className={`font-mono text-xl font-bold tabular-nums ${
                  metrics.totalProcessed === 0
                    ? 'text-[var(--text-primary)]'
                    : metrics.avgCriticalAcc >= MEMORIAL_SLA_CRITICAL_ACCURACY
                      ? 'text-[var(--emerald)]'
                      : 'text-[var(--orange)]'
                }`}
              >
                {metrics.totalProcessed > 0 ? `${metrics.avgCriticalAcc.toFixed(1)}%` : '—'}
              </span>
              <span className="text-xs text-[var(--text-secondary)]">
                Geral:{' '}
                <strong className="font-mono">
                  {metrics.totalProcessed > 0 ? `${metrics.avgGeneralAcc.toFixed(1)}%` : '—'}
                </strong>{' '}
                (≥ {MEMORIAL_SLA_GENERAL_ACCURACY}%)
              </span>
            </div>
            <p className="mt-3 text-[11px] text-[var(--text-muted)]">
              Campos críticos abaixo do limiar sofrem bloqueio preventivo automático.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span className="font-semibold">Automação sem Intervenção</span>
              <span className="font-mono text-[11px]">Meta ≥ {MEMORIAL_SLA_AUTO_RATE}%</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span
                className={`font-mono text-xl font-bold tabular-nums ${
                  metrics.totalProcessed === 0
                    ? 'text-[var(--text-primary)]'
                    : metrics.autoRate >= MEMORIAL_SLA_AUTO_RATE
                      ? 'text-[var(--emerald)]'
                      : 'text-[var(--blue)]'
                }`}
              >
                {metrics.totalProcessed > 0 ? `${metrics.autoRate.toFixed(1)}%` : '—'}
              </span>
              <span className="text-xs text-[var(--text-secondary)]">
                {metrics.autoApprovedCount} auto · {metrics.blockedCount} em revisão
              </span>
            </div>
            <p className="mt-3 text-[11px] text-[var(--text-muted)]">
              Exceções ficam retidas para conferência humana rastreável.
            </p>
          </div>

          <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
            <div className="flex items-center justify-between text-xs text-[var(--text-muted)]">
              <span className="font-semibold">Piloto de Homologação</span>
              <span className="font-mono text-[11px]">Seção 8</span>
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="font-mono text-xl font-bold text-[var(--text-primary)] tabular-nums">
                {metrics.pilotCount}
                <span className="text-xs font-normal text-[var(--text-muted)]">
                  {' '}
                  / {MEMORIAL_PILOT_TARGET_COUNT} guias
                </span>
              </span>
              <span className="text-xs font-semibold text-[var(--blue)]">
                {pilotPct.toFixed(0)}%
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--surface-subtle)]">
              <div
                className="h-full rounded-full bg-[var(--emerald)] transition-all"
                style={{ width: `${pilotPct}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] text-[var(--text-muted)]">
              Amostra mínima exigida antes do aceite técnico comercial.
            </p>
          </div>
        </section>

        {/* Área de Upload e Entrada de Guias */}
        <section className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setDragActive(true);
              }}
              onDragLeave={() => setDragActive(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDragActive(false);
                if (e.dataTransfer.files?.length) {
                  void handleFilesSelected(e.dataTransfer.files);
                }
              }}
              className={`lg:col-span-2 flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-5 py-6 text-center transition-colors ${
                dragActive
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-soft)]'
                  : 'border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
                multiple
                onChange={(e) => {
                  if (e.target.files?.length) {
                    void handleFilesSelected(e.target.files);
                    e.target.value = '';
                  }
                }}
                className="hidden"
              />
              <Upload className="h-7 w-7 text-[var(--blue)]" strokeWidth={1.7} />
              <p className="mt-2 text-sm font-semibold text-[var(--text-primary)]">
                Arraste guias de IPTU em PDF ou imagem, ou selecione do computador
              </p>
              <p className="mt-1 text-xs text-[var(--text-muted)]">
                Ideal para validar boletos oficiais ou extrair dados de guias baixadas manualmente
                de prefeituras bloqueadas por CAPTCHA/login (PDF, PNG, JPG, WEBP até 10 MB).
              </p>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--accent-primary)] px-3.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--accent-hover)]"
                >
                  <Upload className="h-3.5 w-3.5" />
                  Selecionar arquivos
                </button>
                {processingFiles.length > 0 && (
                  <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent-border)] bg-[var(--accent-soft)] px-3 py-1 text-xs font-medium text-[var(--blue)]">
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                    Lendo {processingFiles.length} arquivo(s) com IA...
                  </span>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] p-4">
              <div>
                <h2 className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-[var(--text-primary)] uppercase">
                  <FileCheck2 className="h-4 w-4 text-[var(--blue)]" />
                  Testar c/ Guias Emitidas no App
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[var(--text-muted)]">
                  Puxe diretamente qualquer guia oficial já gerada na aba{' '}
                  <strong>Pagamento de Guias</strong> para validar a acurácia da extração por IA.
                </p>
              </div>

              {availableEmittedPdfs.length === 0 ? (
                <div className="mt-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-card)] p-3 text-[11px] text-[var(--text-muted)]">
                  Nenhuma guia emitida na sessão ainda. Consulte/emita um boleto em{' '}
                  <strong>Pagamento de Guias</strong> ou faça upload de um PDF ao lado.
                </div>
              ) : (
                <div className="mt-3 max-h-28 space-y-1.5 overflow-y-auto pr-1">
                  {availableEmittedPdfs.map((entry) => (
                    <button
                      key={entry.shareKey}
                      type="button"
                      onClick={() => void handleAnalyzeEmittedPortalPdf(entry)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] px-2.5 py-1.5 text-left text-xs transition-colors hover:bg-[var(--surface-hover)]"
                    >
                      <span className="truncate font-medium text-[var(--text-primary)]">
                        {entry.label}
                      </span>
                      <span className="shrink-0 font-semibold text-[var(--blue)]">Ler IA →</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {uploadError && (
            <div
              role="alert"
              className="mt-3 flex items-start gap-2 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-[var(--danger)]"
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{uploadError}</span>
            </div>
          )}
        </section>

        {/* Área Principal: Fila de Documentos + Conferência Detalhada */}
        {documents.length === 0 ? (
          <section className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] px-6 py-12 text-center">
            <div className="mx-auto max-w-lg space-y-2.5">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full border border-[var(--accent-border)] bg-[var(--accent-soft)] text-[var(--blue)]">
                <ClipboardCheck className="h-5 w-5" />
              </div>
              <h2 className="text-base font-bold text-[var(--text-primary)]">
                Nenhuma guia submetida para leitura por IA ainda
              </h2>
              <p className="text-xs leading-relaxed text-[var(--text-secondary)]">
                Envie um ou mais PDFs de guias de IPTU acima para iniciar a extração dos 22 campos
                do Memorial Técnico, geração de hash SHA-256, vínculo cadastral automático e
                checagem das regras de bloqueio preventivo.
              </p>
            </div>
          </section>
        ) : (
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            {/* Coluna Esquerda: Lista / Fila */}
            <aside className="lg:col-span-4 flex flex-col rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)]">
              <div className="space-y-2.5 border-b border-[var(--border-subtle)] p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-xs font-bold tracking-wide text-[var(--text-primary)] uppercase">
                    Lote Analisado ({filteredDocuments.length})
                  </h2>
                  <span className="text-[11px] text-[var(--text-muted)]">
                    Clique para auditar
                  </span>
                </div>

                <input
                  type="search"
                  value={localSearch}
                  onChange={(e) => setLocalSearch(e.target.value)}
                  placeholder="Filtrar por arquivo, cidade, inscrição ou imóvel..."
                  className="h-8 w-full rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] px-3 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
                />

                <div className="flex flex-wrap gap-1">
                  {(
                    [
                      ['TODOS', `Todas (${documents.length})`],
                      ['BLOQUEADO_REVISAO', `Bloqueadas (${metrics.blockedCount})`],
                      ['APROVADO_AUTO', `Auto (${metrics.autoApprovedCount})`],
                      ['REJEITADO', `Rejeitadas (${metrics.rejectedCount})`],
                    ] as Array<[StatusFilter, string]>
                  ).map(([val, lbl]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setStatusFilter(val)}
                      className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                        statusFilter === val
                          ? 'bg-[var(--accent-primary)] text-white'
                          : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                      }`}
                    >
                      {lbl}
                    </button>
                  ))}
                </div>
              </div>

              <div className="max-h-[720px] divide-y divide-[var(--border-subtle)] overflow-y-auto">
                {filteredDocuments.length === 0 ? (
                  <p className="p-4 text-center text-xs text-[var(--text-muted)]">
                    Nenhuma guia corresponde ao filtro atual.
                  </p>
                ) : (
                  filteredDocuments.map((doc) => {
                    const active = doc.id === selectedDoc?.id;
                    const badge = getStatusBadgeMeta(doc.overallStatus);
                    const valLiq = parseNumericMonetary(doc.fields.valorLiquido?.value);

                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() => {
                          setSelectedDocId(doc.id);
                          setEditingFieldKey(null);
                          setShowPreview(false);
                        }}
                        className={`flex w-full flex-col gap-1.5 p-3.5 text-left transition-colors ${
                          active
                            ? 'bg-[var(--accent-soft)]'
                            : 'hover:bg-[var(--surface-hover)]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-1 text-xs font-bold text-[var(--text-primary)]">
                            {doc.fileName}
                          </span>
                          <span
                            className={`shrink-0 rounded border px-1.5 py-0.5 text-[10px] font-semibold ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
                          <span className="truncate">
                            {doc.fields.municipioUf?.value || 'Município n/i'} · Insc.{' '}
                            <strong className="font-mono">
                              {doc.fields.inscricaoImobiliaria?.value || '—'}
                            </strong>
                          </span>
                          <span className="font-mono font-bold text-[var(--text-primary)]">
                            {valLiq !== null ? formatBRL(valLiq) : '—'}
                          </span>
                        </div>

                        <div className="flex items-center justify-between text-[10.5px] text-[var(--text-muted)]">
                          <span>
                            Críticos: <strong className="font-mono">{doc.criticalAccuracyPct.toFixed(1)}%</strong>
                            {doc.blockingReasonCount > 0 && (
                              <span className="ml-1.5 font-semibold text-[var(--orange)]">
                                · {doc.blockingReasonCount} bloqueio(s)
                              </span>
                            )}
                          </span>
                          <span className="font-mono">
                            {doc.consumesFranchise ? '1 franquia' : '0 franquia'}
                          </span>
                        </div>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>

            {/* Coluna Direita: Auditoria Detalhada da Guia */}
            <div className="lg:col-span-8 space-y-4">
              {selectedDoc && (
                <>
                  {/* Cabeçalho do Documento Selecionado */}
                  <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <FileText className="h-4 w-4 shrink-0 text-[var(--blue)]" />
                          <h3 className="truncate text-sm font-bold text-[var(--text-primary)]">
                            {selectedDoc.fileName}
                          </h3>
                          <span
                            className={`rounded border px-2 py-0.5 text-[11px] font-semibold ${
                              getStatusBadgeMeta(selectedDoc.overallStatus).className
                            }`}
                          >
                            {getStatusBadgeMeta(selectedDoc.overallStatus).label}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[var(--text-muted)]">
                          <span>Origem: {selectedDoc.sourceLabel}</span>
                          <span>·</span>
                          <span>Motor: {selectedDoc.engineVersion}</span>
                          <span>·</span>
                          <span>Tempo: {(selectedDoc.processingMs / 1000).toFixed(1)}s</span>
                          <span>·</span>
                          <span className="font-semibold text-[var(--text-secondary)]">
                            {selectedDoc.consumesFranchise
                              ? 'Consome 1 unidade de franquia'
                              : 'Não faturável (sem consumo de franquia)'}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-0.5">
                          <span className="font-mono text-[11px] text-[var(--text-muted)]">
                            SHA-256: {selectedDoc.sha256Hash.slice(0, 28)}...
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              void handleCopy(`sha-${selectedDoc.id}`, selectedDoc.sha256Hash)
                            }
                            className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]"
                          >
                            {copiedId === `sha-${selectedDoc.id}` ? (
                              <>
                                <Check className="h-3 w-3 text-[var(--emerald)]" />
                                Hash copiado
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                Copiar hash completo
                              </>
                            )}
                          </button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {selectedSessionFile && (
                          <button
                            type="button"
                            onClick={() => setShowPreview((p) => !p)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
                          >
                            <Eye className="h-3.5 w-3.5" />
                            {showPreview ? 'Ocultar guia' : 'Ver guia original'}
                          </button>
                        )}
                        {selectedSessionFile && (
                          <button
                            type="button"
                            onClick={() => void handleReprocessSelected()}
                            disabled={processingFiles.length > 0}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle)] px-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] disabled:opacity-45"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                            Reprocessar IA
                          </button>
                        )}
                        {selectedDoc.overallStatus !== 'APROVADO_REVISADO' &&
                          selectedDoc.overallStatus !== 'APROVADO_AUTO' && (
                            <button
                              type="button"
                              onClick={() => handleApproveManually(selectedDoc)}
                              className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-[var(--emerald)] px-3 text-xs font-semibold text-white hover:opacity-90"
                            >
                              <CheckCircle2 className="h-3.5 w-3.5" />
                              Homologar guia
                            </button>
                          )}
                        {selectedDoc.overallStatus !== 'REJEITADO' && (
                          <button
                            type="button"
                            onClick={() => handleRejectReading(selectedDoc)}
                            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/10 px-2.5 text-xs font-semibold text-[var(--danger)] hover:bg-red-500/20"
                          >
                            <XCircle className="h-3.5 w-3.5" />
                            Rejeitar leitura
                          </button>
                        )}
                      </div>
                    </div>

                    {/* Preview Lado-a-Lado do Documento Original quando ativado */}
                    {showPreview && selectedSessionFile && (
                      <div className="mt-4 overflow-hidden rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]">
                        {selectedSessionFile.mimeType === 'application/pdf' ? (
                          <iframe
                            title={`Preview ${selectedDoc.fileName}`}
                            src={selectedSessionFile.objectUrl}
                            className="h-[420px] w-full"
                          />
                        ) : (
                          <img
                            src={selectedSessionFile.objectUrl}
                            alt={selectedDoc.fileName}
                            className="mx-auto max-h-[420px] object-contain p-2"
                          />
                        )}
                      </div>
                    )}

                    {/* Vínculo com Cadastro Interno MBRF */}
                    {selectedDoc.matchedProperty && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--blue-border)] bg-[var(--blue-bg)] px-3.5 py-2.5 text-xs">
                        <div className="flex items-center gap-2 text-[var(--blue)]">
                          <Database className="h-4 w-4 shrink-0" />
                          <span>
                            <strong>Imóvel MBRF vinculado:</strong>{' '}
                            {selectedDoc.matchedProperty.nomeImovel} ·{' '}
                            <span className="font-mono">
                              {selectedDoc.matchedProperty.codigoProcesso}
                            </span>{' '}
                            · Mat. {selectedDoc.matchedProperty.matricula} ·{' '}
                            {selectedDoc.matchedProperty.centroCusto}
                          </span>
                        </div>
                        <span className="rounded border border-[var(--blue-border)] bg-[var(--surface-card)] px-2 py-0.5 text-[10.5px] font-semibold text-[var(--blue)]">
                          {selectedDoc.matchedProperty.destinacao} ·{' '}
                          {selectedDoc.matchedProperty.portalConectado
                            ? 'Portal conectado'
                            : 'Portal bloqueado/manual'}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Validações Determinísticas & Bloqueio Preventivo */}
                  <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h4 className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-[var(--text-primary)] uppercase">
                        <ShieldAlert className="h-4 w-4 text-[var(--orange)]" />
                        Regras Determinísticas &amp; Bloqueio Preventivo (Seções 5 e 7)
                      </h4>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        {selectedDoc.validations.filter((v) => v.passed).length}/
                        {selectedDoc.validations.length} checagens aprovadas
                      </span>
                    </div>

                    <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                      {selectedDoc.validations.map((check) => (
                        <div
                          key={check.id}
                          className={`rounded-lg border px-3 py-2.5 text-xs ${
                            check.passed
                              ? 'border-emerald-500/25 bg-emerald-500/5'
                              : check.blocking
                                ? 'border-amber-500/35 bg-amber-500/10'
                                : 'border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
                              {check.passed ? (
                                <ShieldCheck className="h-3.5 w-3.5 text-[var(--emerald)]" />
                              ) : check.blocking ? (
                                <Lock className="h-3.5 w-3.5 text-[var(--orange)]" />
                              ) : (
                                <AlertTriangle className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                              )}
                              {check.title}
                            </span>
                            {!check.passed && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold uppercase ${
                                  check.blocking
                                    ? 'bg-amber-500/20 text-[var(--orange)]'
                                    : 'bg-[var(--surface-subtle)] text-[var(--text-muted)]'
                                }`}
                              >
                                {check.blocking ? `Bloqueio (${check.severity})` : check.severity}
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                            {check.message}
                          </p>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Dicionário Mínimo de Dados (22 Campos) + Humano no Circuito */}
                  <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)]">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] p-4">
                      <div>
                        <h4 className="text-xs font-bold tracking-wide text-[var(--text-primary)] uppercase">
                          Dicionário Mínimo de Dados &amp; Revisão Humana (Seção 6)
                        </h4>
                        <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
                          Campos ausentes não são inferidos pela IA; clique em Editar para ajustar ou
                          validar na conferência.
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {(
                          [
                            ['TODAS', 'Todos (22)'],
                            ['IDENTIFICACAO', 'Identificação'],
                            ['PAGAMENTO', 'Pagamento'],
                            ['LIQUIDACAO', 'Liquidação'],
                          ] as Array<['TODAS' | MemorialFieldCategory, string]>
                        ).map(([cat, lbl]) => (
                          <button
                            key={cat}
                            type="button"
                            onClick={() => setCategoryFilter(cat)}
                            className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
                              categoryFilter === cat
                                ? 'bg-[var(--accent-primary)] text-white'
                                : 'bg-[var(--surface-subtle)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)]'
                            }`}
                          >
                            {lbl}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full border-collapse text-left text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                            <th className="px-4 py-2.5">Campo</th>
                            <th className="px-4 py-2.5">Valor Extraído</th>
                            <th className="px-4 py-2.5 text-right">Confiança</th>
                            <th className="px-4 py-2.5">Status</th>
                            <th className="px-4 py-2.5 text-right">Revisão</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border-subtle)]">
                          {MEMORIAL_FIELD_SPECS.filter(
                            (spec) =>
                              categoryFilter === 'TODAS' || spec.category === categoryFilter,
                          ).map((spec) => {
                            const field = selectedDoc.fields[spec.key];
                            const isEditing = editingFieldKey === spec.key;

                            return (
                              <tr
                                key={spec.key}
                                className={
                                  field.status === 'BLOQUEADO'
                                    ? 'bg-amber-500/5'
                                    : field.status === 'NAO_RECONHECIDO' && spec.critical
                                      ? 'bg-red-500/5'
                                      : ''
                                }
                              >
                                <td className="px-4 py-2.5 align-top">
                                  <div className="font-medium text-[var(--text-primary)]">
                                    {spec.label}
                                    {spec.critical && (
                                      <span
                                        title="Campo crítico (Seção 9)"
                                        className="ml-1.5 rounded bg-[var(--accent-soft)] px-1 py-0.5 text-[10px] font-bold text-[var(--blue)]"
                                      >
                                        CRÍTICO
                                      </span>
                                    )}
                                  </div>
                                  {field.evidenceSnippet && (
                                    <div className="mt-0.5 line-clamp-1 font-mono text-[10.5px] text-[var(--text-muted)]">
                                      Evidência: “{field.evidenceSnippet}”
                                    </div>
                                  )}
                                </td>

                                <td className="px-4 py-2.5 align-top">
                                  {isEditing ? (
                                    <div className="space-y-1.5">
                                      <input
                                        type="text"
                                        value={editingValue}
                                        onChange={(e) => setEditingValue(e.target.value)}
                                        placeholder="Valor conferido na guia..."
                                        className="h-7 w-full rounded border border-[var(--accent-primary)] bg-[var(--surface-card)] px-2 font-mono text-xs text-[var(--text-primary)] focus:outline-none"
                                      />
                                      <input
                                        type="text"
                                        value={editingNote}
                                        onChange={(e) => setEditingNote(e.target.value)}
                                        placeholder="Motivo/observação da revisão (opcional)"
                                        className="h-7 w-full rounded border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] px-2 text-[11px] text-[var(--text-secondary)] focus:outline-none"
                                      />
                                      <div className="flex gap-1.5">
                                        <button
                                          type="button"
                                          onClick={() => handleSaveFieldRevision(selectedDoc, spec.key)}
                                          className="rounded bg-[var(--accent-primary)] px-2.5 py-1 text-[11px] font-semibold text-white"
                                        >
                                          Salvar revisão
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => setEditingFieldKey(null)}
                                          className="rounded border border-[var(--border-primary)] px-2 py-1 text-[11px] text-[var(--text-secondary)]"
                                        >
                                          Cancelar
                                        </button>
                                      </div>
                                    </div>
                                  ) : (
                                    <div>
                                      <span
                                        className={`font-mono text-xs break-all ${
                                          field.value
                                            ? 'font-semibold text-[var(--text-primary)]'
                                            : 'italic text-[var(--text-muted)]'
                                        }`}
                                      >
                                        {formatFieldDisplayValue(
                                          spec.key,
                                          field.value,
                                          spec.valueType,
                                        )}
                                      </span>
                                      {field.status === 'REVISADO_HUMANO' &&
                                        field.aiOriginalValue !== field.value && (
                                          <div className="mt-0.5 text-[10.5px] text-[var(--text-muted)]">
                                            Original IA:{' '}
                                            <span className="font-mono">
                                              {field.aiOriginalValue ?? 'NÃO RECONHECIDO'}
                                            </span>
                                          </div>
                                        )}
                                    </div>
                                  )}
                                </td>

                                <td className="px-4 py-2.5 text-right align-top font-mono tabular-nums">
                                  <span
                                    className={
                                      field.confidence >= 99
                                        ? 'font-semibold text-[var(--emerald)]'
                                        : field.confidence >= 95
                                          ? 'text-[var(--text-primary)]'
                                          : field.confidence > 0
                                            ? 'font-semibold text-[var(--orange)]'
                                            : 'text-[var(--text-muted)]'
                                    }
                                  >
                                    {field.confidence.toFixed(1)}%
                                  </span>
                                </td>

                                <td className="px-4 py-2.5 align-top">
                                  {field.status === 'RECONHECIDO' && (
                                    <span className="inline-block rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--emerald)]">
                                      Reconhecido
                                    </span>
                                  )}
                                  {field.status === 'REVISADO_HUMANO' && (
                                    <span className="inline-block rounded bg-[var(--blue-bg)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--blue)]">
                                      Revisado Humano
                                    </span>
                                  )}
                                  {field.status === 'BLOQUEADO' && (
                                    <span className="inline-block rounded bg-amber-500/15 px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--orange)]">
                                      Bloqueado
                                    </span>
                                  )}
                                  {field.status === 'NAO_RECONHECIDO' && (
                                    <span className="inline-block rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--text-muted)]">
                                      Não reconhecido
                                    </span>
                                  )}
                                </td>

                                <td className="px-4 py-2.5 text-right align-top">
                                  {!isEditing && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingFieldKey(spec.key);
                                        setEditingValue(field.value ?? '');
                                        setEditingNote(field.reviewNote ?? '');
                                      }}
                                      className="inline-flex items-center gap-1 rounded border border-[var(--border-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
                                    >
                                      <Edit3 className="h-3 w-3" />
                                      Editar
                                    </button>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>

                  {/* Trilha Auditável Imutável */}
                  <div className="rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
                    <h4 className="mb-3 flex items-center gap-1.5 text-xs font-bold tracking-wide text-[var(--text-primary)] uppercase">
                      <History className="h-4 w-4 text-[var(--blue)]" />
                      Histórico Auditável do Processamento (Seção 5 e 13)
                    </h4>
                    <ol className="space-y-2 border-l-2 border-[var(--border-subtle)] pl-4">
                      {selectedDoc.auditTrail.map((ev) => (
                        <li key={ev.id} className="text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] text-[var(--text-muted)]">
                              {formatDateTimeBR(ev.timestampIso)}
                            </span>
                            <span className="rounded bg-[var(--surface-subtle)] px-1.5 py-0.5 text-[10.5px] font-semibold text-[var(--text-primary)]">
                              {ev.action}
                            </span>
                            <span className="text-[11px] font-medium text-[var(--blue)]">
                              {ev.actor}
                            </span>
                            {ev.consumesFranchise && (
                              <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-[var(--emerald)]">
                                +1 Franquia
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                            {ev.detail}
                          </p>
                        </li>
                      ))}
                    </ol>
                  </div>
                </>
              )}
            </div>
          </section>
        )}
      </div>
    </div>
  );
}
