import { GoogleGenAI, Type } from '@google/genai';
import crypto from 'node:crypto';
import {
  MEMORIAL_FIELD_SPECS,
  type MemorialAuditEvent,
  type MemorialDocumentAnalysis,
  type MemorialExtractedField,
  type MemorialFieldKey,
} from '../src/types/memorial.ts';
import { evaluateMemorialDocument } from '../src/utils/memorialValidator.ts';

const ENGINE_MODEL = 'gemini-4-hydrogen';
const ENGINE_VERSION = 'gemini-4-hydrogen · Memorial-v1.0';
const MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
]);

let cachedAiClient: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    const err = new Error(
      'Chave GEMINI_API_KEY não configurada no servidor. Configure em Settings > Secrets para ativar a leitura por IA.',
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  if (!cachedAiClient) {
    cachedAiClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
  }
  return cachedAiClient;
}

const FIELD_PROPERTIES_SCHEMA = Object.fromEntries(
  MEMORIAL_FIELD_SPECS.map((spec) => [
    spec.key,
    {
      type: Type.OBJECT,
      properties: {
        value: {
          type: Type.STRING,
          description: `Valor exato extraído para ${spec.label}. Retorne "" (string vazia) se ausente ou ilegível.`,
        },
        confidence: {
          type: Type.NUMBER,
          description: 'Confiança de 0 a 100 baseada exclusivamente na legibilidade visual no documento (0 se ausente).',
        },
        evidenceSnippet: {
          type: Type.STRING,
          description: 'Trecho curto literal onde o valor foi visto no documento, ou "" se ausente.',
        },
      },
      required: ['value', 'confidence', 'evidenceSnippet'],
    },
  ]),
);

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    fields: {
      type: Type.OBJECT,
      properties: FIELD_PROPERTIES_SCHEMA,
      required: MEMORIAL_FIELD_SPECS.map((s) => s.key),
    },
  },
  required: ['fields'],
};

const SYSTEM_INSTRUCTION = [
  'Você é um motor especializado em extração auditável de guias e boletos municipais de IPTU e taxas imobiliárias.',
  'REGRAS ESTRITAS (Memorial Técnico - Seção 7):',
  '1. NUNCA infira, adivinhe, estime ou complete silenciosamente um campo ausente ou ilegível.',
  '2. Se um campo não estiver explicitamente visível ou estiver borrado/ilegível, retorne value: "", confidence: 0, evidenceSnippet: "".',
  '3. Datas (dataEmissao e dataVencimento) devem ser padronizadas em YYYY-MM-DD quando legíveis.',
  '4. Valores monetários (valorIntegral, valorDesconto, valorLiquido, multa, juros, taxasAgregadas) devem ser retornados em formato numérico decimal com ponto (ex: "1234.56") sem "R$".',
  '5. Para tipoOpcao, retorne exatamente "COTA_UNICA", "PARCELA" ou "" se não identificado.',
  '6. Para codigoBarras e linhaDigitavel, preserve os dígitos exatos visíveis no documento.',
  '7. Seja rigoroso com confidence (0 a 100): dê 98-100 apenas quando o texto/número estiver nítido e inequívoco; dê < 95 se houver dúvida de OCR/impressão; dê 0 se ausente.',
].join('\n');

interface RawModelFieldPayload {
  value?: unknown;
  confidence?: unknown;
  evidenceSnippet?: unknown;
}

function cleanExtractedValue(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  if (lower === 'null' || lower === 'n/a' || lower === 'na' || lower === 'não identificado' || lower === 'nao identificado') {
    return null;
  }
  return trimmed;
}

function clampConfidence(raw: unknown, hasValue: boolean): number {
  if (!hasValue) return 0;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.max(0, Math.min(100, Number(raw.toFixed(1))));
}

export interface AnalyzeMemorialPdfParams {
  fileName: string;
  mimeType: string;
  base64Data: string;
  sourceLabel?: string;
  isReprocess?: boolean;
}

export async function analyzeMemorialGuiaDocument(
  params: AnalyzeMemorialPdfParams,
): Promise<MemorialDocumentAnalysis> {
  const safeFileName = (params.fileName || 'guia-iptu.pdf').trim().slice(0, 180);
  const mimeType = (params.mimeType || '').trim().toLowerCase();

  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    const err = new Error(
      'Formato de arquivo não suportado. Envie uma guia oficial em PDF, PNG, JPG ou WEBP.',
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const cleanBase64 = params.base64Data.replace(/^data:[^;]+;base64,/, '').trim();
  if (!cleanBase64) {
    const err = new Error('Arquivo vazio enviado para leitura.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const buffer = Buffer.from(cleanBase64, 'base64');
  if (buffer.length === 0 || buffer.length > MAX_FILE_BYTES) {
    const err = new Error(
      `O arquivo deve ter entre 1 byte e ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB.`,
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  if (mimeType === 'application/pdf') {
    const header = buffer.subarray(0, 5).toString('ascii');
    if (header !== '%PDF-') {
      const err = new Error('O arquivo enviado não possui assinatura PDF válida (%PDF-).') as Error & {
        statusCode?: number;
      };
      err.statusCode = 400;
      throw err;
    }
  }

  const sha256Hash = crypto.createHash('sha256').update(buffer).digest('hex');
  const startedAt = Date.now();

  const ai = getAiClient();
  const response = await ai.models.generateContent({
    model: ENGINE_MODEL,
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: cleanBase64,
          },
        },
        {
          text: `Extraia os campos estruturados desta guia de IPTU/tributo municipal ("${safeFileName}") seguindo rigorosamente o dicionário mínimo e sem preencher campos ausentes.`,
        },
      ],
    },
    config: {
      systemInstruction: SYSTEM_INSTRUCTION,
      responseMimeType: 'application/json',
      responseSchema: RESPONSE_SCHEMA,
      seed: 42,
    },
  });

  const processingMs = Date.now() - startedAt;
  const rawText = (response.text ?? '').trim();

  let parsedPayload: { fields?: Record<string, RawModelFieldPayload> };
  try {
    parsedPayload = JSON.parse(rawText) as { fields?: Record<string, RawModelFieldPayload> };
  } catch {
    const err = new Error(
      'O motor de IA retornou uma resposta fora do esquema JSON esperado. Tente reprocessar o documento.',
    ) as Error & { statusCode?: number };
    err.statusCode = 502;
    throw err;
  }

  const modelFields = parsedPayload.fields ?? {};
  const initialFields = {} as Record<MemorialFieldKey, MemorialExtractedField>;

  for (const spec of MEMORIAL_FIELD_SPECS) {
    const rawEntry = modelFields[spec.key] ?? {};
    let val = cleanExtractedValue(rawEntry.value);

    if (spec.key === 'tipoOpcao' && val) {
      const norm = val.toUpperCase();
      if (norm.includes('UNICA') || norm.includes('ÚNICA')) val = 'COTA_UNICA';
      else if (norm.includes('PARCELA')) val = 'PARCELA';
      else val = null;
    }

    const confidence = clampConfidence(rawEntry.confidence, Boolean(val));
    const snippet = cleanExtractedValue(rawEntry.evidenceSnippet);

    initialFields[spec.key] = {
      key: spec.key,
      label: spec.label,
      category: spec.category,
      critical: spec.critical,
      value: val,
      aiOriginalValue: val,
      confidence,
      status: val ? 'RECONHECIDO' : 'NAO_RECONHECIDO',
      evidenceSnippet: snippet,
      reviewNote: null,
    };
  }

  const evaluated = evaluateMemorialDocument(initialFields);
  const nowIso = new Date().toISOString();
  const docId = crypto.randomUUID();

  const auditTrail: MemorialAuditEvent[] = [
    {
      id: crypto.randomUUID(),
      timestampIso: new Date(startedAt).toISOString(),
      action: 'UPLOAD_DOCUMENTO',
      actor: 'Operador / Real Estate',
      detail: `Documento "${safeFileName}" (${(buffer.length / 1024).toFixed(1)} KB) recebido · SHA-256 ${sha256Hash.slice(0, 12)}...`,
      consumesFranchise: false,
    },
    {
      id: crypto.randomUUID(),
      timestampIso: nowIso,
      action: params.isReprocess ? 'REPROCESSAMENTO_IA' : 'LEITURA_IA',
      actor: ENGINE_VERSION,
      detail: `Leitura estruturada concluída em ${(processingMs / 1000).toFixed(1)}s · Acurácia críticos ${evaluated.criticalAccuracyPct.toFixed(1)}% · ${evaluated.unrecognizedCount} campos não reconhecidos.`,
      consumesFranchise: evaluated.overallStatus === 'APROVADO_AUTO',
    },
  ];

  if (evaluated.blockingReasonCount > 0) {
    auditTrail.push({
      id: crypto.randomUUID(),
      timestampIso: nowIso,
      action: 'BLOQUEIO_PREVENTIVO',
      actor: 'Motor de Validação Determinística',
      detail: `${evaluated.blockingReasonCount} bloqueio(s) preventivo(s) ativo(s): remetido para revisão humana sem consumir franquia.`,
      consumesFranchise: false,
    });
  }

  return {
    id: docId,
    fileName: safeFileName,
    mimeType,
    fileSizeBytes: buffer.length,
    sha256Hash,
    sourceLabel: params.sourceLabel?.trim() || 'Upload manual (PDF/Imagem)',
    analyzedAtIso: nowIso,
    engineVersion: ENGINE_VERSION,
    processingMs,
    overallStatus: evaluated.overallStatus,
    consumesFranchise: evaluated.overallStatus === 'APROVADO_AUTO',
    reprocessCount: params.isReprocess ? 1 : 0,
    criticalAccuracyPct: evaluated.criticalAccuracyPct,
    generalAccuracyPct: evaluated.generalAccuracyPct,
    unrecognizedCount: evaluated.unrecognizedCount,
    blockingReasonCount: evaluated.blockingReasonCount,
    fields: evaluated.fields,
    validations: evaluated.validations,
    matchedProperty: evaluated.matchedProperty,
    auditTrail,
  };
}
