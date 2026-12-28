import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Globe,
  Info,
  Printer,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  buildBrowserVerificationGuide,
  buildContestacaoComEvidenciaText,
  buildPlainExplanation,
  buildWhyContestBulletPoints,
  downloadDossieHtml,
  type EvidenciaContestacaoItem,
  formatConsultadoEmBR,
  printDossieViaIframe,
} from '../utils/evidenciaDossie.ts';
import { formatBRL } from '../utils/formatters.ts';
import { DateSourceProofBox } from './EvidenciaTabView.tsx';

interface EvidenciaModalProps {
  item: EvidenciaContestacaoItem | null;
  onClose: () => void;
}

export function EvidenciaModal({ item, onClose }: EvidenciaModalProps) {
  const [copiedId, setCopiedId] = useState<'browserUrl' | 'cadastro' | 'texto' | null>(null);

  useEffect(() => {
    setCopiedId(null);
  }, [item]);

  useEffect(() => {
    if (!item) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const ev = item.evidencia;
  const guide = buildBrowserVerificationGuide(item);
  const portalHref = guide.browserUrl;
  const plainSummary = buildPlainExplanation(item);
  const bulletPoints = buildWhyContestBulletPoints(item);

  const valorOrig = item.valorOriginal ?? item.valorAtual ?? 0;
  const valorAtual = item.valorAtual ?? valorOrig;
  const valorEnc = item.valorEncargos ?? 0;
  const valorMulta = item.valorMulta ?? 0;
  const valorJuros =
    item.valorJurosCorrecao ?? Math.max(0, Math.round((valorEnc - valorMulta) * 100) / 100);
  const diaWord = item.diasAposVencimento === 1 ? 'dia' : 'dias';

  async function handleCopy(kind: 'browserUrl' | 'cadastro' | 'texto', content: string) {
    if (!content) return;
    try {
      await navigator.clipboard.writeText(content);
      setCopiedId(kind);
      window.setTimeout(() => setCopiedId((prev) => (prev === kind ? null : prev)), 2200);
    } catch {
      // Clipboard blocked in restricted frames
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="evidencia-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5"
    >
      <div
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
      />

      <div className="animate-popover-in @container relative z-10 flex max-h-[92dvh] w-full max-w-[820px] flex-col overflow-hidden rounded-xl border border-[var(--border-primary)] bg-[var(--surface-card)] shadow-[var(--shadow)]">
        {/* Cabeçalho */}
        <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] px-4 py-3.5 sm:px-6">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 rounded px-2 py-0.5 text-[11px] font-bold tracking-wide uppercase ${
                  item.disponibilizadaAposVencimento
                    ? 'border border-[var(--orange)]/40 bg-[var(--orange)]/10 text-[var(--orange)]'
                    : 'border border-[var(--blue-border)] bg-[var(--blue-bg)] text-[var(--blue)]'
                }`}
              >
                {item.disponibilizadaAposVencimento ? (
                  <AlertTriangle className="h-3 w-3 shrink-0" />
                ) : (
                  <ShieldCheck className="h-3 w-3 shrink-0" />
                )}
                <span>
                  {item.disponibilizadaAposVencimento
                    ? 'Motivo claro para contestação · Guia liberada após o vencimento'
                    : 'Conferência no Site Oficial da Prefeitura'}
                </span>
              </span>

              {item.municipio && (
                <span className="text-[11.5px] font-medium text-[var(--text-muted)]">
                  {item.municipio}
                </span>
              )}
            </div>

            <h2
              id="evidencia-modal-title"
              className="text-[16px] font-bold text-[var(--text-primary)] break-words"
            >
              {item.tributo}
              {item.cadastro ? ` · Cadastro ${item.cadastro}` : ''}
              {item.guiaRecolhimento ? ` · Guia ${item.guiaRecolhimento}` : ''}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de evidência"
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] text-[var(--text-muted)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Corpo rolável */}
        <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4 sm:p-6">
          {/* 1. Explicação direta e concreta em linguagem simples */}
          <section aria-label="Motivo claro e concreto" className="space-y-3">
            <div
              className={`rounded-lg border px-4 py-3.5 text-[13px] leading-relaxed ${
                item.disponibilizadaAposVencimento
                  ? 'border-[var(--orange)]/45 bg-[var(--orange)]/8 text-[var(--text-primary)]'
                  : 'border-[var(--blue-border)] bg-[var(--blue-bg)] text-[var(--text-primary)]'
              }`}
            >
              <p className="font-bold text-[13.5px]">
                {item.disponibilizadaAposVencimento
                  ? 'Por que você pode contestar esta cobrança:'
                  : 'Resumo da situação desta guia:'}
              </p>
              <p className="mt-1">{plainSummary}</p>

              <ul className="mt-2.5 list-disc space-y-1 pl-5 text-[12.5px] text-[var(--text-secondary)]">
                {bulletPoints.map((point, index) => (
                  <li key={index}>{point}</li>
                ))}
              </ul>
            </div>

            <div className="grid grid-cols-1 gap-3 @xl:grid-cols-3">
              <div className="min-w-0 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] p-3.5">
                <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                  Data de Vencimento
                </p>
                <p className="mt-1 font-mono text-[18px] font-bold whitespace-nowrap tabular-nums text-[var(--text-primary)]">
                  {item.vencimento || '—'}
                </p>
                <p className="mt-1 text-[11.5px] text-[var(--text-secondary)]">
                  Prazo original para pagar sem multa
                </p>
              </div>

              <div
                className={`min-w-0 rounded-lg border p-3.5 ${
                  item.disponibilizadaAposVencimento
                    ? 'border-[var(--orange)]/45 bg-[var(--orange)]/5'
                    : 'border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]'
                }`}
              >
                <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                  Quando ficou disponível no site
                </p>
                <p
                  className={`mt-1 font-mono text-[18px] font-bold whitespace-nowrap tabular-nums ${
                    item.disponibilizadaAposVencimento
                      ? 'text-[var(--orange)]'
                      : 'text-[var(--blue)]'
                  }`}
                >
                  {item.dataEmissao || 'Não informada'}
                </p>
                <p className="mt-1 text-[11.5px] text-[var(--text-secondary)]">
                  Data em que a Prefeitura liberou a guia
                </p>
              </div>

              <div
                className={`min-w-0 rounded-lg border p-3.5 ${
                  item.disponibilizadaAposVencimento
                    ? 'border-[var(--orange)]/45 bg-[var(--orange)]/5'
                    : 'border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]'
                }`}
              >
                <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                  Diferença e Impacto
                </p>
                <p
                  className={`mt-1 font-mono text-[18px] font-bold whitespace-nowrap tabular-nums ${
                    item.disponibilizadaAposVencimento
                      ? 'text-[var(--orange)]'
                      : valorEnc > 0
                        ? 'text-[var(--orange)]'
                        : 'text-[var(--emerald)]'
                  }`}
                >
                  {item.disponibilizadaAposVencimento && item.diasAposVencimento !== null
                    ? `+${item.diasAposVencimento} ${diaWord} após venc.`
                    : valorEnc > 0
                      ? `+${formatBRL(valorEnc)} em encargos`
                      : 'Dentro do prazo'}
                </p>
                <p className="mt-1 font-mono text-[11.5px] tabular-nums text-[var(--text-secondary)]">
                  {valorEnc > 0
                    ? `Acréscimos: +${formatBRL(valorEnc)}`
                    : `Valor da guia: ${formatBRL(valorAtual)}`}
                </p>
              </div>
            </div>

            {valorEnc > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] px-3.5 py-2 text-[12px] text-[var(--text-secondary)]">
                <span className="whitespace-nowrap">
                  Valor original:{' '}
                  <strong className="font-mono tabular-nums text-[var(--text-primary)]">
                    {formatBRL(valorOrig)}
                  </strong>
                </span>
                <span className="whitespace-nowrap">
                  Multa:{' '}
                  <strong className="font-mono tabular-nums text-[var(--orange)]">
                    {formatBRL(valorMulta)}
                  </strong>
                </span>
                <span className="whitespace-nowrap">
                  Juros e correção:{' '}
                  <strong className="font-mono tabular-nums text-[var(--orange)]">
                    {formatBRL(valorJuros)}
                  </strong>
                </span>
                <span className="whitespace-nowrap">
                  Total cobrado hoje:{' '}
                  <strong className="font-mono tabular-nums text-[var(--text-primary)]">
                    {formatBRL(valorAtual)}
                  </strong>
                </span>
              </div>
            )}
          </section>

          {/* 2. Botão Portal + Passo a passo simples para conferir no site da Prefeitura */}
          <section
            aria-label="Como conferir no site da Prefeitura"
            className="space-y-3 rounded-lg border border-[var(--blue-border)] bg-[var(--blue-bg)]/50 p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 shrink-0 text-[var(--blue)]" />
                <h3 className="text-[12.5px] font-bold text-[var(--text-primary)]">
                  Como confirmar no site oficial da Prefeitura
                </h3>
              </div>

              {guide.cadastroParaDigitar && (
                <button
                  type="button"
                  onClick={() => void handleCopy('cadastro', guide.cadastroParaDigitar!)}
                  className="inline-flex h-7 items-center gap-1.5 rounded border border-[var(--border-primary)] bg-[var(--surface-card)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
                >
                  {copiedId === 'cadastro' ? (
                    <>
                      <Check className="h-3 w-3 text-[var(--emerald)]" />
                      <span>Cadastro copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3 w-3 text-[var(--blue)]" />
                      <span>Copiar cadastro ({guide.cadastroParaDigitar})</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {portalHref && (
              <div className="flex flex-col gap-2 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] p-2.5 sm:flex-row sm:items-center">
                <span className="min-w-0 flex-1 select-all text-[12px] leading-snug text-[var(--blue)] break-all">
                  {portalHref}
                </span>

                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleCopy('browserUrl', portalHref)}
                    className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] px-3 text-[11.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
                  >
                    {copiedId === 'browserUrl' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[var(--emerald)]" />
                        <span>Endereço copiado!</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 text-[var(--blue)]" />
                        <span>Copiar link</span>
                      </>
                    )}
                  </button>

                  <a
                    href={portalHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3 text-[11.5px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    <span>Abrir Portal da Prefeitura</span>
                  </a>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <p className="text-[11.5px] font-semibold text-[var(--text-primary)]">
                Passo a passo na tela ({guide.portalLabel}):
              </p>
              <ol className="list-decimal space-y-1.5 pl-5 text-[12.5px] leading-relaxed text-[var(--text-primary)]">
                {guide.steps.map((step, index) => (
                  <li key={index}>{step}</li>
                ))}
              </ol>
            </div>

            {guide.observacaoTela && (
              <div className="flex items-start gap-2 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-[var(--blue)]" />
                <p>{guide.observacaoTela}</p>
              </div>
            )}
          </section>

          {/* 3. Dados do Imóvel e da Guia */}
          <section aria-label="Dados da guia" className="space-y-2">
            <h3 className="text-[11.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Dados da Guia Consultada
            </h3>

            <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] text-[12px]">
              <div className="grid grid-cols-1 gap-1 px-3.5 py-2 @xl:grid-cols-[190px_minmax(0,1fr)] @xl:gap-3">
                <span className="font-semibold text-[var(--text-muted)]">Cidade</span>
                <span className="font-medium text-[var(--text-primary)]">
                  {item.municipio || '—'}
                </span>
              </div>

              {(item.contribuinte || item.documento) && (
                <div className="grid grid-cols-1 gap-1 px-3.5 py-2 @xl:grid-cols-[190px_minmax(0,1fr)] @xl:gap-3">
                  <span className="font-semibold text-[var(--text-muted)]">
                    Titular / Razão Social
                  </span>
                  <span className="text-[var(--text-primary)] break-words">
                    {item.contribuinte || '—'}
                    {item.documento ? (
                      <span className="ml-1.5 font-mono text-[11.5px] text-[var(--text-secondary)]">
                        ({item.documento})
                      </span>
                    ) : null}
                  </span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-1 px-3.5 py-2 @xl:grid-cols-[190px_minmax(0,1fr)] @xl:gap-3">
                <span className="font-semibold text-[var(--text-muted)]">Cadastro / Guia</span>
                <span className="font-mono text-[12px] text-[var(--text-primary)] break-all">
                  {item.cadastro || '—'}
                  {item.guiaRecolhimento ? ` · Guia ${item.guiaRecolhimento}` : ''}
                  {item.parcela ? ` · ${item.parcela}` : ''}
                </span>
              </div>

              {ev?.situacaoPortal && (
                <div className="grid grid-cols-1 gap-1 px-3.5 py-2 @xl:grid-cols-[190px_minmax(0,1fr)] @xl:gap-3">
                  <span className="font-semibold text-[var(--text-muted)]">Situação no site</span>
                  <span className="text-[var(--text-primary)] break-words">
                    {ev.situacaoPortal}
                  </span>
                </div>
              )}

              {ev?.consultadoEm && (
                <div className="grid grid-cols-1 gap-1 px-3.5 py-2 @xl:grid-cols-[190px_minmax(0,1fr)] @xl:gap-3">
                  <span className="font-semibold text-[var(--text-muted)]">Data da verificação</span>
                  <span className="font-mono text-[12px] tabular-nums text-[var(--text-primary)]">
                    {formatConsultadoEmBR(ev.consultadoEm)}
                  </span>
                </div>
              )}
            </div>
          </section>

          <DateSourceProofBox item={item} />
        </div>

        {/* Rodapé de ações amigável */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] px-4 py-3 sm:px-6">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopy('texto', buildContestacaoComEvidenciaText(item))}
              className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3 text-[11.5px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0"
            >
              {copiedId === 'texto' ? (
                <>
                  <Check className="h-3.5 w-3.5" />
                  <span>Texto copiado!</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copiar texto para contestação</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => downloadDossieHtml(item)}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 text-[11.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
            >
              <FileText className="h-3.5 w-3.5 text-[var(--blue)]" />
              <span>Baixar Comprovante (.html)</span>
            </button>

            <button
              type="button"
              onClick={() => {
                const ok = printDossieViaIframe(item);
                if (!ok) downloadDossieHtml(item);
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 text-[11.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
            >
              <Printer className="h-3.5 w-3.5 text-[var(--blue)]" />
              <span>Imprimir / Salvar PDF</span>
            </button>
          </div>

          {portalHref && (
            <a
              href={portalHref}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--blue-border)] bg-[var(--blue-bg)] px-3 text-[11.5px] font-semibold text-[var(--blue)] transition-colors hover:brightness-110 whitespace-nowrap shrink-0"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              <span>Abrir Site da Prefeitura</span>
            </a>
          )}
        </div>
      </div>
    </div>
  );
}
