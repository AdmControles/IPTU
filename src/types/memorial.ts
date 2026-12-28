export type MemorialFieldStatus =
  | 'RECONHECIDO'
  | 'NAO_RECONHECIDO'
  | 'BLOQUEADO'
  | 'REVISADO_HUMANO';

export type MemorialFieldCategory = 'IDENTIFICACAO' | 'PAGAMENTO' | 'LIQUIDACAO';

export type MemorialFieldKey =
  | 'municipioUf'
  | 'exercicio'
  | 'inscricaoImobiliaria'
  | 'contribuinte'
  | 'cnpjCpf'
  | 'endereco'
  | 'numeroGuia'
  | 'tipoOpcao'
  | 'numeroParcela'
  | 'totalParcelas'
  | 'dataEmissao'
  | 'dataVencimento'
  | 'valorIntegral'
  | 'valorDesconto'
  | 'valorLiquido'
  | 'multa'
  | 'juros'
  | 'taxasAgregadas'
  | 'codigoBarras'
  | 'linhaDigitavel'
  | 'pixCopiaECola'
  | 'instituicaoArrecadadora';

export interface MemorialFieldSpec {
  key: MemorialFieldKey;
  label: string;
  category: MemorialFieldCategory;
  critical: boolean;
  valueType: 'text' | 'currency' | 'date' | 'integer' | 'enum';
}

export interface MemorialExtractedField {
  key: MemorialFieldKey;
  label: string;
  category: MemorialFieldCategory;
  critical: boolean;
  value: string | null;
  aiOriginalValue: string | null;
  confidence: number;
  status: MemorialFieldStatus;
  evidenceSnippet: string | null;
  reviewNote: string | null;
}

export type MemorialValidationSeverity = 'CRITICA' | 'ALTA' | 'MEDIA' | 'INFO';

export interface MemorialValidationCheck {
  id: string;
  code:
    | 'CONSISTENCIA_FINANCEIRA'
    | 'CAMPOS_CRITICOS_COMPLETOS'
    | 'CONFIANCA_MINIMA_CRITICA'
    | 'LINHA_DIGITAVEL_FORMATO'
    | 'DATAS_COERENCIA'
    | 'VINCULO_CADASTRAL_MBRF';
  title: string;
  passed: boolean;
  blocking: boolean;
  severity: MemorialValidationSeverity;
  message: string;
}

export interface MemorialMatchedProperty {
  cityId: string;
  cidadeUf: string;
  nomeImovel: string;
  cadastroPrefeitura: string;
  matricula: string;
  codigoProcesso: string;
  centroCusto: string;
  destinacao: string;
  situacaoPlanilha: string;
  portalConectado: boolean;
}

export interface MemorialAuditEvent {
  id: string;
  timestampIso: string;
  action:
    | 'UPLOAD_DOCUMENTO'
    | 'LEITURA_IA'
    | 'REPROCESSAMENTO_IA'
    | 'BLOQUEIO_PREVENTIVO'
    | 'REVISAO_HUMANA'
    | 'APROVACAO_MANUAL'
    | 'REJEICAO_LEITURA'
    | 'EXPORTACAO';
  actor: string;
  detail: string;
  consumesFranchise: boolean;
}

export type MemorialDocumentOverallStatus =
  | 'APROVADO_AUTO'
  | 'BLOQUEADO_REVISAO'
  | 'APROVADO_REVISADO'
  | 'REJEITADO';

export interface MemorialDocumentAnalysis {
  id: string;
  fileName: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Hash: string;
  sourceLabel: string;
  analyzedAtIso: string;
  engineVersion: string;
  processingMs: number;
  overallStatus: MemorialDocumentOverallStatus;
  consumesFranchise: boolean;
  reprocessCount: number;
  criticalAccuracyPct: number;
  generalAccuracyPct: number;
  unrecognizedCount: number;
  blockingReasonCount: number;
  fields: Record<MemorialFieldKey, MemorialExtractedField>;
  validations: MemorialValidationCheck[];
  matchedProperty: MemorialMatchedProperty | null;
  auditTrail: MemorialAuditEvent[];
}

export const MEMORIAL_ANNUAL_FRANCHISE_LIMIT = 1200;
export const MEMORIAL_PILOT_TARGET_COUNT = 100;
export const MEMORIAL_SLA_CRITICAL_ACCURACY = 99.5;
export const MEMORIAL_SLA_GENERAL_ACCURACY = 97.0;
export const MEMORIAL_SLA_AUTO_RATE = 95.0;
export const MEMORIAL_MIN_CRITICAL_CONFIDENCE = 95;

export const MEMORIAL_FIELD_SPECS: MemorialFieldSpec[] = [
  { key: 'municipioUf', label: 'Município / UF', category: 'IDENTIFICACAO', critical: true, valueType: 'text' },
  { key: 'exercicio', label: 'Exercício', category: 'IDENTIFICACAO', critical: true, valueType: 'integer' },
  { key: 'inscricaoImobiliaria', label: 'Inscrição Imobiliária / Cadastro', category: 'IDENTIFICACAO', critical: true, valueType: 'text' },
  { key: 'contribuinte', label: 'Contribuinte', category: 'IDENTIFICACAO', critical: true, valueType: 'text' },
  { key: 'cnpjCpf', label: 'CNPJ / CPF', category: 'IDENTIFICACAO', critical: false, valueType: 'text' },
  { key: 'endereco', label: 'Endereço do Imóvel', category: 'IDENTIFICACAO', critical: false, valueType: 'text' },
  { key: 'numeroGuia', label: 'Número / Identificador da Guia', category: 'IDENTIFICACAO', critical: false, valueType: 'text' },

  { key: 'tipoOpcao', label: 'Tipo de Opção (Cota Única / Parcela)', category: 'PAGAMENTO', critical: true, valueType: 'enum' },
  { key: 'numeroParcela', label: 'Número da Parcela', category: 'PAGAMENTO', critical: true, valueType: 'integer' },
  { key: 'totalParcelas', label: 'Total de Parcelas', category: 'PAGAMENTO', critical: true, valueType: 'integer' },
  { key: 'dataEmissao', label: 'Data de Emissão', category: 'PAGAMENTO', critical: false, valueType: 'date' },
  { key: 'dataVencimento', label: 'Data de Vencimento', category: 'PAGAMENTO', critical: true, valueType: 'date' },
  { key: 'valorIntegral', label: 'Valor Integral (R$)', category: 'PAGAMENTO', critical: true, valueType: 'currency' },
  { key: 'valorDesconto', label: 'Desconto (R$)', category: 'PAGAMENTO', critical: true, valueType: 'currency' },
  { key: 'valorLiquido', label: 'Valor Líquido a Pagar (R$)', category: 'PAGAMENTO', critical: true, valueType: 'currency' },
  { key: 'multa', label: 'Multa (R$)', category: 'PAGAMENTO', critical: false, valueType: 'currency' },
  { key: 'juros', label: 'Juros (R$)', category: 'PAGAMENTO', critical: false, valueType: 'currency' },
  { key: 'taxasAgregadas', label: 'Taxas Agregadas / TCRS (R$)', category: 'PAGAMENTO', critical: false, valueType: 'currency' },

  { key: 'codigoBarras', label: 'Código de Barras', category: 'LIQUIDACAO', critical: true, valueType: 'text' },
  { key: 'linhaDigitavel', label: 'Linha Digitável', category: 'LIQUIDACAO', critical: true, valueType: 'text' },
  { key: 'pixCopiaECola', label: 'PIX Copia e Cola / QR Code', category: 'LIQUIDACAO', critical: true, valueType: 'text' },
  { key: 'instituicaoArrecadadora', label: 'Instituição / Arrecadador', category: 'LIQUIDACAO', critical: false, valueType: 'text' },
];
