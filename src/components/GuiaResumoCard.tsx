import { useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
} from 'lucide-react';
import { type EvidenciaContestacaoItem } from '../utils/evidenciaDossie.ts';
import {
  type DisponibilizacaoOcorrenciaItem,
  type DisponibilizacaoResumo,
  type DueCountdownInfo,
  formatBRL,
} from '../utils/formatters.ts';
import { EvidenciaModal } from './EvidenciaModal.tsx';

export interface GuiaResumoCardProps {
  tituloHeader?: string;
  destinacaoTag?: string | null;
  municipio?: string | null;
  valorTotal: number;
  subtituloTotal: string;
  totalGuias: number;
  subtituloGuias?: string;
  dueCountdown?: DueCountdownInfo | null;
  iptuLabel?: string;
  valorIptu: number | null;
  subtituloIptu: string;
  taxasLabel?: string;
  valorTaxas: number | null;
  subtituloTaxas: string;
  valorInicial: number;
  valorEncargos: number;
  valorMulta?: number;
  valorJurosCorrecao?: number;
  valorDesconto?: number;
  endereco?: string | null;
  cadastroLabel?: string;
  cadastroValor: string;
  cib?: string | null;
  responsavelLabel?: string;
  responsavelValor?: string | null;
  contribuinteDoc?: string | null;
  sistemaOrigem?: string | null;
  portalUrl?: string | null;
  disponibilizacao?: DisponibilizacaoResumo | null;
  embedded?: boolean;
}

export function GuiaResumoCard({
  tituloHeader,
  destinacaoTag,
  municipio,
  valorTotal,
  subtituloTotal,
  totalGuias,
  subtituloGuias,
  dueCountdown,
  iptuLabel = 'IPTU',
  valorIptu,
  subtituloIptu,
  taxasLabel = 'Taxas',
  valorTaxas,
  subtituloTaxas,
  valorInicial,
  valorEncargos,
  valorMulta = 0,
  valorJurosCorrecao = 0,
  valorDesconto = 0,
  endereco,
  cadastroLabel = 'Cadastro',
  cadastroValor,
  cib,
  responsavelLabel = 'Responsável / Proprietário',
  responsavelValor,
  contribuinteDoc,
  sistemaOrigem,
  portalUrl,
  disponibilizacao,
  embedded = false,
}: GuiaResumoCardProps) {
  const [copiedTotal, setCopiedTotal] = useState(false);
  const [selectedEvidencia, setSelectedEvidencia] =
    useState<EvidenciaContestacaoItem | null>(null);

  function toEvidenciaItem(oc: DisponibilizacaoOcorrenciaItem): EvidenciaContestacaoItem {
    return {
      municipio: oc.municipio || municipio || sistemaOrigem || null,
      tributo: oc.tributo,
      parcela: oc.parcela,
      cadastro: oc.cadastro || cadastroValor || null,
      guiaRecolhimento: oc.guiaRecolhimento,
      contribuinte: oc.contribuinte || responsavelValor || null,
      documento: oc.documento || contribuinteDoc || null,
      dataEmissao: oc.dataEmissao,
      vencimento: oc.vencimento,
      diasAposVencimento: oc.diasAposVencimento,
      disponibilizadaAposVencimento: oc.disponibilizadaAposVencimento,
      valorOriginal: oc.valorOriginal,
      valorAtual: oc.valorAtual,
      valorMulta: oc.valorMulta,
      valorJurosCorrecao: oc.valorJurosCorrecao,
      valorEncargos: oc.valorEncargos,
      portalUrl: oc.portalUrl || portalUrl || null,
      evidencia: oc.evidencia ?? null,
    };
  }

  function handleOpenPortalComEvidencia() {
    const priorityOccurrence =
      disponibilizacao?.itens.find((i) => i.disponibilizadaAposVencimento) ??
      disponibilizacao?.itens[0] ??
      null;
    if (priorityOccurrence) {
      setSelectedEvidencia(toEvidenciaItem(priorityOccurrence));
      return;
    }
    setSelectedEvidencia({
      municipio: municipio || sistemaOrigem || null,
      tributo: tituloHeader || subtituloTotal || 'IPTU / Taxas',
      parcela: null,
      cadastro: cadastroValor || null,
      guiaRecolhimento: null,
      contribuinte: responsavelValor || null,
      documento: contribuinteDoc || null,
      dataEmissao: null,
      vencimento: dueCountdown?.formattedDate ?? null,
      diasAposVencimento: null,
      disponibilizadaAposVencimento: false,
      valorOriginal: valorInicial,
      valorAtual: valorTotal,
      valorMulta,
      valorJurosCorrecao,
      valorEncargos,
      portalUrl: portalUrl || null,
      evidencia: null,
    });
  }

  async function handleCopyTotal() {
    try {
      await navigator.clipboard.writeText(formatBRL(valorTotal));
      setCopiedTotal(true);
      window.setTimeout(() => setCopiedTotal(false), 1800);
    } catch {
      // Clipboard blocked in restricted frames
    }
  }
  const hasAtraso = valorEncargos > 0;
  const economiaOuDesconto = hasAtraso ? valorEncargos : valorDesconto;

  const dueColorClass =
    dueCountdown?.tone === 'danger'
      ? 'text-[var(--danger)]'
      : dueCountdown?.tone === 'warning'
        ? 'text-[var(--orange)]'
        : 'text-[var(--text-primary)]';

  return (
    <>
      <section
        aria-label={tituloHeader || 'Resumo da guia'}
        className={`@container overflow-hidden bg-[var(--surface-card)] ${
          embedded
            ? ''
            : 'rounded-lg border border-[var(--border-primary)] shadow-xs'
        }`}
      >
        {/* Cabeçalho opcional quando exibido separado por imóvel / destinação */}
        {(tituloHeader || destinacaoTag) && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] px-4 py-3 @md:px-6">
            <div className="min-w-0">
              {destinacaoTag && (
                <p className="text-[11px] font-bold tracking-wider text-[var(--blue)] uppercase">
                  {destinacaoTag}
                </p>
              )}
              {tituloHeader && (
                <h2 className="truncate text-[14px] font-semibold text-[var(--text-primary)]">
                  {tituloHeader}
                </h2>
              )}
            </div>
            {responsavelValor && (
              <p className="max-w-full truncate text-[12px] text-[var(--text-secondary)]">
                <span className="text-[var(--text-muted)]">Proprietário / Razão: </span>
                <strong className="font-semibold text-[var(--text-primary)]">
                  {responsavelValor}
                </strong>
              </p>
            )}
          </div>
        )}

        {/* Linha 1: Valor Total | Total de Guias | 1ª Data de Pagamento | Valor Inicial */}
        <div className="grid grid-cols-1 gap-3.5 p-4 @md:grid-cols-2 @md:p-5 @3xl:grid-cols-4 @3xl:gap-3.5 @5xl:gap-5 @5xl:p-6">
          <div className="min-w-0 space-y-1">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Valor Total</p>
            <p className="font-mono text-[16px] @3xl:text-[15px] @4xl:text-[16.5px] @5xl:text-[18px] font-semibold leading-tight tracking-tight whitespace-nowrap tabular-nums text-[var(--text-primary)]">
              {formatBRL(valorTotal)}
            </p>
            <p
              title={subtituloTotal}
              className="truncate whitespace-nowrap text-[10.5px] @3xl:text-[10px] @4xl:text-[10.5px] leading-tight text-[var(--text-muted)]"
            >
              {subtituloTotal}
            </p>
          </div>

          <div className="min-w-0 space-y-1 border-t border-[var(--border-subtle)] pt-3.5 @md:border-t-0 @md:border-l @md:pt-0 @md:pl-4 @3xl:pl-3.5 @5xl:pl-5">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Total de Guias</p>
            <p className="font-mono text-[16px] @3xl:text-[15px] @4xl:text-[16.5px] @5xl:text-[18px] font-semibold leading-tight tracking-tight whitespace-nowrap tabular-nums text-[var(--text-primary)]">
              {totalGuias}{' '}
              <span className="font-sans text-[12px] font-medium text-[var(--text-secondary)]">
                {totalGuias === 1 ? 'guia' : 'guias'}
              </span>
            </p>
            <p
              title={subtituloGuias || 'Em aberto para pagamento'}
              className="truncate whitespace-nowrap text-[10.5px] @3xl:text-[10px] @4xl:text-[10.5px] leading-tight text-[var(--text-muted)]"
            >
              {subtituloGuias || 'Em aberto para pagamento'}
            </p>
          </div>

          <div className="min-w-0 space-y-1 border-t border-[var(--border-subtle)] pt-3.5 @3xl:border-t-0 @3xl:border-l @3xl:pt-0 @3xl:pl-3.5 @5xl:pl-5">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">
              1ª Data de Pagamento
            </p>
            <p
              title={dueCountdown ? dueCountdown.headline : undefined}
              className={`font-mono text-[13px] @3xl:text-[12px] @4xl:text-[13px] @5xl:text-[14px] font-semibold leading-tight tracking-tight whitespace-nowrap tabular-nums ${dueColorClass}`}
            >
              {dueCountdown ? dueCountdown.headline : '—'}
            </p>
            <p
              title={
                dueCountdown
                  ? `1º vencimento em ${dueCountdown.formattedDate}`
                  : 'Sem data de vencimento'
              }
              className="truncate whitespace-nowrap text-[10.5px] @3xl:text-[10px] @4xl:text-[10.5px] leading-tight text-[var(--text-muted)]"
            >
              {dueCountdown
                ? `1º vencimento em ${dueCountdown.formattedDate}`
                : 'Sem data de vencimento'}
            </p>
          </div>

          <div className="min-w-0 space-y-1 border-t border-[var(--border-subtle)] pt-3.5 @md:border-l @md:pl-4 @3xl:border-t-0 @3xl:pt-0 @3xl:pl-3.5 @5xl:pl-5">
            <p className="text-[12px] font-medium text-[var(--text-muted)]">Valor Inicial</p>
            <p className="font-mono text-[16px] @3xl:text-[15px] @4xl:text-[16.5px] @5xl:text-[18px] font-medium leading-tight tracking-tight whitespace-nowrap tabular-nums text-[var(--text-primary)]">
              {formatBRL(valorInicial)}
            </p>
            <p className="truncate whitespace-nowrap text-[10.5px] @3xl:text-[10px] @4xl:text-[10.5px] leading-tight text-[var(--text-muted)]">
              Valor original lançado
            </p>
          </div>
        </div>

        {/* Linha 2: IPTU | Taxas | Multa e Juros | Economia / Desconto */}
        <div className="grid grid-cols-1 gap-3.5 border-t border-[var(--border-subtle)] px-4 py-3.5 @md:grid-cols-2 @md:px-5 @3xl:grid-cols-4 @3xl:gap-3.5 @5xl:gap-5 @5xl:px-6 @5xl:py-4">
          <div className="min-w-0 space-y-0.5">
            <p className="text-[11.5px] font-medium text-[var(--text-muted)]">{iptuLabel}</p>
            <p className="font-mono text-[14px] @3xl:text-[13.5px] @4xl:text-[14.5px] font-semibold leading-tight whitespace-nowrap tabular-nums text-[var(--text-primary)]">
              {valorIptu !== null ? formatBRL(valorIptu) : '—'}
            </p>
            <p
              title={subtituloIptu}
              className="truncate whitespace-nowrap text-[10.5px] @3xl:text-[10px] leading-tight text-[var(--text-muted)]"
            >
              {subtituloIptu}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5 border-t border-[var(--border-subtle)] pt-3 @md:border-t-0 @md:border-l @md:pt-0 @md:pl-4 @3xl:pl-3.5 @5xl:pl-5">
            <p className="text-[11.5px] font-medium text-[var(--text-muted)]">{taxasLabel}</p>
            <p className="font-mono text-[14px] @3xl:text-[13.5px] @4xl:text-[14.5px] font-semibold leading-tight whitespace-nowrap tabular-nums text-[var(--text-primary)]">
              {valorTaxas !== null ? formatBRL(valorTaxas) : '—'}
            </p>
            <p
              title={subtituloTaxas}
              className="truncate whitespace-nowrap text-[10.5px] @3xl:text-[10px] leading-tight text-[var(--text-muted)]"
            >
              {subtituloTaxas}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5 border-t border-[var(--border-subtle)] pt-3 @3xl:border-t-0 @3xl:border-l @3xl:pt-0 @3xl:pl-3.5 @5xl:pl-5">
            <p className="text-[11.5px] font-medium text-[var(--text-muted)]">
              Multa e juros por atraso
            </p>
            <p
              className={`font-mono text-[14px] @3xl:text-[13.5px] @4xl:text-[14.5px] font-semibold leading-tight whitespace-nowrap tabular-nums ${
                hasAtraso ? 'text-[var(--orange)]' : 'text-[var(--text-secondary)]'
              }`}
            >
              {hasAtraso ? `+ ${formatBRL(valorEncargos)}` : formatBRL(0)}
            </p>
            <p
              title={
                hasAtraso
                  ? `Multa ${formatBRL(valorMulta)} · Juros ${formatBRL(valorJurosCorrecao)}`
                  : 'Sem acréscimos por atraso'
              }
              className="truncate whitespace-nowrap font-mono text-[10px] @3xl:text-[9.5px] @4xl:text-[10px] leading-tight tabular-nums text-[var(--text-muted)]"
            >
              {hasAtraso
                ? `Multa ${formatBRL(valorMulta)} · Juros ${formatBRL(valorJurosCorrecao)}`
                : 'Sem acréscimos por atraso'}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5 border-t border-[var(--border-subtle)] pt-3 @md:border-l @md:pl-4 @3xl:border-t-0 @3xl:pt-0 @3xl:pl-3.5 @5xl:pl-5">
            <p className="text-[11.5px] font-medium text-[var(--text-muted)]">
              {hasAtraso
                ? 'Diferença sobre o valor inicial'
                : valorDesconto > 0
                  ? 'Economia / Desconto obtido'
                  : 'Desconto / Variação'}
            </p>
            <p
              className={`font-mono text-[14px] @3xl:text-[13.5px] @4xl:text-[14.5px] font-semibold leading-tight whitespace-nowrap tabular-nums ${
                hasAtraso
                  ? 'text-[var(--orange)]'
                  : economiaOuDesconto > 0
                    ? 'text-[var(--emerald)]'
                    : 'text-[var(--text-secondary)]'
              }`}
            >
              {formatBRL(economiaOuDesconto)}
            </p>
            <p
              title={
                hasAtraso
                  ? 'Acréscimo acumulado após o 1º venc.'
                  : valorDesconto > 0
                    ? 'Desconto aplicado na guia vigente'
                    : 'Valor mantido sem encargos adicionais'
              }
              className="truncate whitespace-nowrap text-[10.5px] @3xl:text-[10px] leading-tight text-[var(--text-muted)]"
            >
              {hasAtraso
                ? 'Acréscimo acumulado após o 1º venc.'
                : valorDesconto > 0
                  ? 'Desconto aplicado na guia vigente'
                  : 'Valor mantido sem encargos adicionais'}
            </p>
          </div>
        </div>

        {/* Ações compactas */}
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)] px-4 py-2.5 @md:px-6">
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {(portalUrl || disponibilizacao?.hasAnyDataEmissao || hasAtraso) && (
              <button
                type="button"
                onClick={handleOpenPortalComEvidencia}
                title="Ver motivos claros para contestar e abrir o Portal da Prefeitura"
                className={`inline-flex h-8 items-center gap-1.5 rounded-md border px-3 text-[12px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                  disponibilizacao?.hasLateRelease
                    ? 'border-[var(--orange)]/45 bg-[var(--orange)]/10 text-[var(--orange)] hover:bg-[var(--orange)]/15'
                    : 'border-[var(--border-primary)] bg-[var(--surface-card)] text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
                }`}
              >
                <ExternalLink className="h-3.5 w-3.5" />
                <span>Portal</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleCopyTotal()}
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] px-3 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)] whitespace-nowrap shrink-0"
            >
              {copiedTotal ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[var(--emerald)]" />
                  <span className="text-[var(--text-primary)]">Copiado</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" />
                  <span>Copiar total</span>
                </>
              )}
            </button>
          </div>
        </div>

        {hasAtraso && !disponibilizacao?.hasAnyDataEmissao && (
          <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-card)] px-4 py-3.5 @md:px-6">
            <div className="flex items-start gap-2 text-[12px] text-[var(--text-muted)]">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--orange)]" />
              <p>
                <strong className="font-semibold text-[var(--text-primary)]">
                  Ocorrência com acréscimos ({formatBRL(valorEncargos)}):
                </strong>{' '}
                este portal municipal não informa a data de disponibilização da guia na consulta pública.
                {portalUrl
                  ? ' Utilize o botão Portal acima para conferir diretamente no site da Prefeitura.'
                  : ''}
              </p>
            </div>
          </div>
        )}
      </section>

      <EvidenciaModal
        item={selectedEvidencia}
        onClose={() => setSelectedEvidencia(null)}
      />
    </>
  );
}
