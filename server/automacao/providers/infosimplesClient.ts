import type { ConsultaMunicipioResponse, GuiaMunicipioItem } from '../../../src/types/tributos.ts';
import { automacaoLogger } from '../logger.ts';
import {
  ProviderConfigError,
  ProviderUpstreamError,
  assertSafeExternalHttpsUrl,
  cleanEnv,
  getInfosimplesMissingEnv,
} from './config.ts';
import {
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

const DEFAULT_INFOSIMPLES_BASE_URL = 'https://api.infosimples.com/api/v2/consultas';
const INFOSIMPLES_DOCS_URL = 'https://infosimples.com/consultas/';

interface InfosimplesEnvelope {
  code?: number;
  code_message?: string;
  data?: unknown[];
  errors?: string[];
  site_receipts?: string[];
}

export interface InfosimplesConsultaInput {
  cityId: string;
  cityNomeUf: string;
  identificador: string;
  ano?: number;
  parcela?: number;
  numeroNotificacao?: string;
}

const CND_ENDPOINTS_BY_CITY: Record<
  string,
  { path: string; uf: string; municipio: string; portalUrl: string }
> = {
  'curitiba-pr': {
    path: 'prefeitura/pr/curitiba/cnd',
    uf: 'PR',
    municipio: 'Curitiba',
    portalUrl: 'https://cnd-cidadao.curitiba.pr.gov.br',
  },
  'salvador-ba': {
    path: 'prefeitura/ba/salvador/cnd',
    uf: 'BA',
    municipio: 'Salvador',
    portalUrl: 'https://sefaz.salvador.ba.gov.br',
  },
  'recife-pe': {
    path: 'prefeitura/pe/recife/cnd',
    uf: 'PE',
    municipio: 'Recife',
    portalUrl: 'https://recifeemdia.recife.pe.gov.br',
  },
  'porto-alegre-rs': {
    path: 'prefeitura/rs/porto-alegre/cnd',
    uf: 'RS',
    municipio: 'Porto Alegre',
    portalUrl: 'https://siat.procempa.com.br',
  },
};

function resolveInfosimplesBaseUrl(): URL {
  const raw = cleanEnv('INFOSIMPLES_BASE_URL') || DEFAULT_INFOSIMPLES_BASE_URL;
  const parsed = assertSafeExternalHttpsUrl(raw, 'INFOSIMPLES_BASE_URL');
  parsed.pathname = parsed.pathname.replace(/\/+$/, '');
  return parsed;
}

function getInfosimplesToken(): string {
  const token = cleanEnv('INFOSIMPLES_TOKEN');
  if (!token) {
    throw new ProviderConfigError(
      'infosimples',
      'Defina INFOSIMPLES_TOKEN nos Secrets do servidor para consultar a API Infosimples v2.',
      getInfosimplesMissingEnv(),
      INFOSIMPLES_DOCS_URL,
    );
  }
  return token;
}

function ensureSuccessCode(resp: InfosimplesEnvelope): void {
  const code = typeof resp.code === 'number' ? resp.code : 0;
  if (code !== 200) {
    const details =
      resp.code_message ||
      (Array.isArray(resp.errors) && resp.errors.length > 0 ? resp.errors.join(' | ') : '');
    throw new ProviderUpstreamError(
      'infosimples',
      `Infosimples retornou código ${code}${details ? `: ${details}` : ''}`,
      code === 600 || code === 601 || code === 602 ? 401 : 502,
    );
  }
}

/**
 * Consulta real via API v2 da Infosimples:
 * - São Paulo/SP: 2ª via simplificada de IPTU (sql, ano, parcela, numero_notificacao)
 * - Curitiba, Salvador, Recife, Porto Alegre: CND municipal (situação fiscal — não substitui boleto IPTU)
 */
export async function consultarInfosimples(
  input: InfosimplesConsultaInput,
): Promise<ConsultaMunicipioResponse> {
  const token = getInfosimplesToken();
  const baseUrl = resolveInfosimplesBaseUrl();

  if (input.cityId === 'sao-paulo-sp') {
    const endpointUrl = new URL(`${baseUrl.pathname}/prefeitura/sp/sao-paulo/iptu-2via`, baseUrl.origin);
    const params = new URLSearchParams({
      token,
      sql: input.identificador.trim(),
      ano: String(input.ano ?? new Date().getFullYear()),
      parcela: String(input.parcela ?? 0),
    });
    if (input.numeroNotificacao) {
      params.set('numero_notificacao', input.numeroNotificacao.trim());
    }

    automacaoLogger.info(
      'provider:infosimples',
      'Consultando 2ª via simplificada de IPTU SP na API Infosimples.',
      { cityId: input.cityId },
    );

    const resp = await performJsonRequest<InfosimplesEnvelope>({
      providerId: 'infosimples',
      cityId: input.cityId,
      url: endpointUrl,
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      timeoutMs: 30000,
    });
    ensureSuccessCode(resp);

    const row = Array.isArray(resp.data) ? asRecord(resp.data[0]) : null;
    const valor = row ? parseMoney(pickNumber(row, ['valor_a_pagar', 'valor'])) : 0;
    const vencimentoRaw = row ? pickString(row, ['data_validade', 'vencimento', 'data_vencimento']) : null;
    const contribuinte = row ? pickString(row, ['contribuinte', 'nome_contribuinte']) : null;
    const exercicio = row ? pickNumber(row, ['exercicio', 'ano']) ?? input.ano : input.ano;
    const parcelaStr = row ? pickString(row, ['parcela']) ?? String(input.parcela ?? 0) : '0';
    const linha = row ? pickString(row, ['codigo_barras', 'linha_digitavel']) : null;
    const receiptUrl = Array.isArray(resp.site_receipts) ? resp.site_receipts[0] : undefined;

    const guias: GuiaMunicipioItem[] = row
      ? [
          {
            podeEmitirBoleto: Boolean(receiptUrl || linha),
            tributo: 'IPTU',
            parcela: parcelaStr === '0' ? 'Cota única' : `Parcela ${parcelaStr}`,
            vencimento: formatIsoToBR(vencimentoRaw),
            vencimentoIso:
              vencimentoRaw && /^\d{4}-\d{2}-\d{2}/.test(vencimentoRaw)
                ? vencimentoRaw.slice(0, 10)
                : undefined,
            valor: roundMoney(valor),
            situacao: 'Em aberto',
            categoria: 'IPTU',
            cadastro: pickString(row, ['sql']) ?? input.identificador,
            contribuinte: contribuinte ?? undefined,
            exercicio: exercicio ? Math.trunc(exercicio) : undefined,
            portalUrl: receiptUrl ?? 'https://damspiptu.prefeitura.sp.gov.br/',
          },
        ]
      : [];

    return {
      cityId: input.cityId,
      cityNomeUf: input.cityNomeUf,
      portalUrl: receiptUrl ?? 'https://damspiptu.prefeitura.sp.gov.br/',
      sistema: 'Infosimples API v2 (SP IPTU 2ª Via)',
      identificadorConsultado: input.identificador,
      tipoIdentificador: 'CADASTRO_IMOVEL',
      status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
      chegouNaAbaGuias: guias.length > 0,
      contribuinte,
      cadastroRetornado: input.identificador,
      endereco: null,
      valorDevidoTotal: roundMoney(valor),
      valorAPagar: roundMoney(valor),
      qtdGuias: guias.length,
      guias,
      mensagemPortal:
        guias.length > 0
          ? '2ª via simplificada de IPTU São Paulo obtida via API Infosimples v2.'
          : 'Infosimples respondeu sem 2ª via disponível para os parâmetros informados.',
      consultadoEm: new Date().toISOString(),
    };
  }

  const cndCfg = CND_ENDPOINTS_BY_CITY[input.cityId];
  if (!cndCfg) {
    throw new ProviderUpstreamError(
      'infosimples',
      `Município "${input.cityId}" não possui endpoint Infosimples mapeado.`,
      404,
    );
  }

  const endpointUrl = new URL(`${baseUrl.pathname}/${cndCfg.path}`, baseUrl.origin);
  const digits = onlyDigits(input.identificador);
  const params = new URLSearchParams({ token });
  if (digits.length === 14) {
    params.set('cnpj', digits);
  } else if (digits.length === 11) {
    params.set('cpf', digits);
  } else {
    params.set('inscricao', input.identificador.trim());
  }

  automacaoLogger.info(
    'provider:infosimples',
    `Consultando CND municipal (${cndCfg.municipio}/${cndCfg.uf}) na API Infosimples.`,
    { cityId: input.cityId },
  );

  const resp = await performJsonRequest<InfosimplesEnvelope>({
    providerId: 'infosimples',
    cityId: input.cityId,
    url: endpointUrl,
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
    timeoutMs: 30000,
  });
  ensureSuccessCode(resp);

  const row = Array.isArray(resp.data) ? asRecord(resp.data[0]) : null;
  const emitiu = Boolean(row?.conseguiu_emitir_certidao_negativa);
  const validade = row ? pickString(row, ['data_validade', 'validade']) : null;
  const mensagem =
    (row ? pickString(row, ['mensagem', 'situacao']) : null) ||
    (emitiu
      ? `Certidão Negativa de Débitos emitida (validade: ${formatIsoToBR(validade)}).`
      : 'Não foi possível emitir CND negativa (verifique pendências fiscais no portal municipal).');
  const receiptUrl = Array.isArray(resp.site_receipts) ? resp.site_receipts[0] : undefined;

  return {
    cityId: input.cityId,
    cityNomeUf: input.cityNomeUf,
    portalUrl: receiptUrl ?? cndCfg.portalUrl,
    sistema: 'Infosimples API v2 (CND Municipal)',
    identificadorConsultado: input.identificador,
    tipoIdentificador: isDocumentIdent(input.identificador) ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: emitiu ? 'SEM_GUIAS' : 'BLOQUEIO_EMISSAO',
    chegouNaAbaGuias: false,
    contribuinte: row ? pickString(row, ['razao_social', 'nome', 'contribuinte']) : null,
    cadastroRetornado: input.identificador,
    endereco: null,
    valorDevidoTotal: 0,
    valorAPagar: 0,
    qtdGuias: 0,
    guias: [],
    mensagemPortal: `${mensagem} (Nota: endpoint CND consulta regularidade fiscal, não lista parcelas de IPTU.)`,
    consultadoEm: new Date().toISOString(),
  };
}
