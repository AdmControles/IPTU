import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Database,
  ExternalLink,
  FileText,
  Globe,
  Info,
  Printer,
  ShieldCheck,
} from 'lucide-react';
import {
  buildBrowserVerificationGuide,
  buildContestacaoComEvidenciaText,
  buildDateSourceAudit,
  buildPlainExplanation,
  buildWhyContestBulletPoints,
  downloadDossieHtml,
  type EvidenciaContestacaoItem,
  formatConsultadoEmBR,
  printDossieViaIframe,
} from '../utils/evidenciaDossie.ts';
import { formatBRL, isEmissaoAposVencimento } from '../utils/formatters.ts';
import {
  type BoletoOptionItem,
  buildEvidenciaFromBoletoItem,
} from './BoletosChecklistSection.tsx';

interface EvidenciaTabViewProps {
  items: BoletoOptionItem[];
}

export function getOverdueEvidenciaItems(items: BoletoOptionItem[]): BoletoOptionItem[] {
  const individual = items.filter((item) => !item.isUnifiedOption);
  const source = individual.length > 0 ? individual : items;
  return source.filter((item) => {
    const lateDays = isEmissaoAposVencimento(
      item.dataEmissaoIso || item.dataEmissao,
      item.vencimentoIso || item.vencimento,
    );
    const isLate = lateDays !== null && lateDays > 0;
    const hasEncargos = (item.valorEncargos ?? 0) > 0;
    return isLate || hasEncargos;
  });
}

export function EvidenciaTabView({ items }: EvidenciaTabViewProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>({});

  const overdueEntries = useMemo(() => {
    const filtered = getOverdueEvidenciaItems(items);
    const mapped = filtered.map((item) => {
      const lateDays = isEmissaoAposVencimento(
        item.dataEmissaoIso || item.dataEmissao,
        item.vencimentoIso || item.vencimento,
      );
      const evItem: EvidenciaContestacaoItem = buildEvidenciaFromBoletoItem(item, lateDays);
      return {
        item,
        evItem,
        lateDays,
        hasEncargos: (evItem.valorEncargos ?? 0) > 0,
      };
    });

    return mapped.sort((a, b) => {
      const scoreA = a.evItem.disponibilizadaAposVencimento ? 2 : 1;
      const scoreB = b.evItem.disponibilizadaAposVencimento ? 2 : 1;
      return scoreB - scoreA;
    });
  }, [items]);

  async function handleCopy(key: string, text: string) {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2200);
    } catch {
      // Clipboard blocked
    }
  }

  function toggleExpand(key: string) {
    setExpandedKeys((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  }

  // Quando estiver tudo em dia (sem pendências em atraso), exibe apenas a mensagem explicando o propósito da tela
  if (overdueEntries.length === 0) {
    return (
      <section
        aria-label="Propósito da aba Evidências"
        className="rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/35 px-6 py-10 text-center"
      >
        <div className="mx-auto max-w-[560px] space-y-2.5">
          <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-full border border-[var(--blue-border)] bg-[var(--blue-bg)] text-[var(--blue)]">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h2 className="text-[15px] font-bold text-[var(--text-primary)]">
            Tudo em dia — nenhuma pendência em atraso
          </h2>
          <p className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
            Esta aba reúne automaticamente provas e orientações claras sempre que houver
            pendências em atraso, cobrança de multa e juros ou guias liberadas pela Prefeitura
            após o vencimento, ajudando você a contestar valores indevidos. Como todas as guias
            deste filtro estão em dia, nenhuma evidência precisa ser contestada no momento.
          </p>
        </div>
      </section>
    );
  }

  const releasedAfterDueCount = overdueEntries.filter(
    (e) => e.evItem.disponibilizadaAposVencimento,
  ).length;

  return (
    <div className="@container space-y-4">
      {/* Resumo superior discreto */}
      <section
        aria-label="Resumo de pendências em atraso"
        className="rounded-lg border border-[var(--orange)]/40 bg-[var(--orange)]/8 px-4 py-3 @md:px-5"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[var(--orange)]" />
          <div className="min-w-0 space-y-0.5">
            <h2 className="text-[13.5px] font-bold text-[var(--orange)]">
              {overdueEntries.length}{' '}
              {overdueEntries.length === 1
                ? 'guia com pendência em atraso'
                : 'guias com pendências em atraso'}
              {releasedAfterDueCount > 0
                ? ` (${releasedAfterDueCount} liberada${releasedAfterDueCount === 1 ? '' : 's'} após o vencimento)`
                : ''}
            </h2>
            <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
              Clique em uma guia abaixo para expandir as evidências, o motivo concreto para
              contestação e os comprovantes prontos para download.
            </p>
          </div>
        </div>
      </section>

      {/* Lista minimizada de evidências (expande somente ao clicar) */}
      <section
        aria-label="Lista de evidências por guia em atraso"
        className="overflow-hidden rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]"
      >
        <div className="divide-y divide-[var(--border-subtle)]">
          {overdueEntries.map(({ item, evItem }) => {
            const isExpanded = Boolean(expandedKeys[item.key]);
            const isLate = evItem.disponibilizadaAposVencimento;
            const valorOrig = evItem.valorOriginal ?? evItem.valorAtual ?? 0;
            const valorAtual = evItem.valorAtual ?? valorOrig;
            const valorEnc = evItem.valorEncargos ?? 0;
            const valorMulta = evItem.valorMulta ?? 0;
            const valorJuros =
              evItem.valorJurosCorrecao ??
              Math.max(0, Math.round((valorEnc - valorMulta) * 100) / 100);
            const diaWord = evItem.diasAposVencimento === 1 ? 'dia' : 'dias';

            const guide = isExpanded ? buildBrowserVerificationGuide(evItem) : null;
            const plainSummary = isExpanded ? buildPlainExplanation(evItem) : '';
            const bulletPoints = isExpanded ? buildWhyContestBulletPoints(evItem) : [];
            const portalHref = guide?.browserUrl ?? null;

            return (
              <div key={item.key}>
                {/* Linha minimizada */}
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => toggleExpand(item.key)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors @md:px-5 ${
                    isExpanded
                      ? 'bg-[var(--orange)]/8'
                      : 'hover:bg-[var(--surface-hover)]/50'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-[var(--orange)]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--orange)]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
                        {evItem.tributo}
                        {evItem.contribuinte ? ` · ${evItem.contribuinte}` : ''}
                      </p>
                      <p className="truncate text-[11.5px] text-[var(--text-muted)]">
                        {evItem.cadastro ? `Cad. ${evItem.cadastro}` : ''}
                        {evItem.vencimento ? ` · Venc. ${evItem.vencimento}` : ''}
                        {isLate && evItem.diasAposVencimento !== null
                          ? ` · Liberada +${evItem.diasAposVencimento} ${diaWord} após vencimento`
                          : valorEnc > 0
                            ? ` · Acréscimos +${formatBRL(valorEnc)}`
                            : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[12.5px] font-semibold tabular-nums text-[var(--orange)] whitespace-nowrap">
                      {formatBRL(valorAtual)}
                    </span>
                    <span className="text-[11.5px] font-semibold text-[var(--blue)] whitespace-nowrap">
                      {isExpanded ? 'Fechar' : 'Ver evidência'}
                    </span>
                  </div>
                </button>

                {/* Conteúdo expandido da evidência */}
                {isExpanded && guide && (
                  <div className="space-y-4 border-t border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/35 p-4 @md:p-6">
                    {/* Motivo claro e concreto em linguagem não técnica */}
                    <div
                      className={`rounded-lg border px-4 py-3.5 text-[13px] leading-relaxed ${
                        isLate
                          ? 'border-[var(--orange)]/45 bg-[var(--orange)]/8 text-[var(--text-primary)]'
                          : 'border-[var(--blue-border)] bg-[var(--blue-bg)] text-[var(--text-primary)]'
                      }`}
                    >
                      <p className="text-[13.5px] font-bold">
                        {isLate
                          ? 'Por que você pode contestar esta cobrança:'
                          : 'Resumo da situação desta guia:'}
                      </p>
                      <p className="mt-1">{plainSummary}</p>
                      <ul className="mt-2.5 list-disc space-y-1 pl-5 text-[12.5px] text-[var(--text-secondary)]">
                        {bulletPoints.map((point, idx) => (
                          <li key={idx}>{point}</li>
                        ))}
                      </ul>
                    </div>

                    {/* Linha do tempo simples: Vencimento x Liberação x Impacto */}
                    <div className="grid grid-cols-1 gap-3 @xl:grid-cols-3">
                      <div className="rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] p-3.5">
                        <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                          Data de Vencimento
                        </p>
                        <p className="mt-1 font-mono text-[17px] font-bold tabular-nums text-[var(--text-primary)]">
                          {evItem.vencimento || '—'}
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                          Prazo para pagar sem multa
                        </p>
                      </div>

                      <div
                        className={`rounded-lg border p-3.5 ${
                          isLate
                            ? 'border-[var(--orange)]/45 bg-[var(--orange)]/5'
                            : 'border-[var(--border-primary)] bg-[var(--surface-card)]'
                        }`}
                      >
                        <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                          Quando ficou disponível no site
                        </p>
                        <p
                          className={`mt-1 font-mono text-[17px] font-bold tabular-nums ${
                            isLate ? 'text-[var(--orange)]' : 'text-[var(--blue)]'
                          }`}
                        >
                          {evItem.dataEmissao || 'Não informada'}
                        </p>
                        <p className="mt-0.5 text-[11.5px] text-[var(--text-secondary)]">
                          Data de liberação pela Prefeitura
                        </p>
                      </div>

                      <div
                        className={`rounded-lg border p-3.5 ${
                          isLate
                            ? 'border-[var(--orange)]/45 bg-[var(--orange)]/5'
                            : 'border-[var(--border-primary)] bg-[var(--surface-card)]'
                        }`}
                      >
                        <p className="text-[11px] font-semibold text-[var(--text-muted)] uppercase">
                          Diferença e Impacto
                        </p>
                        <p className="mt-1 font-mono text-[17px] font-bold tabular-nums text-[var(--orange)]">
                          {isLate && evItem.diasAposVencimento !== null
                            ? `+${evItem.diasAposVencimento} ${diaWord} após venc.`
                            : `+${formatBRL(valorEnc)} em encargos`}
                        </p>
                        <p className="mt-0.5 font-mono text-[11.5px] tabular-nums text-[var(--text-secondary)]">
                          Original {formatBRL(valorOrig)} → Hoje {formatBRL(valorAtual)}
                        </p>
                      </div>
                    </div>

                    {valorEnc > 0 && (
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-card)] px-3.5 py-2 text-[12px] text-[var(--text-secondary)]">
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
                        {evItem.evidencia?.consultadoEm && (
                          <span className="ml-auto font-mono text-[11px] text-[var(--text-muted)] whitespace-nowrap">
                            Consultado em {formatConsultadoEmBR(evItem.evidencia.consultadoEm)}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Passo a passo direto no Portal da Prefeitura */}
                    <div className="space-y-2.5 rounded-lg border border-[var(--blue-border)] bg-[var(--blue-bg)]/45 p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <Globe className="h-4 w-4 shrink-0 text-[var(--blue)]" />
                          <h4 className="text-[12.5px] font-bold text-[var(--text-primary)]">
                            Como confirmar diretamente no site oficial da Prefeitura
                          </h4>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          {guide.cadastroParaDigitar && (
                            <button
                              type="button"
                              onClick={() =>
                                void handleCopy(`${item.key}-cad`, guide.cadastroParaDigitar!)
                              }
                              className="inline-flex h-7 items-center gap-1.5 rounded border border-[var(--border-primary)] bg-[var(--surface-card)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] whitespace-nowrap"
                            >
                              {copiedKey === `${item.key}-cad` ? (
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

                          {portalHref && (
                            <a
                              href={portalHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-7 items-center gap-1.5 rounded bg-[var(--accent-primary)] px-2.5 text-[11px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap"
                            >
                              <ExternalLink className="h-3 w-3" />
                              <span>Abrir Portal da Prefeitura</span>
                            </a>
                          )}
                        </div>
                      </div>

                      <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-[var(--text-primary)]">
                        {guide.steps.map((step, index) => (
                          <li key={index}>{step}</li>
                        ))}
                      </ol>

                      {guide.observacaoTela && (
                        <div className="flex items-start gap-2 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 py-2 text-[11.5px] leading-relaxed text-[var(--text-secondary)]">
                          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--blue)]" />
                          <p>{guide.observacaoTela}</p>
                        </div>
                      )}
                    </div>

                    {/* Prova real de onde veio a data + passo a passo para ver no navegador */}
                    <DateSourceProofBox item={evItem} />

                    {/* Botões de comprovante */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopy(
                            `${item.key}-texto`,
                            buildContestacaoComEvidenciaText(evItem),
                          )
                        }
                        className="inline-flex h-8 items-center gap-1.5 rounded-md bg-[var(--accent-primary)] px-3 text-[11.5px] font-semibold text-white transition-colors hover:bg-[var(--accent-hover)] whitespace-nowrap shrink-0"
                      >
                        {copiedKey === `${item.key}-texto` ? (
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
                        onClick={() => downloadDossieHtml(evItem)}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 text-[11.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
                      >
                        <FileText className="h-3.5 w-3.5 text-[var(--blue)]" />
                        <span>Baixar Comprovante (.html)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const ok = printDossieViaIframe(evItem);
                          if (!ok) downloadDossieHtml(evItem);
                        }}
                        className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 text-[11.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)] whitespace-nowrap shrink-0"
                      >
                        <Printer className="h-3.5 w-3.5 text-[var(--blue)]" />
                        <span>Imprimir / Salvar PDF</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}

export function DateSourceProofBox({ item }: { item: EvidenciaContestacaoItem }) {
  const [showRawPayload, setShowRawPayload] = useState(false);
  const [copiedField, setCopiedField] = useState<'endpoint' | 'payload' | null>(null);
  const audit = buildDateSourceAudit(item);

  if (!audit.hasEvidence) return null;

  const dateKeyToken = audit.campoDataEmissao?.split('.').pop() || 'dataLancamento';
  const vencKeyToken = audit.campoDataVencimento?.split('.').pop() || 'vencimento';
  const payloadLines = audit.payloadBrutoJson ? audit.payloadBrutoJson.split('\n') : [];

  async function copyValue(kind: 'endpoint' | 'payload', value: string) {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(kind);
      window.setTimeout(() => setCopiedField((prev) => (prev === kind ? null : prev)), 2200);
    } catch {
      // Clipboard blocked
    }
  }

  return (
    <div className="space-y-3 rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Database className="h-4 w-4 shrink-0 text-[var(--blue)]" />
          <h4 className="text-[12.5px] font-bold text-[var(--text-primary)]">
            De onde veio a data {item.dataEmissao || audit.valorBrutoDataEmissao || 'informada'} (Prova Real da Prefeitura)
          </h4>
        </div>

        {audit.consultadoEm && (
          <span className="font-mono text-[11px] text-[var(--text-muted)]">
            Capturado em {formatConsultadoEmBR(audit.consultadoEm)}
          </span>
        )}
      </div>

      {/* Dados exatos de origem */}
      <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/50 text-[12px]">
        <div className="grid grid-cols-1 gap-1 px-3 py-2 @xl:grid-cols-[210px_minmax(0,1fr)] @xl:gap-3">
          <span className="font-semibold text-[var(--text-muted)]">Sistema da Prefeitura</span>
          <span className="font-medium text-[var(--text-primary)]">{audit.sistema}</span>
        </div>

        {audit.endpointUrl && (
          <div className="grid grid-cols-1 gap-1 px-3 py-2 @xl:grid-cols-[210px_minmax(0,1fr)] @xl:gap-3">
            <span className="font-semibold text-[var(--text-muted)]">
              Endereço oficial da resposta
            </span>
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <code className="min-w-0 flex-1 font-mono text-[11.5px] text-[var(--blue)] break-all">
                {audit.endpointUrl}
              </code>
              <button
                type="button"
                onClick={() => void copyValue('endpoint', audit.endpointUrl!)}
                className="inline-flex h-6 items-center gap-1 rounded border border-[var(--border-primary)] bg-[var(--surface-card)] px-2 text-[10.5px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)] shrink-0"
              >
                {copiedField === 'endpoint' ? (
                  <>
                    <Check className="h-3 w-3 text-[var(--emerald)]" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-[var(--blue)]" />
                    <span>Copiar URL</span>
                  </>
                )}
              </button>
            </div>
          </div>
        )}

        {(audit.campoDataEmissao || audit.valorBrutoDataEmissao) && (
          <div className="grid grid-cols-1 gap-1 px-3 py-2 @xl:grid-cols-[210px_minmax(0,1fr)] @xl:gap-3">
            <span className="font-semibold text-[var(--text-muted)]">
              Campo exato no arquivo do site
            </span>
            <span className="font-mono text-[12px] font-semibold text-[var(--orange)] break-all">
              {audit.campoDataEmissao || 'dataLancamento'} = &quot;
              {audit.valorBrutoDataEmissao || item.dataEmissao || '—'}&quot;
              {item.dataEmissao ? ` (${item.dataEmissao})` : ''}
            </span>
          </div>
        )}

        {(audit.campoDataVencimento || audit.valorBrutoDataVencimento) && (
          <div className="grid grid-cols-1 gap-1 px-3 py-2 @xl:grid-cols-[210px_minmax(0,1fr)] @xl:gap-3">
            <span className="font-semibold text-[var(--text-muted)]">
              Campo do vencimento no site
            </span>
            <span className="font-mono text-[12px] text-[var(--text-primary)] break-all">
              {audit.campoDataVencimento || 'vencimento'} = &quot;
              {audit.valorBrutoDataVencimento || item.vencimento || '—'}&quot;
              {item.vencimento ? ` (${item.vencimento})` : ''}
            </span>
          </div>
        )}

        {audit.registroId && (
          <div className="grid grid-cols-1 gap-1 px-3 py-2 @xl:grid-cols-[210px_minmax(0,1fr)] @xl:gap-3">
            <span className="font-semibold text-[var(--text-muted)]">
              ID interno na Prefeitura
            </span>
            <span className="font-mono text-[11.5px] text-[var(--text-primary)] break-all">
              {audit.registroId}
            </span>
          </div>
        )}

        {audit.hashSha256 && (
          <div className="grid grid-cols-1 gap-1 px-3 py-2 @xl:grid-cols-[210px_minmax(0,1fr)] @xl:gap-3">
            <span className="font-semibold text-[var(--text-muted)]">
              Assinatura SHA-256 da prova
            </span>
            <span className="font-mono text-[11px] text-[var(--text-secondary)] break-all">
              {audit.hashSha256}
            </span>
          </div>
        )}
      </div>

      {/* Caminho para o usuário enxergar com os próprios olhos no navegador */}
      {audit.browserInspectSteps.length > 0 && (
        <div className="space-y-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/35 p-3">
          <p className="text-[12px] font-bold text-[var(--text-primary)]">
            Como ver exatamente essa data com seus próprios olhos no site da Prefeitura:
          </p>
          <ol className="list-decimal space-y-1 pl-5 text-[12px] leading-relaxed text-[var(--text-secondary)]">
            {audit.browserInspectSteps.map((step, idx) => (
              <li key={idx}>{step}</li>
            ))}
          </ol>
        </div>
      )}

      {/* Payload bruto oficial da Prefeitura (expansível sob demanda) */}
      {audit.payloadBrutoJson && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-expanded={showRawPayload}
              onClick={() => setShowRawPayload((prev) => !prev)}
              className="inline-flex h-7 items-center gap-1.5 rounded border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] px-2.5 text-[11.5px] font-semibold text-[var(--text-primary)] transition-colors hover:bg-[var(--surface-hover)]"
            >
              <Code2 className="h-3.5 w-3.5 text-[var(--blue)]" />
              <span>
                {showRawPayload
                  ? 'Ocultar registro original da Prefeitura'
                  : 'Ver registro original completo recebido da Prefeitura'}
              </span>
              {showRawPayload ? (
                <ChevronDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              ) : (
                <ChevronRight className="h-3.5 w-3.5 text-[var(--text-muted)]" />
              )}
            </button>

            {showRawPayload && (
              <button
                type="button"
                onClick={() => void copyValue('payload', audit.payloadBrutoJson!)}
                className="inline-flex h-7 items-center gap-1 rounded border border-[var(--border-primary)] bg-[var(--surface-card)] px-2.5 text-[11px] font-semibold text-[var(--text-primary)] hover:bg-[var(--surface-hover)]"
              >
                {copiedField === 'payload' ? (
                  <>
                    <Check className="h-3 w-3 text-[var(--emerald)]" />
                    <span>Registro copiado!</span>
                  </>
                ) : (
                  <>
                    <Copy className="h-3 w-3 text-[var(--blue)]" />
                    <span>Copiar registro original</span>
                  </>
                )}
              </button>
            )}
          </div>

          {showRawPayload && (
            <div className="max-h-72 overflow-auto rounded-md border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)] p-3 font-mono text-[11px] leading-relaxed">
              {payloadLines.map((line, idx) => {
                const isEmissaoLine =
                  line.includes(`"${dateKeyToken}"`) ||
                  (audit.valorBrutoDataEmissao ? line.includes(audit.valorBrutoDataEmissao) : false);
                const isVencLine = line.includes(`"${vencKeyToken}"`);
                return (
                  <div
                    key={idx}
                    className={`whitespace-pre-wrap break-all px-1.5 rounded ${
                      isEmissaoLine
                        ? 'bg-[var(--orange)]/15 font-bold text-[var(--orange)]'
                        : isVencLine
                          ? 'bg-[var(--blue-bg)] font-semibold text-[var(--blue)]'
                          : 'text-[var(--text-primary)]'
                    }`}
                  >
                    {line}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

