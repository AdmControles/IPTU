export type ChallengeType =
  | 'NONE'
  | 'RECAPTCHA_V2'
  | 'RECAPTCHA_V3'
  | 'HCAPTCHA'
  | 'CLOUDFLARE_TURNSTILE'
  | 'CAPTCHA_IMAGEM_MUNICIPAL'
  | 'AUTH_REQUIRED'
  | 'WAF_BLOCK'
  | 'MAINTENANCE_OR_UNAVAILABLE';

export type RecommendedStrategy =
  | 'API_OFICIAL'
  | 'AUTOMATICA_AUTORIZADA'
  | 'SESSAO_AUTORIZADA'
  | 'INTERVENCAO_HUMANA'
  | 'PENDENTE_EXTERNO';

export interface ChallengeDetectionResult {
  challengeType: ChallengeType;
  label: string;
  requiresHumanIntervention: boolean;
  requiresAuthentication: boolean;
  isWafBlock: boolean;
  isMaintenance: boolean;
  domStatus: 'OK' | 'DOM_ALTERADO' | 'NAO_APLICAVEL';
  matchedSignals: string[];
  missingSelectors: string[];
  recommendedStrategy: RecommendedStrategy;
  message: string;
}

export interface PassiveProbeInput {
  httpStatus: number;
  headers: Record<string, string>;
  body: string;
  finalUrl: string;
  expectedSelectors?: string[];
  fallbackCaptchaType?: ChallengeType;
}

const MAINTENANCE_REGEX =
  /servi[cç]o\s+indispon[ií]vel|encerramento\s+de\s+exerc[ií]cio|temporariamente\s+indispon[ií]vel|em\s+manuten[cç][aã]o/i;

const WAF_REGEX =
  /request\s+rejected|access\s+denied|cf-chl-bypass|attention\s+required!\s*\|\s*cloudflare|web\s+application\s+firewall|m[oó]dulo\s+tributos\s+n[aã]o\s+est[aá]\s+ativo/i;

const AUTH_REGEX =
  /realize\s+o\s+login|senha\s+web|acesso\s+gov\.?br|entrar\s+com\s+gov\.?br|fa[cç]a\s+login|n[aã]o\s+autorizado|sess[aã]o\s+expirada|autentica[cç][aã]o\s+obrigat[oó]ria/i;

function decodeBasicEntities(input: string): string {
  return input
    .replace(/&iacute;/gi, 'i')
    .replace(/&ccedil;/gi, 'c')
    .replace(/&atilde;/gi, 'a')
    .replace(/&otilde;/gi, 'o')
    .replace(/&aacute;/gi, 'a')
    .replace(/&eacute;/gi, 'e')
    .replace(/&oacute;/gi, 'o')
    .replace(/&uacute;/gi, 'u')
    .replace(/&acirc;/gi, 'a')
    .replace(/&ecirc;/gi, 'e')
    .replace(/&ocirc;/gi, 'o')
    .replace(/&nbsp;/gi, ' ');
}

/**
 * Detector passivo de desafios de segurança, autenticação, WAF, manutenção e mudanças de DOM.
 * Não falsifica tokens, não oculta automação e não tenta contornar nenhum mecanismo de proteção.
 */
export function detectChallengeAndDom(input: PassiveProbeInput): ChallengeDetectionResult {
  const { httpStatus, headers, body, finalUrl, expectedSelectors = [] } = input;
  const normalizedBody = decodeBasicEntities(body);
  const lowerBody = normalizedBody.toLowerCase();
  const matchedSignals: string[] = [];

  const serverHeader = (headers['server'] || '').toLowerCase();
  const cfMitigated = (headers['cf-mitigated'] || '').toLowerCase();

  // 1. Manutenção oficial declarada pelo portal
  const maintMatch = normalizedBody.match(MAINTENANCE_REGEX);
  if (maintMatch) {
    matchedSignals.push(maintMatch[0]);
    const retorno = normalizedBody.match(/retorno\s+previsto\s+para\s+\d{2}\/\d{2}\/\d{4}/i)?.[0];
    if (retorno) matchedSignals.push(retorno);
    return {
      challengeType: 'MAINTENANCE_OR_UNAVAILABLE',
      label: 'Portal em manutenção / indisponível',
      requiresHumanIntervention: false,
      requiresAuthentication: false,
      isWafBlock: false,
      isMaintenance: true,
      domStatus: 'NAO_APLICAVEL',
      matchedSignals,
      missingSelectors: [],
      recommendedStrategy: 'PENDENTE_EXTERNO',
      message: retorno
        ? `Portal informou indisponibilidade temporária (${retorno}).`
        : 'Portal informou manutenção ou indisponibilidade temporária.',
    };
  }

  // 2. Cloudflare Turnstile
  if (
    /challenges\.cloudflare\.com\/turnstile|cf-turnstile/i.test(body)
  ) {
    matchedSignals.push('cf-turnstile');
    return {
      challengeType: 'CLOUDFLARE_TURNSTILE',
      label: 'Cloudflare Turnstile',
      requiresHumanIntervention: true,
      requiresAuthentication: false,
      isWafBlock: false,
      isMaintenance: false,
      domStatus: 'OK',
      matchedSignals,
      missingSelectors: [],
      recommendedStrategy: 'INTERVENCAO_HUMANA',
      message:
        'Desafio Cloudflare Turnstile detectado. Necessária verificação humana legítima no portal oficial ou API autorizada.',
    };
  }

  // 3. hCaptcha
  if (/hcaptcha\.com|class=["'][^"']*h-captcha/i.test(body)) {
    matchedSignals.push('h-captcha');
    return {
      challengeType: 'HCAPTCHA',
      label: 'hCaptcha',
      requiresHumanIntervention: true,
      requiresAuthentication: false,
      isWafBlock: false,
      isMaintenance: false,
      domStatus: 'OK',
      matchedSignals,
      missingSelectors: [],
      recommendedStrategy: 'INTERVENCAO_HUMANA',
      message:
        'Desafio hCaptcha detectado. Necessária validação humana no portal oficial ou integração oficial.',
    };
  }

  // 4. Google reCAPTCHA v3 / v2
  const hasRecaptchaV3 =
    /grecaptcha\.execute\s*\(|recaptcha\/api\.js\?render=(?!explicit)/i.test(body);
  const hasRecaptchaV2 =
    /g-recaptcha|recaptcha\/api\.js|_grecaptcha|recaptchaKey/i.test(body);

  if (hasRecaptchaV3) {
    matchedSignals.push('grecaptcha.execute (v3)');
    return {
      challengeType: 'RECAPTCHA_V3',
      label: 'Google reCAPTCHA v3',
      requiresHumanIntervention: true,
      requiresAuthentication: false,
      isWafBlock: false,
      isMaintenance: false,
      domStatus: 'OK',
      matchedSignals,
      missingSelectors: [],
      recommendedStrategy: 'INTERVENCAO_HUMANA',
      message:
        'Portal exige Google reCAPTCHA v3. Recomenda-se API oficial ou consulta assistida diretamente no navegador.',
    };
  }

  if (hasRecaptchaV2) {
    matchedSignals.push('g-recaptcha (v2)');
    return {
      challengeType: 'RECAPTCHA_V2',
      label: 'Google reCAPTCHA v2',
      requiresHumanIntervention: true,
      requiresAuthentication: false,
      isWafBlock: false,
      isMaintenance: false,
      domStatus: 'OK',
      matchedSignals,
      missingSelectors: [],
      recommendedStrategy: 'INTERVENCAO_HUMANA',
      message:
        'Portal exige Google reCAPTCHA v2. Solicite intervenção humana no portal oficial antes de continuar.',
    };
  }

  // 5. CAPTCHA visual próprio do município
  const municipalCaptchaPatterns = [
    /vvalor_imagem/i,
    /gerarcaptcha/i,
    /hdntokencaptcha/i,
    /codigo-imagem/i,
    /captcha\.php/i,
    /captcha\.aspx/i,
    /digite\s+o[s]?\s+(c[oó]digo|caracteres)/i,
    /imagem\s+de\s+seguran[cç]a/i,
  ];
  for (const pat of municipalCaptchaPatterns) {
    const match = normalizedBody.match(pat);
    if (match) matchedSignals.push(match[0]);
  }
  if (matchedSignals.length > 0) {
    return {
      challengeType: 'CAPTCHA_IMAGEM_MUNICIPAL',
      label: 'CAPTCHA visual do município',
      requiresHumanIntervention: true,
      requiresAuthentication: false,
      isWafBlock: false,
      isMaintenance: false,
      domStatus: 'OK',
      matchedSignals,
      missingSelectors: [],
      recommendedStrategy: 'INTERVENCAO_HUMANA',
      message:
        'CAPTCHA visual municipal detectado. Abra o portal oficial para preenchimento humano legítimo ou solicite API à prefeitura.',
    };
  }

  // 6. Bloqueio de WAF / HTTP 403
  const wafMatch = normalizedBody.match(WAF_REGEX);
  if (httpStatus === 403 || cfMitigated === 'challenge' || Boolean(wafMatch)) {
    if (httpStatus === 403) matchedSignals.push('HTTP 403');
    if (cfMitigated === 'challenge') matchedSignals.push('cf-mitigated: challenge');
    if (serverHeader.includes('cloudflare')) matchedSignals.push('server: cloudflare');
    if (wafMatch) matchedSignals.push(wafMatch[0]);
    return {
      challengeType: 'WAF_BLOCK',
      label: 'Bloqueio WAF / HTTP 403',
      requiresHumanIntervention: true,
      requiresAuthentication: false,
      isWafBlock: true,
      isMaintenance: false,
      domStatus: 'NAO_APLICAVEL',
      matchedSignals,
      missingSelectors: [],
      recommendedStrategy: 'PENDENTE_EXTERNO',
      message:
        'Requisição recusada pelo firewall/WAF do portal (HTTP 403). Necessário acesso autorizado ou liberação oficial.',
    };
  }

  // 7. Autenticação obrigatória (Gov.br, Senha Web, HTTP 401 ou redirecionamento para login)
  const redirectedToLogin = /\/login|autentic/i.test(finalUrl);
  const authMatch = normalizedBody.match(AUTH_REGEX);
  if (httpStatus === 401 || redirectedToLogin || Boolean(authMatch)) {
    if (httpStatus === 401) matchedSignals.push('HTTP 401');
    if (redirectedToLogin) matchedSignals.push(`redirect: ${finalUrl}`);
    if (authMatch) matchedSignals.push(authMatch[0]);
    return {
      challengeType: 'AUTH_REQUIRED',
      label: 'Autenticação obrigatória',
      requiresHumanIntervention: true,
      requiresAuthentication: true,
      isWafBlock: false,
      isMaintenance: false,
      domStatus: 'OK',
      matchedSignals,
      missingSelectors: [],
      recommendedStrategy: 'SESSAO_AUTORIZADA',
      message:
        'O portal exige login/autenticação (Gov.br, Senha Web ou credencial municipal) antes de exibir guias.',
    };
  }

  // 8. SPA dinâmica (Angular/React/Vue shell) com desafio conhecido na API
  const isSpaShell =
    /enable javascript|__next_data__|<app-root|ng-version|id=["']root["']/i.test(body);
  if (
    isSpaShell &&
    input.fallbackCaptchaType &&
    input.fallbackCaptchaType !== 'NONE' &&
    input.fallbackCaptchaType !== 'MAINTENANCE_OR_UNAVAILABLE'
  ) {
    return {
      challengeType: input.fallbackCaptchaType,
      label: 'SPA protegida (carrega desafio via navegador)',
      requiresHumanIntervention: true,
      requiresAuthentication: input.fallbackCaptchaType === 'AUTH_REQUIRED',
      isWafBlock: false,
      isMaintenance: false,
      domStatus: 'OK',
      matchedSignals: ['SPA shell (JavaScript necessário)'],
      missingSelectors: [],
      recommendedStrategy:
        input.fallbackCaptchaType === 'AUTH_REQUIRED' ? 'SESSAO_AUTORIZADA' : 'INTERVENCAO_HUMANA',
      message:
        'Aplicação web dinâmica (SPA) exige navegador para carregar o desafio/autenticação conhecido deste município. Recomenda-se consulta assistida ou API oficial.',
    };
  }

  // 9. Mudança de DOM / seletores esperados ausentes
  const missingSelectors = expectedSelectors.filter(
    (sel) => !lowerBody.includes(sel.toLowerCase()),
  );
  if (expectedSelectors.length > 0 && missingSelectors.length === expectedSelectors.length) {
    return {
      challengeType: 'NONE',
      label: 'Estrutura do DOM alterada',
      requiresHumanIntervention: false,
      requiresAuthentication: false,
      isWafBlock: false,
      isMaintenance: false,
      domStatus: 'DOM_ALTERADO',
      matchedSignals: [],
      missingSelectors,
      recommendedStrategy: 'PENDENTE_EXTERNO',
      message:
        'O portal respondeu HTTP 200, mas os marcadores/campos esperados não foram encontrados (possível mudança de layout ou carregamento dinâmico).',
    };
  }

  return {
    challengeType: 'NONE',
    label: 'Portal acessível sem desafio detectado no HTML inicial',
    requiresHumanIntervention: false,
    requiresAuthentication: false,
    isWafBlock: false,
    isMaintenance: false,
    domStatus: 'OK',
    matchedSignals: [],
    missingSelectors,
    recommendedStrategy: 'API_OFICIAL',
    message:
      'Página inicial acessível sem CAPTCHA visível no HTML estático. Validar se há API oficial ou formulário público antes de automatizar.',
  };
}
