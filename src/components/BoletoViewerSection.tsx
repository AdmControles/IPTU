import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronRight, Layers, Search } from 'lucide-react';
import { formatBRL, isEmissaoAposVencimento } from '../utils/formatters.ts';
import type { BoletoEmissaoResult, BoletoOptionItem } from './BoletosChecklistSection.tsx';

interface BoletoViewerSectionProps {
  items: BoletoOptionItem[];
  selectedKey: string | null;
  onSelectKey: (key: string) => void;
  emittedByKey: Record<string, BoletoEmissaoResult>;
  errorByKey: Record<string, string>;
  emittingKey: string | null;
  emittingKeys?: Record<string, boolean>;
  onEnsureEmitted: (item: BoletoOptionItem, force?: boolean) => Promise<BoletoEmissaoResult>;
}

type PaymentModeFilter = 'all' | 'unified' | 'individual';

const ITF25_PATTERNS: Record<string, string> = {
  '0': '00110',
  '1': '10001',
  '2': '01001',
  '3': '11000',
  '4': '00101',
  '5': '10100',
  '6': '01100',
  '7': '00011',
  '8': '10010',
  '9': '01010',
};

function extract44DigitBarcode(linhaDigitavel?: string | null): string | null {
  if (!linhaDigitavel) return null;
  const digits = linhaDigitavel.replace(/\D/g, '');
  if (digits.length === 44) return digits;

  if (digits.length === 48) {
    return (
      digits.slice(0, 11) +
      digits.slice(12, 23) +
      digits.slice(24, 35) +
      digits.slice(36, 47)
    );
  }

  if (digits.length === 47) {
    return (
      digits.slice(0, 4) +
      digits[32] +
      digits.slice(33, 47) +
      digits.slice(4, 9) +
      digits.slice(10, 20) +
      digits.slice(21, 31)
    );
  }

  return null;
}

function encodeItf25Bars(code44: string): Array<{ x: number; w: number }> {
  const normalized = code44.length % 2 === 0 ? code44 : `0${code44}`;
  const modules: Array<{ isBar: boolean; wide: boolean }> = [
    { isBar: true, wide: false },
    { isBar: false, wide: false },
    { isBar: true, wide: false },
    { isBar: false, wide: false },
  ];

  for (let i = 0; i < normalized.length; i += 2) {
    const p1 = ITF25_PATTERNS[normalized[i]] || '00110';
    const p2 = ITF25_PATTERNS[normalized[i + 1]] || '00110';
    for (let j = 0; j < 5; j++) {
      modules.push({ isBar: true, wide: p1[j] === '1' });
      modules.push({ isBar: false, wide: p2[j] === '1' });
    }
  }

  modules.push({ isBar: true, wide: true });
  modules.push({ isBar: false, wide: false });
  modules.push({ isBar: true, wide: false });

  const bars: Array<{ x: number; w: number }> = [];
  let cursor = 0;
  for (const mod of modules) {
    const width = mod.wide ? 3 : 1;
    if (mod.isBar) {
      bars.push({ x: cursor, w: width });
    }
    cursor += width;
  }
  return bars;
}

function StandardizedBarcodeSvg({ linhaDigitavel }: { linhaDigitavel: string }) {
  const barsInfo = useMemo(() => {
    const code44 = extract44DigitBarcode(linhaDigitavel);
    if (!code44) return null;
    const bars = encodeItf25Bars(code44);
    const last = bars[bars.length - 1];
    const totalWidth = last ? last.x + last.w : 1;
    return { bars, totalWidth };
  }, [linhaDigitavel]);

  if (!barsInfo) return null;

  return (
    <div className="overflow-hidden rounded border border-[var(--border-subtle)] bg-white px-3 py-2">
      <svg
        viewBox={`0 0 ${barsInfo.totalWidth} 40`}
        preserveAspectRatio="none"
        role="img"
        aria-label="Representação visual do código de barras da guia"
        className="h-10 w-full max-w-[500px]"
      >
        {barsInfo.bars.map((bar, index) => (
          <rect key={index} x={bar.x} y={0} width={bar.w} height={40} fill="#0f172a" />
        ))}
      </svg>
    </div>
  );
}

function DigitizedGuideCard({
  item,
  emitted,
  isEmitting,
  error,
}: {
  item: BoletoOptionItem;
  emitted?: BoletoEmissaoResult;
  isEmitting: boolean;
  error?: string;
}) {
  const lateDays = isEmissaoAposVencimento(
    item.dataEmissaoIso || item.dataEmissao,
    item.vencimentoIso || item.vencimento,
  );
  const titularPadrao = item.titularNome || item.responsavel || 'Não informado';
  const documentoPadrao = item.cnpj || 'Não informado';
  const valorOrigPadrao = item.valorOriginal ?? item.valor;
  const valorDescontoPadrao = item.valorDesconto ?? 0;
  const valorEncargosPadrao = item.valorEncargos ?? 0;
  const valorTotalPadrao = item.valor;

  return (
    <article
      aria-label={`Guia digitalizada ${item.titulo}`}
      className="border-t border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/45 px-4 py-4 @md:px-6"
    >
      <div className="overflow-hidden rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]">
        {/* Cabeçalho padronizado DAM */}
        <div className="flex flex-col justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/55 px-4 py-3 @xl:flex-row @xl:items-center">
          <div className="min-w-0 space-y-0.5">
            <p className="text-[11px] font-bold tracking-wider text-[var(--blue)] uppercase">
              {item.municipio || 'Prefeitura Municipal'} · Guia Digitalizada (Somente Consulta)
            </p>
            <h3 className="text-[14px] font-bold text-[var(--text-primary)] break-words">
              {item.titulo}
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11.5px] text-[var(--text-secondary)] shrink-0">
            <span>{item.categoria}</span>
            {item.destinacaoLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[var(--blue)]">{item.destinacaoLabel}</span>
              </>
            )}
            {item.parcela && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-semibold text-[var(--text-primary)]">
                  {item.parcela}
                </span>
              </>
            )}
          </div>
        </div>

        {/* Bloco 1: Identificação */}
        <div className="grid grid-cols-1 gap-3 border-b border-[var(--border-subtle)] px-4 py-3.5 @md:grid-cols-2 @3xl:grid-cols-4">
          <div className="min-w-0 space-y-0.5 @3xl:col-span-2">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Razão Social / Titular
            </p>
            <p className="text-[12.5px] font-semibold text-[var(--text-primary)] break-words">
              {titularPadrao}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              CPF / CNPJ
            </p>
            <p className="font-mono text-[12.5px] font-medium tabular-nums text-[var(--text-primary)]">
              {documentoPadrao}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Inscrição / Cadastro
            </p>
            <p className="font-mono text-[12.5px] font-semibold tabular-nums text-[var(--text-primary)] break-all">
              {item.cadastro || 'Não informado'}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5 @3xl:col-span-3">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Imóvel / Endereço
            </p>
            <p className="text-[12px] text-[var(--text-secondary)] break-words">
              {item.endereco || item.imovelNome || 'Não informado'}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Nº da Guia / Controle
            </p>
            <p className="font-mono text-[12px] tabular-nums text-[var(--text-secondary)] break-all">
              {item.guiaRecolhimento || '—'}
            </p>
          </div>
        </div>

        {/* Bloco 2: Datas e Valores */}
        <div className="grid grid-cols-2 gap-3 border-b border-[var(--border-subtle)] bg-[var(--surface-subtle)]/30 px-4 py-3.5 @md:grid-cols-3 @3xl:grid-cols-6">
          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Disponibilização
            </p>
            <p
              className={`font-mono text-[12.5px] font-semibold tabular-nums ${
                lateDays !== null && lateDays > 0
                  ? 'text-[var(--orange)]'
                  : item.dataEmissao
                    ? 'text-[var(--text-primary)]'
                    : 'font-sans text-[12px] font-medium text-[var(--text-muted)]'
              }`}
            >
              {item.dataEmissao || 'Não informada'}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Vencimento
            </p>
            <p className="font-mono text-[12.5px] font-bold tabular-nums text-[var(--text-primary)]">
              {item.vencimento || '—'}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Valor Original
            </p>
            <p className="font-mono text-[12.5px] font-medium tabular-nums text-[var(--text-primary)]">
              {formatBRL(valorOrigPadrao)}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Desconto
            </p>
            <p
              className={`font-mono text-[12.5px] font-medium tabular-nums ${
                valorDescontoPadrao > 0 ? 'text-[var(--emerald)]' : 'text-[var(--text-muted)]'
              }`}
            >
              {valorDescontoPadrao > 0 ? `- ${formatBRL(valorDescontoPadrao)}` : formatBRL(0)}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Multa / Juros
            </p>
            <p
              className={`font-mono text-[12.5px] font-medium tabular-nums ${
                valorEncargosPadrao > 0 ? 'text-[var(--orange)]' : 'text-[var(--text-muted)]'
              }`}
            >
              {valorEncargosPadrao > 0 ? `+ ${formatBRL(valorEncargosPadrao)}` : formatBRL(0)}
            </p>
          </div>

          <div className="min-w-0 space-y-0.5">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--blue)] uppercase">
              Total da Guia
            </p>
            <p className="font-mono text-[14px] font-bold tabular-nums text-[var(--blue)]">
              {formatBRL(valorTotalPadrao)}
            </p>
          </div>
        </div>

        {/* Bloco 3: Dados de Pagamento (Somente leitura, zero botões) */}
        <div className="grid grid-cols-1 gap-3 px-4 py-4 @2xl:grid-cols-2">
          <div className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/50 p-3">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              Linha Digitável (Código de Barras)
            </p>
            {item.parcialSemEmissao ? (
              <p className="text-[12px] text-[var(--orange)]">
                Consulta parcial: a geração pública de código de barras é bloqueada sem login no portal municipal.
              </p>
            ) : isEmitting && !emitted ? (
              <p className="text-[12px] text-[var(--text-muted)]">
                Consultando código oficial da guia...
              </p>
            ) : emitted?.linhaDigitavel ? (
              <div className="space-y-2">
                <p className="select-all break-all font-mono text-[12px] font-semibold tabular-nums text-[var(--text-primary)]">
                  {emitted.linhaDigitavel}
                </p>
                <StandardizedBarcodeSvg linhaDigitavel={emitted.linhaDigitavel} />
              </div>
            ) : (
              <p className="text-[12px] text-[var(--text-muted)]">
                {error
                  ? 'Não foi possível consultar o código de barras automaticamente neste momento.'
                  : 'Código de barras não disponibilizado automaticamente por este portal.'}
              </p>
            )}
          </div>

          <div className="space-y-2 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-subtle-alt)]/50 p-3">
            <p className="text-[10.5px] font-bold tracking-wider text-[var(--text-muted)] uppercase">
              PIX Copia e Cola
            </p>
            {item.parcialSemEmissao ? (
              <p className="text-[12px] text-[var(--orange)]">
                Consulta parcial: o PIX Copia e Cola requer acesso autenticado no portal da prefeitura.
              </p>
            ) : isEmitting && !emitted ? (
              <p className="text-[12px] text-[var(--text-muted)]">
                Consultando código PIX oficial...
              </p>
            ) : emitted?.qrCodePix ? (
              <p className="select-all break-all rounded border border-[var(--border-subtle)] bg-[var(--surface-card)] p-2.5 font-mono text-[11.5px] leading-relaxed text-[var(--text-primary)]">
                {emitted.qrCodePix}
              </p>
            ) : (
              <p className="text-[12px] text-[var(--text-muted)]">
                {error
                  ? 'Não foi possível consultar o código PIX automaticamente neste momento.'
                  : 'Código PIX não disponibilizado para esta guia neste município.'}
              </p>
            )}
          </div>
        </div>
      </div>
    </article>
  );
}

export function BoletoViewerSection({
  items,
  selectedKey,
  onSelectKey,
  emittedByKey,
  errorByKey,
  emittingKey,
  emittingKeys = {},
  onEnsureEmitted,
}: BoletoViewerSectionProps) {
  const [filterText, setFilterText] = useState('');
  const [modeFilter, setModeFilter] = useState<PaymentModeFilter>('all');
  const [expandedKeys, setExpandedKeys] = useState<Record<string, boolean>>(() =>
    selectedKey ? { [selectedKey]: true } : {},
  );
  const autoAttemptedRef = useRef<Set<string>>(new Set());

  // Se o usuário saltou da aba Guias clicando em "Leitura da Guia", expande somente aquela guia
  useEffect(() => {
    if (!selectedKey) return;
    setExpandedKeys((prev) => (prev[selectedKey] ? prev : { ...prev, [selectedKey]: true }));
  }, [selectedKey]);

  const unifiedItems = useMemo(
    () => items.filter((item) => Boolean(item.isUnifiedOption)),
    [items],
  );
  const individualItems = useMemo(
    () => items.filter((item) => !item.isUnifiedOption),
    [items],
  );

  const modeFilteredItems = useMemo(() => {
    if (modeFilter === 'unified') return unifiedItems;
    if (modeFilter === 'individual') return individualItems;
    return [...unifiedItems, ...individualItems];
  }, [individualItems, modeFilter, unifiedItems]);

  const visibleItems = useMemo(() => {
    const q = filterText.trim().toLowerCase();
    if (!q) return modeFilteredItems;
    return modeFilteredItems.filter((item) =>
      `${item.titulo} ${item.categoria} ${item.cnpj ?? ''} ${item.titularNome ?? ''} ${item.responsavel ?? ''} ${item.vencimento ?? ''} ${item.cadastro ?? ''} ${item.detalhe}`
        .toLowerCase()
        .includes(q),
    );
  }, [filterText, modeFilteredItems]);

  // Emite silenciosamente apenas para guias explicitamente expandidas
  useEffect(() => {
    for (const item of visibleItems) {
      if (!expandedKeys[item.key]) continue;
      if (
        item.parcialSemEmissao ||
        emittedByKey[item.key] ||
        errorByKey[item.key] ||
        emittingKeys[item.key] ||
        emittingKey === item.key ||
        autoAttemptedRef.current.has(item.key)
      ) {
        continue;
      }
      autoAttemptedRef.current.add(item.key);
      void onEnsureEmitted(item).catch(() => {});
    }
  }, [
    emittedByKey,
    emittingKey,
    emittingKeys,
    errorByKey,
    expandedKeys,
    onEnsureEmitted,
    visibleItems,
  ]);

  if (items.length === 0) {
    return (
      <div className="rounded-lg border border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/35 p-8 text-center">
        <p className="text-[14px] font-semibold text-[var(--text-primary)]">
          Nenhuma guia disponível para leitura neste filtro
        </p>
        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
          Ajuste o filtro de tipo de imóvel (Todos, Próprio ou Locado) para consultar as guias.
        </p>
      </div>
    );
  }

  function toggleRow(item: BoletoOptionItem) {
    onSelectKey(item.key);
    setExpandedKeys((prev) => ({
      ...prev,
      [item.key]: !prev[item.key],
    }));
  }

  return (
    <section
      aria-label="Leitura da guia em lista minimizada"
      className="@container overflow-hidden rounded-lg border border-[var(--border-primary)] bg-[var(--surface-card)]"
    >
      {/* Barra superior simples: Todos / Unificadas / Individuais + Campo de Filtro */}
      <div className="flex flex-col justify-between gap-2.5 border-b border-[var(--border-primary)] bg-[var(--surface-subtle-alt)]/55 px-4 py-3 @xl:flex-row @xl:items-center @md:px-5">
        <div
          role="group"
          aria-label="Filtrar modo das guias"
          className="no-scrollbar inline-flex max-w-full items-center overflow-x-auto rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] p-0.5 self-start @xl:self-auto"
        >
          {(
            [
              { id: 'all', label: `Todos (${items.length})` },
              { id: 'unified', label: `Unificadas (${unifiedItems.length})` },
              { id: 'individual', label: `Individuais (${individualItems.length})` },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              aria-pressed={modeFilter === opt.id}
              onClick={() => setModeFilter(opt.id)}
              className={`h-7 rounded px-2.5 text-[11.5px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                modeFilter === opt.id
                  ? 'bg-[var(--accent-primary)] text-white'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--text-primary)]'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <label className="relative flex w-full items-center text-[var(--text-muted)] @xl:w-72">
          <Search className="pointer-events-none absolute left-2.5 h-3.5 w-3.5" />
          <input
            type="search"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            placeholder="Filtrar por tributo, CNPJ, cadastro, vencimento..."
            aria-label="Filtrar guias para leitura"
            className="h-8 w-full rounded-md border border-[var(--border-primary)] bg-[var(--surface-card)] pr-3 pl-8 text-[12px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent-primary)] focus:outline-none"
          />
        </label>
      </div>

      {/* Lista minimizada (suporta 300+ guias com leveza, expande somente ao clicar) */}
      {visibleItems.length === 0 ? (
        <p className="px-5 py-8 text-center text-[12.5px] text-[var(--text-muted)]">
          Nenhuma guia encontrada para os filtros selecionados.
        </p>
      ) : (
        <div className="divide-y divide-[var(--border-subtle)]">
          {visibleItems.map((item) => {
            const isExpanded = Boolean(expandedKeys[item.key]);
            const emitted = emittedByKey[item.key];
            const isEmitting = Boolean(emittingKeys[item.key]) || emittingKey === item.key;
            const rowError = errorByKey[item.key];

            return (
              <div key={item.key}>
                <button
                  type="button"
                  aria-expanded={isExpanded}
                  onClick={() => toggleRow(item)}
                  className={`flex w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors @md:px-5 ${
                    isExpanded
                      ? 'bg-[var(--accent-soft)]/35'
                      : 'hover:bg-[var(--surface-hover)]/50'
                  }`}
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2.5">
                    {isExpanded ? (
                      <ChevronDown className="h-4 w-4 shrink-0 text-[var(--blue)]" />
                    ) : (
                      <ChevronRight className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
                    )}
                    {item.isUnifiedOption && (
                      <Layers className="h-3.5 w-3.5 shrink-0 text-[var(--blue)]" />
                    )}
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[12.5px] font-semibold text-[var(--text-primary)]">
                        {item.titulo}
                        {item.titularNome ? ` · ${item.titularNome}` : ''}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)]">
                        {item.cadastro ? `Cad. ${item.cadastro}` : ''}
                        {item.cnpj ? ` · ${item.cnpj}` : ''}
                        {item.vencimento ? ` · Venc. ${item.vencimento}` : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <span className="font-mono text-[12.5px] font-semibold tabular-nums text-[var(--text-primary)] whitespace-nowrap">
                      {formatBRL(item.valor)}
                    </span>
                    <span className="text-[11px] font-semibold text-[var(--blue)] whitespace-nowrap">
                      {isExpanded ? 'Fechar' : 'Expandir'}
                    </span>
                  </div>
                </button>

                {isExpanded && (
                  <DigitizedGuideCard
                    item={item}
                    emitted={emitted}
                    isEmitting={isEmitting}
                    error={rowError}
                  />
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
