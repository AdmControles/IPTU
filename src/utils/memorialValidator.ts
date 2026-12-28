import { CITIES } from '../data/cities.ts';
import {
  MEMORIAL_FIELD_SPECS,
  MEMORIAL_MIN_CRITICAL_CONFIDENCE,
  type MemorialDocumentAnalysis,
  type MemorialDocumentOverallStatus,
  type MemorialExtractedField,
  type MemorialFieldKey,
  type MemorialMatchedProperty,
  type MemorialValidationCheck,
} from '../types/memorial.ts';

function normText(s: string | null | undefined): string {
  return (s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function normDigits(s: string | null | undefined): string {
  return (s || '').replace(/[^0-9a-z]/gi, '').toLowerCase();
}

export function parseNumericMonetary(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.replace(/R\$|\s/gi, '').trim();
  if (!trimmed || trimmed === '-' || trimmed === '—') return null;

  // Suporta formato pt-BR (1.234,56) e formato US/ISO (1234.56 ou 1,234.56)
  const hasComma = trimmed.includes(',');
  const hasDot = trimmed.includes('.');
  let normalized = trimmed;

  if (hasComma && hasDot) {
    if (trimmed.lastIndexOf(',') > trimmed.lastIndexOf('.')) {
      normalized = trimmed.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = trimmed.replace(/,/g, '');
    }
  } else if (hasComma) {
    normalized = trimmed.replace(',', '.');
  }

  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseIsoOrBrDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(trimmed);
  if (brMatch) return `${brMatch[3]}-${brMatch[2]}-${brMatch[1]}`;
  return null;
}

export function matchPropertyAgainstPortfolio(
  municipioUfRaw: string | null,
  inscricaoRaw: string | null,
): MemorialMatchedProperty | null {
  const munNorm = normText(municipioUfRaw);
  const inscNorm = normDigits(inscricaoRaw);

  if (!munNorm && !inscNorm) return null;

  // Primeiro tenta casar cidade + inscrição exata
  for (const city of CITIES) {
    const cityUfNorm = normText(`${city.nome}/${city.uf}`);
    const cityNameNorm = normText(city.nome);
    const cityMatches =
      !munNorm || munNorm.includes(cityNameNorm) || cityUfNorm === munNorm;

    if (!cityMatches) continue;

    if (inscNorm) {
      const foundImovel = city.imoveis.find((im) => {
        const cadNorm = normDigits(im.cadastroPrefeitura);
        const matNorm = normDigits(im.matricula);
        return (cadNorm && cadNorm === inscNorm) || (matNorm && matNorm === inscNorm);
      });
      if (foundImovel) {
        return {
          cityId: city.id,
          cidadeUf: `${city.nome}/${city.uf}`,
          nomeImovel: foundImovel.nomeImovel,
          cadastroPrefeitura: foundImovel.cadastroPrefeitura || inscricaoRaw || '—',
          matricula: foundImovel.matricula || '—',
          codigoProcesso: foundImovel.codigoProcesso || '—',
          centroCusto: foundImovel.centroCusto || '—',
          destinacao: foundImovel.destinacao || '—',
          situacaoPlanilha: foundImovel.situacao || '—',
          portalConectado: Boolean(city.connectorId),
        };
      }
    }
  }

  // Fallback: busca só pela inscrição exata (>= 5 dígitos) caso nome da cidade tenha variação
  if (inscNorm.length >= 5) {
    for (const city of CITIES) {
      const foundImovel = city.imoveis.find(
        (im) => normDigits(im.cadastroPrefeitura) === inscNorm,
      );
      if (foundImovel) {
        return {
          cityId: city.id,
          cidadeUf: `${city.nome}/${city.uf}`,
          nomeImovel: foundImovel.nomeImovel,
          cadastroPrefeitura: foundImovel.cadastroPrefeitura || inscricaoRaw || '—',
          matricula: foundImovel.matricula || '—',
          codigoProcesso: foundImovel.codigoProcesso || '—',
          centroCusto: foundImovel.centroCusto || '—',
          destinacao: foundImovel.destinacao || '—',
          situacaoPlanilha: foundImovel.situacao || '—',
          portalConectado: Boolean(city.connectorId),
        };
      }
    }
  }

  return null;
}

const REQUIRED_CRITICAL_KEYS: MemorialFieldKey[] = [
  'municipioUf',
  'exercicio',
  'inscricaoImobiliaria',
  'contribuinte',
  'tipoOpcao',
  'dataVencimento',
  'valorIntegral',
  'valorLiquido',
];

export function evaluateMemorialDocument(
  fieldsInput: Record<MemorialFieldKey, MemorialExtractedField>,
  currentStatus?: MemorialDocumentOverallStatus,
): {
  fields: Record<MemorialFieldKey, MemorialExtractedField>;
  validations: MemorialValidationCheck[];
  matchedProperty: MemorialMatchedProperty | null;
  criticalAccuracyPct: number;
  generalAccuracyPct: number;
  unrecognizedCount: number;
  blockingReasonCount: number;
  overallStatus: MemorialDocumentOverallStatus;
} {
  const fields: Record<MemorialFieldKey, MemorialExtractedField> = { ...fieldsInput };

  // Normaliza status individual de cada campo antes das validações cruzadas
  for (const spec of MEMORIAL_FIELD_SPECS) {
    const f = { ...fields[spec.key] };
    const hasVal = f.value !== null && f.value.trim() !== '';
    if (!hasVal) {
      f.value = null;
      f.status = f.status === 'REVISADO_HUMANO' ? 'NAO_RECONHECIDO' : 'NAO_RECONHECIDO';
    } else if (f.status !== 'REVISADO_HUMANO') {
      f.status =
        spec.critical && f.confidence < MEMORIAL_MIN_CRITICAL_CONFIDENCE
          ? 'BLOQUEADO'
          : 'RECONHECIDO';
    }
    fields[spec.key] = f;
  }

  const validations: MemorialValidationCheck[] = [];

  // 1. Consistência financeira (Valor Integral - Desconto + Multa + Juros ≈ Valor Líquido)
  const valInt = parseNumericMonetary(fields.valorIntegral.value);
  const valDesc = parseNumericMonetary(fields.valorDesconto.value) ?? 0;
  const valLiq = parseNumericMonetary(fields.valorLiquido.value);
  const valMulta = parseNumericMonetary(fields.multa.value) ?? 0;
  const valJuros = parseNumericMonetary(fields.juros.value) ?? 0;

  if (valInt !== null && valLiq !== null) {
    const expected = valInt - valDesc + valMulta + valJuros;
    const diff = Math.abs(expected - valLiq);
    if (diff > 0.05) {
      fields.valorLiquido = {
        ...fields.valorLiquido,
        status: fields.valorLiquido.status === 'REVISADO_HUMANO' ? 'REVISADO_HUMANO' : 'BLOQUEADO',
      };
      validations.push({
        id: 'val-financeira',
        code: 'CONSISTENCIA_FINANCEIRA',
        title: 'Consistência Valor Integral × Desconto × Valor Líquido',
        passed: false,
        blocking: fields.valorLiquido.status !== 'REVISADO_HUMANO',
        severity: 'CRITICA',
        message: `Divergência de R$ ${diff.toFixed(2).replace('.', ',')}: calculado R$ ${expected.toFixed(2).replace('.', ',')} (Integral - Desconto + Encargos) vs Líquido extraído R$ ${valLiq.toFixed(2).replace('.', ',')}.`,
      });
    } else {
      validations.push({
        id: 'val-financeira',
        code: 'CONSISTENCIA_FINANCEIRA',
        title: 'Consistência Valor Integral × Desconto × Valor Líquido',
        passed: true,
        blocking: false,
        severity: 'INFO',
        message: 'Equação financeira conferida dentro da tolerância (R$ 0,05).',
      });
    }
  } else {
    validations.push({
      id: 'val-financeira',
      code: 'CONSISTENCIA_FINANCEIRA',
      title: 'Consistência Valor Integral × Desconto × Valor Líquido',
      passed: false,
      blocking: true,
      severity: 'CRITICA',
      message: 'Não foi possível validar a equação financeira porque Valor Integral ou Valor Líquido está ausente.',
    });
  }

  // 2. Campos críticos obrigatórios + canal de liquidação (Código de barras / Linha digitável / PIX)
  const missingCritical = REQUIRED_CRITICAL_KEYS.filter((k) => !fields[k].value);
  const hasLiquidation = Boolean(
    fields.linhaDigitavel.value || fields.codigoBarras.value || fields.pixCopiaECola.value,
  );
  if (!hasLiquidation) {
    missingCritical.push('linhaDigitavel');
  }

  if (missingCritical.length > 0) {
    const missingLabels = missingCritical.map((k) => fields[k].label).join(', ');
    validations.push({
      id: 'val-criticos',
      code: 'CAMPOS_CRITICOS_COMPLETOS',
      title: 'Completude de campos críticos (Seção 9)',
      passed: false,
      blocking: true,
      severity: 'CRITICA',
      message: `Campos críticos ausentes/não reconhecidos (não completados automaticamente): ${missingLabels}.`,
    });
  } else {
    validations.push({
      id: 'val-criticos',
      code: 'CAMPOS_CRITICOS_COMPLETOS',
      title: 'Completude de campos críticos (Seção 9)',
      passed: true,
      blocking: false,
      severity: 'INFO',
      message: 'Todos os campos críticos obrigatórios e canal de liquidação foram reconhecidos.',
    });
  }

  // 3. Confiança mínima nos campos críticos presentes
  const lowConfCritical = MEMORIAL_FIELD_SPECS.filter((spec) => {
    if (!spec.critical) return false;
    const f = fields[spec.key];
    return Boolean(f.value) && f.status !== 'REVISADO_HUMANO' && f.confidence < MEMORIAL_MIN_CRITICAL_CONFIDENCE;
  });

  if (lowConfCritical.length > 0) {
    validations.push({
      id: 'val-confianca',
      code: 'CONFIANCA_MINIMA_CRITICA',
      title: `Confiança mínima em campos críticos (≥ ${MEMORIAL_MIN_CRITICAL_CONFIDENCE}%)`,
      passed: false,
      blocking: true,
      severity: 'CRITICA',
      message: `Campos críticos abaixo do limiar exigido para liberação automática: ${lowConfCritical
        .map((s) => `${s.label} (${fields[s.key].confidence.toFixed(1)}%)`)
        .join(', ')}.`,
    });
  } else {
    validations.push({
      id: 'val-confianca',
      code: 'CONFIANCA_MINIMA_CRITICA',
      title: `Confiança mínima em campos críticos (≥ ${MEMORIAL_MIN_CRITICAL_CONFIDENCE}%)`,
      passed: true,
      blocking: false,
      severity: 'INFO',
      message: 'Confiança dos campos críticos dentro do critério de segurança.',
    });
  }

  // 4. Formato de Linha Digitável / Código de Barras
  const linhaDigits = (fields.linhaDigitavel.value || '').replace(/\D/g, '');
  const barrasDigits = (fields.codigoBarras.value || '').replace(/\D/g, '');
  if (linhaDigits || barrasDigits) {
    const linhaOk = !linhaDigits || linhaDigits.length === 47 || linhaDigits.length === 48 || linhaDigits.length === 44;
    const barrasOk = !barrasDigits || barrasDigits.length === 44 || barrasDigits.length === 48;
    if (!linhaOk || !barrasOk) {
      validations.push({
        id: 'val-linha',
        code: 'LINHA_DIGITAVEL_FORMATO',
        title: 'Validação estrutural de código de barras / linha digitável',
        passed: false,
        blocking: true,
        severity: 'CRITICA',
        message: `Quantidade de dígitos incompatível com padrão FEBRABAN (${linhaDigits ? `linha: ${linhaDigits.length} dígitos` : ''}${linhaDigits && barrasDigits ? ' · ' : ''}${barrasDigits ? `barras: ${barrasDigits.length} dígitos` : ''}).`,
      });
    } else {
      validations.push({
        id: 'val-linha',
        code: 'LINHA_DIGITAVEL_FORMATO',
        title: 'Validação estrutural de código de barras / linha digitável',
        passed: true,
        blocking: false,
        severity: 'INFO',
        message: `Estrutura numérica válida (${linhaDigits ? `${linhaDigits.length} dígitos na linha digitável` : `${barrasDigits.length} dígitos no código de barras`}).`,
      });
    }
  }

  // 5. Coerência de datas
  const emissaoIso = parseIsoOrBrDate(fields.dataEmissao.value);
  const vencimentoIso = parseIsoOrBrDate(fields.dataVencimento.value);
  if (fields.dataVencimento.value && !vencimentoIso) {
    validations.push({
      id: 'val-datas',
      code: 'DATAS_COERENCIA',
      title: 'Coerência cronológica (Emissão × Vencimento)',
      passed: false,
      blocking: true,
      severity: 'CRITICA',
      message: `Data de vencimento em formato não padronizado (${fields.dataVencimento.value}).`,
    });
  } else if (emissaoIso && vencimentoIso && emissaoIso > vencimentoIso) {
    validations.push({
      id: 'val-datas',
      code: 'DATAS_COERENCIA',
      title: 'Coerência cronológica (Emissão × Vencimento)',
      passed: false,
      blocking: false,
      severity: 'ALTA',
      message: `Data de emissão (${emissaoIso}) posterior ao vencimento (${vencimentoIso}) — possível guia vencida/reemitida.`,
    });
  } else if (vencimentoIso) {
    validations.push({
      id: 'val-datas',
      code: 'DATAS_COERENCIA',
      title: 'Coerência cronológica (Emissão × Vencimento)',
      passed: true,
      blocking: false,
      severity: 'INFO',
      message: `Vencimento padronizado (${vencimentoIso}) consistente com emissão.`,
    });
  }

  // 6. Vínculo cadastral MBRF
  const matchedProperty = matchPropertyAgainstPortfolio(
    fields.municipioUf.value,
    fields.inscricaoImobiliaria.value,
  );
  validations.push({
    id: 'val-vinculo',
    code: 'VINCULO_CADASTRAL_MBRF',
    title: 'Vínculo com o cadastro interno de imóveis',
    passed: Boolean(matchedProperty),
    blocking: false,
    severity: matchedProperty ? 'INFO' : 'MEDIA',
    message: matchedProperty
      ? `Imóvel vinculado: ${matchedProperty.nomeImovel} (${matchedProperty.codigoProcesso} · ${matchedProperty.centroCusto}).`
      : 'Inscrição não localizada automaticamente na base cadastrada; revise o cadastro antes da conciliação.',
  });

  // Métricas de qualidade da leitura
  const criticalSpecs = MEMORIAL_FIELD_SPECS.filter((s) => s.critical);
  const criticalRecognized = criticalSpecs.filter((s) => {
    const f = fields[s.key];
    // pixCopiaECola, codigoBarras, linhaDigitavel: se pelo menos 1 canal existir, os outros canais alternativos não penalizam
    if (
      (s.key === 'pixCopiaECola' || s.key === 'codigoBarras' || s.key === 'linhaDigitavel') &&
      !f.value &&
      hasLiquidation
    ) {
      return true;
    }
    if (
      (s.key === 'numeroParcela' || s.key === 'totalParcelas') &&
      fields.tipoOpcao.value === 'COTA_UNICA'
    ) {
      return true;
    }
    if (s.key === 'valorDesconto' && valInt !== null && valLiq !== null) {
      return true;
    }
    return Boolean(f.value);
  });

  const criticalAvgConf =
    criticalRecognized.length > 0
      ? criticalRecognized.reduce((acc, s) => {
          const f = fields[s.key];
          return acc + (f.value ? (f.status === 'REVISADO_HUMANO' ? 100 : f.confidence) : 100);
        }, 0) / criticalSpecs.length
      : 0;

  const presentAll = MEMORIAL_FIELD_SPECS.filter((s) => Boolean(fields[s.key].value));
  const generalAvgConf =
    presentAll.length > 0
      ? presentAll.reduce(
          (acc, s) =>
            acc + (fields[s.key].status === 'REVISADO_HUMANO' ? 100 : fields[s.key].confidence),
          0,
        ) / MEMORIAL_FIELD_SPECS.length
      : 0;

  const unrecognizedCount = MEMORIAL_FIELD_SPECS.filter(
    (s) => fields[s.key].status === 'NAO_RECONHECIDO',
  ).length;
  const blockingReasonCount = validations.filter((v) => v.blocking).length;

  let overallStatus: MemorialDocumentOverallStatus;
  if (currentStatus === 'REJEITADO') {
    overallStatus = 'REJEITADO';
  } else if (blockingReasonCount > 0) {
    overallStatus = 'BLOQUEADO_REVISAO';
  } else {
    const hadHumanEdit = MEMORIAL_FIELD_SPECS.some(
      (s) => fields[s.key].status === 'REVISADO_HUMANO',
    );
    overallStatus = hadHumanEdit ? 'APROVADO_REVISADO' : 'APROVADO_AUTO';
  }

  return {
    fields,
    validations,
    matchedProperty,
    criticalAccuracyPct: Number(criticalAvgConf.toFixed(1)),
    generalAccuracyPct: Number(generalAvgConf.toFixed(1)),
    unrecognizedCount,
    blockingReasonCount,
    overallStatus,
  };
}

export function buildMemorialCsvExport(docs: MemorialDocumentAnalysis[]): string {
  const headers = [
    'Arquivo',
    'Status_Memorial',
    'Consome_Franquia',
    'Motor_IA',
    'SHA256',
    'Acuracia_Criticos_%',
    'Acuracia_Geral_%',
    'Imovel_Vinculado',
    'Centro_Custo',
    ...MEMORIAL_FIELD_SPECS.map((s) => s.label),
    'Bloqueios_Pendencias',
  ];

  const escapeCsv = (val: string | number | boolean | null | undefined) => {
    const str = String(val ?? '');
    if (/[;"\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = docs.map((doc) => [
    doc.fileName,
    doc.overallStatus,
    doc.consumesFranchise ? 'SIM' : 'NAO',
    doc.engineVersion,
    doc.sha256Hash,
    doc.criticalAccuracyPct.toFixed(1),
    doc.generalAccuracyPct.toFixed(1),
    doc.matchedProperty?.nomeImovel ?? '',
    doc.matchedProperty?.centroCusto ?? '',
    ...MEMORIAL_FIELD_SPECS.map((s) => doc.fields[s.key]?.value ?? ''),
    doc.validations
      .filter((v) => !v.passed)
      .map((v) => v.message)
      .join(' | '),
  ]);

  return (
    '\uFEFF' +
    [headers.map(escapeCsv).join(';'), ...rows.map((r) => r.map(escapeCsv).join(';'))].join(
      '\r\n',
    )
  );
}
