function isCpfOrCnpjValue(identificador: string): boolean {
  const trimmed = identificador.trim();
  if (trimmed.includes('/')) return true;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 14) return true;
  if (digits.length === 11 && /^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(trimmed)) return true;
  return false;
}

export function buildDirectPortalUrl(
  cityId: string,
  identificador?: string | null,
): string | null {
  const ident = identificador?.trim() || '';
  const digits = ident.replace(/\D/g, '');
  const isDoc = ident ? isCpfOrCnpjValue(ident) : false;

  switch (cityId) {
    case 'florianopolis': {
      const base = 'https://tributos.floripa.sc.gov.br/servicos/emissao-de-guias-iptu';
      return ident ? `${base}?inscricao=${encodeURIComponent(ident)}` : base;
    }
    case 'paranagua-pr': {
      const base = 'https://paranagua.oxy.elotech.com.br/portal-contribuinte/consulta-debitos';
      if (!digits) return base;
      return isDoc
        ? `${base}?tipoCadastro=1&cpfCnpj=${encodeURIComponent(digits)}`
        : `${base}?tipoCadastro=1&cadastroGeral=${encodeURIComponent(digits)}`;
    }
    case 'medianeira-pr': {
      const base = 'https://medianeira.oxy.elotech.com.br/portal-contribuinte/consulta-debitos';
      if (!digits) return base;
      return isDoc
        ? `${base}?tipoCadastro=1&cpfCnpj=${encodeURIComponent(digits)}`
        : `${base}?tipoCadastro=1&cadastroGeral=${encodeURIComponent(digits)}`;
    }
    case 'campo-grande-ms': {
      if (!ident) {
        return 'https://siatportal.campogrande.ms.gov.br/dsf_cgr_gtm/por/extratodebitoportalcon.do?evento=x&modoJanelaPlc=popup';
      }
      const tipo = isDoc ? 'P' : 'IR';
      return `https://siatportal.campogrande.ms.gov.br/dsf_cgr_gtm/por/extratodebitoportalcon.do?evento=F9-Pesquisar&cadastroTipoCadastroPortal=${tipo}&cadastroTipoCadastro=${tipo}&cadastroCodigoPesquisa=${encodeURIComponent(ident)}&modoJanelaPlc=popup`;
    }
    case 'serafina-correa-rs': {
      const base = 'https://serafinacorrea.portalservicos.app.br/carne?menu=5';
      return ident ? `${base}&cadastro=${encodeURIComponent(ident)}` : base;
    }
    case 'mirassol-d-oeste-mt': {
      const base = 'https://mirassoldoeste.portalservicos.app.br:2053/carne?menu=6';
      return ident ? `${base}&cadastro=${encodeURIComponent(ident)}` : base;
    }
    case 'mariopolis-pr': {
      const base = 'https://webapp1-mariopolis.cidade360.cloud/iptu/index.php';
      return ident ? `${base}?searchValue=${encodeURIComponent(ident)}` : base;
    }
    case 'nazare-paulista-sp': {
      const base = 'http://spnazarepaulista.dcfiorilli.com.br:8080/servicosweb/imovel.jsf';
      return ident ? `${base}?cadastro=${encodeURIComponent(ident)}` : base;
    }
    case 'gaurama-rs': {
      const base = 'https://sistema.gaurama.rs.gov.br:8181/sys530/publico/tributos/iptu_ctr.xhtml';
      return ident ? `${base}?cpfCnpj=${encodeURIComponent(ident)}` : base;
    }
    case 'duque-de-caxias-rj': {
      const base =
        'https://www.tributosnet.com.br/duquedecaxias/portal/Modulos/EmissaoGuia.aspx?m=502';
      return ident ? `${base}&cadastro=${encodeURIComponent(ident)}` : base;
    }
    case 'nova-santa-rita-rs': {
      const base = 'https://novasantarita.oxy.elotech.com.br/portal-contribuinte/consulta-debitos';
      if (!digits) return base;
      return isDoc
        ? `${base}?tipoCadastro=1&cpfCnpj=${encodeURIComponent(digits)}`
        : `${base}?tipoCadastro=2&cadastroGeral=${encodeURIComponent(digits)}`;
    }
    case 'pirai-do-sul-pr': {
      const base = 'https://piraidosul.oxy.elotech.com.br/portal-contribuinte/consulta-debitos';
      if (!digits) return base;
      return isDoc
        ? `${base}?tipoCadastro=1&cpfCnpj=${encodeURIComponent(digits)}`
        : `${base}?tipoCadastro=2&cadastroGeral=${encodeURIComponent(digits)}`;
    }
    case 'pato-branco-pr': {
      const base = 'https://webapp1-patobranco.cidade360.cloud/iptu/index.php';
      return ident ? `${base}?searchValue=${encodeURIComponent(ident)}` : base;
    }
    case 'salto-do-lontra-pr': {
      const base = 'https://webapp1-saltodolontra.cidade360.cloud/iptu/index.php';
      return ident ? `${base}?searchValue=${encodeURIComponent(ident)}` : base;
    }
    case 'itaqui-rs': {
      return 'https://atendimento.itaqui.rs.gov.br/tributos/imovel';
    }
    case 'seropedica-rj': {
      return 'https://trbseropedica.servaux.com.br/trb/form.jsp?sys=TR2&action=openform&formID=7607';
    }
    case 'chapeco-sc': {
      return 'https://chapeco.meumunicipio.online/tributario/servlet/hwpcgeracarneiptu';
    }
    case 'guarulhos-sp': {
      return 'https://fazenda.guarulhos.sp.gov.br/ords/sirfpmg/f?p=2628:91';
    }
    case 'dourados-ms': {
      return 'https://cac.dourados.ms.gov.br/emissoes/tcrs';
    }
    case 'sorriso-mt': {
      return 'https://prefsorriso-mt.agilicloud.com.br/portal/sorriso/';
    }
    case 'bastos-sp': {
      const base = 'https://bastos.portalservicos.app.br/carne?menu=5';
      return ident ? `${base}&cadastro=${encodeURIComponent(ident)}` : base;
    }
    case 'sao-paulo-sp': {
      return 'https://damspiptu.prefeitura.sp.gov.br/';
    }
    case 'campinas-sp': {
      return 'https://iptu.campinas.sp.gov.br/boleto.php';
    }
    case 'bauru-sp': {
      return 'https://tributario.bauru.sp.gov.br/loginWeb.jsp?execobj=ServicosWebSite';
    }
    case 'braco-do-norte-sc': {
      return 'https://e-gov.betha.com.br/cdweb/03114-578/contribuinte/rel_guiadiversas.faces';
    }
    case 'carambei-pr': {
      return 'https://carambei.atende.net/autoatendimento/servicos/guias-de-iptu/detalhar/1';
    }
    case 'castro-pr': {
      return 'https://castro.atende.net/autoatendimento/servicos/guias-de-iptu/detalhar/1';
    }
    case 'caxias-do-sul-rs': {
      return 'https://caxias.rs.gov.br/servicos/receita/iptu/boletos';
    }
    case 'embu-das-artes-sp': {
      return 'https://embudasartes.obaratec.com.br/ords/embu01/r/siarhv2/portal-web/';
    }
    case 'marau-rs': {
      return 'https://marau.msgestaopublica.app.br/portalservicos/carne?menu=5';
    }
    case 'porto-alegre-rs': {
      return 'https://guiaiptu.portoalegre.rs.gov.br/';
    }
    case 'ribeirao-das-neves-mg': {
      return 'https://e-gov.betha.com.br/cdweb/03114-578/contribuinte/rel_guiaiptu.faces';
    }
    case 'uberlandia-mg': {
      return 'https://segundavia.uberlandia.mg.gov.br/iptu';
    }
    case 'varzea-grande-mt': {
      return 'https://vg.abaco.com.br/eagata/servlet/hwtportaldam?1';
    }
    case 'itabuna-ba': {
      return 'https://gpi07.cloud.el.com.br/ServerExec/acessoBase/?idPortal=fcfe02ce-6ae8-4278-8dae-9e220e91532b&idFunc=fdac3fee-18d1-4d43-816b-e2792e692b45';
    }
    case 'benevides-pa': {
      return 'https://benevides.desenvolvecidade.com.br/iptu';
    }
    case 'francisco-beltrao-pr': {
      return 'https://franciscobeltraopr.equiplano.com.br:7035/contribuinte/#/stmIptu2Via/iptuSegundaVia';
    }
    case 'dois-vizinhos-pr': {
      return 'https://doisvizinhospr.equiplano.com.br:7068/contribuinte/#/stmIptu2Via/iptuSegundaVia';
    }
    case 'itajai-sc': {
      return 'https://iptu.itajai.sc.gov.br/';
    }
    case 'toledo-pr': {
      return 'https://equiplano.toledo.pr.gov.br:7443/contribuinte/#/stmIptu2Via/iptuSegundaVia';
    }
    case 'ponta-grossa-pr': {
      return 'https://pontagrossa.oxy.elotech.com.br/portal-contribuinte/consulta-debitos';
    }
    case 'salvador-ba': {
      return 'https://servicosweb.sefaz.salvador.ba.gov.br/sistema/dam/IPTU_TL/servicos_DamIptuTL.asp?Tipo=D';
    }
    case 'jundiai-sp': {
      return 'https://web21.cijun.sp.gov.br/PMJ/SW/segundaviaiptu.aspx';
    }
    case 'passo-fundo-rs': {
      return 'https://grp.pmpf.rs.gov.br/grp/';
    }
    default:
      return null;
  }
}

export function extractPortalUrlFromReference(
  portalReferencia?: string | null,
): string | null {
  if (!portalReferencia) return null;
  const fullUrl = portalReferencia.match(/https?:\/\/[^\s)]+/i)?.[0];
  if (fullUrl) return fullUrl.replace(/[.,;]+$/, '');

  const hostMatch = portalReferencia.match(
    /\b([a-z0-9-]+(?:\.[a-z0-9-]+)+(?::\d+)?(?:\/[^\s)]*)?)/i,
  )?.[1];
  if (hostMatch && !/planilha|pendente/i.test(hostMatch)) {
    return `https://${hostMatch.replace(/[.,;]+$/, '')}`;
  }
  return null;
}
