import { CITIES, type CityEntry } from '../../src/data/cities.ts';
import { cityHasInscricao, getCityBlockerReason } from '../../src/data/consultasFalhas.ts';
import { buildDirectPortalUrl, extractPortalUrlFromReference } from '../../src/utils/portalUrls.ts';
import type { ChallengeType } from './challengeDetector.ts';

export type AutomacaoClassificacao = 'AUTOMATICA' | 'SEMIAUTOMATICA' | 'PENDENTE';

export type ConsultaPortalTipo =
  | 'API_OFICIAL'
  | 'FORMULARIO_PUBLICO'
  | 'SPA_CONTRIBUINTE'
  | 'SISTEMA_AUTENTICADO'
  | 'PORTAL_INSTITUCIONAL'
  | 'SEM_CADASTRO';

export type ExecutionRouteMode =
  | 'NUVEM_OK'
  | 'REDE_BRASIL_NECESSARIA'
  | 'MANUTENCAO_MONITORADA';

export interface CityAutomationSpec {
  cityId: string;
  nome: string;
  uf: string;
  portalUrl: string | null;
  fallbackUrls?: string[];
  executionMode?: ExecutionRouteMode;
  plataforma: string;
  consultaTipo: ConsultaPortalTipo;
  camposObrigatorios: string[];
  captchaTipo: ChallengeType;
  exigeAutenticacao: boolean;
  motivoFalhaAtual: string;
  possibilidadeAutomacao: string;
  estrategiaRecomendada: string;
  classificacao: AutomacaoClassificacao;
  seletoresEsperados: string[];
  hasInscricao: boolean;
  isPartialConnected?: boolean;
}

interface RawSpecOverride {
  portalUrl: string;
  fallbackUrls?: string[];
  executionMode?: ExecutionRouteMode;
  plataforma: string;
  consultaTipo: ConsultaPortalTipo;
  camposObrigatorios: string[];
  captchaTipo: ChallengeType;
  exigeAutenticacao: boolean;
  possibilidadeAutomacao: string;
  estrategiaRecomendada: string;
  classificacao: AutomacaoClassificacao;
  seletoresEsperados: string[];
  isPartialConnected?: boolean;
}

const ipmCaptcha = (host: string, requireAuth = false): RawSpecOverride => ({
  portalUrl: `https://${host}/autoatendimento/servicos/guias-de-iptu`,
  plataforma: 'IPM Atende.Net',
  consultaTipo: requireAuth ? 'SISTEMA_AUTENTICADO' : 'SPA_CONTRIBUINTE',
  camposObrigatorios: requireAuth
    ? ['Inscrição / Cadastro Imobiliário', 'Login / Senha municipal ou Gov.br']
    : ['Inscrição / Cadastro Imobiliário', 'Validação reCAPTCHA'],
  captchaTipo: requireAuth ? 'AUTH_REQUIRED' : 'RECAPTCHA_V2',
  exigeAutenticacao: requireAuth,
  possibilidadeAutomacao: requireAuth
    ? 'Requer autenticação legítima ou API oficial IPM.'
    : 'Semiautomática: navegação e pré-preenchimento assistidos após validação humana do reCAPTCHA.',
  estrategiaRecomendada: requireAuth
    ? '1) Verificar API oficial IPM. 2) Reutilizar sessão autenticada autorizada quando permitido. 3) Consulta assistida.'
    : '1) Verificar API oficial IPM. 2) Solicitar validação humana do reCAPTCHA no navegador oficial e prosseguir com leitura/exportação.',
  classificacao: requireAuth ? 'PENDENTE' : 'SEMIAUTOMATICA',
  seletoresEsperados: ['iptu', 'autoatendimento', 'atende'],
});

const megasoftCaptcha = (host: string): RawSpecOverride => ({
  portalUrl: `https://${host}`,
  plataforma: 'Megasoft Serviços',
  consultaTipo: 'SPA_CONTRIBUINTE',
  camposObrigatorios: ['Nº Cadastro Prefeitura', 'Validação reCAPTCHA v3'],
  captchaTipo: 'RECAPTCHA_V3',
  exigeAutenticacao: false,
  possibilidadeAutomacao:
    'Semiautomática: exige execução legítima do reCAPTCHA v3 no navegador do usuário ou convênio/API oficial.',
  estrategiaRecomendada:
    '1) Solicitar API/convênio oficial Megasoft. 2) Caso indisponível, abrir portal oficial com link direto para validação humana.',
  classificacao: 'SEMIAUTOMATICA',
  seletoresEsperados: ['iptu', 'megasoft', 'cadastro'],
});

const bethaCloudMigrated = (
  cloudSubdomain: string,
  uf: string,
  legacyCdwebUrl: string,
  extraFallbacks: string[] = [],
): RawSpecOverride => ({
  portalUrl: `https://${cloudSubdomain}.${uf.toLowerCase()}.betha.cloud/`,
  fallbackUrls: [legacyCdwebUrl, ...extraFallbacks],
  executionMode: 'NUVEM_OK',
  plataforma: 'Betha Cloud (Portal do Cidadão)',
  consultaTipo: 'SISTEMA_AUTENTICADO',
  camposObrigatorios: ['Token OAuth Betha Cloud / Login do contribuinte', 'Inscrição Imobiliária'],
  captchaTipo: 'AUTH_REQUIRED',
  exigeAutenticacao: true,
  possibilidadeAutomacao:
    'Módulo Betha Cloud ativo (HTTP 200 em ~200ms, sem timeout). Backend oficial exige autenticação (HTTP 401 sem token).',
  estrategiaRecomendada:
    '1) Configurar API Betha Cloud (OAuth + user-access). 2) Acessar via login/Gov.br no Portal do Cidadão.',
  classificacao: 'PENDENTE',
  seletoresEsperados: ['portal do cidadão', 'betha', 'tributos'],
});

const coplanCaptcha = (slug: string): RawSpecOverride => ({
  portalUrl: `https://www.gp.srv.br/tributario/${slug}/portal_serv_servico?7,61`,
  plataforma: 'Coplan (gp.srv.br)',
  consultaTipo: 'FORMULARIO_PUBLICO',
  camposObrigatorios: ['Nº Cadastro Prefeitura', 'CAPTCHA de imagem (vVALOR_IMAGEM)'],
  captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
  exigeAutenticacao: false,
  possibilidadeAutomacao:
    'Semiautomática: formulário público acessível, porém requer digitação humana do CAPTCHA de imagem.',
  estrategiaRecomendada:
    '1) Solicitar API oficial Coplan/prefeitura. 2) Abrir o link direto para preenchimento humano do CAPTCHA.',
  classificacao: 'SEMIAUTOMATICA',
  seletoresEsperados: ['iptu', 'portal_serv', 'vvalor_imagem'],
});

/**
 * Registro explícito dos 57 municípios com bloqueio de portal + 1 parcial (Campo Grande/MS).
 * As 20 cidades totalmente operacionais + Florianópolis NÃO são alteradas por este módulo.
 */
const EXPLICIT_SPECS: Record<string, RawSpecOverride> = {
  // Parcialmente conectado (emissão Tributo 300 exige login)
  'campo-grande-ms': {
    portalUrl:
      'https://siatportal.campogrande.ms.gov.br/dsf_cgr_gtm/por/extratodebitoportalcon.do?evento=x&modoJanelaPlc=popup',
    plataforma: 'DSF / SIAT Campo Grande',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['Inscrição Imobiliária ou CPF/CNPJ', 'Sessão autenticada para Tributo 300'],
    captchaTipo: 'AUTH_REQUIRED',
    exigeAutenticacao: true,
    possibilidadeAutomacao:
      'Semiautomática: extrai valores parciais automaticamente; emissão integral do Tributo 300 exige login no SIAT.',
    estrategiaRecomendada:
      'Manter conector ativo para extrato parcial e usar sessão autenticada autorizada para emitir Tributo 300.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['extratodebitoportalcon', 'siat', 'cadastro'],
    isPartialConnected: true,
  },

  // --- CAPTCHA / reCAPTCHA (28 cidades) ---
  'concordia-sc': ipmCaptcha('concordia.atende.net'),
  'videira-sc': ipmCaptcha('videira.atende.net'),
  'biguacu-sc': ipmCaptcha('bigua.atende.net'),
  'xanxere-sc': ipmCaptcha('xanxere.atende.net'),
  'guaruja-do-sul-sc': ipmCaptcha('guarujadosul.atende.net'),
  'rio-verde-go': megasoftCaptcha('rioverde.megasoftservicos.com.br'),
  'jatai-go': megasoftCaptcha('jatai.megasoftservicos.com.br'),
  'mineiros-go': megasoftCaptcha('mineiros.megasoftservicos.com.br'),
  'buriti-alegre-go': megasoftCaptcha('buritialegre.megasoftservicos.com.br'),
  'itumbiara-go': megasoftCaptcha('itumbiara.megasoftservicos.com.br'),
  'lajeado-rs': megasoftCaptcha('lajeado.megasoftservicos.com.br'),
  'campo-verde-mt': coplanCaptcha('campoverde'),
  'campo-novo-do-parecis-mt': coplanCaptcha('camponovodoparecis'),
  'cuiaba-mt': {
    portalUrl: 'https://portalfazenda.cuiaba.mt.gov.br',
    plataforma: 'Portal Fazenda Cuiabá',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária', 'CAPTCHA (hdnTokenCaptcha)'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Semiautomática: exige validação humana do CAPTCHA no navegador.',
    estrategiaRecomendada:
      '1) Solicitar API oficial à Fazenda Cuiabá. 2) Consulta assistida com resolução humana do CAPTCHA.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['filtrarguias', 'hdntokencaptcha', 'iptu'],
  },
  'arroio-do-meio-rs': {
    portalUrl: 'https://portal.arroiodomeiors.com.br',
    plataforma: 'Multi24',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['CPF/CNPJ', 'Senha', 'CAPTCHA de imagem'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: true,
    possibilidadeAutomacao: 'Semiautomática: exige login autorizado + CAPTCHA visual.',
    estrategiaRecomendada:
      '1) Confirmar integração oficial Multi24. 2) Acesso assistido com login do contribuinte e CAPTCHA humano.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['multi24', 'captcha', 'cpf'],
  },
  'sao-paulo-sp': {
    portalUrl: 'https://damspiptu.prefeitura.sp.gov.br/',
    plataforma: 'DAMSP 2ª Via Simplificada / DUC',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['SQL (Número do Contribuinte)', 'CAPTCHA visual/áudio (GerarCaptcha)'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Semiautomática: dispensa Gov.br na 2ª via simplificada, mas exige CAPTCHA visual. Atenção: cadeia TLS incompleta no servidor atual (UNABLE_TO_VERIFY_LEAF_SIGNATURE).',
    estrategiaRecomendada:
      '1) Avaliar API/DUC corporativo com Senha Web/e-CNPJ. 2) Consulta assistida no navegador para os 21 SQLs.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['sql', 'gerarcaptcha', 'damsp'],
  },
  'campinas-sp': {
    portalUrl: 'https://iptu.campinas.sp.gov.br/boleto.php',
    plataforma: 'IMA / IPTU Campinas',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Código Cartográfico', 'CAPTCHA visual alfanumérico'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Semiautomática: exige CAPTCHA visual; também apresentou timeout intermitente via servidor.',
    estrategiaRecomendada:
      '1) Solicitar integração oficial via IMA Campinas. 2) Consulta assistida no navegador.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['cartogr', 'captcha', 'iptu'],
  },
  'itajai-sc': {
    portalUrl: 'https://iptu.itajai.sc.gov.br/',
    plataforma: 'E-IPTU Público Itajaí',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária', 'CAPTCHA visual (4 caracteres)'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Semiautomática: exige preenchimento humano de CAPTCHA visual.',
    estrategiaRecomendada:
      '1) Consultar disponibilidade de API oficial / Gov.br. 2) Consulta assistida no navegador.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['codigo-imagem', 'inscricao', 'iptu'],
  },
  'passo-fundo-rs': {
    portalUrl: 'https://grp.pmpf.rs.gov.br/grp/',
    plataforma: 'GRP Passo Fundo',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['Cadastro Imobiliário', 'Login', 'CAPTCHA'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: true,
    possibilidadeAutomacao: 'Semiautomática: requer autenticação e resolução humana de CAPTCHA.',
    estrategiaRecomendada:
      '1) Verificar API oficial GRP. 2) Consulta assistida autenticada.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['grp', 'captcha', 'login'],
  },
  'salvador-ba': {
    portalUrl:
      'https://servicosweb.sefaz.salvador.ba.gov.br/sistema/dam/IPTU_TL/servicos_DamIptuTL.asp?Tipo=D',
    plataforma: 'SEFAZ Salvador',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária', 'Google reCAPTCHA v3'],
    captchaTipo: 'RECAPTCHA_V3',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Semiautomática: endpoint ativo (HTTP 200), mas exige execução legítima de Google reCAPTCHA v3.',
    estrategiaRecomendada:
      '1) Verificar API/serviço corporativo SEFAZ Salvador. 2) Consulta assistida no navegador.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['grecaptcha', 'iptu', 'dam'],
  },
  'toledo-pr': {
    portalUrl:
      'https://equiplano.toledo.pr.gov.br:7443/contribuinte/#/stmIptu2Via/iptuSegundaVia',
    plataforma: 'Equiplano',
    consultaTipo: 'SPA_CONTRIBUINTE',
    camposObrigatorios: ['Cadastro Imobiliário', 'reCAPTCHA (2ª via) ou Login (débitos)'],
    captchaTipo: 'RECAPTCHA_V2',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Semiautomática: SPA Equiplano acessível (HTTP 200), mas exige reCAPTCHA na 2ª via e login em débitos.',
    estrategiaRecomendada:
      '1) Verificar API/credencial Equiplano. 2) Consulta assistida com reCAPTCHA humano ou login.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['portal do contribuinte', 'equiplano', 'app-root'],
  },
  'francisco-beltrao-pr': {
    portalUrl:
      'https://franciscobeltraopr.equiplano.com.br:7035/contribuinte/#/stmIptu2Via/iptuSegundaVia',
    plataforma: 'Equiplano',
    consultaTipo: 'SPA_CONTRIBUINTE',
    camposObrigatorios: ['Cadastro Imobiliário', 'reCAPTCHA (2ª via) ou Login (débitos)'],
    captchaTipo: 'RECAPTCHA_V2',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Semiautomática: exige reCAPTCHA no endpoint /iptu/segunda-via ou login em /debitos.',
    estrategiaRecomendada:
      '1) Verificar API oficial Equiplano. 2) Consulta assistida no portal oficial.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['portal do contribuinte', 'equiplano', 'app-root'],
  },
  'recife-pe': {
    portalUrl: 'https://recifeemdia.recife.pe.gov.br/emitirDamIptu',
    plataforma: 'Recife em Dia (SFIN)',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['Inscrição Sequencial', 'Login', 'Google reCAPTCHA'],
    captchaTipo: 'RECAPTCHA_V2',
    exigeAutenticacao: true,
    possibilidadeAutomacao: 'Semiautomática: exige reCAPTCHA e login no Recife em Dia.',
    estrategiaRecomendada:
      '1) Solicitar API oficial Emprel/SEFIN Recife. 2) Consulta assistida autenticada.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['recaptcha', 'emitirdamiptu', 'sfin'],
  },
  'ivoti-rs': {
    portalUrl: 'https://ivoti.multi24h.com.br/multi24/sistemas/portal/',
    plataforma: 'Multi24',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Nº Cadastro Prefeitura', 'CAPTCHA visual'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Semiautomática: exige resolução humana do CAPTCHA visual.',
    estrategiaRecomendada:
      '1) Verificar API oficial Multi24. 2) Consulta assistida no portal oficial.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['multi24', 'captcha', 'iptu'],
  },
  'tatui-sp': {
    portalUrl: 'https://portal.tatui.sp.gov.br/cidadao',
    plataforma: 'Portal do Cidadão Tatuí',
    consultaTipo: 'SPA_CONTRIBUINTE',
    camposObrigatorios: ['Inscrição Imobiliária', 'Cloudflare Turnstile'],
    captchaTipo: 'CLOUDFLARE_TURNSTILE',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Semiautomática: protegido por desafio Cloudflare Turnstile.',
    estrategiaRecomendada:
      '1) Verificar API oficial ou convênio. 2) Verificação humana do desafio Turnstile no navegador oficial.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['turnstile', 'cidadao', 'iptu'],
  },
  'catanduvas-sc': {
    portalUrl: 'https://cidadao.e-publica.net/cidadao/catanduvas/portal/home',
    plataforma: 'e-Pública',
    consultaTipo: 'SPA_CONTRIBUINTE',
    camposObrigatorios: ['Inscrição Imobiliária', 'Google reCAPTCHA'],
    captchaTipo: 'RECAPTCHA_V2',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Semiautomática: portal e-Pública exige token reCAPTCHA.',
    estrategiaRecomendada:
      '1) Solicitar API oficial e-Pública. 2) Consulta assistida no navegador.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['e-publica', 'recaptcha', 'cidadao'],
  },
  'caraguatatuba-sp': {
    portalUrl:
      'https://caraguatatuba.geosiap.net.br/pmcaraguatatuba/websis/siapegov/pagamento_online/index.php',
    plataforma: 'Geosiap / Siap e-GOV',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Nº Cadastro Prefeitura', 'CAPTCHA imagem/áudio'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Semiautomática: exige resolução humana do CAPTCHA de imagem.',
    estrategiaRecomendada:
      '1) Solicitar API oficial Geosiap. 2) Consulta assistida no portal oficial.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['siapegov', 'captcha', 'pagamento'],
  },
  'jundiai-sp': {
    portalUrl: 'https://web21.cijun.sp.gov.br/PMJ/SW/segundaviaiptu.aspx',
    plataforma: 'CIJUN',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária', 'Google reCAPTCHA'],
    captchaTipo: 'RECAPTCHA_V2',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Semiautomática: ambas as rotas (2ª via e débitos) exigem reCAPTCHA.',
    estrategiaRecomendada:
      '1) Solicitar API oficial CIJUN/PMJ. 2) Consulta assistida no navegador.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['recaptchakey', 'iptu', 'cijun'],
  },

  // --- Betha CdWeb diretos (fallback Betha Cloud) ---
  'lucas-do-rio-verde-mt': {
    ...bethaCloudMigrated(
      'lucasdorioverde',
      'mt',
      'https://e-gov.betha.com.br/cdweb/resource.faces?params=H-q7s3flArKrOD2DH3bTnQ==',
    ),
    portalUrl: 'https://e-gov.betha.com.br/cdweb/resource.faces?params=H-q7s3flArKrOD2DH3bTnQ==',
    fallbackUrls: ['https://lucasdorioverde.mt.betha.cloud/', 'https://lucasdorioverde.mt.gov.br/'],
  },
  'capinzal-sc': {
    portalUrl: 'https://e-gov.betha.com.br/cdweb/resource.faces?params=zF8ANHZyD2mPiu3_LW4Cpw==',
    fallbackUrls: ['https://capinzal.sc.betha.cloud/'],
    executionMode: 'MANUTENCAO_MONITORADA',
    plataforma: 'Betha CdWeb (desativado)',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['Inscrição Imobiliária'],
    captchaTipo: 'MAINTENANCE_OR_UNAVAILABLE',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Portal informado como desativado; aguardando novo endereço oficial.',
    estrategiaRecomendada: 'Confirmar novo portal junto à Prefeitura de Capinzal.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', 'capinzal'],
  },
  'erval-velho-sc': {
    ...bethaCloudMigrated(
      'ervalvelho',
      'sc',
      'https://e-gov.betha.com.br/cdweb/resource.faces?params=J8CtPCjJE1xp9Zu1B47x3g==',
    ),
    portalUrl: 'https://e-gov.betha.com.br/cdweb/resource.faces?params=J8CtPCjJE1xp9Zu1B47x3g==',
    fallbackUrls: ['https://ervalvelho.sc.betha.cloud/'],
  },
  'quilombo-sc': {
    ...bethaCloudMigrated(
      'quilombo',
      'sc',
      'https://e-gov.betha.com.br/cdweb/resource.faces?params=FaNitdiF6pi0AmZRcWFxoA==',
    ),
    portalUrl: 'https://e-gov.betha.com.br/cdweb/resource.faces?params=FaNitdiF6pi0AmZRcWFxoA==',
    fallbackUrls: ['https://quilombo.sc.betha.cloud/'],
  },
  'ribeirao-das-neves-mg': {
    portalUrl: 'https://e-gov.betha.com.br/cdweb/03114-578/contribuinte/rel_guiaiptu.faces',
    fallbackUrls: [
      'https://ribeiraodasneves.mg.betha.cloud/',
      'https://fazenda.ribeiraodasneves.mg.gov.br/',
    ],
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'Betha CdWeb (Guia IPTU)',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária'],
    captchaTipo: 'NONE',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Rota direta rel_guiaiptu.faces (sem login) validada por inscrição em rede brasileira; encaminhada à fila BR por timeout em IP estrangeiro.',
    estrategiaRecomendada:
      'Executar scripts/coletor-local-br.ts em rede brasileira ou abrir link direto no navegador.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['inscricao', 'guia', 'iptu', 'betha'],
  },
  'braco-do-norte-sc': {
    ...bethaCloudMigrated(
      'bracodonorte',
      'sc',
      'https://e-gov.betha.com.br/cdweb/03114-578/contribuinte/rel_guiadiversas.faces',
    ),
    portalUrl: 'https://e-gov.betha.com.br/cdweb/03114-578/contribuinte/rel_guiadiversas.faces',
    fallbackUrls: ['https://bracodonorte.sc.betha.cloud/'],
  },
  'bauru-sp': {
    portalUrl: 'https://tributario.bauru.sp.gov.br/loginWeb.jsp?execobj=ServicosWebSite',
    fallbackUrls: ['https://tributario.bauru.sp.gov.br/'],
    plataforma: 'Sistema Tributário Bauru (TBW)',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária', 'CAPTCHA de imagem'],
    captchaTipo: 'CAPTCHA_IMAGEM_MUNICIPAL',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Sem login (HTTP 200); aba pública "carne seg via imob" exige CAPTCHA de imagem.',
    estrategiaRecomendada: 'Resolver CAPTCHA de imagem no navegador.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['iptu', 'bauru', 'captcha'],
  },
  'nova-mutum-mt': coplanCaptcha('novamutum'),
  'embu-das-artes-sp': {
    portalUrl: 'https://cidadeembudasartes.sp.gov.br/servicos/iptu/',
    fallbackUrls: ['https://embudasartes.obaratec.com.br/ords/embu01/r/siarhv2/portal-web/'],
    executionMode: 'MANUTENCAO_MONITORADA',
    plataforma: 'Obaratec SIARHv2 / PM Embu das Artes',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária'],
    captchaTipo: 'NONE',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Obaratec entrou em loop de redirecionamento no servidor (precisa de navegador/cookie).',
    estrategiaRecomendada: 'Abrir pela página oficial de IPTU no navegador.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', 'obaratec', 'portal'],
  },
  'londrina-pr': {
    portalUrl: 'https://www2.londrina.pr.gov.br/sistemas/iptu/segundavia/',
    fallbackUrls: ['https://portal.londrina.pr.gov.br/'],
    executionMode: 'MANUTENCAO_MONITORADA',
    plataforma: 'PM Londrina (2ª Via Online)',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária'],
    captchaTipo: 'MAINTENANCE_OR_UNAVAILABLE',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Em monitoramento: endpoint 2ª via responde HTTP 200 com aviso oficial de encerramento de exercício.',
    estrategiaRecomendada:
      'Reexecutar failover/checagem periódica até a reabertura oficial pela Prefeitura de Londrina.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['inscricao', 'form', 'boleto'],
  },
  'sao-caetano-do-sul-sp': {
    portalUrl:
      'https://webpref.saocaetanodosul.sp.gov.br/tbw/loginWeb.jsp?execobj=ServicosWebSite',
    fallbackUrls: ['https://portal.saocaetanodosul.sp.gov.br'],
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'TBW São Caetano do Sul',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Cadastro / Inscrição Imobiliária'],
    captchaTipo: 'NONE',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'URL oficial TBW mapeada; encaminhada para a fila do Coletor em Rede Brasileira por timeout em IP estrangeiro.',
    estrategiaRecomendada:
      'Executar scripts/coletor-local-br.ts em rede brasileira ou solicitar API oficial à prefeitura.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', 'tbw', 'saocaetanodosul'],
  },
  'varzea-grande-mt': {
    portalUrl: 'https://vg.abaco.com.br/eagata/servlet/hwtportaldam?1',
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'Ábaco Portal DAM (eAgata)',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Imobiliária'],
    captchaTipo: 'NONE',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Rota direta hwtportaldam?1 (sem login) validada em rede brasileira; encaminhada à fila BR por timeout em IP estrangeiro.',
    estrategiaRecomendada:
      'Executar scripts/coletor-local-br.ts em rede brasileira ou abrir link direto no navegador.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['abaco', 'hwtportaldam', 'iptu'],
  },

  // --- Exige login / Gov.br ou sessão autenticada (9 cidades) ---
  'carambei-pr': {
    ...ipmCaptcha('carambei.atende.net', true),
    portalUrl: 'https://carambei.atende.net/autoatendimento/servicos/guias-de-iptu/detalhar/1',
    fallbackUrls: ['https://carambei.atende.net/autoatendimento/servicos/guias-de-iptu'],
  },
  'castro-pr': {
    ...ipmCaptcha('castro.atende.net', true),
    portalUrl: 'https://castro.atende.net/autoatendimento/servicos/guias-de-iptu/detalhar/1',
    fallbackUrls: ['https://castro.atende.net/autoatendimento/servicos/guias-de-iptu'],
  },
  'uberlandia-mg': {
    portalUrl: 'https://segundavia.uberlandia.mg.gov.br/iptu',
    fallbackUrls: ['https://segundavia.uberlandia.mg.gov.br/'],
    plataforma: 'Segunda Via Uberlândia',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Inscrição Cadastral', 'Google reCAPTCHA'],
    captchaTipo: 'RECAPTCHA_V2',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Sem login por imóvel (HTTP 200); exige Google reCAPTCHA.',
    estrategiaRecomendada: 'Resolver reCAPTCHA no navegador.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['iptu', 'uberlandia', 'segundavia'],
  },
  'porto-alegre-rs': {
    portalUrl: 'https://guiaiptu.portoalegre.rs.gov.br/',
    fallbackUrls: ['https://prefeitura.poa.br/smf/iptu'],
    plataforma: 'Guias de IPTU/TCL Porto Alegre',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['Inscrição Imobiliária', 'Gov.br / CPF-CNPJ'],
    captchaTipo: 'AUTH_REQUIRED',
    exigeAutenticacao: true,
    possibilidadeAutomacao: 'Rota direta oficial ativa (HTTP 200); API sat-proxy retorna HTTP 401 sem SSO Gov.br.',
    estrategiaRecomendada: 'Consulta via Guia IPTU Porto Alegre / Gov.br.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', 'gov.br', 'poa'],
  },
  'caxias-do-sul-rs': {
    portalUrl: 'https://caxias.rs.gov.br/servicos/receita/iptu/boletos',
    fallbackUrls: ['https://caxias.rs.gov.br'],
    plataforma: 'Boletos IPTU Caxias do Sul',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['Inscrição Imobiliária', 'Login Gov.br'],
    captchaTipo: 'AUTH_REQUIRED',
    exigeAutenticacao: true,
    possibilidadeAutomacao: 'Rota direta oficial de boletos IPTU de Caxias do Sul.',
    estrategiaRecomendada: 'Acesso via login Gov.br ou inscrição + CPF/CNPJ.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', 'caxias', 'boletos'],
  },
  'marau-rs': {
    portalUrl: 'https://marau.msgestaopublica.app.br/portalservicos/carne?menu=5',
    fallbackUrls: ['https://marau.msgestaopublica.app.br/portalservicos/consulta-debito?menu=3'],
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'MS Gestão Pública (Cloudflare WAF)',
    consultaTipo: 'SPA_CONTRIBUINTE',
    camposObrigatorios: ['Cadastro Imobiliário / CPF-CNPJ'],
    captchaTipo: 'WAF_BLOCK',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Rota oficial MS Gestão Pública protegida por Cloudflare HTTP 403 em IP estrangeiro; adicionada à fila BR.',
    estrategiaRecomendada: 'Executar coletor em rede brasileira ou abrir no navegador.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['carne', 'portalservicos', 'debito'],
  },
  'itabuna-ba': {
    portalUrl:
      'https://gpi07.cloud.el.com.br/ServerExec/acessoBase/?idPortal=fcfe02ce-6ae8-4278-8dae-9e220e91532b&idFunc=fdac3fee-18d1-4d43-816b-e2792e692b45',
    plataforma: 'EL GPI - Gestão Pública Integrada',
    consultaTipo: 'SPA_CONTRIBUINTE',
    camposObrigatorios: ['Inscrição Imobiliária', 'Sessão interativa (JavaScript)'],
    captchaTipo: 'AUTH_REQUIRED',
    exigeAutenticacao: true,
    possibilidadeAutomacao:
      'Rota direta EL GPI ativa (HTTP 200); aplicação exige navegador com JavaScript e sessão interativa.',
    estrategiaRecomendada:
      '1) Consulta assistida pelo link direto EL GPI no navegador. 2) Solicitar API oficial à SEFAZ Itabuna.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['gpi', 'itabuna', 'el.com.br'],
  },
  'ponta-grossa-pr': {
    portalUrl: 'https://pontagrossa.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    plataforma: 'Elotech Oxy',
    consultaTipo: 'SPA_CONTRIBUINTE',
    camposObrigatorios: ['Cadastro Geral / CPF-CNPJ'],
    captchaTipo: 'WAF_BLOCK',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'HTML abre (HTTP 200), mas API /consulta-debitos retorna HTTP 403 Forbidden.',
    estrategiaRecomendada:
      'Confirmar ativação do módulo público Elotech ou endpoint oficial alternativo com a Prefeitura.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['portal-contribuinte', 'elotech', 'debitos'],
  },
  'dois-vizinhos-pr': {
    portalUrl: 'https://doisvizinhospr.equiplano.com.br:7068/contribuinte/#/stmIptu2Via/iptuSegundaVia',
    fallbackUrls: ['https://doisvizinhospr.equiplano.com.br:7068/contribuinte/'],
    plataforma: 'Equiplano',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Cadastro Imobiliário', 'Google reCAPTCHA'],
    captchaTipo: 'RECAPTCHA_V2',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Rota direta pública de 2ª via Equiplano; exige Google reCAPTCHA.',
    estrategiaRecomendada: 'Resolver reCAPTCHA no navegador.',
    classificacao: 'SEMIAUTOMATICA',
    seletoresEsperados: ['equiplano', 'contribuinte', 'recaptcha'],
  },

  // --- WAF / HTTP 403 (encaminhados ao Coletor em Rede Brasileira) ---
  'rio-de-janeiro-rj': {
    portalUrl: 'https://carioca.rio/tema/iptu/',
    fallbackUrls: ['https://prefeitura.rio/'],
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'Carioca Digital (WAF)',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['Inscrição Imobiliária', 'Sessão liberada / Gov.br'],
    captchaTipo: 'WAF_BLOCK',
    exigeAutenticacao: true,
    possibilidadeAutomacao: 'WAF bloqueia IP estrangeiro; incluído na fila do Coletor em Rede Brasileira.',
    estrategiaRecomendada:
      'Executar coletor em rede brasileira ou abrir no navegador com Gov.br.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['carioca', 'iptu', 'inscricao'],
  },
  'curitiba-pr': {
    portalUrl: 'https://iptu-dam.curitiba.pr.gov.br',
    fallbackUrls: ['https://cnd-cidadao.curitiba.pr.gov.br/'],
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'SMF Curitiba (Akamai WAF + CAPTCHA)',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['Indicação Fiscal', 'CAPTCHA / Gov.br'],
    captchaTipo: 'WAF_BLOCK',
    exigeAutenticacao: true,
    possibilidadeAutomacao:
      'Akamai EdgeSuite bloqueia servidor em nuvem (HTTP 403). CND disponível via Infosimples; IPTU na fila BR.',
    estrategiaRecomendada:
      'Executar coletor em rede brasileira ou usar Infosimples para CND fiscal.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', 'curitiba', 'dam'],
  },
  'herval-d-oeste-sc': {
    ...bethaCloudMigrated(
      'hervaldoeste',
      'sc',
      'https://e-gov.betha.com.br/cdweb/resource.faces?params=Vx0W3D5bz5EFa0cHIa63yA==',
    ),
    portalUrl: 'https://e-gov.betha.com.br/cdweb/resource.faces?params=Vx0W3D5bz5EFa0cHIa63yA==',
    fallbackUrls: ['https://hervaldoeste.sc.betha.cloud/'],
  },
  'rio-claro-sp': {
    portalUrl: 'https://grp.rioclaro.sp.gov.br/cgi-bin/nwwcgi/PLP/CIDADAO',
    fallbackUrls: ['https://grp.rioclaro.sp.gov.br/', 'https://rioclaro.sp.gov.br/'],
    executionMode: 'MANUTENCAO_MONITORADA',
    plataforma: 'CONSIST GRP Rio Claro',
    consultaTipo: 'PORTAL_INSTITUCIONAL',
    camposObrigatorios: ['Código reduzido / referência cadastral'],
    captchaTipo: 'MAINTENANCE_OR_UNAVAILABLE',
    exigeAutenticacao: false,
    possibilidadeAutomacao:
      'Endpoint direto responde HTTP 200 sem WAF, porém atualmente exibe "Página em Construção".',
    estrategiaRecomendada:
      'Monitorar reabertura via verificar-failover ou consultar no Atende Fácil.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['consist', 'grp', 'cidadao'],
  },
  'viana-es': {
    portalUrl: 'https://www.viana.es.gov.br',
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'Cloudflare WAF',
    consultaTipo: 'PORTAL_INSTITUCIONAL',
    camposObrigatorios: ['Inscrição Imobiliária'],
    captchaTipo: 'WAF_BLOCK',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Cloudflare bloqueia IP de nuvem; incluído na fila do Coletor em Rede Brasileira.',
    estrategiaRecomendada: 'Executar coletor em rede brasileira para obter URL direta do STB.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', 'viana', 'tributos'],
  },
  'benevides-pa': {
    portalUrl: 'https://benevides.desenvolvecidade.com.br/iptu',
    fallbackUrls: ['https://www.benevides.pa.gov.br/'],
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'DesenvolveCidade',
    consultaTipo: 'SISTEMA_AUTENTICADO',
    camposObrigatorios: ['CIF / Inscrição Cartográfica', 'Credenciamento no portal'],
    captchaTipo: 'WAF_BLOCK',
    exigeAutenticacao: true,
    possibilidadeAutomacao:
      'HTTP 403 em servidor em nuvem; incluído na fila do Coletor em Rede Brasileira.',
    estrategiaRecomendada: 'Executar coletor em rede brasileira + credenciamento DesenvolveCidade.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', 'desenvolvecidade', 'login'],
  },
  'itaitinga-ce': {
    portalUrl: 'https://itaitinga.ssinformatica.net/portal/web/certidao/contribuinte/documento',
    fallbackUrls: ['https://itaitinga.ssinformatica.net/portal/'],
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'SSInformática',
    consultaTipo: 'FORMULARIO_PUBLICO',
    camposObrigatorios: ['Nº Cadastro Prefeitura / CPF-CNPJ'],
    captchaTipo: 'WAF_BLOCK',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'HTTP 403 em servidor em nuvem; incluído na fila do Coletor em Rede Brasileira.',
    estrategiaRecomendada: 'Executar coletor em rede brasileira ou solicitar API à SSInformática.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['ssinformatica', 'certidao', 'contribuinte'],
  },

  // --- Sem módulo online ativo (1 cidade) ---
  'nova-ponte-mg': {
    portalUrl: 'https://www.novaponte.mg.gov.br',
    executionMode: 'REDE_BRASIL_NECESSARIA',
    plataforma: 'Portal institucional municipal',
    consultaTipo: 'PORTAL_INSTITUCIONAL',
    camposObrigatorios: ['Inscrição Imobiliária'],
    captchaTipo: 'NONE',
    exigeAutenticacao: false,
    possibilidadeAutomacao: 'Site oficial sem emissor online e com timeout via nuvem; incluído na fila BR.',
    estrategiaRecomendada:
      'Validar via coletor em rede brasileira ou confirmar portal tributário com a Prefeitura.',
    classificacao: 'PENDENTE',
    seletoresEsperados: ['iptu', '2a via', 'segunda via', 'tributo'],
  },
};

const CONNECTED_AUTOMATIC_IDS = new Set([
  'florianopolis',
  'bastos-sp',
  'chapeco-sc',
  'dourados-ms',
  'duque-de-caxias-rj',
  'gaurama-rs',
  'guarulhos-sp',
  'itaqui-rs',
  'mariopolis-pr',
  'medianeira-pr',
  'mirassol-d-oeste-mt',
  'nazare-paulista-sp',
  'nova-santa-rita-rs',
  'paranagua-pr',
  'pato-branco-pr',
  'pirai-do-sul-pr',
  'salto-do-lontra-pr',
  'serafina-correa-rs',
  'seropedica-rj',
  'sorriso-mt',
]);

function buildFallbackSpec(city: CityEntry): CityAutomationSpec {
  const hasInscricao = cityHasInscricao(city);
  const blocker = getCityBlockerReason(city);
  const defaultIdent =
    city.inscricaoPadrao ||
    city.imoveis.find((im) => Boolean(im.cadastroPrefeitura))?.cadastroPrefeitura ||
    city.titulares[0]?.documento ||
    null;
  const portalUrl =
    buildDirectPortalUrl(city.id, defaultIdent) ??
    extractPortalUrlFromReference(blocker.portalReferencia);

  return {
    cityId: city.id,
    nome: city.nome,
    uf: city.uf,
    portalUrl,
    plataforma: 'Não mapeado',
    consultaTipo: hasInscricao ? 'FORMULARIO_PUBLICO' : 'SEM_CADASTRO',
    camposObrigatorios: hasInscricao
      ? ['Nº Cadastro Prefeitura']
      : ['Nº Cadastro Prefeitura (ausente na planilha)'],
    captchaTipo: 'NONE',
    exigeAutenticacao: false,
    motivoFalhaAtual: blocker.motivoCurto,
    possibilidadeAutomacao: hasInscricao
      ? 'Pendente de mapeamento de API oficial ou conector dedicado.'
      : 'Pendente de dados: informar Nº Cadastro Prefeitura antes de mapear o portal.',
    estrategiaRecomendada: blocker.requisitoParaLiberar,
    classificacao: 'PENDENTE',
    seletoresEsperados: [],
    hasInscricao,
  };
}

export function getAllPendingCitySpecs(): CityAutomationSpec[] {
  const specs: CityAutomationSpec[] = [];

  for (const city of CITIES) {
    if (CONNECTED_AUTOMATIC_IDS.has(city.id)) continue;
    const explicit = EXPLICIT_SPECS[city.id];
    const blocker = getCityBlockerReason(city);
    const hasInscricao = cityHasInscricao(city);

    if (explicit) {
      specs.push({
        cityId: city.id,
        nome: city.nome,
        uf: city.uf,
        portalUrl: explicit.portalUrl,
        fallbackUrls: explicit.fallbackUrls,
        executionMode: explicit.executionMode ?? 'NUVEM_OK',
        plataforma: explicit.plataforma,
        consultaTipo: explicit.consultaTipo,
        camposObrigatorios: explicit.camposObrigatorios,
        captchaTipo: explicit.captchaTipo,
        exigeAutenticacao: explicit.exigeAutenticacao,
        motivoFalhaAtual: explicit.isPartialConnected
          ? 'Emissão integral do Tributo 300 exige login no SIAT (valores parciais ativos)'
          : blocker.motivoCurto,
        possibilidadeAutomacao: explicit.possibilidadeAutomacao,
        estrategiaRecomendada: explicit.estrategiaRecomendada,
        classificacao: explicit.classificacao,
        seletoresEsperados: explicit.seletoresEsperados,
        hasInscricao,
        isPartialConnected: explicit.isPartialConnected,
      });
    } else {
      specs.push(buildFallbackSpec(city));
    }
  }

  return specs;
}

export function getCityAutomationSpec(cityId: string): CityAutomationSpec | null {
  if (CONNECTED_AUTOMATIC_IDS.has(cityId)) return null;
  const city = CITIES.find((c) => c.id === cityId);
  if (!city) return null;

  const explicit = EXPLICIT_SPECS[city.id];
  const blocker = getCityBlockerReason(city);
  const hasInscricao = cityHasInscricao(city);

  if (explicit) {
    return {
      cityId: city.id,
      nome: city.nome,
      uf: city.uf,
      portalUrl: explicit.portalUrl,
      fallbackUrls: explicit.fallbackUrls,
      executionMode: explicit.executionMode ?? 'NUVEM_OK',
      plataforma: explicit.plataforma,
      consultaTipo: explicit.consultaTipo,
      camposObrigatorios: explicit.camposObrigatorios,
      captchaTipo: explicit.captchaTipo,
      exigeAutenticacao: explicit.exigeAutenticacao,
      motivoFalhaAtual: explicit.isPartialConnected
        ? 'Emissão integral do Tributo 300 exige login no SIAT (valores parciais ativos)'
        : blocker.motivoCurto,
      possibilidadeAutomacao: explicit.possibilidadeAutomacao,
      estrategiaRecomendada: explicit.estrategiaRecomendada,
      classificacao: explicit.classificacao,
      seletoresEsperados: explicit.seletoresEsperados,
      hasInscricao,
      isPartialConnected: explicit.isPartialConnected,
    };
  }

  return buildFallbackSpec(city);
}

export function getExplicitBlockedCitySpecs(): CityAutomationSpec[] {
  return getAllPendingCitySpecs().filter((s) => Boolean(EXPLICIT_SPECS[s.cityId]));
}

export function isWorkingAutomaticCity(cityId: string): boolean {
  return CONNECTED_AUTOMATIC_IDS.has(cityId);
}
