import type { ConsultaMunicipioResponse, GuiaMunicipioItem } from '../../../src/types/tributos.ts';
import { automacaoLogger } from '../logger.ts';
import {
  ProviderConfigError,
  assertSafeExternalHttpsUrl,
  cleanEnv,
  getCoplanMissingEnv,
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

const DEFAULT_COPLAN_BASE_URL = 'https://wf.coplan.inf.br/apptributario/rest';
const COPLAN_DOCS_URL = 'https://wf.coplan.inf.br/apptributario/rest';

const DEFAULT_CITY_SLUGS: Record<string, string> = {
  'campo-verde-mt': 'campoverde',
  'campo-novo-do-parecis-mt': 'camponovodoparecis',
  'nova-mutum-mt': 'novamutum',
};

let cachedToken: { value: string; expiresAt: number } | null = null;

function resolveCoplanBaseUrl(): URL {
  const raw = cleanEnv('COPLAN_API_BASE_URL') || DEFAULT_COPLAN_BASE_URL;
  const parsed = assertSafeExternalHttpsUrl(raw, 'COPLAN_API_BASE_URL');
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  return parsed;
}

async function getCoplanAccessToken(cityId: string, baseUrl: URL): Promise<string> {
  const staticToken = cleanEnv('COPLAN_API_TOKEN');
  if (staticToken) return staticToken;

  if (cachedToken && Date.now() < cachedToken.expiresAt - 60_000) {
    return cachedToken.value;
  }

  const user = cleanEnv('COPLAN_API_USER');
  const password = cleanEnv('COPLAN_API_PASSWORD');
  if (!user || !password) {
    throw new ProviderConfigError(
      'coplan',
      'Credenciais da API Coplan não configuradas. Defina COPLAN_API_TOKEN ou COPLAN_API_USER e COPLAN_API_PASSWORD nos Secrets do servidor.',
      getCoplanMissingEnv(),
      COPLAN_DOCS_URL,
    );
  }

  const tokenUrl = new URL(`${baseUrl.pathname}/token`, baseUrl.origin);
  const tokenResp = await performJsonRequest<Record<string, unknown>>({
    providerId: 'coplan',
    cityId,
    url: tokenUrl,
    method: 'POST',
    body: { usuario: user, senha: password },
  });

  const token = pickString(tokenResp, ['access_token', 'token', 'accessToken', 'Token']);
  if (!token) {
    throw new Error('A API Coplan /token não retornou um token de acesso válido.');
  }

  const expiresInSec = pickNumber(tokenResp, ['expires_in', 'expiresIn']) ?? 1800;
  cachedToken = {
    value: token,
    expiresAt: Date.now() + Math.max(120, expiresInSec) * 1000,
  };
  return token;
}

export interface CoplanConsultaInput {
  cityId: string;
  cityNomeUf: string;
  identificador: string;
  ano?: number;
}

/**
 * Cliente real para a API Tributário REST (OAS 2.0) da Coplan.
 * Endpoints oficiais: POST /token, /api_dado_cadastral, /api_iptu_lancamento, /api_iptu_dam.
 */
export async function consultarCoplanIptu(
  input: CoplanConsultaInput,
): Promise<ConsultaMunicipioResponse> {
  const missing = getCoplanMissingEnv();
  if (missing.length > 0) {
    throw new ProviderConfigError(
      'coplan',
      `Integração oficial Coplan aguardando configuração de credenciais (${missing.join(', ')}).`,
      missing,
      COPLAN_DOCS_URL,
    );
  }

  const baseUrl = resolveCoplanBaseUrl();
  const token = await getCoplanAccessToken(input.cityId, baseUrl);
  const cityCodes = parseJsonMapEnv<string>('COPLAN_CITY_CODES_JSON');
  const municipioSlug = cityCodes[input.cityId] || DEFAULT_CITY_SLUGS[input.cityId] || input.cityId;
  const authHeaders = {
    Authorization: `Bearer ${token}`,
  };

  const payloadBase: Record<string, unknown> = {
    municipio: municipioSlug,
    inscricao: input.identificador.trim(),
    ...(isDocumentIdent(input.identificador) ? { cpf_cnpj: onlyDigits(input.identificador) } : {}),
    ...(input.ano ? { exercicio: input.ano } : {}),
  };

  const lancamentoUrl = new URL(`${baseUrl.pathname}/api_iptu_lancamento`, baseUrl.origin);
  automacaoLogger.info('provider:coplan', 'Consultando lançamentos IPTU na API oficial Coplan.', {
    cityId: input.cityId,
    meta: { municipio: municipioSlug },
  });

  const rawLancamentos = await performJsonRequest<unknown>({
    providerId: 'coplan',
    cityId: input.cityId,
    url: lancamentoUrl,
    method: 'POST',
    headers: authHeaders,
    body: payloadBase,
  });

  const items = asArray(rawLancamentos);
  const root = asRecord(rawLancamentos);
  const contribuinte = root
    ? pickString(root, ['contribuinte', 'nome_contribuinte', 'razao_social', 'nome'])
    : null;
  const endereco = root ? pickString(root, ['endereco', 'logradouro']) : null;

  const guias: GuiaMunicipioItem[] = [];
  let valorDevidoTotal = 0;

  for (const item of items) {
    const rec = asRecord(item);
    if (!rec) continue;
    const valor = parseMoney(
      pickNumber(rec, ['valor_total', 'valor_a_pagar', 'valor_devido', 'valor', 'Valor']),
    );
    const vencimentoRaw = pickString(rec, ['data_vencimento', 'vencimento', 'dt_vencimento']);
    const situacao = pickString(rec, ['situacao', 'status']) ?? 'Em aberto';
    const parcela = pickString(rec, ['parcela', 'num_parcela', 'numero_parcela']) ?? 'Única';
    const tributo = pickString(rec, ['tributo', 'descricao_tributo', 'receita']) ?? 'IPTU';
    const idDebito = pickNumber(rec, ['id_debito', 'id_lancamento', 'id']) ?? undefined;

    valorDevidoTotal = roundMoney(valorDevidoTotal + valor);
    guias.push({
      idDebito: idDebito ? Math.trunc(idDebito) : undefined,
      podeEmitirBoleto: Boolean(idDebito),
      tributo,
      parcela,
      vencimento: formatIsoToBR(vencimentoRaw),
      vencimentoIso: vencimentoRaw && /^\d{4}-\d{2}-\d{2}/.test(vencimentoRaw)
        ? vencimentoRaw.slice(0, 10)
        : undefined,
      valor,
      situacao,
      categoria: /iptu/i.test(tributo) ? 'IPTU' : 'Taxas',
      cadastro: pickString(rec, ['inscricao', 'cadastro']) ?? input.identificador,
      contribuinte: pickString(rec, ['contribuinte', 'nome_contribuinte']) ?? contribuinte ?? undefined,
      portalUrl: `https://www.gp.srv.br/tributario/${municipioSlug}/portal_serv_servico?7,61`,
    });
  }

  return {
    cityId: input.cityId,
    cityNomeUf: input.cityNomeUf,
    portalUrl: `https://www.gp.srv.br/tributario/${municipioSlug}/portal_serv_servico?7,61`,
    sistema: 'Coplan Tributário REST API',
    identificadorConsultado: input.identificador,
    tipoIdentificador: isDocumentIdent(input.identificador) ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: true,
    contribuinte,
    cadastroRetornado: input.identificador,
    endereco,
    valorDevidoTotal,
    valorAPagar: valorDevidoTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `${guias.length} lançamento(s) obtido(s) via API oficial Coplan.`
        : 'Consulta oficial Coplan concluída sem guias em aberto para o identificador informado.',
    consultadoEm: new Date().toISOString(),
  };
}
