import type { GuiaEvidenciaPortal } from '../types/tributos.ts';

const brlFormatter = new Intl.NumberFormat('pt-BR', {
  style: 'currency',
  currency: 'BRL',
});

export function formatBRL(value: number | null | undefined): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return brlFormatter.format(value);
}

export function formatDateBR(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return isoDate;
  return `${match[3]}/${match[2]}/${match[1]}`;
}

export function formatCpfCnpj(raw: string | null | undefined): string {
  if (!raw) return '—';
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 11) {
    return digits.replace(/(\d{3})(\d{3})(\d{3})(\d{2})/, '$1.$2.$3-$4');
  }
  if (digits.length === 14) {
    return digits.replace(/(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})/, '$1.$2.$3/$4-$5');
  }
  return raw;
}

export function formatInscricaoInput(value: string): string {
  const digits = value.replace(/\D/g, '').slice(0, 18);
  const parts: string[] = [];
  const sizes = [2, 2, 3, 4, 3, 3];
  let offset = 0;
  for (const size of sizes) {
    if (offset >= digits.length) break;
    parts.push(digits.slice(offset, offset + size));
    offset += size;
  }
  if (offset < digits.length) {
    parts.push(digits.slice(offset));
  }
  return parts.join('.');
}

export interface TitularLookupItem {
  documento: string;
  titular: string;
}

export function hasMaskCharacters(raw: string | null | undefined): boolean {
  if (!raw) return false;
  return /(\*{2,}|x{3,})/i.test(raw);
}

export function matchMaskedDocument(
  maskedRaw: string,
  candidateDoc: string,
): boolean {
  const pattern = maskedRaw.replace(/[^0-9*xX]/g, '');
  const digits = candidateDoc.replace(/\D/g, '');
  if (!pattern || !digits || pattern.length !== digits.length) return false;

  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i];
    if (ch === '*' || ch === 'x' || ch === 'X') continue;
    if (ch !== digits[i]) return false;
  }
  return true;
}

export function resolveUnmaskedContribuinte(params: {
  rawName?: string | null;
  rawDoc?: string | null;
  cityTitulares?: TitularLookupItem[];
  allTitulares?: TitularLookupItem[];
}): { nome: string | null; documento: string | null } {
  const cityList = params.cityTitulares ?? [];
  const globalList = params.allTitulares ?? [];
  const combinedList = [...cityList, ...globalList];

  const rawDocTrimmed = params.rawDoc?.trim() || '';
  const rawNameTrimmed = params.rawName?.trim() || '';

  let matchedTitular: TitularLookupItem | undefined;
  let resolvedDoc: string | null = null;

  if (rawDocTrimmed) {
    if (hasMaskCharacters(rawDocTrimmed)) {
      matchedTitular =
        cityList.find((t) => matchMaskedDocument(rawDocTrimmed, t.documento)) ??
        globalList.find((t) => matchMaskedDocument(rawDocTrimmed, t.documento));
      if (matchedTitular) {
        resolvedDoc = formatCpfCnpj(matchedTitular.documento);
      }
    } else {
      const cleanDigits = rawDocTrimmed.replace(/\D/g, '');
      resolvedDoc = formatCpfCnpj(rawDocTrimmed);
      if (cleanDigits) {
        matchedTitular =
          cityList.find((t) => t.documento.replace(/\D/g, '') === cleanDigits) ??
          globalList.find((t) => t.documento.replace(/\D/g, '') === cleanDigits);
      }
    }
  }

  let resolvedName: string | null = null;
  if (rawNameTrimmed && !hasMaskCharacters(rawNameTrimmed)) {
    resolvedName = rawNameTrimmed;
  } else if (matchedTitular?.titular) {
    resolvedName = matchedTitular.titular;
  } else if (rawNameTrimmed) {
    const visiblePrefix = rawNameTrimmed.replace(/[*xX]+/g, '').trim().toLowerCase();
    const prefixMatch = visiblePrefix
      ? combinedList.find((t) => t.titular.toLowerCase().startsWith(visiblePrefix))
      : undefined;
    if (prefixMatch) {
      resolvedName = prefixMatch.titular;
      if (!resolvedDoc && prefixMatch.documento) {
        resolvedDoc = formatCpfCnpj(prefixMatch.documento);
      }
    } else {
      const cleaned = rawNameTrimmed.replace(/[*]+/g, '').replace(/\bx{3,}\b/gi, '').trim();
      resolvedName = cleaned || cityList[0]?.titular || null;
    }
  } else if (matchedTitular?.titular) {
    resolvedName = matchedTitular.titular;
  }

  if (!resolvedDoc) {
    if (resolvedName) {
      const normName = resolvedName.trim().toLowerCase();
      const nameMatch =
        cityList.find(
          (t) =>
            t.titular.trim().toLowerCase() === normName ||
            normName.includes(t.titular.trim().toLowerCase()) ||
            t.titular.trim().toLowerCase().includes(normName),
        ) ??
        globalList.find(
          (t) =>
            t.titular.trim().toLowerCase() === normName ||
            normName.includes(t.titular.trim().toLowerCase()),
        );
      if (nameMatch?.documento) {
        resolvedDoc = formatCpfCnpj(nameMatch.documento);
      }
    }
    if (!resolvedDoc && cityList.length === 1 && cityList[0]?.documento) {
      resolvedDoc = formatCpfCnpj(cityList[0].documento);
      if (!resolvedName) {
        resolvedName = cityList[0].titular;
      }
    }
  }

  return {
    nome: resolvedName,
    documento: resolvedDoc,
  };
}

export interface DueCountdownInfo {
  formattedDate: string;
  diffDays: number;
  headline: string;
  tone: 'danger' | 'warning' | 'normal';
}

export function parseDateFlexible(raw: string | null | undefined): Date | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (iso) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    if (y && m && d) return new Date(y, m - 1, d);
  }
  const br = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(trimmed);
  if (br) {
    const d = Number(br[1]);
    const m = Number(br[2]);
    const y = Number(br[3]);
    if (y && m && d) return new Date(y, m - 1, d);
  }
  return null;
}

export function computeDueCountdown(
  rawDates: Array<string | null | undefined>,
): DueCountdownInfo | null {
  const parsedDates = rawDates
    .map(parseDateFlexible)
    .filter((d): d is Date => d !== null && !Number.isNaN(d.getTime()))
    .sort((a, b) => a.getTime() - b.getTime());

  if (parsedDates.length === 0) return null;

  const earliest = parsedDates[0];
  const now = new Date();
  const todayMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const diffDays = Math.round(
    (earliest.getTime() - todayMidnight.getTime()) / 86_400_000,
  );

  const dd = String(earliest.getDate()).padStart(2, '0');
  const mm = String(earliest.getMonth() + 1).padStart(2, '0');
  const yyyy = earliest.getFullYear();
  const formattedDate = `${dd}/${mm}/${yyyy}`;

  let headline: string;
  let tone: DueCountdownInfo['tone'] = 'normal';

  if (diffDays < 0) {
    const abs = Math.abs(diffDays);
    headline = abs === 1 ? 'Vencida há 1 dia' : `Vencida há ${abs} dias`;
    tone = 'danger';
  } else if (diffDays === 0) {
    headline = 'Vence hoje (0 dias)';
    tone = 'warning';
  } else if (diffDays === 1) {
    headline = 'Vence amanhã (1 dia)';
    tone = 'warning';
  } else {
    headline = `Vence em ${diffDays} dias`;
    tone = diffDays <= 7 ? 'warning' : 'normal';
  }

  return {
    formattedDate,
    diffDays,
    headline,
    tone,
  };
}

export interface GuiaDisponibilizacaoEntrada {
  tributo: string;
  parcela?: string | null;
  cadastro?: string | null;
  guiaRecolhimento?: string | null;
  municipio?: string | null;
  contribuinte?: string | null;
  documento?: string | null;
  portalUrl?: string | null;
  vencimento?: string | null;
  vencimentoIso?: string | null;
  dataEmissao?: string | null;
  dataEmissaoIso?: string | null;
  valorOriginal?: number | null;
  valorAtual?: number | null;
  valorMulta?: number | null;
  valorJurosCorrecao?: number | null;
  valorEncargos?: number | null;
  evidencia?: GuiaEvidenciaPortal | null;
}

export interface DisponibilizacaoOcorrenciaItem {
  tributo: string;
  parcela: string | null;
  cadastro: string | null;
  guiaRecolhimento: string | null;
  municipio: string | null;
  contribuinte: string | null;
  documento: string | null;
  portalUrl: string | null;
  dataEmissao: string;
  vencimento: string;
  diasAposVencimento: number | null;
  disponibilizadaAposVencimento: boolean;
  valorOriginal: number;
  valorAtual: number;
  valorMulta: number;
  valorJurosCorrecao: number;
  valorEncargos: number;
  texto: string;
  evidencia: GuiaEvidenciaPortal | null;
}

export interface DisponibilizacaoResumo {
  hasAnyDataEmissao: boolean;
  hasLateRelease: boolean;
  itens: DisponibilizacaoOcorrenciaItem[];
  textoCompletoContestacao: string;
}

export function isEmissaoAposVencimento(
  dataEmissaoRaw?: string | null,
  vencimentoRaw?: string | null,
): number | null {
  const emissaoDate = parseDateFlexible(dataEmissaoRaw);
  const vencimentoDate = parseDateFlexible(vencimentoRaw);
  if (!emissaoDate || !vencimentoDate) return null;
  return Math.round((emissaoDate.getTime() - vencimentoDate.getTime()) / 86_400_000);
}

export function analyzeDisponibilizacaoGuias(
  entries: GuiaDisponibilizacaoEntrada[],
): DisponibilizacaoResumo {
  const itens: DisponibilizacaoOcorrenciaItem[] = [];

  for (const entry of entries) {
    const rawEmissao = entry.dataEmissaoIso || entry.dataEmissao;
    const emissaoDate = parseDateFlexible(rawEmissao);
    if (!emissaoDate) continue;

    const emissaoFormatted = formatDateBR(entry.dataEmissao || entry.dataEmissaoIso);
    const vencimentoFormatted = entry.vencimento
      ? formatDateBR(entry.vencimento)
      : formatDateBR(entry.vencimentoIso);
    const diffDays = isEmissaoAposVencimento(
      entry.dataEmissaoIso || entry.dataEmissao,
      entry.vencimentoIso || entry.vencimento,
    );
    const late = diffDays !== null && diffDays > 0;

    const valorOriginal = entry.valorOriginal ?? entry.valorAtual ?? 0;
    const valorAtual = entry.valorAtual ?? valorOriginal;
    const valorEncargos = entry.valorEncargos ?? 0;
    const valorMulta = entry.valorMulta ?? 0;
    const valorJuros = Math.max(0, entry.valorJurosCorrecao ?? valorEncargos - valorMulta);

    const identParts: string[] = [];
    if (entry.guiaRecolhimento) identParts.push(`Guia ${entry.guiaRecolhimento}`);
    if (entry.cadastro) identParts.push(`Cad. ${entry.cadastro}`);
    if (entry.parcela && !entry.guiaRecolhimento) identParts.push(entry.parcela);
    const identSuffix = identParts.length > 0 ? ` (${identParts.join(' · ')})` : '';

    let texto: string;
    if (late && diffDays !== null) {
      const diaWord = diffDays === 1 ? 'dia' : 'dias';
      const encargosDetalhe =
        valorEncargos > 0
          ? `, ocasionando acréscimos de ${formatBRL(valorEncargos)} (Multa ${formatBRL(valorMulta)} + Juros/Correção ${formatBRL(valorJuros)}), elevando o valor de ${formatBRL(valorOriginal)} para ${formatBRL(valorAtual)}`
          : `, no valor de ${formatBRL(valorAtual)}`;
      texto = `A guia de ${entry.tributo}${identSuffix}, com vencimento em ${vencimentoFormatted}, foi disponibilizada para pagamento no portal na data ${emissaoFormatted} (${diffDays} ${diaWord} após o vencimento)${encargosDetalhe}. Dessa forma, solicita-se revisão/contestação dos encargos por disponibilização posterior ao vencimento.`;
    } else if (valorEncargos > 0) {
      texto = `A guia de ${entry.tributo}${identSuffix}, com vencimento em ${vencimentoFormatted}, foi disponibilizada no portal na data ${emissaoFormatted}, com valor original de ${formatBRL(valorOriginal)}, acréscimos atuais de ${formatBRL(valorEncargos)} e total de ${formatBRL(valorAtual)}.`;
    } else {
      texto = `A guia de ${entry.tributo}${identSuffix} foi disponibilizada no portal para pagamento na data ${emissaoFormatted}, com vencimento em ${vencimentoFormatted} e valor de ${formatBRL(valorAtual)}.`;
    }

    itens.push({
      tributo: entry.tributo,
      parcela: entry.parcela ?? null,
      cadastro: entry.cadastro ?? null,
      guiaRecolhimento: entry.guiaRecolhimento ?? null,
      municipio: entry.municipio ?? null,
      contribuinte: entry.contribuinte ?? null,
      documento: entry.documento ?? null,
      portalUrl: entry.portalUrl ?? entry.evidencia?.portalPaginaUrl ?? null,
      dataEmissao: emissaoFormatted,
      vencimento: vencimentoFormatted,
      diasAposVencimento: diffDays,
      disponibilizadaAposVencimento: late,
      valorOriginal,
      valorAtual,
      valorMulta,
      valorJurosCorrecao: valorJuros,
      valorEncargos,
      texto,
      evidencia: entry.evidencia ?? null,
    });
  }

  // Prioriza ocorrências disponibilizadas após o vencimento no topo
  itens.sort((a, b) => {
    if (a.disponibilizadaAposVencimento !== b.disponibilizadaAposVencimento) {
      return a.disponibilizadaAposVencimento ? -1 : 1;
    }
    return (b.diasAposVencimento ?? 0) - (a.diasAposVencimento ?? 0);
  });

  return {
    hasAnyDataEmissao: itens.length > 0,
    hasLateRelease: itens.some((i) => i.disponibilizadaAposVencimento),
    itens,
    textoCompletoContestacao: itens.map((i) => i.texto).join('\n\n'),
  };
}

export type OwnershipFilter = 'TODOS' | 'PROPRIO' | 'LOCADO';

/**
 * Raízes de CNPJ (8 primeiros dígitos) pertencentes ao grupo BRF.
 * Qualquer guia/imóvel cujo CNPJ não pertença à BRF é classificado como "Locado".
 */
const BRF_CNPJ_ROOTS = new Set([
  '01838723', // BRF S.A
  '86547619', // BRF BRASIL FOODS S/A / PERDIGAO AGROINDUSTRIAL S/A
  '45710423', // BRF PET / MOGIANA ALIMENTOS
  '09077442', // BRF PET S.A
  '32301162', // BRF PET (CD)
  '03252545', // BRF PET / HERCOSUL
  '15484145', // BRF PET LOGÍSTICA
  '01689795', // BRF PREVIDÊNCIA
]);

export function isBrfCnpjOrName(
  cpfCnpj?: string | null,
  nome?: string | null,
): boolean {
  const digits = (cpfCnpj ?? '').replace(/\D/g, '');
  if (digits.length >= 14) {
    return BRF_CNPJ_ROOTS.has(digits.slice(0, 8));
  }
  if (digits.length === 11) {
    // CPF (pessoa física) nunca é CNPJ da BRF -> Locado
    return false;
  }
  const normalizedName = (nome ?? '').trim();
  if (!normalizedName) return false;
  return /^\s*brf\b|\bbrf\s+(s\.?\s*a|brasil|pet|previd)/i.test(normalizedName);
}

/**
 * Classificação estritamente binária (sem "Outro"):
 * CNPJ/titular pertencente ao grupo BRF -> PRÓPRIO; demais -> LOCADO.
 */
export function resolveBinaryDestinacao(params: {
  cpfCnpj?: string | null;
  nome?: string | null;
}): 'PRÓPRIO' | 'LOCADO' {
  return isBrfCnpjOrName(params.cpfCnpj, params.nome) ? 'PRÓPRIO' : 'LOCADO';
}

export type TaxTypeId = 'IPTU' | 'LIXO' | 'ISS' | 'PARCELAMENTO' | 'OUTRAS';

export interface TaxTypeOption {
  id: TaxTypeId;
  label: string;
}

export const TAX_TYPE_OPTIONS: TaxTypeOption[] = [
  { id: 'IPTU', label: 'IPTU' },
  { id: 'LIXO', label: 'Lixo' },
  { id: 'ISS', label: 'ISS' },
  { id: 'PARCELAMENTO', label: 'Parcelamento' },
  { id: 'OUTRAS', label: 'Outras' },
];

export function classifyTaxType(
  tributoRaw?: string | null,
  fallbackCategoria?: 'IPTU' | 'Taxas' | string | null,
): TaxTypeId {
  const text = (tributoRaw ?? '').trim();
  if (/\b(iss|issqn|nfs-?e)\b|servi[cç]o/i.test(text)) return 'ISS';
  if (
    /\b(lixo|tcrs|trsd|tlu|tlp|trs)\b|coleta|res[ií]duo|limpeza\s+p[uú]blica/i.test(text)
  ) {
    return 'LIXO';
  }
  if (/parcelamento|d[ií]vida\s+ativa|refis|acordo|negocia[cç]/i.test(text)) {
    return 'PARCELAMENTO';
  }
  if (/\biptu\b|imposto\s+pred|territorial\s+urbano/i.test(text)) return 'IPTU';
  if (fallbackCategoria === 'IPTU') return 'IPTU';
  return 'OUTRAS';
}

export function matchesTaxTypes(type: TaxTypeId, selected: TaxTypeId[]): boolean {
  if (selected.length === 0) return true;
  return selected.includes(type);
}

export function formatTaxTypesLabel(selected: TaxTypeId[]): string {
  if (selected.length === 0) return 'Todos os tipos';
  return selected
    .map((id) => TAX_TYPE_OPTIONS.find((opt) => opt.id === id)?.label ?? id)
    .join(', ');
}
