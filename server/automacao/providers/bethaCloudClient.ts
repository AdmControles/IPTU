import type { ConsultaMunicipioResponse, GuiaMunicipioItem } from '../../../src/types/tributos.ts';
import { automacaoLogger } from '../logger.ts';
import {
  ProviderConfigError,
  assertSafeExternalHttpsUrl,
  cleanEnv,
  getBethaMissingEnv,
  parseJsonMapEnv,
} from './config.ts';
import {
  asArray,
  asRecord,
  formatIsoToBR,
  isDocumentIdent,
  onlyDigits,
  parseMoney,
  performJsonRequest,
  pickNumber,
  pickString,
  roundMoney,
} from './helpers.ts';

const DEFAULT_BETHA_OAUTH_URL = 'https://plataforma-oauth.betha.cloud/auth/oauth2/token';
const BETHA_DOCS_URL = 'https://plataforma-oauth.betha.cloud';

interface BethaCityTokenEntry {
  accessToken?: string;
  userAccess?: string;
  apiBaseUrl?: string;
}

let cachedOAuthToken: { value: string; expiresAt: number } | null = null;

async function resolveBethaCredentials(cityId: string): Promise<{
  apiBaseUrl: URL;
  accessToken: string;
  userAccess: string;
}> {
  const cityTokens = parseJsonMapEnv<BethaCityTokenEntry>('BETHA_CLOUD_CITY_TOKENS_JSON');
  const cityEntry = cityTokens[cityId];

  const rawBaseUrl = cityEntry?.apiBaseUrl || cleanEnv('BETHA_CLOUD_API_BASE_URL');
  if (!rawBaseUrl) {
    throw new ProviderConfigError(
      'betha-cloud',
      'Defina BETHA_CLOUD_API_BASE_URL nos Secrets do servidor para consultar a API Betha Cloud.',
      getBethaMissingEnv(cityId),
      BETHA_DOCS_URL,
    );
  }
  const apiBaseUrl = assertSafeExternalHttpsUrl(rawBaseUrl, 'BETHA_CLOUD_API_BASE_URL');
  apiBaseUrl.pathname = apiBaseUrl.pathname.replace(/\/+$/, '');

  const userAccess = cityEntry?.userAccess || cleanEnv('BETHA_CLOUD_USER_ACCESS');
  if (!userAccess) {
    throw new ProviderConfigError(
      'betha-cloud',
      `Defina BETHA_CLOUD_USER_ACCESS (ou entrada "${cityId}" em BETHA_CLOUD_CITY_TOKENS_JSON) nos Secrets do servidor.`,
      getBethaMissingEnv(cityId),
      BETHA_DOCS_URL,
    );
  }

  let accessToken = cityEntry?.accessToken || cleanEnv('BETHA_CLOUD_ACCESS_TOKEN');
  if (!accessToken) {
    if (cachedOAuthToken && Date.now() < cachedOAuthToken.expiresAt - 60_000) {
      accessToken = cachedOAuthToken.value;
    } else {
      const clientId = cleanEnv('BETHA_CLOUD_CLIENT_ID');
      const clientSecret = cleanEnv('BETHA_CLOUD_CLIENT_SECRET');
      if (!clientId || !clientSecret) {
        throw new ProviderConfigError(
          'betha-cloud',
          'Defina BETHA_CLOUD_ACCESS_TOKEN ou o par BETHA_CLOUD_CLIENT_ID + BETHA_CLOUD_CLIENT_SECRET nos Secrets.',
          getBethaMissingEnv(cityId),
          BETHA_DOCS_URL,
        );
      }

      const oauthUrl = assertSafeExternalHttpsUrl(
        cleanEnv('BETHA_CLOUD_OAUTH_URL') || DEFAULT_BETHA_OAUTH_URL,
        'BETHA_CLOUD_OAUTH_URL',
      );
      const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64');
      const body = new URLSearchParams({
        grant_type: 'client_credentials',
        scope: 'tributos.suite.betha',
      }).toString();

      const oauthResp = await performJsonRequest<Record<string, unknown>>({
        providerId: 'betha-cloud',
        cityId,
        url: oauthUrl,
        method: 'POST',
        headers: {
          Authorization: `Basic ${basic}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body,
      });

      const issued = pickString(oauthResp, ['access_token', 'token']);
      if (!issued) {
        throw new Error('O servidor OAuth 2.0 da Betha Cloud não retornou access_token.');
      }
      const expiresIn = pickNumber(oauthResp, ['expires_in']) ?? 1800;
      cachedOAuthToken = {
        value: issued,
        expiresAt: Date.now() + Math.max(120, expiresIn) * 1000,
      };
      accessToken = issued;
    }
  }

  return { apiBaseUrl, accessToken, userAccess };
}

export interface BethaConsultaInput {
  cityId: string;
  cityNomeUf: string;
  identificador: string;
}

/**
 * Cliente real para a API REST Betha Cloud Tributos (/dados/v1 e /parceiros/v1).
 * Requer OAuth 2.0 Bearer token e cabeçalho user-access da entidade municipal.
 */
export async function consultarBethaCloudIptu(
  input: BethaConsultaInput,
): Promise<ConsultaMunicipioResponse> {
  const missing = getBethaMissingEnv(input.cityId);
  if (missing.length > 0) {
    throw new ProviderConfigError(
      'betha-cloud',
      `Integração oficial Betha Cloud aguardando credenciais (${missing.join(', ')}).`,
      missing,
      BETHA_DOCS_URL,
    );
  }

  const { apiBaseUrl, accessToken, userAccess } = await resolveBethaCredentials(input.cityId);
  const isDoc = isDocumentIdent(input.identificador);
  const digits = onlyDigits(input.identificador);

  const filterExpr = isDoc
    ? `cpfCnpj = "${digits}"`
    : `codigo = "${input.identificador.replace(/"/g, '')}"`;

  const url = new URL(`${apiBaseUrl.pathname}/dados/v1/dividas`, apiBaseUrl.origin);
  url.searchParams.set('filter', filterExpr);
  url.searchParams.set('limit', '50');

  automacaoLogger.info('provider:betha-cloud', 'Consultando débitos/dívidas via Betha Cloud.', {
    cityId: input.cityId,
  });

  const raw = await performJsonRequest<unknown>({
    providerId: 'betha-cloud',
    cityId: input.cityId,
    url,
    method: 'GET',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'user-access': userAccess,
      userAccess,
    },
  });

  const items = asArray(raw);
  const guias: GuiaMunicipioItem[] = [];
  let valorDevidoTotal = 0;
  let contribuinte: string | null = null;

  for (const item of items) {
    const rec = asRecord(item);
    if (!rec) continue;
    const contribRec = asRecord(rec.contribuinte);
    const nome =
      pickString(rec, ['nomeContribuinte']) ||
      (contribRec ? pickString(contribRec, ['nome', 'razaoSocial']) : null);
    if (nome && !contribuinte) contribuinte = nome;

    const valor = parseMoney(
      pickNumber(rec, ['valorTotal', 'valorAtualizado', 'valorSaldo', 'valorLancado', 'valor']),
    );
    const vencimentoRaw = pickString(rec, ['dataVencimento', 'vencimento']);
    const idDebito = pickNumber(rec, ['id', 'idDebito']) ?? undefined;
    const situacao = pickString(rec, ['situacao', 'status']) ?? 'Em aberto';
    const parcela = pickString(rec, ['parcela', 'numeroParcela']) ?? 'Única';
    const tributo = pickString(rec, ['credito', 'descricaoCredito', 'tributo']) ?? 'IPTU';

    valorDevidoTotal = roundMoney(valorDevidoTotal + valor);
    guias.push({
      idDebito: idDebito ? Math.trunc(idDebito) : undefined,
      podeEmitirBoleto: Boolean(idDebito),
      tributo,
      parcela,
      vencimento: formatIsoToBR(vencimentoRaw),
      vencimentoIso:
        vencimentoRaw && /^\d{4}-\d{2}-\d{2}/.test(vencimentoRaw)
          ? vencimentoRaw.slice(0, 10)
          : undefined,
      valor,
      situacao,
      categoria: /iptu/i.test(tributo) ? 'IPTU' : 'Taxas',
      cadastro: input.identificador,
      contribuinte: nome ?? undefined,
      portalUrl: apiBaseUrl.origin,
    });
  }

  return {
    cityId: input.cityId,
    cityNomeUf: input.cityNomeUf,
    portalUrl: apiBaseUrl.origin,
    sistema: 'Betha Cloud Tributos REST API (OAuth 2.0)',
    identificadorConsultado: input.identificador,
    tipoIdentificador: isDoc ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: true,
    contribuinte,
    cadastroRetornado: input.identificador,
    endereco: null,
    valorDevidoTotal,
    valorAPagar: valorDevidoTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `${guias.length} registro(s) retornado(s) via API oficial Betha Cloud.`
        : 'Consulta Betha Cloud concluída sem débitos em aberto para o identificador informado.',
    consultadoEm: new Date().toISOString(),
  };
}
