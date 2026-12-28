import type {
  ConsultaGuiaResponse,
  ConsultaMunicipioResponse,
} from '../types/tributos.ts';
import type { CityEntry, ImovelPlanilha, TitularVinculado } from './cities.ts';
import {
  buildDirectPortalUrl,
  extractPortalUrlFromReference,
} from '../utils/portalUrls.ts';

export type AcessoFilterStatus = 'COM_ACESSO' | 'SEM_ACESSO';
export type ConsultaFalhaStatus = 'COM_GUIAS' | 'SEM_GUIAS' | 'SEM_ACESSO';

export type EstrategiaAcao = 'BUSCAR_DADOS' | 'TENTAR_API';

export interface CityConsultaInfo {
  city: CityEntry;
  acessoStatus: AcessoFilterStatus;
  status: ConsultaFalhaStatus;
  hasInscricao: boolean;
  qtdImoveisComCadastro: number;
  estrategia: EstrategiaAcao;
  estrategiaLabel: string;
  valorTotal: number;
  valorParcialIptu?: number | null;
  hasValorParcial?: boolean;
  qtdGuias: number;
  motivoCategoria: string;
  motivoCurto: string;
  motivoDetalhado: string;
  portalReferencia: string;
  portalUrl: string | null;
  requisitoParaLiberar: string;
  titularesLista: TitularVinculado[];
  imoveis: ImovelPlanilha[];
}

export interface CnpjConsultaItem {
  id: string;
  cityId: string;
  cityNomeUf: string;
  acessoStatus: AcessoFilterStatus;
  status: ConsultaFalhaStatus;
  hasInscricao: boolean;
  estrategia: EstrategiaAcao;
  estrategiaLabel: string;
  valorTotal?: number;
  valorParcialIptu?: number | null;
  hasValorParcial?: boolean;
  documento: string;
  titular: string;
  motivoCategoria: string;
  motivoCurto: string;
  motivoDetalhado: string;
  portalReferencia: string;
  portalUrl: string | null;
  requisitoParaLiberar: string;
}

export interface MotivoBreakdownItem {
  motivo: string;
  estrategia: EstrategiaAcao;
  estrategiaLabel: string;
  resumoGrupo: string;
  cidadesCount: number;
  semInscricaoCount: number;
  imoveisCount: number;
  cnpjsCount: number;
  parcialCount: number;
  valorParcialTotal: number;
}

export interface ConsultasOverviewStats {
  totalCidades: number;
  cidadesComAcesso: number;
  cidadesSemAcesso: number;
  totalImoveis: number;
  totalImoveisComCadastro: number;
  imoveisComAcesso: number;
  imoveisSemAcesso: number;
  totalCnpjs: number;
  cnpjsComAcesso: number;
  cnpjsSemAcesso: number;
  semAcessoComInscricao: number;
  semAcessoSemInscricao: number;
  motivoBreakdown: MotivoBreakdownItem[];
}

interface PortalReasonTemplate {
  motivoCategoria: string;
  motivoCurto: string;
  motivoDetalhado: string;
  portalReferencia: string;
  requisitoParaLiberar: string;
}

const CAPTCHA_IPM = (nome: string, host: string): PortalReasonTemplate => ({
  motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
  motivoCurto: 'Não chegou à aba de guias: bloqueio por reCAPTCHA',
  motivoDetalhado: `Mesmo com os cadastros imobiliários importados da planilha (não falta inscrição), o portal oficial de ${nome} (${host}) retorna validação automática de reCAPTCHA (_grecaptcha / HTTP 500) ao tentar acessar a emissão de guias via servidor.`,
  portalReferencia: `${host} (IPM Atende.Net)`,
  requisitoParaLiberar: 'Resolução de reCAPTCHA em navegador ou integração autenticada',
});

const CAPTCHA_MEGASOFT = (nome: string, host: string): PortalReasonTemplate => ({
  motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
  motivoCurto: 'Não chegou à aba de guias: exige reCAPTCHA v3',
  motivoDetalhado: `O portal de ${nome} (${host}) utiliza Google reCAPTCHA v3 em todas as consultas públicas de guias de IPTU, bloqueando o avanço automático mesmo informando o Nº Cadastro Prefeitura.`,
  portalReferencia: `${host} (Megasoft)`,
  requisitoParaLiberar: 'Token válido de reCAPTCHA v3 no navegador ou convênio/API municipal',
});

const BETHA_TIMEOUT = (nome: string, url: string): PortalReasonTemplate => ({
  motivoCategoria: 'Timeout / portal indisponível via servidor',
  motivoCurto: 'Não chegou à aba de guias: Betha CdWeb expirou no servidor',
  motivoDetalhado: `Mesmo com os cadastros imobiliários importados da planilha, o portal oficial de ${nome} na plataforma Betha CdWeb (${url}) não completou conexão/handshake a partir do servidor dentro do tempo limite.`,
  portalReferencia: `${url} (Betha CdWeb)`,
  requisitoParaLiberar: 'Conectividade de rede externa ao domínio e-gov.betha.com.br ou abertura via navegador',
});

const PORTAL_REASONS: Record<string, PortalReasonTemplate> = {
  // Bloqueio por CAPTCHA / reCAPTCHA
  'concordia-sc': CAPTCHA_IPM('Concórdia', 'concordia.atende.net'),
  'videira-sc': CAPTCHA_IPM('Videira', 'videira.atende.net'),
  'biguacu-sc': CAPTCHA_IPM('Biguaçu', 'bigua.atende.net'),
  'xanxere-sc': CAPTCHA_IPM('Xanxerê', 'xanxere.atende.net'),
  'rio-verde-go': CAPTCHA_MEGASOFT('Rio Verde', 'rioverde.megasoftservicos.com.br'),
  'jatai-go': CAPTCHA_MEGASOFT('Jataí', 'jatai.megasoftservicos.com.br'),
  'mineiros-go': CAPTCHA_MEGASOFT('Mineiros', 'mineiros.megasoftservicos.com.br'),
  'buriti-alegre-go': CAPTCHA_MEGASOFT('Buriti Alegre', 'buritialegre.megasoftservicos.com.br'),
  'itumbiara-go': CAPTCHA_MEGASOFT('Itumbiara', 'itumbiara.megasoftservicos.com.br'),
  'lajeado-rs': CAPTCHA_MEGASOFT('Lajeado', 'lajeado.megasoftservicos.com.br'),
  'cuiaba-mt': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: exige CAPTCHA',
    motivoDetalhado:
      'Apesar de possuir inscrição importada, o Portal do Contribuinte de Cuiabá valida token CAPTCHA (hdnTokenCaptcha) no formulário de FiltrarGuias, impedindo o avanço automático até as guias.',
    portalReferencia: 'portalfazenda.cuiaba.mt.gov.br',
    requisitoParaLiberar: 'Validação humana do CAPTCHA no navegador ou API autenticada',
  },
  'arroio-do-meio-rs': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: exige CAPTCHA de imagem e login',
    motivoDetalhado:
      'Apesar de possuir inscrições importadas da planilha, o portal Multi24 de Arroio do Meio exibe formulário com CAPTCHA de imagem e autenticação (CPF/CNPJ + Senha) antes da consulta de débitos.',
    portalReferencia: 'portal.arroiodomeiors.com.br (Multi24)',
    requisitoParaLiberar: 'Resolução do CAPTCHA visual e autenticação no portal',
  },

  // Bloqueio por CAPTCHA / reCAPTCHA (sem exigência de login na 2ª Via Simplificada)
  'sao-paulo-sp': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: '2ª Via Simplificada dispensa Gov.br, mas exige CAPTCHA visual',
    motivoDetalhado:
      'Todos os 21 SQLs de São Paulo já estão na base (incluindo os 16 do Parque da Cidade). A 2ª Via Simplificada (damspiptu.prefeitura.sp.gov.br) não exige Senha Web/Gov.br para emitir o DAMSP, porém bloqueia a automação com CAPTCHA visual/áudio (GerarCaptcha); já o DUC completo (iptu.prefeitura.sp.gov.br) exige Senha Web/Gov.br.',
    portalReferencia: 'https://damspiptu.prefeitura.sp.gov.br/ (2ª Via Simplificada)',
    requisitoParaLiberar: 'Resolução de CAPTCHA visual na 2ª Via Simplificada ou Senha Web/Gov.br/API municipal',
  },
  'campinas-sp': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: exige CAPTCHA visual (e subdomínio expirou via servidor)',
    motivoDetalhado:
      'Todos os 13 Códigos Cartográficos de Campinas já foram preenchidos (3433.64... e 3461.54...). O portal oficial (iptu.campinas.sp.gov.br/boleto.php) exige digitação de CAPTCHA visual alfanumérico na consulta por Código Cartográfico e não respondeu diretamente ao servidor.',
    portalReferencia: 'https://iptu.campinas.sp.gov.br/boleto.php',
    requisitoParaLiberar: 'Resolução de CAPTCHA visual no portal ou API municipal / IMA',
  },

  // Exige login / Gov.br ou sessão interativa e CAPTCHAs verificados
  'itajai-sc': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: E-IPTU Público exige CAPTCHA visual',
    motivoDetalhado:
      'Apesar de possuir inscrições imobiliárias importadas (8196, 20757, 762218, 809261, 8202), o portal E-IPTU Público de Itajaí (iptu.itajai.sc.gov.br) exige preenchimento de CAPTCHA visual de 4 caracteres (codigo-imagem) antes de emitir ou listar guias.',
    portalReferencia: 'https://iptu.itajai.sc.gov.br/',
    requisitoParaLiberar: 'Resolução de CAPTCHA visual no portal ou sessão autenticada via Gov.br',
  },
  'uberlandia-mg': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Não chegou à aba de guias: exige login / Gov.br',
    motivoDetalhado:
      'Apesar de possuir os cadastros importados, o portal tributário de Uberlândia solicita autenticação do contribuinte para avançar até a aba de débitos detalhados do imóvel.',
    portalReferencia: 'uberlandia.mg.gov.br',
    requisitoParaLiberar: 'Autenticação via Gov.br ou senha municipal',
  },
  'porto-alegre-rs': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Não chegou à aba de guias: exige login no e-CAC / Gov.br',
    motivoDetalhado:
      'Os serviços fazendários de Porto Alegre exigem login via Gov.br ou e-CAC municipal para consultar e emitir guias por inscrição.',
    portalReferencia: 'prefeitura.poa.br',
    requisitoParaLiberar: 'Autenticação via Gov.br / e-CNPJ',
  },
  'caxias-do-sul-rs': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Não chegou à aba de guias: exige autenticação',
    motivoDetalhado:
      'O portal de Caxias do Sul (caxias.rs.gov.br / nfse.caxias.rs.gov.br) bloqueia o acesso direto à aba de guias sem autenticação prévia.',
    portalReferencia: 'caxias.rs.gov.br',
    requisitoParaLiberar: 'Credenciais de contribuinte no portal municipal',
  },
  'passo-fundo-rs': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: portal GRP exige CAPTCHA e login',
    motivoDetalhado:
      'Apesar de possuir cadastro importado, o portal GRP de Passo Fundo (grp.pmpf.rs.gov.br/grp/) exige resolução de CAPTCHA e autenticação do contribuinte.',
    portalReferencia: 'https://grp.pmpf.rs.gov.br/grp/',
    requisitoParaLiberar: 'Resolução de CAPTCHA e login no portal GRP',
  },
  'marau-rs': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Não chegou à aba de guias: área administrativa exige login',
    motivoDetalhado:
      'O endereço tributário de Marau (ISSWEB) encerra conexões automatizadas sem sessão autenticada na área administrativa.',
    portalReferencia: 'issweb.pmmarau.com.br',
    requisitoParaLiberar: 'Usuário e senha no ISSWEB Marau',
  },
  'itabuna-ba': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Não chegou à aba de guias: portal ExtJS stateful com login',
    motivoDetalhado:
      'Apesar de possuir a inscrição 01.0267.1014.5.001, o portal da SEFAZ Itabuna opera sobre aplicação uniGUI/ExtJS stateful que exige interação visual de sessão e autenticação para abrir o módulo de guias.',
    portalReferencia: 'publico.tributositabuna.com.br (uniGUI/ExtJS)',
    requisitoParaLiberar: 'Sessão interativa no portal ou acesso via navegador',
  },

  // Bloqueio por WAF / HTTP 403
  'rio-de-janeiro-rj': {
    motivoCategoria: 'Bloqueio de WAF / HTTP 403',
    motivoCurto: 'Não chegou à aba de guias: WAF bloqueou a requisição',
    motivoDetalhado:
      'Apesar de possuir as inscrições importadas da planilha, o portal Carioca Digital / IPTU Rio responde com bloqueio de firewall ("Request Rejected") às requisições diretas de servidor.',
    portalReferencia: 'carioca.rio (WAF)',
    requisitoParaLiberar: 'Acesso via navegador com sessão liberada ou API oficial',
  },
  'curitiba-pr': {
    motivoCategoria: 'Bloqueio de WAF / HTTP 403',
    motivoCurto: 'Não chegou à aba de guias: HTTP 403 WAF + CAPTCHA',
    motivoDetalhado:
      'Apesar de possuir as inscrições importadas da planilha, o emissor de DAM IPTU de Curitiba retorna HTTP 403 (WAF) em chamadas automatizadas e exige CAPTCHA / Gov.br no acesso web.',
    portalReferencia: 'iptu-dam.curitiba.pr.gov.br',
    requisitoParaLiberar: 'Acesso via navegador autenticado com liberação de WAF',
  },
  'herval-d-oeste-sc': {
    motivoCategoria: 'Bloqueio de WAF / HTTP 403',
    motivoCurto: 'Não chegou à aba de guias: portal retornou HTTP 403',
    motivoDetalhado:
      'Apesar de possuir 30 imóveis com Nº Cadastro importados, o servidor web de Herval d\'Oeste retornou HTTP 403 Forbidden para a conexão automatizada.',
    portalReferencia: 'hervaldoeste.sc.gov.br',
    requisitoParaLiberar: 'Liberação do portal tributário para consulta automatizada',
  },

  // Timeout / indisponibilidade ou bloqueios verificados nos endpoints ativos
  'salvador-ba': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: DAM SEFAZ exige reCAPTCHA',
    motivoDetalhado:
      'Mesmo com o cadastro 637.150-7 importado, o endpoint ativo da SEFAZ Salvador (servicosweb.sefaz.salvador.ba.gov.br) exige validação Google reCAPTCHA (g-recaptcha-response) para consultar ou emitir o DAM de IPTU.',
    portalReferencia: 'https://servicosweb.sefaz.salvador.ba.gov.br/sistema/dam/IPTU_TL/servicos_DamIptuTL.asp?Tipo=D',
    requisitoParaLiberar: 'Resolução de reCAPTCHA em navegador ou integração via API SEFAZ',
  },
  'bauru-sp': {
    motivoCategoria: 'Timeout / portal indisponível via servidor',
    motivoCurto: 'Não chegou à aba de guias: conexão expirou no portal',
    motivoDetalhado:
      'Mesmo com a inscrição 31039007 (IdFisico 53093) importada, os portais de Bauru (www.bauru.sp.gov.br/financas/iptu/ e www2.bauru.sp.gov.br) recusaram ou expiraram a conexão direta a partir do servidor.',
    portalReferencia: 'https://www.bauru.sp.gov.br/financas/iptu/',
    requisitoParaLiberar: 'Estabilidade de acesso externo ou integração via API',
  },
  'ponta-grossa-pr': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Elotech Oxy retornou HTTP 403 ("módulo Tributos não ativo") e servicos expirou',
    motivoDetalhado:
      'Apesar de possuir as inscrições importadas, a instância pontagrossa.oxy.elotech.com.br retorna HTTP 403 ("O módulo Tributos não está ativo para o cliente pontagrossa") enquanto servicos.pontagrossa.pr.gov.br expira via servidor.',
    portalReferencia: 'https://pontagrossa.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    requisitoParaLiberar: 'Ativação do módulo público Tributos ou conectividade a servicos.pontagrossa.pr.gov.br',
  },
  'toledo-pr': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Equiplano ativo (:7443) exige reCAPTCHA na 2ª via e login em débitos',
    motivoDetalhado:
      'O portal Equiplano oficial de Toledo (equiplano.toledo.pr.gov.br:7443) responde normalmente, mas retorna HTTP 400 ("Captcha inválido") na 2ª via de IPTU e HTTP 403 ("Realize o login") na consulta de débitos.',
    portalReferencia: 'https://equiplano.toledo.pr.gov.br:7443/contribuinte/#/stmIptu2Via/iptuSegundaVia',
    requisitoParaLiberar: 'Token de reCAPTCHA no navegador ou sessão autenticada no Equiplano',
  },
  'rio-claro-sp': {
    motivoCategoria: 'Bloqueio de WAF / HTTP 403',
    motivoCurto: 'Não chegou à aba de guias: HTTP 403 e validação CAPTCHA no portal',
    motivoDetalhado:
      'Mesmo com o cadastro 73461 importado, o portal de Rio Claro (rioclaro.sp.gov.br) retornou HTTP 403 com CAPTCHA e prefeitura.rioclaro.sp.gov.br falhou na conexão TLS.',
    portalReferencia: 'https://rioclaro.sp.gov.br/',
    requisitoParaLiberar: 'Acesso via navegador com CAPTCHA e liberação do portal municipal',
  },
  'sao-caetano-do-sul-sp': {
    motivoCategoria: 'Timeout / portal indisponível via servidor',
    motivoCurto: 'Não chegou à aba de guias: portal inacessível via servidor',
    motivoDetalhado:
      'Mesmo com o cadastro 03.005.0006 importado, o portal de São Caetano do Sul recusou a conexão automatizada.',
    portalReferencia: 'portal.saocaetanodosul.sp.gov.br',
    requisitoParaLiberar: 'Acesso direto via navegador ou API municipal',
  },
  'varzea-grande-mt': {
    motivoCategoria: 'Timeout / portal indisponível via servidor',
    motivoCurto: 'Não chegou à aba de guias: portal inacessível via servidor',
    motivoDetalhado:
      'Mesmo com os cadastros importados da planilha (24 imóveis em aberto), o endpoint tributário de Várzea Grande não respondeu ao servidor.',
    portalReferencia: 'agili.varzeagrande.mt.gov.br',
    requisitoParaLiberar: 'Verificar porta/URL pública do portal Ágili Várzea Grande',
  },

  // 25 portais verificados ao vivo a partir dos Nº Cadastro Prefeitura importados
  'lucas-do-rio-verde-mt': BETHA_TIMEOUT(
    'Lucas do Rio Verde',
    'e-gov.betha.com.br/cdweb/resource.faces?params=H-q7s3flArKrOD2DH3bTnQ==',
  ),
  'capinzal-sc': BETHA_TIMEOUT(
    'Capinzal',
    'e-gov.betha.com.br/cdweb/resource.faces?params=zF8ANHZyD2mPiu3_LW4Cpw==',
  ),
  'erval-velho-sc': BETHA_TIMEOUT(
    'Erval Velho',
    'e-gov.betha.com.br/cdweb/resource.faces?params=J8CtPCjJE1xp9Zu1B47x3g==',
  ),
  'quilombo-sc': BETHA_TIMEOUT(
    'Quilombo',
    'e-gov.betha.com.br/cdweb/resource.faces?params=FaNitdiF6pi0AmZRcWFxoA==',
  ),
  'ribeirao-das-neves-mg': BETHA_TIMEOUT(
    'Ribeirão das Neves',
    'e-gov.betha.com.br/cdweb/03114-522/main.faces',
  ),
  'nova-mutum-mt': {
    motivoCategoria: 'Timeout / portal indisponível via servidor',
    motivoCurto: 'Não chegou à aba de guias: portal Coplan inacessível via servidor',
    motivoDetalhado:
      'Mesmo com 303 imóveis cadastrados da planilha, o portal tributário oficial de Nova Mutum (gp.srv.br) não respondeu às requisições de rede a partir do servidor.',
    portalReferencia: 'https://www.gp.srv.br/tributario/novamutum/portal_serv_capa?6',
    requisitoParaLiberar: 'Conectividade de rede externa ao domínio gp.srv.br ou consulta via navegador',
  },
  'francisco-beltrao-pr': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Equiplano (:7035) exige reCAPTCHA na 2ª via e login em débitos (IDS = Saúde)',
    motivoDetalhado:
      'Apesar de possuir 51 imóveis importados, o portal Equiplano ativo (franciscobeltraopr.equiplano.com.br:7035) exige reCAPTCHA no endpoint /iptu/segunda-via (HTTP 400) e login em /debitos (HTTP 403).',
    portalReferencia: 'https://franciscobeltraopr.equiplano.com.br:7035/contribuinte/#/stmIptu2Via/iptuSegundaVia',
    requisitoParaLiberar: 'Resolução de reCAPTCHA ou sessão autenticada no portal Equiplano',
  },
  'dois-vizinhos-pr': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Equiplano ativo (:7068) retornou HTTP 403 exigindo login',
    motivoDetalhado:
      'Mesmo com 4 imóveis cadastrados, o módulo contribuinte Equiplano de Dois Vizinhos (porta 7068) respondeu com HTTP 403 exigindo autenticação do contribuinte para listar débitos.',
    portalReferencia: 'https://doisvizinhospr.equiplano.com.br:7068/contribuinte/',
    requisitoParaLiberar: 'Autenticação do contribuinte no portal Equiplano',
  },
  'embu-das-artes-sp': {
    motivoCategoria: 'Timeout / portal indisponível via servidor',
    motivoCurto: 'Não chegou à aba de guias: portal expirou e direciona ao Poupatempo / Gov.br',
    motivoDetalhado:
      'Apesar de possuir inscrição importada, o portal de serviços tributários de Embu das Artes (cidadeembudasartes.sp.gov.br) expirou no servidor e encaminha emissões de 2ª via para sessão autenticada.',
    portalReferencia: 'cidadeembudasartes.sp.gov.br (Poupatempo / Gov.br)',
    requisitoParaLiberar: 'Acesso direto autenticado no portal cidadão / Poupatempo SP',
  },
  'londrina-pr': {
    motivoCategoria: 'Timeout / portal indisponível via servidor',
    motivoCurto: 'Portal retornou "Serviço Indisponível — encerramento de exercício"',
    motivoDetalhado:
      'O emissor online de 2ª via de IPTU de Londrina respondeu HTTP 200 porém exibindo aviso oficial de manutenção/encerramento de exercício ("Serviço Indisponível"), impedindo consulta às guias.',
    portalReferencia: 'https://www2.londrina.pr.gov.br/sistemas/iptu/segundavia/',
    requisitoParaLiberar: 'Reabertura do sistema público de 2ª via pela Prefeitura de Londrina',
  },
  'recife-pe': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: exige reCAPTCHA e login no Recife em Dia',
    motivoDetalhado:
      'Apesar de possuir 20 inscrições importadas, o portal Recife em Dia (emitirDamIptu) exige validação Google reCAPTCHA e redireciona à autenticação (/sfin/contribuinte/login).',
    portalReferencia: 'https://recifeemdia.recife.pe.gov.br/emitirDamIptu',
    requisitoParaLiberar: 'Resolução de reCAPTCHA e login autenticado no Recife em Dia',
  },
  'ivoti-rs': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: portal Multi24 exige CAPTCHA visual',
    motivoDetalhado:
      'Apesar de possuir 9 inscrições importadas, o portal Multi24 de Ivoti bloqueia a entrada de consultas com CAPTCHA visual.',
    portalReferencia: 'https://ivoti.multi24h.com.br/multi24/sistemas/portal/',
    requisitoParaLiberar: 'Resolução humana do CAPTCHA visual no navegador',
  },
  'tatui-sp': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: protegido por Cloudflare Turnstile',
    motivoDetalhado:
      'Apesar de possuir 6 inscrições importadas, o Portal do Cidadão de Tatuí exige verificação interativa Cloudflare Turnstile para liberar consultas.',
    portalReferencia: 'https://portal.tatui.sp.gov.br/cidadao',
    requisitoParaLiberar: 'Desafio Cloudflare Turnstile em navegador ou API credenciada',
  },
  'catanduvas-sc': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: portal e-Pública exige reCAPTCHA',
    motivoDetalhado:
      'Apesar de possuir 3 inscrições importadas, o portal Cidadão e-Pública de Catanduvas exige token reCAPTCHA nas consultas de débitos.',
    portalReferencia: 'https://cidadao.e-publica.net/cidadao/catanduvas/portal/home',
    requisitoParaLiberar: 'Resolução de reCAPTCHA no portal e-Pública',
  },
  'caraguatatuba-sp': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: portal Geosiap exige CAPTCHA de imagem/áudio',
    motivoDetalhado:
      'Apesar de possuir cadastro importado (05202010), o sistema Geosiap / Siap e-GOV de Caraguatatuba exige CAPTCHA de imagem antes de consultar guias.',
    portalReferencia: 'https://caraguatatuba.geosiap.net.br/pmcaraguatatuba/websis/siapegov/pagamento_online/index.php',
    requisitoParaLiberar: 'Resolução de CAPTCHA visual no portal Geosiap',
  },
  'carambei-pr': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Não chegou à aba de guias: IPM Atende.Net retornou HTTP 401 sem sessão',
    motivoDetalhado:
      'Apesar de possuir 35 inscrições importadas, a API de guias de IPTU de Carambeí no IPM Atende.Net retorna HTTP 401 (não autorizado) quando consultada sem sessão autenticada do contribuinte.',
    portalReferencia: 'https://carambei.atende.net/autoatendimento/servicos/guias-de-iptu',
    requisitoParaLiberar: 'Autenticação prévia do contribuinte no IPM Atende.Net',
  },
  'castro-pr': {
    motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
    motivoCurto: 'Não chegou à aba de guias: IPM Atende.Net exige sessão autenticada',
    motivoDetalhado:
      'Apesar de possuir inscrição importada (1171001), o autoatendimento IPM Atende.Net de Castro exige login do contribuinte para emitir ou listar guias de IPTU.',
    portalReferencia: 'https://castro.atende.net/autoatendimento/servicos/guias-de-iptu',
    requisitoParaLiberar: 'Autenticação prévia do contribuinte no IPM Atende.Net',
  },
  'jundiai-sp': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: portal CIJUN exige Google reCAPTCHA',
    motivoDetalhado:
      'Apesar de possuir 2 inscrições importadas, o sistema web CIJUN de Jundiaí (segundaviaiptu.aspx e consultadebopcao.aspx) protege ambas as consultas com reCaptchaKey.',
    portalReferencia: 'https://web21.cijun.sp.gov.br/PMJ/SW/segundaviaiptu.aspx',
    requisitoParaLiberar: 'Resolução de Google reCAPTCHA no portal CIJUN ou API municipal',
  },
  'viana-es': {
    motivoCategoria: 'Bloqueio de WAF / HTTP 403',
    motivoCurto: 'Não chegou à aba de guias: Cloudflare CAPTCHA HTTP 403',
    motivoDetalhado:
      'Apesar de possuir 2 inscrições importadas, o portal oficial de Viana (viana.es.gov.br) retorna bloqueio Cloudflare HTTP 403 para requisições automatizadas.',
    portalReferencia: 'https://www.viana.es.gov.br (Cloudflare WAF)',
    requisitoParaLiberar: 'Acesso via navegador ou liberação da URL direta do sistema tributário',
  },
  'benevides-pa': {
    motivoCategoria: 'Bloqueio de WAF / HTTP 403',
    motivoCurto: 'Não chegou à aba de guias: portal retornou HTTP 403 Forbidden',
    motivoDetalhado:
      'Mesmo com a CIF 19018 (Insc. Cartográfica 01.12.006.1066.001) importada, o portal IPTU Digital de Benevides (benevides.desenvolvecidade.com.br/iptu) retornou Apache HTTP 403 Forbidden às conexões diretas de servidor e também exige cadastro/credenciamento no portal.',
    portalReferencia: 'https://benevides.desenvolvecidade.com.br/iptu',
    requisitoParaLiberar: 'Liberação de acesso externo + credenciamento no portal DesenvolveCidade Benevides',
  },
  'itaitinga-ce': {
    motivoCategoria: 'Bloqueio de WAF / HTTP 403',
    motivoCurto: 'Não chegou à aba de guias: portal SSInformática retornou HTTP 403',
    motivoDetalhado:
      'Apesar de possuir cadastro importado (4514), o portal tributário de Itaitinga (itaitinga.ssinformatica.net) retornou HTTP 403 Forbidden à automação.',
    portalReferencia: 'https://itaitinga.ssinformatica.net/portal/web/certidao/contribuinte/documento',
    requisitoParaLiberar: 'Acesso autorizado no portal SSInformática Itaitinga',
  },
  'nova-ponte-mg': {
    motivoCategoria: 'Portal sem módulo de guias online ativo',
    motivoCurto: 'Site institucional da prefeitura sem emissor público de 2ª via',
    motivoDetalhado:
      'Apesar de possuir inscrição importada (01.01.001.0079.001), o site oficial novaponte.mg.gov.br não disponibiliza rota pública ativa de emissão de guias de IPTU online (rotas de serviços retornam 404).',
    portalReferencia: 'https://www.novaponte.mg.gov.br',
    requisitoParaLiberar: 'Confirmar se há portal tributário externo ativo junto à Prefeitura de Nova Ponte',
  },
  'campo-verde-mt': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: portal Coplan exige CAPTCHA de imagem',
    motivoDetalhado:
      'Com os 5 cadastros importados da planilha atualizada (2755, 16422, 2742, 16423, 16424), o portal tributário oficial de Campo Verde (gp.srv.br) exige preenchimento manual de CAPTCHA de imagem (vVALOR_IMAGEM) antes da consulta.',
    portalReferencia: 'https://www.gp.srv.br/tributario/campoverde/portal_serv_servico?7,61',
    requisitoParaLiberar: 'Resolução do CAPTCHA de imagem no navegador ou API municipal',
  },
  'campo-novo-do-parecis-mt': {
    motivoCategoria: 'Bloqueio por CAPTCHA / reCAPTCHA',
    motivoCurto: 'Não chegou à aba de guias: portal Coplan exige CAPTCHA de imagem',
    motivoDetalhado:
      'Com o cadastro 4855 importado da planilha atualizada, o portal tributário oficial de Campo Novo do Parecis (gp.srv.br) exige preenchimento manual de CAPTCHA de imagem (vVALOR_IMAGEM) antes da consulta.',
    portalReferencia: 'https://www.gp.srv.br/tributario/camponovodoparecis/portal_serv_servico?7,61',
    requisitoParaLiberar: 'Resolução do CAPTCHA de imagem no navegador ou API municipal',
  },
  'guaruja-do-sul-sc': CAPTCHA_IPM('Guarujá do Sul', 'guarujadosul.atende.net'),
  'braco-do-norte-sc': BETHA_TIMEOUT(
    'Braço do Norte',
    'e-gov.betha.com.br/cdweb (bracodonorte.sc.gov.br)',
  ),
};

const MISSING_INSCRICAO_REASON: PortalReasonTemplate = {
  motivoCategoria: 'Sem Nº Cadastro Prefeitura (Inscrição)',
  motivoCurto: 'Sem Nº Cadastro Prefeitura na planilha importada',
  motivoDetalhado:
    'Este município possui CNPJ/CPF vinculado, porém não há Nº Cadastro Prefeitura (Inscrição Imobiliária) preenchido na planilha importada, além de exigir mapeamento do portal municipal.',
  portalReferencia: 'Cadastro imobiliário ausente na planilha',
  requisitoParaLiberar: 'Informar o Nº Cadastro Prefeitura (Inscrição) + mapear portal municipal',
};

const DEFAULT_WITH_INSCRICAO_REASON: PortalReasonTemplate = {
  motivoCategoria: 'Portal sem conector automático ativo',
  motivoCurto: 'Já possui inscrição; portal exige conector ou CAPTCHA/Login',
  motivoDetalhado:
    'Este município já possui Nº Cadastro Prefeitura importado da planilha (não falta inscrição). Está sem acesso porque o portal municipal ainda exige validação anti-robô (CAPTCHA), autenticação ou mapeamento de conector dedicado.',
  portalReferencia: 'Portal Tributário Municipal',
  requisitoParaLiberar: 'Mapear portal público sem CAPTCHA/login ou fornecer acesso autenticado',
};

const EMPTY_DATA_REASON: PortalReasonTemplate = {
  motivoCategoria: 'Sem CNPJ/CPF ou Inscrição cadastrada',
  motivoCurto: 'Não chegou à aba de guias: sem cadastro para consulta',
  motivoDetalhado:
    'Município presente na carteira sem CNPJ/CPF nem Nº Cadastro Prefeitura importado para iniciar a navegação automática até a aba de guias.',
  portalReferencia: 'Cadastro pendente',
  requisitoParaLiberar: 'Importar CNPJ/CPF ou Nº Cadastro Prefeitura do imóvel',
};

export function getMotivoGroupMeta(motivoCategoria: string): {
  estrategia: EstrategiaAcao;
  estrategiaLabel: string;
  resumoGrupo: string;
} {
  switch (motivoCategoria) {
    case 'Sem Nº Cadastro Prefeitura (Inscrição)':
      return {
        estrategia: 'BUSCAR_DADOS',
        estrategiaLabel: 'Buscar mais dados',
        resumoGrupo:
          'Já possuem CNPJ/CPF na planilha, mas falta o Nº Cadastro Prefeitura (Inscrição Imobiliária) e o mapeamento do portal.',
      };
    case 'Sem CNPJ/CPF ou Inscrição cadastrada':
      return {
        estrategia: 'BUSCAR_DADOS',
        estrategiaLabel: 'Buscar mais dados',
        resumoGrupo:
          'Faltam CNPJ/CPF e Nº Cadastro Prefeitura na planilha para conseguir consultar o município.',
      };
    case 'Cadastro não localizado no portal':
      return {
        estrategia: 'BUSCAR_DADOS',
        estrategiaLabel: 'Conferir dados / cadastro',
        resumoGrupo:
          'O portal respondeu sem CAPTCHA, porém o Nº Cadastro Prefeitura ou CPF/CNPJ consultado não foi localizado.',
      };
    case 'Bloqueio por CAPTCHA / reCAPTCHA':
      return {
        estrategia: 'TENTAR_API',
        estrategiaLabel: 'Tentar via API',
        resumoGrupo:
          'O portal bloqueia consultas automáticas com reCAPTCHA, Turnstile ou CAPTCHA visual — buscar API oficial ou convênio municipal.',
      };
    case 'Timeout / portal indisponível via servidor':
      return {
        estrategia: 'TENTAR_API',
        estrategiaLabel: 'Tentar via API / rota alternativa',
        resumoGrupo:
          'Já possuem inscrição cadastrada, mas os portais (Betha CdWeb, Coplan, Equiplano, Ágili) não responderam pelo servidor.',
      };
    case 'Exige login / Gov.br ou sessão autenticada':
      return {
        estrategia: 'TENTAR_API',
        estrategiaLabel: 'Tentar via API / Gov.br ou e-CNPJ',
        resumoGrupo:
          'Já possuem inscrição cadastrada, mas o portal exige autenticação (Gov.br, Senha Web, e-CNPJ ou usuário municipal).',
      };
    case 'Bloqueio de WAF / HTTP 403':
      return {
        estrategia: 'TENTAR_API',
        estrategiaLabel: 'Tentar via API / liberação de acesso',
        resumoGrupo:
          'Já possuem inscrição cadastrada, mas o firewall (Cloudflare/WAF) bloqueou requisições diretas de servidor.',
      };
    case 'Portal sem módulo de guias online ativo':
      return {
        estrategia: 'TENTAR_API',
        estrategiaLabel: 'Confirmar canal / API com prefeitura',
        resumoGrupo:
          'Já possui inscrição cadastrada, mas o site oficial não oferece rota pública de emissão online de guias.',
      };
    case 'Erro de conexão / verificação no portal':
      return {
        estrategia: 'TENTAR_API',
        estrategiaLabel: 'Verificar conexão / API',
        resumoGrupo:
          'Erro momentâneo de comunicação durante a tentativa ao vivo no portal.',
      };
    default:
      return {
        estrategia: 'TENTAR_API',
        estrategiaLabel: 'Tentar via API / mapear portal',
        resumoGrupo:
          'Já possui inscrição cadastrada; requer mapeamento de API oficial ou conector específico.',
      };
  }
}

export function cityHasInscricao(city: CityEntry): boolean {
  return Boolean(city.inscricaoPadrao) || city.imoveis.some((im) => Boolean(im.cadastroPrefeitura));
}

export function getCityBlockerReason(city: CityEntry): PortalReasonTemplate {
  if (PORTAL_REASONS[city.id]) {
    return PORTAL_REASONS[city.id];
  }
  if (city.titulares.length === 0 && city.imoveis.length === 0) {
    return EMPTY_DATA_REASON;
  }
  if (!cityHasInscricao(city)) {
    return MISSING_INSCRICAO_REASON;
  }
  return DEFAULT_WITH_INSCRICAO_REASON;
}

export function buildFailureCatalog(
  cities: CityEntry[],
  floripaData: ConsultaGuiaResponse | null,
  floripaLoading: boolean,
  floripaLiveError: string | null,
  liveMunicipios: Record<string, ConsultaMunicipioResponse | undefined> = {},
  liveMunicipioErrors: Record<string, string | undefined> = {},
): {
  cityConsultas: CityConsultaInfo[];
  cnpjConsultas: CnpjConsultaItem[];
  motivoCategorias: string[];
  overview: ConsultasOverviewStats;
} {
  const cityConsultas: CityConsultaInfo[] = [];
  const cnpjConsultas: CnpjConsultaItem[] = [];

  for (const city of cities) {
    const hasInscricao = cityHasInscricao(city);
    const qtdImoveisComCadastro = city.imoveis.filter((im) => Boolean(im.cadastroPrefeitura)).length;

    const pushCityAndCnpjs = (
      entry: Omit<CityConsultaInfo, 'portalUrl' | 'estrategia' | 'estrategiaLabel'> & {
        portalUrl?: string | null;
        estrategia?: EstrategiaAcao;
        estrategiaLabel?: string;
      },
    ) => {
      const defaultIdent =
        city.inscricaoPadrao ||
        city.imoveis.find((im) => Boolean(im.cadastroPrefeitura))?.cadastroPrefeitura ||
        city.titulares[0]?.documento ||
        null;
      const resolvedPortalUrl =
        entry.portalUrl ??
        buildDirectPortalUrl(city.id, defaultIdent) ??
        extractPortalUrlFromReference(entry.portalReferencia);
      const groupMeta = getMotivoGroupMeta(entry.motivoCategoria);
      const estrategia: EstrategiaAcao =
        entry.estrategia ??
        (entry.acessoStatus === 'SEM_ACESSO' && !entry.hasInscricao
          ? 'BUSCAR_DADOS'
          : groupMeta.estrategia);
      const estrategiaLabel =
        entry.estrategiaLabel ??
        (entry.acessoStatus === 'SEM_ACESSO' && !entry.hasInscricao && groupMeta.estrategia === 'TENTAR_API'
          ? 'Buscar Nº Cadastro + tentar API'
          : groupMeta.estrategiaLabel);
      const fullEntry: CityConsultaInfo = {
        ...entry,
        estrategia,
        estrategiaLabel,
        portalUrl: resolvedPortalUrl,
      };
      cityConsultas.push(fullEntry);
      for (let i = 0; i < fullEntry.titularesLista.length; i++) {
        const item = fullEntry.titularesLista[i];
        cnpjConsultas.push({
          id: `${city.id}-${item.documento}-${i}`,
          cityId: city.id,
          cityNomeUf: `${city.nome}/${city.uf}`,
          acessoStatus: fullEntry.acessoStatus,
          status: fullEntry.status,
          hasInscricao: fullEntry.hasInscricao,
          estrategia: fullEntry.estrategia,
          estrategiaLabel: fullEntry.estrategiaLabel,
          valorTotal: fullEntry.valorTotal,
          valorParcialIptu: fullEntry.valorParcialIptu ?? null,
          hasValorParcial: fullEntry.hasValorParcial,
          documento: item.documento,
          titular: item.titular,
          motivoCategoria: fullEntry.motivoCategoria,
          motivoCurto: fullEntry.motivoCurto,
          motivoDetalhado: fullEntry.motivoDetalhado,
          portalReferencia: fullEntry.portalReferencia,
          portalUrl:
            buildDirectPortalUrl(city.id, item.documento) ?? resolvedPortalUrl,
          requisitoParaLiberar: fullEntry.requisitoParaLiberar,
        });
      }
    };

    if (city.id === 'florianopolis') {
      if (floripaLiveError) {
        pushCityAndCnpjs({
          city,
          acessoStatus: 'SEM_ACESSO',
          status: 'SEM_ACESSO',
          hasInscricao,
          qtdImoveisComCadastro: Math.max(1, qtdImoveisComCadastro),
          valorTotal: 0,
          qtdGuias: 0,
          motivoCategoria: 'Erro de conexão / verificação no portal',
          motivoCurto: 'Não chegou à aba de guias',
          motivoDetalhado: `A automação não conseguiu concluir a navegação até a aba de guias em Florianópolis: ${floripaLiveError}`,
          portalReferencia: 'tributos.floripa.sc.gov.br (Betha Cloud)',
          requisitoParaLiberar:
            'Verificar disponibilidade do portal ou a Inscrição Imobiliária informada',
          titularesLista: city.titulares,
          imoveis: city.imoveis,
        });
        continue;
      }

      if (floripaLoading && !floripaData) {
        pushCityAndCnpjs({
          city,
          acessoStatus: 'COM_ACESSO',
          status: 'COM_GUIAS',
          hasInscricao: true,
          qtdImoveisComCadastro: Math.max(1, qtdImoveisComCadastro),
          valorTotal: 0,
          qtdGuias: 0,
          motivoCategoria: 'Acesso integrado ao vivo',
          motivoCurto: 'Consultando portal oficial...',
          motivoDetalhado: 'Consultando a aba de guias do portal Tributos Floripa (Betha Cloud).',
          portalReferencia: 'tributos.floripa.sc.gov.br (Betha Cloud)',
          requisitoParaLiberar: 'Conector ativo',
          titularesLista: city.titulares,
          imoveis: city.imoveis,
        });
        continue;
      }

      if (floripaData && !floripaData.guiaIptu && !floripaData.guiaTcrs) {
        pushCityAndCnpjs({
          city,
          acessoStatus: 'COM_ACESSO',
          status: 'SEM_GUIAS',
          hasInscricao: true,
          qtdImoveisComCadastro: Math.max(1, qtdImoveisComCadastro),
          valorTotal: 0,
          qtdGuias: 0,
          motivoCategoria: 'Acesso integrado ao vivo',
          motivoCurto: 'Com acesso · Sem guias',
          motivoDetalhado:
            'A automação chegou até a aba de guias de Florianópolis normalmente, porém não encontrou guias em aberto para a inscrição consultada.',
          portalReferencia: 'tributos.floripa.sc.gov.br (Betha Cloud)',
          requisitoParaLiberar: 'Acesso liberado',
          titularesLista: city.titulares,
          imoveis: city.imoveis,
        });
        continue;
      }

      const qtdGuias = floripaData
        ? [floripaData.guiaIptu, floripaData.guiaTcrs].filter(Boolean).length
        : 0;
      pushCityAndCnpjs({
        city,
        acessoStatus: 'COM_ACESSO',
        status: 'COM_GUIAS',
        hasInscricao: true,
        qtdImoveisComCadastro: Math.max(1, qtdImoveisComCadastro),
        valorTotal: floripaData?.valorTotal ?? 0,
        qtdGuias,
        motivoCategoria: 'Acesso integrado ao vivo',
        motivoCurto: `Com acesso · ${qtdGuias} ${qtdGuias === 1 ? 'guia' : 'guias'} em aberto`,
        motivoDetalhado:
          'Automação conectada com sucesso ao portal oficial de Florianópolis (Betha Cloud), chegando à aba de guias e retornando valores e emissão oficial.',
        portalReferencia: 'tributos.floripa.sc.gov.br (Betha Cloud)',
        portalUrl:
          floripaData?.portalUrl ||
          buildDirectPortalUrl(
            'florianopolis',
            floripaData?.inscricaoConsultada || city.inscricaoPadrao,
          ),
        requisitoParaLiberar: 'Acesso liberado',
        titularesLista: city.titulares,
        imoveis: city.imoveis,
      });
      continue;
    }

    if (city.connectorId) {
      const liveRes = liveMunicipios[city.id];
      const liveErr = liveMunicipioErrors[city.id];

      if (liveErr) {
        pushCityAndCnpjs({
          city,
          acessoStatus: 'SEM_ACESSO',
          status: 'SEM_ACESSO',
          hasInscricao,
          qtdImoveisComCadastro,
          valorTotal: 0,
          qtdGuias: 0,
          motivoCategoria: 'Erro de conexão / verificação no portal',
          motivoCurto: 'Não chegou à aba de guias',
          motivoDetalhado: `Falha ao consultar ${city.nome}/${city.uf}: ${liveErr}`,
          portalReferencia: 'Portal Tributário Municipal',
          requisitoParaLiberar: 'Verificar disponibilidade do portal municipal',
          titularesLista: city.titulares,
          imoveis: city.imoveis,
        });
        continue;
      }

      if (liveRes?.status === 'BLOQUEIO_EMISSAO') {
        const hasParcial =
          liveRes.valorDevidoTotal > 0 || (liveRes.valorParcialIptu ?? 0) > 0;
        pushCityAndCnpjs({
          city,
          acessoStatus: 'SEM_ACESSO',
          status: 'SEM_ACESSO',
          hasInscricao,
          qtdImoveisComCadastro,
          valorTotal: liveRes.valorDevidoTotal,
          valorParcialIptu: liveRes.valorParcialIptu ?? null,
          hasValorParcial: hasParcial,
          qtdGuias: liveRes.qtdGuias,
          motivoCategoria: 'Exige login / Gov.br ou sessão autenticada',
          motivoCurto: hasParcial
            ? 'Emissão bloqueada sem login (Tributo 300), mas retornou valores parciais'
            : 'Portal restringe emissão de guia sem login (Tributo 300)',
          motivoDetalhado: liveRes.mensagemPortal,
          portalReferencia: `${liveRes.portalUrl} (${liveRes.sistema})`,
          portalUrl: liveRes.portalUrl,
          requisitoParaLiberar:
            'Autenticação do contribuinte no SIAT Campo Grande para liberar consulta/emissão do Tributo 300',
          titularesLista: city.titulares,
          imoveis: city.imoveis,
        });
        continue;
      }

      if (liveRes && !liveRes.chegouNaAbaGuias) {
        pushCityAndCnpjs({
          city,
          acessoStatus: 'SEM_ACESSO',
          status: 'SEM_ACESSO',
          hasInscricao,
          qtdImoveisComCadastro,
          valorTotal: 0,
          qtdGuias: 0,
          motivoCategoria: 'Cadastro não localizado no portal',
          motivoCurto: 'Não chegou à aba de guias com o código consultado',
          motivoDetalhado: liveRes.mensagemPortal,
          portalReferencia: `${liveRes.portalUrl} (${liveRes.sistema})`,
          requisitoParaLiberar: 'Informar um Nº Cadastro Prefeitura ou CPF/CNPJ válido no portal',
          titularesLista: city.titulares,
          imoveis: city.imoveis,
        });
        continue;
      }

      if (!liveRes || liveRes.status === 'SEM_GUIAS') {
        pushCityAndCnpjs({
          city,
          acessoStatus: 'COM_ACESSO',
          status: 'SEM_GUIAS',
          hasInscricao,
          qtdImoveisComCadastro,
          valorTotal: 0,
          qtdGuias: 0,
          motivoCategoria: 'Acesso integrado ao vivo',
          motivoCurto: 'Com acesso · Sem guias',
          motivoDetalhado:
            liveRes?.mensagemPortal ||
            `Portal oficial de ${city.nome}/${city.uf} conectado ao vivo até a aba de guias.`,
          portalReferencia: liveRes
            ? `${liveRes.portalUrl} (${liveRes.sistema})`
            : 'Portal Tributário Municipal',
          requisitoParaLiberar: 'Acesso liberado',
          titularesLista: city.titulares,
          imoveis: city.imoveis,
        });
        continue;
      }

      pushCityAndCnpjs({
        city,
        acessoStatus: 'COM_ACESSO',
        status: 'COM_GUIAS',
        hasInscricao,
        qtdImoveisComCadastro,
        valorTotal: liveRes.valorAPagar,
        qtdGuias: liveRes.qtdGuias,
        motivoCategoria: 'Acesso integrado ao vivo',
        motivoCurto: `Com acesso · ${liveRes.qtdGuias} ${liveRes.qtdGuias === 1 ? 'guia' : 'guias'} em aberto`,
        motivoDetalhado: liveRes.mensagemPortal,
        portalReferencia: `${liveRes.portalUrl} (${liveRes.sistema})`,
        portalUrl: liveRes.portalUrl,
        requisitoParaLiberar: 'Acesso liberado',
        titularesLista: city.titulares,
        imoveis: city.imoveis,
      });
      continue;
    }

    const template = getCityBlockerReason(city);
    const missingInscricaoOnPortalBlocker = !hasInscricao && Boolean(PORTAL_REASONS[city.id]);
    const motivoCurto = missingInscricaoOnPortalBlocker
      ? `Falta Nº Cadastro Prefeitura · ${template.motivoCurto.replace(/^Não chegou à aba de guias:\s*/i, '')}`
      : template.motivoCurto;
    const motivoDetalhado = missingInscricaoOnPortalBlocker
      ? `Além de faltar o Nº Cadastro Prefeitura (Inscrição Imobiliária) na planilha de ${city.nome}/${city.uf}, o portal oficial (${template.portalReferencia}) exige validação anti-robô para consulta.`
      : template.motivoDetalhado;
    const requisitoParaLiberar = missingInscricaoOnPortalBlocker
      ? `Informar Nº Cadastro Prefeitura (Inscrição) + ${template.requisitoParaLiberar}`
      : template.requisitoParaLiberar;

    pushCityAndCnpjs({
      city,
      acessoStatus: 'SEM_ACESSO',
      status: 'SEM_ACESSO',
      hasInscricao,
      qtdImoveisComCadastro,
      valorTotal: 0,
      qtdGuias: 0,
      motivoCategoria: template.motivoCategoria,
      motivoCurto,
      motivoDetalhado,
      portalReferencia: template.portalReferencia,
      requisitoParaLiberar,
      titularesLista: city.titulares,
      imoveis: city.imoveis,
    });
  }

  const motivoMap = new Map<string, MotivoBreakdownItem>();
  let cidadesComAcesso = 0;
  let cidadesSemAcesso = 0;
  let totalImoveis = 0;
  let totalImoveisComCadastro = 0;
  let imoveisComAcesso = 0;
  let imoveisSemAcesso = 0;
  let totalCnpjs = 0;
  let cnpjsComAcesso = 0;
  let cnpjsSemAcesso = 0;
  let semAcessoComInscricao = 0;
  let semAcessoSemInscricao = 0;

  for (const item of cityConsultas) {
    const imCount = item.imoveis.length;
    const cnpjCount = item.titularesLista.length;
    totalImoveis += imCount;
    totalImoveisComCadastro += item.qtdImoveisComCadastro;
    totalCnpjs += cnpjCount;

    if (item.acessoStatus === 'COM_ACESSO') {
      cidadesComAcesso += 1;
      imoveisComAcesso += imCount;
      cnpjsComAcesso += cnpjCount;
    } else {
      cidadesSemAcesso += 1;
      imoveisSemAcesso += imCount;
      cnpjsSemAcesso += cnpjCount;
      if (item.hasInscricao) semAcessoComInscricao += 1;
      else semAcessoSemInscricao += 1;

      const groupMeta = getMotivoGroupMeta(item.motivoCategoria);
      const cur = motivoMap.get(item.motivoCategoria) ?? {
        motivo: item.motivoCategoria,
        estrategia: groupMeta.estrategia,
        estrategiaLabel: groupMeta.estrategiaLabel,
        resumoGrupo: groupMeta.resumoGrupo,
        cidadesCount: 0,
        semInscricaoCount: 0,
        imoveisCount: 0,
        cnpjsCount: 0,
        parcialCount: 0,
        valorParcialTotal: 0,
      };
      cur.cidadesCount += 1;
      if (!item.hasInscricao) cur.semInscricaoCount += 1;
      cur.imoveisCount += imCount;
      cur.cnpjsCount += cnpjCount;
      if (item.hasValorParcial && item.valorTotal > 0) {
        cur.parcialCount += 1;
        cur.valorParcialTotal = Math.round((cur.valorParcialTotal + item.valorTotal) * 100) / 100;
      }
      motivoMap.set(item.motivoCategoria, cur);
    }
  }

  const motivoBreakdown = Array.from(motivoMap.values()).sort(
    (a, b) => b.cidadesCount - a.cidadesCount || a.motivo.localeCompare(b.motivo, 'pt-BR'),
  );

  return {
    cityConsultas,
    cnpjConsultas,
    motivoCategorias: motivoBreakdown.map((m) => m.motivo),
    overview: {
      totalCidades: cityConsultas.length,
      cidadesComAcesso,
      cidadesSemAcesso,
      totalImoveis,
      totalImoveisComCadastro,
      imoveisComAcesso,
      imoveisSemAcesso,
      totalCnpjs,
      cnpjsComAcesso,
      cnpjsSemAcesso,
      semAcessoComInscricao,
      semAcessoSemInscricao,
      motivoBreakdown,
    },
  };
}
