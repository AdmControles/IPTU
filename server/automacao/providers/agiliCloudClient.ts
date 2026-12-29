import type { ConsultaMunicipioResponse, GuiaMunicipioItem } from '../../../src/types/tributos.ts';
import { automacaoLogger } from '../logger.ts';
import {
  ProviderConfigError,
  assertSafeExternalHttpsUrl,
  cleanEnv,
  getAgiliMissingEnv,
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

const AGILI_DOCS_URL = 'https://agili.varzeagrande.mt.gov.br';

let cachedAgiliToken: { value: string; expiresAt: number } | null = null;

async function getAgiliToken(cityId: string, baseUrl: URL): Promise<string> {
  const staticToken = cleanEnv('AGILI_API_TOKEN');
  if (staticToken) return staticToken;

  if (cachedAgiliToken && Date.now() < cachedAgiliToken.expiresAt - 60_000) {
    return cachedAgiliToken.value;
  }

  const user = cleanEnv('AGILI_API_USER');
  const password = cleanEnv('AGILI_API_PASSWORD');
  if (!user || !password) {
    throw new ProviderConfigError(
      'agili-cloud',
      'Defina AGILI_API_TOKEN ou o par AGILI_API_USER + AGILI_API_PASSWORD nos Secrets do servidor.',
      getAgiliMissingEnv(),
      AGILI_DOCS_URL,
    );
  }

  const loginUrl = new URL(`${baseUrl.pathname}/public/v1/Autenticacao/login`, baseUrl.origin);
  const resp = await performJsonRequest<Record<string, unknown>>({
    providerId: 'agili-cloud',
    cityId,
    url: loginUrl,
    method: 'POST',
    body: { usuario: user, senha: password },
  });

  const token = pickString(resp, ['token', 'access_token', 'accessToken']);
  if (!token) {
    throw new Error('A API ÁgiliCloud /public/v1/Autenticacao/login não retornou token.');
  }
  const expiresIn = pickNumber(resp, ['expires_in', 'expiresIn']) ?? 1800;
  cachedAgiliToken = {
    value: token,
    expiresAt: Date.now() + Math.max(120, expiresIn) * 1000,
  };
  return token;
}

export interface AgiliConsultaInput {
  cityId: string;
  cityNomeUf: string;
  identificador: string;
}

/**
 * Cliente real para API REST OpenAPI 3 ÁgiliCloud / ÁGILIBlue.
 * Autenticação: POST /public/v1/Autenticacao/login.
 */
export async function consultarAgiliCloudIptu(
  input: AgiliConsultaInput,
): Promise<ConsultaMunicipioResponse> {
  const missing = getAgiliMissingEnv();
  if (missing.length > 0) {
    throw new ProviderConfigError(
      'agili-cloud',
      `Integração oficial ÁgiliCloud aguardando credenciais (${missing.join(', ')}).`,
      missing,
      AGILI_DOCS_URL,
    );
  }

  const baseUrl = assertSafeExternalHttpsUrl(cleanEnv('AGILI_API_BASE_URL'), 'AGILI_API_BASE_URL');
  baseUrl.pathname = baseUrl.pathname.replace(/\/+$/, '');
  const token = await getAgiliToken(input.cityId, baseUrl);
  const isDoc = isDocumentIdent(input.identificador);

  const debitosUrl = new URL(`${baseUrl.pathname}/public/v1/tributos/debitos`, baseUrl.origin);
  if (isDoc) {
    debitosUrl.searchParams.set('cpfCnpj', onlyDigits(input.identificador));
  } else {
    debitosUrl.searchParams.set('inscricao', input.identificador.trim());
  }

  automacaoLogger.info('provider:agili-cloud', 'Consultando débitos via ÁgiliCloud OpenAPI.', {
    cityId: input.cityId,
  });

  const raw = await performJsonRequest<unknown>({
    providerId: 'agili-cloud',
    cityId: input.cityId,
    url: debitosUrl,
    method: 'GET',
    headers: { Authorization: `Bearer ${token}` },
  });

  const items = asArray(raw);
  const guias: GuiaMunicipioItem[] = [];
  let valorDevidoTotal = 0;

  for (const item of items) {
    const rec = asRecord(item);
    if (!rec) continue;
    const valor = parseMoney(pickNumber(rec, ['valorTotal', 'valorAtualizado', 'valor']));
    const vencimentoRaw = pickString(rec, ['dataVencimento', 'vencimento']);
    const idDebito = pickNumber(rec, ['id', 'idDebito']) ?? undefined;
    const tributo = pickString(rec, ['tributo', 'descricaoTributo']) ?? 'IPTU';

    valorDevidoTotal = roundMoney(valorDevidoTotal + valor);
    guias.push({
      idDebito: idDebito ? Math.trunc(idDebito) : undefined,
      podeEmitirBoleto: Boolean(idDebito),
      tributo,
      parcela: pickString(rec, ['parcela', 'numeroParcela']) ?? 'Única',
      vencimento: formatIsoToBR(vencimentoRaw),
      vencimentoIso:
        vencimentoRaw && /^\d{4}-\d{2}-\d{2}/.test(vencimentoRaw)
          ? vencimentoRaw.slice(0, 10)
          : undefined,
      valor,
      situacao: pickString(rec, ['situacao', 'status']) ?? 'Em aberto',
      categoria: /iptu/i.test(tributo) ? 'IPTU' : 'Taxas',
      cadastro: input.identificador,
      portalUrl: baseUrl.origin,
    });
  }

  return {
    cityId: input.cityId,
    cityNomeUf: input.cityNomeUf,
    portalUrl: baseUrl.origin,
    sistema: 'ÁgiliCloud / ÁGILIBlue OpenAPI REST',
    identificadorConsultado: input.identificador,
    tipoIdentificador: isDoc ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: true,
    contribuinte: null,
    cadastroRetornado: input.identificador,
    endereco: null,
    valorDevidoTotal,
    valorAPagar: valorDevidoTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `${guias.length} débito(s) retornado(s) via ÁgiliCloud OpenAPI.`
        : 'Consulta ÁgiliCloud concluída sem débitos retornados.',
    consultadoEm: new Date().toISOString(),
  };
}
