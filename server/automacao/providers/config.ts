import net from 'node:net';

export type ProviderId = 'coplan' | 'betha-cloud' | 'agili-cloud' | 'infosimples';

export type ProviderCapability = 'IPTU_GUIAS' | 'IPTU_2VIA' | 'CND_FISCAL';

export interface ProviderMetadata {
  id: ProviderId;
  nome: string;
  descricao: string;
  tipoIntegracao: 'API_OFICIAL_MUNICIPAL' | 'API_TERCEIRO_AUTORIZADO';
  docsUrl: string;
  capabilities: ProviderCapability[];
  cityIds: string[];
  requiredEnvVars: string[];
  optionalEnvVars: string[];
}

export interface ProviderStatusView extends ProviderMetadata {
  configurado: boolean;
  faltandoEnvVars: string[];
  observacaoStatus: string;
}

export class ProviderConfigError extends Error {
  public readonly statusCode = 503;
  public readonly providerId: ProviderId;
  public readonly missingEnvVars: string[];
  public readonly docsUrl: string;

  constructor(
    providerId: ProviderId,
    message: string,
    missingEnvVars: string[],
    docsUrl: string,
  ) {
    super(message);
    this.name = 'ProviderConfigError';
    this.providerId = providerId;
    this.missingEnvVars = missingEnvVars;
    this.docsUrl = docsUrl;
  }
}

export class ProviderUpstreamError extends Error {
  public readonly statusCode: number;
  public readonly providerId: ProviderId;

  constructor(providerId: ProviderId, message: string, statusCode = 502) {
    super(message);
    this.name = 'ProviderUpstreamError';
    this.providerId = providerId;
    this.statusCode = statusCode;
  }
}

function isPrivateOrLocalIp(host: string): boolean {
  const cleaned = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (
    cleaned === 'localhost' ||
    cleaned.endsWith('.local') ||
    cleaned === '::1' ||
    cleaned === '0.0.0.0' ||
    cleaned.startsWith('fc') ||
    cleaned.startsWith('fd') ||
    cleaned.startsWith('fe80')
  ) {
    return true;
  }

  const ipv4Type = net.isIPv4(cleaned);
  if (ipv4Type) {
    const parts = cleaned.split('.').map((p) => Number.parseInt(p, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) return true;
    const [a, b] = parts;
    if (a === 10 || a === 127 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
  }

  return false;
}

/**
 * Garante que URLs base configuradas via variável de ambiente utilizem apenas HTTPS
 * e não apontem para endereços internos, loopback ou metadados de nuvem.
 */
export function assertSafeExternalHttpsUrl(rawUrl: string, label: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error(`URL inválida configurada para ${label}.`);
  }

  if (parsed.protocol !== 'https:') {
    throw new Error(`A URL de ${label} deve utilizar HTTPS.`);
  }
  if (!parsed.hostname || isPrivateOrLocalIp(parsed.hostname)) {
    throw new Error(`Host não permitido configurado para ${label}.`);
  }
  return parsed;
}

export function cleanEnv(name: string): string {
  const val = process.env[name];
  return typeof val === 'string' ? val.trim() : '';
}

export function parseJsonMapEnv<T>(name: string): Record<string, T> {
  const raw = cleanEnv(name);
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as Record<string, T>;
  } catch {
    return {};
  }
}

export const COPLAN_CITY_IDS = [
  'campo-verde-mt',
  'campo-novo-do-parecis-mt',
  'nova-mutum-mt',
];

export const BETHA_CLOUD_CITY_IDS = [
  'braco-do-norte-sc',
  'capinzal-sc',
  'erval-velho-sc',
  'herval-d-oeste-sc',
  'lucas-do-rio-verde-mt',
  'quilombo-sc',
  'ribeirao-das-neves-mg',
];

export const AGILI_CLOUD_CITY_IDS: string[] = [];

export const INFOSIMPLES_IPTU_CITY_IDS = ['sao-paulo-sp'];
export const INFOSIMPLES_CND_CITY_IDS = [
  'curitiba-pr',
  'salvador-ba',
  'recife-pe',
  'porto-alegre-rs',
];

export const PROVIDER_CATALOG: ProviderMetadata[] = [
  {
    id: 'coplan',
    nome: 'Coplan Tributário REST',
    descricao:
      'API oficial REST (OAS 2.0) da Coplan para dados cadastrais, lançamentos e emissão de DAM de IPTU.',
    tipoIntegracao: 'API_OFICIAL_MUNICIPAL',
    docsUrl: 'https://wf.coplan.inf.br/apptributario/rest',
    capabilities: ['IPTU_GUIAS', 'IPTU_2VIA'],
    cityIds: COPLAN_CITY_IDS,
    requiredEnvVars: ['COPLAN_API_TOKEN (ou COPLAN_API_USER + COPLAN_API_PASSWORD)'],
    optionalEnvVars: ['COPLAN_API_BASE_URL', 'COPLAN_CITY_CODES_JSON'],
  },
  {
    id: 'betha-cloud',
    nome: 'Betha Cloud Tributos (OAuth 2.0)',
    descricao:
      'API oficial REST da suíte Betha Cloud (/dados/v1, /parceiros/v1 e /integracoes/v1) usando OAuth 2.0 e cabeçalho user-access.',
    tipoIntegracao: 'API_OFICIAL_MUNICIPAL',
    docsUrl: 'https://plataforma-oauth.betha.cloud',
    capabilities: ['IPTU_GUIAS'],
    cityIds: BETHA_CLOUD_CITY_IDS,
    requiredEnvVars: [
      'BETHA_CLOUD_API_BASE_URL',
      'BETHA_CLOUD_ACCESS_TOKEN (ou BETHA_CLOUD_CLIENT_ID + BETHA_CLOUD_CLIENT_SECRET)',
      'BETHA_CLOUD_USER_ACCESS (ou BETHA_CLOUD_CITY_TOKENS_JSON)',
    ],
    optionalEnvVars: ['BETHA_CLOUD_OAUTH_URL'],
  },
  {
    id: 'agili-cloud',
    nome: 'ÁgiliCloud / ÁGILIBlue OpenAPI',
    descricao:
      'Conector OpenAPI 3 pronto para futuras entidades ÁGILIBlue. (Nota: Várzea Grande/MT migrou para Ábaco Portal de Serviços.)',
    tipoIntegracao: 'API_OFICIAL_MUNICIPAL',
    docsUrl: 'https://vg.abaco.com.br/eagata/servlet/hwtportaldam?1',
    capabilities: ['IPTU_GUIAS'],
    cityIds: AGILI_CLOUD_CITY_IDS,
    requiredEnvVars: [
      'AGILI_API_BASE_URL',
      'AGILI_API_TOKEN (ou AGILI_API_USER + AGILI_API_PASSWORD)',
    ],
    optionalEnvVars: [],
  },
  {
    id: 'infosimples',
    nome: 'Infosimples API v2',
    descricao:
      'API autorizada de terceiros: 2ª via simplificada de IPTU (São Paulo/SP) e Certidões Negativas de Débitos (Curitiba, Salvador, Recife, Porto Alegre).',
    tipoIntegracao: 'API_TERCEIRO_AUTORIZADO',
    docsUrl: 'https://infosimples.com/consultas/',
    capabilities: ['IPTU_2VIA', 'CND_FISCAL'],
    cityIds: [...INFOSIMPLES_IPTU_CITY_IDS, ...INFOSIMPLES_CND_CITY_IDS],
    requiredEnvVars: ['INFOSIMPLES_TOKEN'],
    optionalEnvVars: ['INFOSIMPLES_BASE_URL'],
  },
];

export function getCoplanMissingEnv(): string[] {
  const missing: string[] = [];
  const hasToken = Boolean(cleanEnv('COPLAN_API_TOKEN'));
  const hasUserPass = Boolean(cleanEnv('COPLAN_API_USER') && cleanEnv('COPLAN_API_PASSWORD'));
  if (!hasToken && !hasUserPass) {
    missing.push('COPLAN_API_TOKEN (ou COPLAN_API_USER + COPLAN_API_PASSWORD)');
  }
  return missing;
}

export function getBethaMissingEnv(cityId?: string): string[] {
  const missing: string[] = [];
  if (!cleanEnv('BETHA_CLOUD_API_BASE_URL')) {
    missing.push('BETHA_CLOUD_API_BASE_URL');
  }
  const cityTokens = parseJsonMapEnv<{ accessToken?: string; userAccess?: string }>(
    'BETHA_CLOUD_CITY_TOKENS_JSON',
  );
  const perCity = cityId ? cityTokens[cityId] : undefined;

  const hasAccess = Boolean(
    perCity?.accessToken ||
      cleanEnv('BETHA_CLOUD_ACCESS_TOKEN') ||
      (cleanEnv('BETHA_CLOUD_CLIENT_ID') && cleanEnv('BETHA_CLOUD_CLIENT_SECRET')),
  );
  if (!hasAccess) {
    missing.push('BETHA_CLOUD_ACCESS_TOKEN (ou BETHA_CLOUD_CLIENT_ID + BETHA_CLOUD_CLIENT_SECRET)');
  }

  const hasUserAccess = Boolean(
    perCity?.userAccess || cleanEnv('BETHA_CLOUD_USER_ACCESS') || Object.keys(cityTokens).length > 0,
  );
  if (!hasUserAccess) {
    missing.push('BETHA_CLOUD_USER_ACCESS (ou BETHA_CLOUD_CITY_TOKENS_JSON)');
  }
  return missing;
}

export function getAgiliMissingEnv(): string[] {
  const missing: string[] = [];
  if (!cleanEnv('AGILI_API_BASE_URL')) {
    missing.push('AGILI_API_BASE_URL');
  }
  const hasToken = Boolean(cleanEnv('AGILI_API_TOKEN'));
  const hasUserPass = Boolean(cleanEnv('AGILI_API_USER') && cleanEnv('AGILI_API_PASSWORD'));
  if (!hasToken && !hasUserPass) {
    missing.push('AGILI_API_TOKEN (ou AGILI_API_USER + AGILI_API_PASSWORD)');
  }
  return missing;
}

export function getInfosimplesMissingEnv(): string[] {
  return cleanEnv('INFOSIMPLES_TOKEN') ? [] : ['INFOSIMPLES_TOKEN'];
}

export function getProvidersConfigStatus(): ProviderStatusView[] {
  return PROVIDER_CATALOG.map((meta) => {
    let faltandoEnvVars: string[] = [];
    if (meta.id === 'coplan') faltandoEnvVars = getCoplanMissingEnv();
    else if (meta.id === 'betha-cloud') faltandoEnvVars = getBethaMissingEnv();
    else if (meta.id === 'agili-cloud') faltandoEnvVars = getAgiliMissingEnv();
    else if (meta.id === 'infosimples') faltandoEnvVars = getInfosimplesMissingEnv();

    const configurado = faltandoEnvVars.length === 0;
    return {
      ...meta,
      configurado,
      faltandoEnvVars,
      observacaoStatus: configurado
        ? 'Credenciais configuradas no servidor. Pronto para consulta real.'
        : 'Aguardando configuração das credenciais oficiais nos Secrets do servidor.',
    };
  });
}

export function findProviderForCity(cityId: string): ProviderMetadata | null {
  return PROVIDER_CATALOG.find((p) => p.cityIds.includes(cityId)) ?? null;
}

export function getCityProviderCapability(
  cityId: string,
): { providerId: ProviderId; capability: ProviderCapability } | null {
  if (COPLAN_CITY_IDS.includes(cityId)) {
    return { providerId: 'coplan', capability: 'IPTU_GUIAS' };
  }
  if (BETHA_CLOUD_CITY_IDS.includes(cityId)) {
    return { providerId: 'betha-cloud', capability: 'IPTU_GUIAS' };
  }
  if (AGILI_CLOUD_CITY_IDS.includes(cityId)) {
    return { providerId: 'agili-cloud', capability: 'IPTU_GUIAS' };
  }
  if (INFOSIMPLES_IPTU_CITY_IDS.includes(cityId)) {
    return { providerId: 'infosimples', capability: 'IPTU_2VIA' };
  }
  if (INFOSIMPLES_CND_CITY_IDS.includes(cityId)) {
    return { providerId: 'infosimples', capability: 'CND_FISCAL' };
  }
  return null;
}
