import crypto from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import https from 'node:https';
import type {
  ConsultaMunicipioResponse,
  EmissaoMunicipioBoletoResponse,
  GuiaEvidenciaPortal,
  GuiaMunicipioItem,
} from '../src/types/tributos.ts';
import { ALL_TITULARES, CITIES } from '../src/data/cities.ts';
import { resolveUnmaskedContribuinte } from '../src/utils/formatters.ts';
import { buildDirectPortalUrl } from '../src/utils/portalUrls.ts';

function isProbablyCpfOrCnpj(identificador: string): boolean {
  const trimmed = identificador.trim();
  if (trimmed.includes('/')) return true;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 14) return true;
  if (digits.length === 11) {
    // Só trata 11 dígitos como CPF se tiver pontuação típica de CPF (000.000.000-00) e dígitos verificadores válidos
    if (!/^\d{3}\.\d{3}\.\d{3}-\d{2}$/.test(trimmed)) return false;
    if (/^(\d)\1{10}$/.test(digits)) return false;
    let sum = 0;
    for (let i = 0; i < 9; i++) sum += Number(digits[i]) * (10 - i);
    let mod = (sum * 10) % 11;
    if (mod === 10) mod = 0;
    if (mod !== Number(digits[9])) return false;
    sum = 0;
    for (let i = 0; i < 10; i++) sum += Number(digits[i]) * (11 - i);
    mod = (sum * 10) % 11;
    if (mod === 10) mod = 0;
    return mod === Number(digits[10]);
  }
  return false;
}

function extractHiddenFields(html: string): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const match of html.matchAll(/<input[^>]*type=["']hidden["'][^>]*>/gi)) {
    const tag = match[0];
    const name = tag.match(/name=["']([^"']+)["']/i)?.[1];
    const value = tag.match(/value=["']([^"']*)["']/i)?.[1] ?? '';
    if (name) {
      fields[name] = decodeHtmlEntities(value);
    }
  }
  return fields;
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number.parseInt(code, 10)));
}

function htmlToPlainText(html: string): string {
  return decodeHtmlEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<[^>]+>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

function parseBRLNumber(raw: string | undefined): number {
  if (!raw) return 0;
  const cleaned = raw.replace(/R\$/gi, '').replace(/\s+/g, '').replace(/\./g, '').replace(',', '.');
  const num = Number.parseFloat(cleaned);
  return Number.isFinite(num) ? Math.round(num * 100) / 100 : 0;
}

function brDateToIso(br?: string | null): string | undefined {
  if (!br) return undefined;
  const m = br.trim().match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return undefined;
  return `${m[3]}-${m[2]}-${m[1]}`;
}

function extractHtmlTableHeadersAndRows(
  html: string,
): Array<{ headers: string[]; cells: string[] }> {
  const results: Array<{ headers: string[]; cells: string[] }> = [];
  for (const tableMatch of html.matchAll(/<table[^>]*>([\s\S]*?)<\/table>/gi)) {
    const tableHtml = tableMatch[1];
    let currentHeaders: string[] = [];
    for (const rowMatch of tableHtml.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const rowHtml = rowMatch[1];
      const ths = [...rowHtml.matchAll(/<th[^>]*>([\s\S]*?)<\/th>/gi)].map((m) =>
        htmlToPlainText(m[1]),
      );
      if (ths.length > 0) {
        currentHeaders = ths;
        continue;
      }
      const tds = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
        htmlToPlainText(m[1]),
      );
      if (tds.length > 0) {
        results.push({ headers: currentHeaders, cells: tds });
      }
    }
  }
  if (results.length === 0) {
    for (const rowMatch of html.matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const tds = [...rowMatch[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
        htmlToPlainText(m[1]),
      );
      if (tds.length > 0) {
        results.push({ headers: [], cells: tds });
      }
    }
  }
  return results;
}

function resolveDatesFromHtmlRow(
  headers: string[],
  cells: string[],
): {
  vencimento: string;
  vencimentoIso?: string;
  dataEmissao?: string;
  dataEmissaoIso?: string;
  campoDataEmissao?: string;
  campoDataVencimento?: string;
} {
  let vencimento: string | undefined;
  let dataEmissao: string | undefined;
  let campoDataVencimento: string | undefined;
  let campoDataEmissao: string | undefined;

  for (let i = 0; i < cells.length; i++) {
    const dateMatch = cells[i]?.match(/\b\d{2}\/\d{2}\/\d{4}\b/);
    if (!dateMatch) continue;
    const header = (headers[i] || '').trim();
    const headerLower = header.toLowerCase();

    if (
      !dataEmissao &&
      /(lan[cç]amento|emiss[aã]o|disponibil|cadastro|inclus[aã]o|gera[cç][aã]o|publica[cç][aã]o)/i.test(
        headerLower,
      )
    ) {
      dataEmissao = dateMatch[0];
      campoDataEmissao = header || `coluna_${i + 1}`;
      continue;
    }

    if (!vencimento && /(venc|dt\.?\s*venc|vencto)/i.test(headerLower)) {
      vencimento = dateMatch[0];
      campoDataVencimento = header || `coluna_${i + 1}`;
      continue;
    }

    if (!vencimento) {
      vencimento = dateMatch[0];
      campoDataVencimento = header || `coluna_${i + 1}`;
    }
  }

  const finalVenc = vencimento || '—';
  return {
    vencimento: finalVenc,
    vencimentoIso: brDateToIso(finalVenc),
    dataEmissao,
    dataEmissaoIso: brDateToIso(dataEmissao),
    campoDataEmissao,
    campoDataVencimento,
  };
}

function mergeCookies(existingCookie: string, res: Response): string {
  const jar = new Map<string, string>();
  for (const part of existingCookie.split(';')) {
    const trimmed = part.trim();
    if (!trimmed) continue;
    const eq = trimmed.indexOf('=');
    if (eq > 0) {
      jar.set(trimmed.slice(0, eq).trim(), trimmed.slice(eq + 1).trim());
    }
  }
  const setCookies =
    typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
  for (const cookieStr of setCookies) {
    const first = cookieStr.split(';')[0]?.trim() || '';
    const eq = first.indexOf('=');
    if (eq > 0) {
      jar.set(first.slice(0, eq).trim(), first.slice(eq + 1).trim());
    }
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 15000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        ...(init.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function consultarDuqueDeCaxiasSingle(
  identificador: string,
): Promise<ConsultaMunicipioResponse> {
  const baseUrl =
    'https://www.tributosnet.com.br/duquedecaxias/portal/Modulos/EmissaoGuia.aspx?m=502';
  const r1 = await fetchWithTimeout(baseUrl);
  if (!r1.ok) {
    throw new Error(`Portal de Duque de Caxias retornou HTTP ${r1.status}.`);
  }
  let cookie = mergeCookies('', r1);
  const html1 = await r1.text();
  const hidden1 = extractHiddenFields(html1);

  const isCpfCnpj = isProbablyCpfOrCnpj(identificador);

  // Passo 2: selecionar filtro (C = Cód. Cadastro do Imóvel, P = CPF/CNPJ)
  const tipoFiltro = isCpfCnpj ? 'P' : 'C';
  const eventTarget = isCpfCnpj
    ? 'ctl00$ContentPlaceHolder_Principal$rbd_TIPO_FILTRO$1'
    : 'ctl00$ContentPlaceHolder_Principal$rbd_TIPO_FILTRO$0';

  const bodySelect = new URLSearchParams({
    ...hidden1,
    __EVENTTARGET: eventTarget,
    __EVENTARGUMENT: '',
    'ctl00$ContentPlaceHolder_Principal$ddl_tipo': '1',
    'ctl00$ContentPlaceHolder_Principal$rbd_TIPO_FILTRO': tipoFiltro,
  });

  const r2 = await fetchWithTimeout(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookie,
      Origin: 'https://www.tributosnet.com.br',
      Referer: baseUrl,
    },
    body: bodySelect,
  });
  cookie = mergeCookies(cookie, r2);
  const html2 = await r2.text();
  const hidden2 = extractHiddenFields(html2);

  // Passo 3: enviar identificador e avançar para Debitos.aspx
  const inputField = isCpfCnpj
    ? 'ctl00$ContentPlaceHolder_Principal$txt_CPF_CNPJ'
    : 'ctl00$ContentPlaceHolder_Principal$txt_COD_IMOVEL';

  const bodySubmit = new URLSearchParams({
    ...hidden2,
    'ctl00$ContentPlaceHolder_Principal$ddl_tipo': '1',
    'ctl00$ContentPlaceHolder_Principal$rbd_TIPO_FILTRO': tipoFiltro,
    [inputField]: identificador.trim(),
    'ctl00$ContentPlaceHolder_Principal$BtnContinuar': 'Avançar',
  });

  const r3 = await fetchWithTimeout(baseUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookie,
      Origin: 'https://www.tributosnet.com.br',
      Referer: baseUrl,
    },
    body: bodySubmit,
  });
  const html3 = await r3.text();
  const plain = htmlToPlainText(html3);
  const chegouEmDebitos = r3.url.includes('Debitos.aspx');

  if (!chegouEmDebitos) {
    const portalMsg =
      plain.match(/(?:Nenhum|Imóvel não|Cadastro não|CPF\/CNPJ não|inválid)[^.]{0,160}/i)?.[0] ||
      'Portal não avançou para a aba de débitos com o código informado.';
    return {
      cityId: 'duque-de-caxias-rj',
      cityNomeUf: 'Duque de Caxias/RJ',
      portalUrl: buildDirectPortalUrl('duque-de-caxias-rj', identificador) ?? baseUrl,
      sistema: 'TributosNet (ASP.NET)',
      identificadorConsultado: identificador.trim(),
      tipoIdentificador: isCpfCnpj ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
      status: 'SEM_GUIAS',
      chegouNaAbaGuias: false,
      contribuinte: null,
      cadastroRetornado: null,
      endereco: null,
      valorDevidoTotal: 0,
      valorAPagar: 0,
      qtdGuias: 0,
      guias: [],
      mensagemPortal: portalMsg,
      consultadoEm: new Date().toISOString(),
    };
  }

  const contribuinteMatch = plain.match(
    /Contribuinte:\s*(.+?)\s*(?:C[oó]d\.?\s*Cadastro|Endere[cç]o|CPF|CNPJ|Inscri[cç][aã]o|Nenhum registro)/i,
  );
  const cadastroMatch = plain.match(
    /C[oó]d\.?\s*Cadastro:\s*([^\s]+)\s*(?:Endere[cç]o|Inscri|Nenhum registro|$)/i,
  );
  const enderecoMatch = plain.match(
    /Endere[cç]o:\s*(.+?)\s*(?:Agrupar|Nenhum registro|Exerc[ií]cio|Parcela|Tributo|$)/i,
  );

  const semRegistros = /Nenhum registro encontrado/i.test(plain);
  const guias: GuiaMunicipioItem[] = [];
  const itemConsultadoEm = new Date().toISOString();
  const guidePortalUrl =
    buildDirectPortalUrl('duque-de-caxias-rj', cadastroMatch?.[1]?.trim() || identificador) ??
    baseUrl;

  if (!semRegistros) {
    for (const { headers, cells } of extractHtmlTableHeadersAndRows(html3)) {
      if (cells.length >= 4) {
        const moneyCell = cells.find((c) => /^\s*(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2}\s*$/.test(c));
        if (moneyCell && !/Total/i.test(cells.join(' '))) {
          const dates = resolveDatesFromHtmlRow(headers, cells);
          const tributo = cells.find((c) => /IPTU|TAXA|TSU|DAM/i.test(c)) || 'IPTU';
          const parcela =
            cells.find((c) => /Única|Unica|^\d{1,2}(\/\d{1,2})?$/i.test(c)) || 'Guia';
          const rawRowJson = JSON.stringify({ headers, cells }, null, 2);
          guias.push({
            tributo,
            parcela,
            vencimento: dates.vencimento,
            vencimentoIso: dates.vencimentoIso,
            dataEmissao: dates.dataEmissao,
            dataEmissaoIso: dates.dataEmissaoIso,
            portalUrl: guidePortalUrl,
            valor: parseBRLNumber(moneyCell),
            situacao: 'Em aberto',
            cadastro: cadastroMatch?.[1]?.trim() || identificador.trim(),
            contribuinte: contribuinteMatch?.[1]?.trim() || undefined,
            endereco: enderecoMatch?.[1]?.trim() || undefined,
            evidencia: {
              sistema: 'TributosNet (Debitos.aspx)',
              endpointUrl: r3.url || baseUrl,
              portalPaginaUrl: guidePortalUrl,
              consultadoEm: itemConsultadoEm,
              campoDataEmissao: dates.campoDataEmissao,
              valorBrutoDataEmissao: dates.dataEmissao,
              campoDataVencimento: dates.campoDataVencimento,
              valorBrutoDataVencimento: dates.vencimento,
              situacaoPortal: 'Em aberto',
              hashSha256: crypto.createHash('sha256').update(rawRowJson).digest('hex'),
              payloadBrutoJson: rawRowJson,
            },
          });
        }
      }
    }
  }

  const valorTotal = Math.round(guias.reduce((acc, g) => acc + g.valor, 0) * 100) / 100;

  return {
    cityId: 'duque-de-caxias-rj',
    cityNomeUf: 'Duque de Caxias/RJ',
    portalUrl:
      buildDirectPortalUrl('duque-de-caxias-rj', cadastroMatch?.[1]?.trim() || identificador) ??
      baseUrl,
    sistema: 'TributosNet (Debitos.aspx)',
    identificadorConsultado: identificador.trim(),
    tipoIdentificador: isCpfCnpj ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: true,
    contribuinte: contribuinteMatch?.[1]?.trim() || null,
    cadastroRetornado: cadastroMatch?.[1]?.trim() || null,
    endereco: enderecoMatch?.[1]?.trim() || null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `Acesso direto a Debitos.aspx concluído com ${guias.length} guia(s) em aberto.`
        : 'Acesso direto a Debitos.aspx concluído — "Nenhum registro encontrado" (sem guias em aberto).',
    consultadoEm: new Date().toISOString(),
  };
}

export async function consultarDuqueDeCaxias(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const targets = Array.from(
    new Set(
      (identificadores && identificadores.length > 0 ? identificadores : [identificador])
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  );
  if (targets.length <= 1) {
    return consultarDuqueDeCaxiasSingle(targets[0] || identificador);
  }

  const results: ConsultaMunicipioResponse[] = [];
  await runWithConcurrency(targets, 3, async (target) => {
    try {
      results.push(await consultarDuqueDeCaxiasSingle(target));
    } catch {
      // ignora erro isolado de um cadastro se demais responderem
    }
  });

  if (results.length === 0) {
    return consultarDuqueDeCaxiasSingle(targets[0] || identificador);
  }

  const guias: GuiaMunicipioItem[] = [];
  const seen = new Set<string>();
  const contribuintes = new Set<string>();
  const cadastros = new Set<string>();
  const enderecos = new Set<string>();
  let chegouAny = false;

  for (const res of results) {
    if (res.chegouNaAbaGuias) chegouAny = true;
    if (res.contribuinte) contribuintes.add(res.contribuinte);
    if (res.cadastroRetornado) cadastros.add(res.cadastroRetornado);
    if (res.endereco) enderecos.add(res.endereco);
    for (const g of res.guias) {
      const k = `${g.cadastro || ''}|${g.tributo}|${g.parcela}|${g.vencimento}|${g.valor}`;
      if (!seen.has(k)) {
        seen.add(k);
        guias.push(g);
      }
    }
  }

  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));
  const baseUrl =
    'https://www.tributosnet.com.br/duquedecaxias/portal/Modulos/EmissaoGuia.aspx?m=502';

  return {
    cityId: 'duque-de-caxias-rj',
    cityNomeUf: 'Duque de Caxias/RJ',
    portalUrl: buildDirectPortalUrl('duque-de-caxias-rj', targets[0]) ?? baseUrl,
    sistema: 'TributosNet (Debitos.aspx)',
    identificadorConsultado: targets.join(', '),
    tipoIdentificador: isProbablyCpfOrCnpj(targets[0]) ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: chegouAny,
    contribuinte: Array.from(contribuintes).join(' · ') || null,
    cadastroRetornado: Array.from(cadastros).join(', ') || targets[0] || null,
    endereco: Array.from(enderecos).join(' · ') || null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `${targets.length} inscrições consultadas em Debitos.aspx — ${guias.length} guia(s) em aberto.`
        : chegouAny
          ? `Todas as ${targets.length} inscrições consultadas em Debitos.aspx — "Nenhum registro encontrado" (sem guias em aberto).`
          : results[0]?.mensagemPortal || 'Não chegou à aba de débitos.',
    consultadoEm: new Date().toISOString(),
  };
}

async function consultarGauramaSingle(
  cpfCnpj: string,
): Promise<ConsultaMunicipioResponse> {
  const url = 'https://sistema.gaurama.rs.gov.br:8181/sys530/publico/tributos/iptu_ctr.xhtml';
  const r1 = await fetchWithTimeout(url);
  if (!r1.ok) {
    throw new Error(`Portal de Gaurama retornou HTTP ${r1.status}.`);
  }
  let cookie = mergeCookies('', r1);
  const html1 = await r1.text();
  const vs1 = html1.match(/name="javax\.faces\.ViewState"[^>]*value="([^"]+)"/)?.[1] || '';
  const anoAtual = String(new Date().getFullYear());

  const headers = {
    'Content-Type': 'application/x-www-form-urlencoded',
    'Faces-Request': 'partial/ajax',
    Cookie: cookie,
    Origin: 'https://sistema.gaurama.rs.gov.br:8181',
    Referer: url,
  };

  // Passo 1: disparar valueChange do CPF/CNPJ no JSF
  const p1 = new URLSearchParams({
    'javax.faces.partial.ajax': 'true',
    'javax.faces.source': 'cpfCnpjCtr',
    'javax.faces.partial.execute': 'cpfCnpjCtr',
    'javax.faces.partial.render': 'form1 formMensagemValidacao',
    'javax.faces.behavior.event': 'valueChange',
    'javax.faces.partial.event': 'change',
    form1: 'form1',
    cpfCnpjCtr: cpfCnpj.trim(),
    anoCtr: anoAtual,
    'javax.faces.ViewState': vs1,
  });

  const r2 = await fetchWithTimeout(url, { method: 'POST', headers, body: p1 });
  cookie = mergeCookies(cookie, r2);
  const x2 = await r2.text();
  const vs2 =
    x2.match(/javax\.faces\.ViewState[^>]*><!\[CDATA\[([^\]]+)\]\]/)?.[1] || vs1;

  // Passo 2: disparar botão Pesquisar
  const p2 = new URLSearchParams({
    'javax.faces.partial.ajax': 'true',
    'javax.faces.source': 'btnPesquisar:btnPesquisar',
    'javax.faces.partial.execute': '@all',
    'javax.faces.partial.render': 'form1 formMensagemValidacao',
    'btnPesquisar:btnPesquisar': 'btnPesquisar:btnPesquisar',
    form1: 'form1',
    cpfCnpjCtr: cpfCnpj.trim(),
    anoCtr: anoAtual,
    'javax.faces.ViewState': vs2,
  });

  const r3 = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { ...headers, Cookie: cookie },
    body: p2,
  });
  const x3 = await r3.text();
  const plain3 = htmlToPlainText(x3);

  const msgMatch =
    x3.match(/Nenhum[^"'<]+encontrado[^"'<]*/i)?.[0] ||
    plain3.match(/Nenhum[^.]+encontrado[^.]*/i)?.[0];

  const guias: GuiaMunicipioItem[] = [];
  const itemConsultadoEm = new Date().toISOString();
  const guidePortalUrl = buildDirectPortalUrl('gaurama-rs', cpfCnpj) ?? url;
  if (!msgMatch) {
    for (const { headers, cells } of extractHtmlTableHeadersAndRows(x3)) {
      const moneyCell = cells.find((c) => /^\s*(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2}\s*$/.test(c));
      if (moneyCell && !/Total/i.test(cells.join(' '))) {
        const dates = resolveDatesFromHtmlRow(headers, cells);
        const rawRowJson = JSON.stringify({ headers, cells }, null, 2);
        guias.push({
          tributo: 'IPTU / DAM',
          parcela: cells[1] || 'Guia',
          vencimento: dates.vencimento,
          vencimentoIso: dates.vencimentoIso,
          dataEmissao: dates.dataEmissao,
          dataEmissaoIso: dates.dataEmissaoIso,
          portalUrl: guidePortalUrl,
          valor: parseBRLNumber(moneyCell),
          situacao: 'Em aberto',
          evidencia: {
            sistema: 'Sistema Público Gaurama (JSF)',
            endpointUrl: url,
            portalPaginaUrl: guidePortalUrl,
            consultadoEm: itemConsultadoEm,
            campoDataEmissao: dates.campoDataEmissao,
            valorBrutoDataEmissao: dates.dataEmissao,
            campoDataVencimento: dates.campoDataVencimento,
            valorBrutoDataVencimento: dates.vencimento,
            situacaoPortal: 'Em aberto',
            hashSha256: crypto.createHash('sha256').update(rawRowJson).digest('hex'),
            payloadBrutoJson: rawRowJson,
          },
        });
      }
    }
  }

  const valorTotal = Math.round(guias.reduce((acc, g) => acc + g.valor, 0) * 100) / 100;

  return {
    cityId: 'gaurama-rs',
    cityNomeUf: 'Gaurama/RS',
    portalUrl: buildDirectPortalUrl('gaurama-rs', cpfCnpj) ?? url,
    sistema: 'Sistema Público Gaurama (JSF)',
    identificadorConsultado: cpfCnpj.trim(),
    tipoIdentificador: 'CNPJ_CPF',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: true,
    contribuinte: null,
    cadastroRetornado: null,
    endereco: null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal: msgMatch
      ? decodeHtmlEntities(msgMatch.replace(/\\+\//g, '/').replace(/\\+-/g, '-').replace(/\\+\./g, '.'))
      : guias.length > 0
        ? `Localizados ${guias.length} DAM(s) em aberto em ${anoAtual}.`
        : `Consulta concluída na aba de DAMs em ${anoAtual} sem guias em aberto.`,
    consultadoEm: new Date().toISOString(),
  };
}

export async function consultarGaurama(
  cpfCnpj: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const targets = Array.from(
    new Set(
      (identificadores && identificadores.length > 0 ? identificadores : [cpfCnpj])
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  );
  if (targets.length <= 1) {
    return consultarGauramaSingle(targets[0] || cpfCnpj);
  }

  const results: ConsultaMunicipioResponse[] = [];
  await runWithConcurrency(targets, 2, async (target) => {
    try {
      results.push(await consultarGauramaSingle(target));
    } catch {
      // ignora erro isolado
    }
  });

  if (results.length === 0) {
    return consultarGauramaSingle(targets[0] || cpfCnpj);
  }

  const guias: GuiaMunicipioItem[] = [];
  const seen = new Set<string>();
  let chegouAny = false;

  for (const res of results) {
    if (res.chegouNaAbaGuias) chegouAny = true;
    for (const g of res.guias) {
      const k = `${g.tributo}|${g.parcela}|${g.vencimento}|${g.valor}`;
      if (!seen.has(k)) {
        seen.add(k);
        guias.push({ ...g, cpfCnpj: g.cpfCnpj || res.identificadorConsultado });
      }
    }
  }

  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));
  const url = 'https://sistema.gaurama.rs.gov.br:8181/sys530/publico/tributos/iptu_ctr.xhtml';

  return {
    cityId: 'gaurama-rs',
    cityNomeUf: 'Gaurama/RS',
    portalUrl: buildDirectPortalUrl('gaurama-rs', targets[0]) ?? url,
    sistema: 'Sistema Público Gaurama (JSF)',
    identificadorConsultado: targets.join(', '),
    tipoIdentificador: 'CNPJ_CPF',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: chegouAny,
    contribuinte: null,
    cadastroRetornado: null,
    endereco: null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `Localizados ${guias.length} DAM(s) em aberto entre ${targets.length} CNPJs consultados.`
        : `Consulta concluída nos ${targets.length} CNPJs (${targets.join(', ')}) sem guias em aberto.`,
    consultadoEm: new Date().toISOString(),
  };
}

export async function consultarCampoGrande(
  identificador: string,
): Promise<ConsultaMunicipioResponse> {
  const entryUrl =
    'https://siatportal.campogrande.ms.gov.br/dsf_cgr_gtm/por/extratodebitoportalcon.do?evento=x&modoJanelaPlc=popup';
  const r1 = await fetchWithTimeout(entryUrl);
  if (!r1.ok) {
    throw new Error(`Portal de Campo Grande (SIAT) retornou HTTP ${r1.status}.`);
  }
  const cookie = mergeCookies('', r1);
  const html1 = await r1.text();
  const action =
    html1.match(/<form[^>]*action=["']([^"']+)["']/i)?.[1] ||
    '/dsf_cgr_gtm/por/extratodebitoportalcon.do';
  const hidden = extractHiddenFields(html1);
  const postUrl = new URL(action, 'https://siatportal.campogrande.ms.gov.br').toString();

  const isCpfCnpj = isProbablyCpfOrCnpj(identificador);

  const formParams = new URLSearchParams({
    ...hidden,
    cadastroTipoCadastroPortal: isCpfCnpj ? 'P' : 'IR',
    cadastroTipoCadastro: isCpfCnpj ? 'P' : 'IR',
    cadastroCodigoPesquisa: identificador.trim(),
    evento: 'F9-Pesquisar',
  });

  const r2 = await fetchWithTimeout(postUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Cookie: cookie,
      Origin: 'https://siatportal.campogrande.ms.gov.br',
      Referer: entryUrl,
    },
    body: formParams,
  });
  if (!r2.ok) {
    throw new Error(`Consulta SIAT Campo Grande retornou HTTP ${r2.status}.`);
  }
  const html2 = await r2.text();
  const plain = htmlToPlainText(html2);

  // Extrair linha "Devidos <qtd> <emol> <hon> <lancado> <atualizado> <jrs> <total>"
  const devidosMatch = plain.match(
    /Devidos\s+(\d+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)/i,
  );
  const aPagarMatch = plain.match(
    /A\s*Pagar\s+(\d+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)\s+([\d.,]+)/i,
  );

  const qtdDevidos = devidosMatch ? Number.parseInt(devidosMatch[1], 10) : 0;
  const lancadoDevido = devidosMatch ? parseBRLNumber(devidosMatch[4]) : 0;
  const jurosDevido = devidosMatch ? parseBRLNumber(devidosMatch[6]) : 0;
  const totalDevido = devidosMatch ? parseBRLNumber(devidosMatch[7]) : 0;
  const qtdAPagar = aPagarMatch ? Number.parseInt(aPagarMatch[1], 10) : 0;
  const totalAPagar = aPagarMatch ? parseBRLNumber(aPagarMatch[7]) : 0;

  const avisoMatches = plain.match(
    /Os\s+c[oó]digos\s+dos\s+tributos\s+300\s+(?:a\s+vencer|vencidos)\s+n[aã]o\s+t[eê]m?\s+permiss[aã]o\s+de\s+consulta\/emiss[aã]o\s+de\s+guia/gi,
  );
  const avisoTributo300 = avisoMatches ? `${avisoMatches.join('. ')}.` : null;
  const nenhumDebito = /Nenhum\s+d[eé]bito\s+encontrado/i.test(plain);

  // Enriquecer proprietário, endereço e referência IPTU 2026 via Comparativo IPTU (SEFAZ/PREFCG)
  let proprietario: string | null = null;
  let endereco: string | null = null;
  let iptuRefResumo: string | null = null;
  let iptuComparadoValor: number | null = null;
  let taxaLixoComparadoValor = 0;
  let iptuComparadoAno = new Date().getFullYear();
  let compRawPayload: unknown = null;

  if (!isCpfCnpj) {
    const inscDigits = identificador.replace(/\D/g, '').padStart(11, '0');
    try {
      const [imovelRes, compRes] = await Promise.all([
        fetchWithTimeout(
          `https://consultaiptu.campogrande.ms.gov.br/api/imovel/${encodeURIComponent(inscDigits)}`,
        ),
        fetchWithTimeout(
          `https://consultaiptu.campogrande.ms.gov.br/api/debitos/taxas-impostos-comparativo/${encodeURIComponent(inscDigits)}`,
        ),
      ]);
      if (imovelRes.ok) {
        const im = (await imovelRes.json()) as {
          proprietar?: string | null;
          ruaimo?: string | null;
          nrporta?: string | number | null;
          bairro?: string | null;
        };
        if (im?.proprietar?.trim()) {
          proprietario = im.proprietar.trim();
        }
        if (im?.ruaimo?.trim()) {
          const num = im.nrporta ? `, ${String(im.nrporta).trim()}` : '';
          const bairro =
            im.bairro && !/SEM DENOMINACAO/i.test(im.bairro) ? ` - ${im.bairro.trim()}` : '';
          endereco = `${im.ruaimo.trim()}${num}${bairro}`;
        }
      }
      if (compRes.ok) {
        const comp = (await compRes.json()) as {
          anoComparado?: {
            ano?: number;
            valorIPTU?: number;
            valorTaxaLixo?: number;
            valorTotal?: number;
          };
        };
        compRawPayload = comp;
        const refIptu = comp?.anoComparado?.valorIPTU;
        const refTaxaLixo = comp?.anoComparado?.valorTaxaLixo ?? 0;
        const refTotal = comp?.anoComparado?.valorTotal;
        const refVal =
          typeof refIptu === 'number' && refIptu > 0
            ? refIptu
            : typeof refTotal === 'number' && refTotal > 0
              ? refTotal
              : 0;
        const refAno = comp?.anoComparado?.ano ?? iptuComparadoAno;
        iptuComparadoAno = refAno;
        taxaLixoComparadoValor = typeof refTaxaLixo === 'number' ? round2(refTaxaLixo) : 0;
        if (refVal > 0) {
          iptuComparadoValor = round2(refVal);
          iptuRefResumo = `IPTU ${refAno} lançado no cadastro: ${iptuComparadoValor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`;
        }
      }
    } catch {
      // Silencioso caso o Comparativo IPTU esteja temporariamente indisponível
    }
  }

  const effectiveTotalIdentificado =
    totalDevido > 0 ? totalDevido : iptuComparadoValor ?? 0;

  let status: ConsultaMunicipioResponse['status'] = 'SEM_GUIAS';
  let mensagemPortal = 'Nenhum débito encontrado no extrato do SIAT.';

  if (qtdDevidos > 0 && qtdAPagar === 0 && avisoTributo300) {
    status = 'BLOQUEIO_EMISSAO';
    mensagemPortal = `${avisoTributo300} Saldo identificado no extrato: ${qtdDevidos} guia(s) (${totalDevido.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}), porém bloqueado para emissão pública sem login.${iptuRefResumo ? ` ${iptuRefResumo}` : ''}`;
  } else if (qtdAPagar > 0 || (qtdDevidos > 0 && !avisoTributo300)) {
    status = 'COM_GUIAS';
    mensagemPortal = `Extrato SIAT retornou ${qtdDevidos} guia(s) no total de ${totalDevido.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.${iptuRefResumo ? ` ${iptuRefResumo}` : ''}`;
  } else if (avisoTributo300 && !nenhumDebito) {
    status = 'BLOQUEIO_EMISSAO';
    mensagemPortal = `${avisoTributo300}${iptuRefResumo ? ` ${iptuRefResumo}` : ''}`;
  } else if ((iptuComparadoValor ?? 0) > 0) {
    status = 'BLOQUEIO_EMISSAO';
    mensagemPortal = `Extrato SIAT sem emissão pública liberada, porém o cadastro retornou ${iptuRefResumo}`;
  }

  const resolvedPortalUrl = buildDirectPortalUrl('campo-grande-ms', identificador) ?? entryUrl;
  const cityEntry = CITIES.find((c) => c.id === 'campo-grande-ms');
  const resolvedContrib = resolveUnmaskedContribuinte({
    rawName: proprietario || cityEntry?.titulares[0]?.titular,
    rawDoc: cityEntry?.titulares[0]?.documento,
    cityTitulares: cityEntry?.titulares,
    allTitulares: ALL_TITULARES,
  });
  const contribNome = resolvedContrib.nome || proprietario || undefined;
  const contribDoc = resolvedContrib.documento || undefined;
  const cadastroLimpo = !isCpfCnpj ? identificador.trim() : undefined;
  const consultadoEm = new Date().toISOString();

  const guias: GuiaMunicipioItem[] = [];
  if (effectiveTotalIdentificado > 0) {
    const rawAuditObj = {
      siatDevidos: {
        qtdGuias: qtdDevidos,
        valorLancado: lancadoDevido,
        jurosMultaDesconto: jurosDevido,
        totalDevido,
        avisoTributo300,
      },
      comparativoIptu: compRawPayload,
    };
    const payloadBrutoJson = JSON.stringify(rawAuditObj, null, 2);
    const hashSha256 = crypto.createHash('sha256').update(payloadBrutoJson).digest('hex');
    const isBloqueio = status === 'BLOQUEIO_EMISSAO';
    const situacaoParcial = isBloqueio
      ? 'Valor parcial (emissão bloqueada s/ login)'
      : 'Em aberto';

    if (iptuComparadoValor && iptuComparadoValor > 0 && (totalDevido === 0 || iptuComparadoValor <= totalDevido + 0.01)) {
      guias.push({
        podeEmitirBoleto: false,
        parcialBloqueado: isBloqueio,
        tributo: `IPTU ${iptuComparadoAno} (Lançado no cadastro)`,
        categoria: 'IPTU',
        descricao: isBloqueio
          ? `Valor oficial do IPTU ${iptuComparadoAno} obtido no Comparativo SEFAZ/Campo Grande. A emissão do boleto (Tributo 300) no SIAT exige login do contribuinte.`
          : `IPTU ${iptuComparadoAno} identificado no cadastro de Campo Grande/MS.`,
        parcela: isBloqueio ? 'Lançamento anual (parcial)' : 'Lançamento anual',
        vencimento: '—',
        portalUrl: resolvedPortalUrl,
        valor: iptuComparadoValor,
        valorLancado: iptuComparadoValor,
        jurosMultaCorrecao: 0,
        situacao: situacaoParcial,
        cadastro: cadastroLimpo,
        contribuinte: contribNome,
        cpfCnpj: contribDoc,
        endereco: endereco ?? undefined,
        exercicio: iptuComparadoAno,
        evidencia: {
          sistema: 'SEFAZ Campo Grande (Comparativo IPTU + SIAT)',
          endpointUrl: `https://consultaiptu.campogrande.ms.gov.br/api/debitos/taxas-impostos-comparativo/${identificador.replace(/\D/g, '').padStart(11, '0')}`,
          portalPaginaUrl: resolvedPortalUrl,
          consultadoEm,
          situacaoPortal: situacaoParcial,
          hashSha256,
          payloadBrutoJson,
        },
      });

      const restanteSiat = round2(totalDevido - iptuComparadoValor);
      if (restanteSiat > 0.01) {
        guias.push({
          podeEmitirBoleto: false,
          parcialBloqueado: isBloqueio,
          tributo:
            taxaLixoComparadoValor > 0
              ? 'Taxa de Lixo / Tributo 300 (SIAT)'
              : 'Demais débitos / Tributo 300 (SIAT)',
          categoria: 'Taxas',
          descricao: `Saldo complementar apurado no Extrato SIAT (Total Devidos ${totalDevido.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })} menos IPTU ${iptuComparadoAno} ${iptuComparadoValor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}).`,
          parcela: 'Saldo complementar SIAT (parcial)',
          vencimento: '—',
          portalUrl: resolvedPortalUrl,
          valor: restanteSiat,
          valorLancado: restanteSiat,
          jurosMultaCorrecao: jurosDevido,
          situacao: situacaoParcial,
          cadastro: cadastroLimpo,
          contribuinte: contribNome,
          cpfCnpj: contribDoc,
          endereco: endereco ?? undefined,
          exercicio: iptuComparadoAno,
          evidencia: {
            sistema: 'SIAT Campo Grande (DSF)',
            endpointUrl: postUrl,
            portalPaginaUrl: resolvedPortalUrl,
            consultadoEm,
            situacaoPortal: situacaoParcial,
            hashSha256,
            payloadBrutoJson,
          },
        });
      }
    } else {
      guias.push({
        podeEmitirBoleto: false,
        parcialBloqueado: isBloqueio,
        tributo: 'Tributo 300 — Extrato SIAT',
        categoria: 'IPTU',
        descricao:
          iptuRefResumo ||
          'Saldo total identificado no Extrato SIAT de Campo Grande/MS; detalhamento e emissão de guia exigem login no portal.',
        parcela: isBloqueio ? 'Saldo consolidado SIAT (parcial)' : 'Saldo consolidado SIAT',
        vencimento: '—',
        portalUrl: resolvedPortalUrl,
        valor: effectiveTotalIdentificado,
        valorLancado: lancadoDevido || effectiveTotalIdentificado,
        jurosMultaCorrecao: jurosDevido,
        situacao: situacaoParcial,
        cadastro: cadastroLimpo,
        contribuinte: contribNome,
        cpfCnpj: contribDoc,
        endereco: endereco ?? undefined,
        exercicio: iptuComparadoAno,
        evidencia: {
          sistema: 'SIAT Campo Grande (DSF)',
          endpointUrl: postUrl,
          portalPaginaUrl: resolvedPortalUrl,
          consultadoEm,
          situacaoPortal: situacaoParcial,
          hashSha256,
          payloadBrutoJson,
        },
      });
    }
  }

  return {
    cityId: 'campo-grande-ms',
    cityNomeUf: 'Campo Grande/MS',
    portalUrl: resolvedPortalUrl,
    sistema: 'SIAT Campo Grande (DSF)',
    identificadorConsultado: identificador.trim(),
    tipoIdentificador: isCpfCnpj ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status,
    chegouNaAbaGuias: status !== 'BLOQUEIO_EMISSAO',
    contribuinte: proprietario,
    cadastroRetornado: !isCpfCnpj ? identificador.trim() : null,
    endereco,
    valorDevidoTotal: effectiveTotalIdentificado,
    valorAPagar: totalAPagar,
    valorParcialIptu: iptuComparadoValor,
    qtdGuias: qtdDevidos > 0 ? qtdDevidos : guias.length,
    guias,
    mensagemPortal,
    consultadoEm,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function formatIsoToBR(iso: string | undefined | null): string {
  if (!iso) return '—';
  const match = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(iso);
  return `${match[3]}/${match[2]}/${match[1]}`;
}

interface OxyCadastroItem {
  tipoCadastro?: number;
  cadastroGeral?: number;
  nome?: string;
  cnpjCpf?: string;
  endereco?: string;
  cidadeUf?: string;
}

interface OxyDebitoItem {
  idDebito?: number;
  cadastroGeral?: number;
  descricaoGuia?: string;
  exercicio?: number;
  guiaRecolhimento?: number;
  subDivida?: number;
  parcela?: number;
  nome?: string;
  valor?: number;
  valorPrincipal?: number;
  valorJuros?: number;
  valorMulta?: number;
  valorCorrecao?: number;
  valorDescontoPrincipal?: number;
  valorDescontoJuros?: number;
  valorDescontoMulta?: number;
  valorDescontoCorrecao?: number;
  situacao?: string | number;
  descricaoSituacao?: string;
  vencimento?: string;
  dataLancamento?: string;
  dataDisponibilizacao?: string;
  dataEmissao?: string;
  dataInclusao?: string;
  dataCadastro?: string;
  dataGeracao?: string;
  dataCriacao?: string;
  vencido?: boolean;
  debitos?: Array<{
    dataLancamento?: string;
    dataDisponibilizacao?: string;
    dataEmissao?: string;
    dataInclusao?: string;
    dataCadastro?: string;
    dataGeracao?: string;
    dataCriacao?: string;
  }>;
}

async function consultarOxyElotech(params: {
  cityId: string;
  cityNomeUf: string;
  origin: string;
  portalUrl: string;
  identificador: string;
  identificadores?: string[];
}): Promise<ConsultaMunicipioResponse> {
  const { cityId, cityNomeUf, origin, portalUrl, identificador, identificadores } = params;
  const apiBase = `${origin}/tributos-api`;

  const rawList =
    identificadores && identificadores.length > 0
      ? identificadores
      : [identificador];

  const uniqueTargets = Array.from(
    new Set(
      rawList
        .map((v) => v.trim())
        .filter(Boolean),
    ),
  ).slice(0, 80);

  let cookie = '';
  let unlocksInSession = 0;

  async function ensureSession(forceNew = false): Promise<void> {
    if (!forceNew && cookie && unlocksInSession < 8) return;
    const sRes = await fetchWithTimeout(`${apiBase}/portal/sessao`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Referer: portalUrl,
      },
      body: '{}',
    });
    if (!sRes.ok) {
      throw new Error(`Portal Oxy ${cityNomeUf} retornou HTTP ${sRes.status} ao abrir sessão.`);
    }
    cookie = mergeCookies('', sRes);
    unlocksInSession = 0;
  }

  const resolvedCadastros: OxyCadastroItem[] = [];
  const guias: GuiaMunicipioItem[] = [];
  const seenDebitos = new Set<string>();

  for (const target of uniqueTargets) {
    const isDoc = isProbablyCpfOrCnpj(target);
    const digits = target.replace(/\D/g, '');
    if (!digits) continue;

    await ensureSession();
    unlocksInSession += 1;

    const unlockBody = isDoc
      ? { tipoCadastro: 1, cpfCnpj: digits }
      : { tipoCadastro: 1, cadastroGeral: Number.parseInt(digits, 10) };

    const dRes = await fetchWithTimeout(`${apiBase}/portal/desbloqueio`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: origin,
        Referer: portalUrl,
      },
      body: JSON.stringify(unlockBody),
    });

    // Crítico no Oxy: substituir PORTAL_SESSAO pelo cookie retornado no desbloqueio
    cookie = mergeCookies(cookie, dRes);
    if (!dRes.ok) {
      continue;
    }

    const dJson = (await dRes.json()) as { cadastros?: OxyCadastroItem[] };
    const cadastros = Array.isArray(dJson.cadastros) ? dJson.cadastros : [];
    for (const cad of cadastros) {
      if (!cad.cadastroGeral) continue;
      resolvedCadastros.push(cad);

      const debUrls = [
        `${apiBase}/portal/cadastros/${cad.tipoCadastro ?? 1}/${cad.cadastroGeral}/debitos?vencidos=true`,
        `${apiBase}/portal/cadastros/${cad.tipoCadastro ?? 1}/${cad.cadastroGeral}/debitos?vencidos=false`,
      ];

      for (const debUrl of debUrls) {
        const debRes = await fetchWithTimeout(debUrl, {
          headers: {
            Accept: 'application/json',
            Cookie: cookie,
            Referer: portalUrl,
          },
        });
        if (!debRes.ok) continue;
        const debList = (await debRes.json()) as OxyDebitoItem[];
        if (!Array.isArray(debList)) continue;

        for (const d of debList) {
          const dedupKey = d.idDebito
            ? `id-${d.idDebito}`
            : `${cad.cadastroGeral}-${d.guiaRecolhimento}-${d.parcela}-${d.vencimento}`;
          if (seenDebitos.has(dedupKey)) continue;
          seenDebitos.add(dedupKey);

          const valorTotalItem = round2(Number(d.valor) || 0);
          if (valorTotalItem <= 0) continue;

          const tributoDesc = (d.descricaoGuia || 'Tributo Municipal').trim();
          const descontoTotal = round2(
            (Number(d.valorDescontoPrincipal) || 0) +
              (Number(d.valorDescontoJuros) || 0) +
              (Number(d.valorDescontoMulta) || 0) +
              (Number(d.valorDescontoCorrecao) || 0),
          );
          const jurosMulta = round2(
            (Number(d.valorJuros) || 0) +
              (Number(d.valorMulta) || 0) +
              (Number(d.valorCorrecao) || 0),
          );
          const valorLancado = round2(
            Number(d.valorPrincipal) || Math.max(0, valorTotalItem - jurosMulta) || valorTotalItem,
          );

          const cityEntry = CITIES.find((c) => c.id === cityId);
          const resolvedContrib = resolveUnmaskedContribuinte({
            rawName: (cad.nome || d.nome || '').trim(),
            rawDoc: cad.cnpjCpf,
            cityTitulares: cityEntry?.titulares,
            allTitulares: ALL_TITULARES,
          });

          const nestedDeb = d.debitos?.[0];
          const oxyReleaseCandidates: Array<[string, string | undefined]> = [
            ['dataLancamento', d.dataLancamento],
            ['dataDisponibilizacao', d.dataDisponibilizacao],
            ['dataEmissao', d.dataEmissao],
            ['dataInclusao', d.dataInclusao],
            ['dataCadastro', d.dataCadastro],
            ['dataGeracao', d.dataGeracao],
            ['dataCriacao', d.dataCriacao],
            ['debitos[0].dataLancamento', nestedDeb?.dataLancamento],
            ['debitos[0].dataDisponibilizacao', nestedDeb?.dataDisponibilizacao],
            ['debitos[0].dataEmissao', nestedDeb?.dataEmissao],
            ['debitos[0].dataInclusao', nestedDeb?.dataInclusao],
            ['debitos[0].dataCadastro', nestedDeb?.dataCadastro],
            ['debitos[0].dataGeracao', nestedDeb?.dataGeracao],
            ['debitos[0].dataCriacao', nestedDeb?.dataCriacao],
          ];
          const matchedOxyRelease = oxyReleaseCandidates.find(
            ([, val]) => typeof val === 'string' && val.trim().length > 0 && !val.startsWith('1899-'),
          );
          const campoDataEmissao = matchedOxyRelease?.[0];
          const rawDataLancamento = matchedOxyRelease?.[1]?.trim();
          const cadStr = String(cad.cadastroGeral);
          const directGuidePortalUrl = buildDirectPortalUrl(cityId, cadStr) ?? portalUrl;
          const itemConsultadoEm = new Date().toISOString();
          const payloadBrutoJson = JSON.stringify(d, null, 2);
          const hashSha256 = crypto.createHash('sha256').update(payloadBrutoJson).digest('hex');
          const registroIdParts = [
            d.idDebito ? `idDebito=${d.idDebito}` : null,
            d.guiaRecolhimento ? `guia=${d.guiaRecolhimento}` : null,
            d.subDivida ? `sub=${d.subDivida}` : null,
          ].filter(Boolean);
          const evidencia: GuiaEvidenciaPortal = {
            sistema: 'Elotech Oxy (Tributos API)',
            endpointUrl: debUrl,
            portalPaginaUrl: directGuidePortalUrl,
            consultadoEm: itemConsultadoEm,
            registroId: registroIdParts.join(' · ') || undefined,
            campoDataEmissao,
            valorBrutoDataEmissao: rawDataLancamento,
            campoDataVencimento: 'vencimento',
            valorBrutoDataVencimento: d.vencimento || undefined,
            situacaoPortal:
              [d.situacao, d.descricaoSituacao].filter(Boolean).join(' · ') ||
              (d.vencido ? 'Vencida' : 'Em aberto'),
            hashSha256,
            payloadBrutoJson,
          };

          guias.push({
            idDebito: d.idDebito,
            podeEmitirBoleto: Boolean(d.idDebito || d.guiaRecolhimento),
            tributo: tributoDesc,
            categoria: /\biptu\b/i.test(tributoDesc) ? 'IPTU' : 'Taxas',
            descricao: d.guiaRecolhimento
              ? `${tributoDesc} (Guia ${d.guiaRecolhimento}${d.subDivida ? ` · Sub-${d.subDivida}` : ''})`
              : tributoDesc,
            parcela:
              d.parcela && d.parcela > 0
                ? `Parcela ${d.parcela}`
                : `Única${d.subDivida ? ` (Sub-${d.subDivida})` : ''}`,
            vencimento: formatIsoToBR(d.vencimento),
            vencimentoIso: d.vencimento || undefined,
            dataEmissao: rawDataLancamento ? formatIsoToBR(rawDataLancamento) : undefined,
            dataEmissaoIso: rawDataLancamento ? rawDataLancamento.slice(0, 10) : undefined,
            portalUrl: directGuidePortalUrl,
            valor: valorTotalItem,
            valorLancado,
            valorDesconto: descontoTotal,
            valorMulta: round2(Number(d.valorMulta) || 0),
            valorJuros: round2(Number(d.valorJuros) || 0),
            valorCorrecao: round2(Number(d.valorCorrecao) || 0),
            jurosMultaCorrecao: jurosMulta,
            situacao: d.descricaoSituacao || (d.vencido ? 'Vencida' : 'Em aberto'),
            cadastro: cadStr,
            contribuinte: resolvedContrib.nome || (cad.nome || d.nome || '').trim() || undefined,
            cpfCnpj: resolvedContrib.documento || undefined,
            endereco: cad.endereco || undefined,
            exercicio: d.exercicio || undefined,
            guiaRecolhimento: d.guiaRecolhimento ? String(d.guiaRecolhimento) : undefined,
            evidencia,
          });
        }
      }
    }
  }

  const arrived = resolvedCadastros.length > 0;
  const totalValor = round2(guias.reduce((acc, g) => acc + g.valor, 0));
  const contributorsFromGuides = Array.from(
    new Set(guias.map((g) => g.contribuinte).filter((v): v is string => Boolean(v))),
  );
  const contributorsFromCadastros = Array.from(
    new Set(resolvedCadastros.map((c) => c.nome?.trim()).filter((v): v is string => Boolean(v))),
  );
  const contribuinteResumo =
    contributorsFromGuides.length > 0
      ? contributorsFromGuides.join(' · ')
      : contributorsFromCadastros[0] || null;

  const cadastrosRetornados = Array.from(
    new Set(
      (guias.length > 0
        ? guias.map((g) => g.cadastro).filter((v): v is string => Boolean(v))
        : resolvedCadastros.map((c) => String(c.cadastroGeral))
      ),
    ),
  );

  let mensagemPortal: string;
  if (!arrived) {
    mensagemPortal = `Cadastro "${identificador.trim()}" não localizado no módulo Imobiliário Urbano do portal Oxy (${cityNomeUf}).`;
  } else if (guias.length > 0) {
    mensagemPortal = `${resolvedCadastros.length} cadastro(s) verificado(s) ao vivo na aba de débitos Oxy — ${guias.length} guia(s) em aberto totalizando ${totalValor.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}.`;
  } else {
    mensagemPortal = `Acesso direto ao vivo na aba de débitos Oxy (${resolvedCadastros.length} cadastro(s) verificado(s)) — nenhuma guia em aberto encontrada.`;
  }

  return {
    cityId,
    cityNomeUf,
    portalUrl:
      buildDirectPortalUrl(cityId, cadastrosRetornados[0] || identificador) ?? portalUrl,
    sistema: 'Elotech Oxy (Tributos API)',
    identificadorConsultado:
      uniqueTargets.length > 1
        ? `${uniqueTargets.length} cadastros (${uniqueTargets.slice(0, 3).join(', ')}...)`
        : identificador.trim(),
    tipoIdentificador: isProbablyCpfOrCnpj(identificador) ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: arrived,
    contribuinte: contribuinteResumo,
    cadastroRetornado: cadastrosRetornados.join(', ') || null,
    endereco: resolvedCadastros[0]?.endereco || null,
    valorDevidoTotal: totalValor,
    valorAPagar: totalValor,
    qtdGuias: guias.length,
    guias,
    mensagemPortal,
    consultadoEm: new Date().toISOString(),
  };
}

export async function consultarParanagua(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarOxyElotech({
    cityId: 'paranagua-pr',
    cityNomeUf: 'Paranaguá/PR',
    origin: 'https://paranagua.oxy.elotech.com.br',
    portalUrl: 'https://paranagua.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    identificador,
    identificadores,
  });
}

export async function consultarMedianeira(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarOxyElotech({
    cityId: 'medianeira-pr',
    cityNomeUf: 'Medianeira/PR',
    origin: 'https://medianeira.oxy.elotech.com.br',
    portalUrl: 'https://medianeira.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    identificador,
    identificadores,
  });
}

export async function consultarNovaSantaRita(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarOxyElotech({
    cityId: 'nova-santa-rita-rs',
    cityNomeUf: 'Nova Santa Rita/RS',
    origin: 'https://novasantarita.oxy.elotech.com.br',
    portalUrl: 'https://novasantarita.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    identificador,
    identificadores,
  });
}

export async function consultarPiraiDoSul(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarOxyElotech({
    cityId: 'pirai-do-sul-pr',
    cityNomeUf: 'Piraí do Sul/PR',
    origin: 'https://piraidosul.oxy.elotech.com.br',
    portalUrl: 'https://piraidosul.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    identificador,
    identificadores,
  });
}

const OXY_PORTALS: Record<string, { origin: string; hostname: string; portalUrl: string; nomeUf: string }> = {
  'paranagua-pr': {
    origin: 'https://paranagua.oxy.elotech.com.br',
    hostname: 'paranagua.oxy.elotech.com.br',
    portalUrl: 'https://paranagua.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    nomeUf: 'Paranaguá/PR',
  },
  'medianeira-pr': {
    origin: 'https://medianeira.oxy.elotech.com.br',
    hostname: 'medianeira.oxy.elotech.com.br',
    portalUrl: 'https://medianeira.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    nomeUf: 'Medianeira/PR',
  },
  'nova-santa-rita-rs': {
    origin: 'https://novasantarita.oxy.elotech.com.br',
    hostname: 'novasantarita.oxy.elotech.com.br',
    portalUrl: 'https://novasantarita.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    nomeUf: 'Nova Santa Rita/RS',
  },
  'pirai-do-sul-pr': {
    origin: 'https://piraidosul.oxy.elotech.com.br',
    hostname: 'piraidosul.oxy.elotech.com.br',
    portalUrl: 'https://piraidosul.oxy.elotech.com.br/portal-contribuinte/consulta-debitos',
    nomeUf: 'Piraí do Sul/PR',
  },
};

export async function emitirBoletoOxy(params: {
  cityId: string;
  cadastro: string;
  idDebito?: number;
  guiaRecolhimento?: string;
}): Promise<EmissaoMunicipioBoletoResponse> {
  const portal = OXY_PORTALS[params.cityId];
  if (!portal) {
    const err = new Error('Emissão de boleto PDF não configurada para este município.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const cadastroDigits = params.cadastro.replace(/\D/g, '');
  const cadastroNum = Number.parseInt(cadastroDigits, 10);
  if (!cadastroDigits || Number.isNaN(cadastroNum) || cadastroNum <= 0) {
    const err = new Error('Cadastro imobiliário inválido para emissão de boleto.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  const apiBase = `${portal.origin}/tributos-api`;
  const sRes = await fetchWithTimeout(`${apiBase}/portal/sessao`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Origin: portal.origin,
      Referer: portal.portalUrl,
    },
    body: '{}',
  });
  if (!sRes.ok) {
    throw new Error(`Portal Oxy ${portal.nomeUf} retornou HTTP ${sRes.status} ao abrir sessão.`);
  }
  let cookie = mergeCookies('', sRes);

  let tipoCadastro = 1;
  let matched: OxyDebitoItem | undefined;
  const rawDebitos: OxyDebitoItem[] = [];

  for (const candidateTipo of [1, 2, 3, 9]) {
    const dRes = await fetchWithTimeout(`${apiBase}/portal/desbloqueio`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: portal.origin,
        Referer: portal.portalUrl,
      },
      body: JSON.stringify({ tipoCadastro: candidateTipo, cadastroGeral: cadastroNum }),
    });
    cookie = mergeCookies(cookie, dRes);
    if (!dRes.ok) continue;

    const dJson = (await dRes.json()) as { cadastros?: OxyCadastroItem[] };
    const cad = (dJson.cadastros ?? []).find((c) => c.cadastroGeral === cadastroNum) ?? dJson.cadastros?.[0];
    if (!cad) continue;

    const resolvedTipo = cad.tipoCadastro ?? candidateTipo;
    const candidateDebitos: OxyDebitoItem[] = [];
    for (const vencidos of ['true', 'false']) {
      const debRes = await fetchWithTimeout(
        `${apiBase}/portal/cadastros/${resolvedTipo}/${cadastroNum}/debitos?vencidos=${vencidos}`,
        {
          headers: {
            Accept: 'application/json',
            Cookie: cookie,
            Referer: portal.portalUrl,
          },
        },
      );
      if (!debRes.ok) continue;
      const list = (await debRes.json()) as OxyDebitoItem[];
      if (Array.isArray(list)) {
        candidateDebitos.push(...list);
      }
    }

    if (candidateDebitos.length > 0) {
      tipoCadastro = resolvedTipo;
      rawDebitos.push(...candidateDebitos);
      matched = candidateDebitos.find((d) => {
        if (params.idDebito && d.idDebito === params.idDebito) return true;
        if (params.guiaRecolhimento && String(d.guiaRecolhimento ?? '') === params.guiaRecolhimento) {
          return true;
        }
        return false;
      });
      if (matched || (!params.idDebito && !params.guiaRecolhimento)) {
        matched = matched ?? candidateDebitos[0];
        break;
      }
    }
  }

  if (!matched && !params.idDebito && !params.guiaRecolhimento) {
    matched = rawDebitos[0];
  }

  if (!matched) {
    throw new Error(`Débito não localizado no cadastro ${cadastroNum} de ${portal.nomeUf}.`);
  }

  const bolRes = await fetchWithTimeout(
    `${apiBase}/portal/cadastros/${tipoCadastro}/${cadastroNum}/boletos`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Cookie: cookie,
        Origin: portal.origin,
        Referer: portal.portalUrl,
      },
      body: JSON.stringify({ debitos: [matched] }),
    },
  );
  if (!bolRes.ok) {
    throw new Error(`Falha HTTP ${bolRes.status} ao gerar boleto oficial em ${portal.nomeUf}.`);
  }

  const bolJson = (await bolRes.json()) as {
    urlImpressao?: string;
    linhaDigitavel?: string;
    textoQrCode?: string;
    valorAPagar?: number;
  };

  let resolvedUrl: string | null = null;
  if (bolJson.urlImpressao) {
    const parsed = new URL(bolJson.urlImpressao, portal.origin);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname === portal.hostname &&
      parsed.port === '' &&
      parsed.pathname.startsWith('/tributos-api/')
    ) {
      resolvedUrl = `${portal.origin}${parsed.pathname}${parsed.search}`;
    }
  }

  return {
    cityId: params.cityId,
    cadastro: String(cadastroNum),
    idDebito: matched.idDebito ?? params.idDebito,
    urlImpressao: resolvedUrl,
    pdfProxyUrl: resolvedUrl
      ? `/api/oxy-pdf?cityId=${encodeURIComponent(params.cityId)}&url=${encodeURIComponent(resolvedUrl)}`
      : null,
    linhaDigitavel: bolJson.linhaDigitavel ?? null,
    qrCodePix: bolJson.textoQrCode ?? null,
    valorAPagar: typeof bolJson.valorAPagar === 'number' ? round2(bolJson.valorAPagar) : null,
  };
}

export async function baixarOxyPdfBuffer(cityId: string, rawUrl: string): Promise<Buffer> {
  const portal = OXY_PORTALS[cityId];
  if (!portal) {
    const err = new Error('Município não autorizado para download direto de PDF.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 400;
    throw err;
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    const err = new Error('URL de boleto inválida.') as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  if (
    parsed.protocol !== 'https:' ||
    parsed.hostname !== portal.hostname ||
    parsed.port !== '' ||
    parsed.username !== '' ||
    parsed.password !== '' ||
    !parsed.pathname.startsWith('/tributos-api/')
  ) {
    const err = new Error('Origem de impressão não permitida para este município.') as Error & {
      statusCode?: number;
    };
    err.statusCode = 403;
    throw err;
  }

  const safeUrl = `${portal.origin}${parsed.pathname}${parsed.search}`;
  const response = await fetchWithTimeout(safeUrl, {
    headers: {
      Accept: 'application/pdf,*/*',
      Referer: portal.portalUrl,
    },
  });

  if (!response.ok) {
    throw new Error(`Falha HTTP ${response.status} ao baixar PDF do boleto.`);
  }

  const ab = await response.arrayBuffer();
  const buf = Buffer.from(ab);
  if (buf.subarray(0, 5).toString('ascii') !== '%PDF-') {
    throw new Error('O portal municipal não retornou um arquivo PDF válido.');
  }
  return buf;
}

const FIORILLI_SIA_SECRET = 'ZmlvcmlsbGktc29mdHdhcmUtbHRkYQ==';

interface FiorilliCadastroItem {
  codigo?: string;
  cod_cad?: string;
  cod_cnt?: string;
  cnpj_cnt?: string;
  nome_cnt?: string;
  endereco?: string;
  modulo?: number;
  tipo_relacionamento?: number;
}

interface FiorilliParcelaItem {
  cod_div?: string;
  parcela_par?: string | number;
  unica_par?: string;
  datavenci_par?: string;
  valor?: number | string;
  correcao?: number | string;
  multa?: number | string;
  juros?: number | string;
  desconto?: number | string;
  saldo?: number | string;
  descricao_rep?: string;
  ano_div?: number | string;
  datacadast_div?: string;
  dataemissao_doc?: string;
  data_emissao?: string;
  datalanca_div?: string;
  data_lancamento?: string;
  datainclu_div?: string;
  data_inclusao?: string;
  data_cadastro?: string;
  datadisponibilizacao?: string;
  data_disponibilizacao?: string;
  data_geracao?: string;
}

interface FiorilliDividaItem {
  cod_div?: string;
  ano_div?: number | string;
  descricao_rep?: string;
  descricao?: string;
  cadastro?: string;
  nome_cnt?: string;
  cnpj_cnt?: string;
  datavenci_par?: string;
  datacadast_div?: string;
  dataemissao_doc?: string;
  data_emissao?: string;
  datalanca_div?: string;
  data_lancamento?: string;
  datainclu_div?: string;
  data_inclusao?: string;
  data_cadastro?: string;
  datadisponibilizacao?: string;
  data_disponibilizacao?: string;
  data_geracao?: string;
  valor?: number | string;
  saldo?: number | string;
  parcelas?: FiorilliParcelaItem[];
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

async function consultarFiorilliApiPortal(params: {
  cityId: string;
  cityNomeUf: string;
  baseUrl: string;
  portalUrl: string;
  identificador: string;
  identificadores?: string[];
}): Promise<ConsultaMunicipioResponse> {
  const { cityId, cityNomeUf, baseUrl, portalUrl, identificador, identificadores } = params;
  const apiBase = `${baseUrl}/server/api/sia/portal/servicos`;

  const tsRes = await fetchWithTimeout(`${baseUrl}/server/api/auth/timestamp`, {
    headers: { Accept: 'application/json' },
  });
  if (!tsRes.ok) {
    throw new Error(`Portal Fiorilli SIA (${cityNomeUf}) retornou HTTP ${tsRes.status} ao obter timestamp.`);
  }
  const tsJson = (await tsRes.json()) as { unix?: number | string };
  const unix = String(tsJson.unix ?? Math.floor(Date.now() / 1000));
  const token = crypto
    .createHmac('sha256', Buffer.from(FIORILLI_SIA_SECRET, 'utf8'))
    .update(`cG9ydGFsLXNlcnZpY29z:${unix}`)
    .digest('hex');

  const apiHeaders = {
    Accept: 'application/json',
    'x-srv-route': 'carne',
    'x-portal-servicos-token': token,
    'x-timestamp': unix,
  };

  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  const uniqueTargets = Array.from(
    new Set(rawTargets.map((v) => v.trim()).filter(Boolean)),
  ).slice(0, 80);

  const resolvedMap = new Map<string, FiorilliCadastroItem>();

  await runWithConcurrency(uniqueTargets, 6, async (target) => {
    const isDoc = isProbablyCpfOrCnpj(target);
    const digits = target.replace(/\D/g, '');
    if (!digits) return;

    const lookupUrl = isDoc
      ? `${apiBase}/principal/contribuintes/${digits}/cadastros`
      : `${apiBase}/principal/cadastros?modulo=1&cadastro=${digits.padStart(9, '0')}`;

    const res = await fetchWithTimeout(lookupUrl, { headers: apiHeaders });
    if (!res.ok) return;
    const payload = (await res.json()) as
      | FiorilliCadastroItem[]
      | { data?: FiorilliCadastroItem[]; cadastros?: FiorilliCadastroItem[] };

    const list = Array.isArray(payload)
      ? payload
      : Array.isArray(payload.data)
        ? payload.data
        : Array.isArray(payload.cadastros)
          ? payload.cadastros
          : [];

    for (const item of list) {
      // Aceita apenas cadastros imobiliários (modulo === 1) para consulta por div.cod_ipt_div,
      // evitando colisão de códigos de ISS/mobiliário (modulo 2) com imóveis de terceiros.
      const isImobiliario = item.modulo === undefined || item.modulo === 1;
      if (item.codigo && isImobiliario) {
        resolvedMap.set(String(item.codigo), item);
      }
    }
  });

  const resolvedList = Array.from(resolvedMap.values());
  const guias: GuiaMunicipioItem[] = [];
  const seenDivKeys = new Set<string>();

  await runWithConcurrency(resolvedList, 6, async (cad) => {
    const divUrl = `${apiBase}/financeiro/lancamentos/dividas?fields=div.cod_ipt_div,eq,${encodeURIComponent(String(cad.codigo))}&mostrarcotaunica=S`;
    const divRes = await fetchWithTimeout(divUrl, { headers: apiHeaders });
    if (!divRes.ok) return;
    const divPayload = (await divRes.json()) as
      | FiorilliDividaItem[]
      | { data?: FiorilliDividaItem[] };
    const divList = Array.isArray(divPayload)
      ? divPayload
      : Array.isArray(divPayload.data)
        ? divPayload.data
        : [];

    const expectedCadDigits = (cad.cod_cad || '').replace(/\D/g, '').replace(/^0+/, '');
    const expectedDocDigits = (cad.cnpj_cnt || '').replace(/\D/g, '');

    for (const div of divList) {
      const divCadDigits = (div.cadastro || '').replace(/\D/g, '').replace(/^0+/, '');
      const divDocDigits = (div.cnpj_cnt || '').replace(/\D/g, '');
      // Confirma que a dívida pertence realmente ao cadastro/CPF-CNPJ consultado
      if (
        expectedDocDigits &&
        divDocDigits &&
        divDocDigits !== expectedDocDigits &&
        expectedCadDigits &&
        divCadDigits &&
        divCadDigits !== expectedCadDigits
      ) {
        continue;
      }

      const parcelas = Array.isArray(div.parcelas) && div.parcelas.length > 0
        ? div.parcelas
        : [
            {
              cod_div: div.cod_div,
              ano_div: div.ano_div,
              descricao_rep: div.descricao_rep || div.descricao,
              datavenci_par: div.datavenci_par,
              valor: div.valor,
              saldo: div.saldo,
            },
          ];

      for (const p of parcelas) {
        const val = round2(Number(p.saldo ?? p.valor) || 0);
        if (val <= 0) continue;

        const dedupKey = `${cad.codigo}-${p.cod_div ?? div.cod_div ?? ''}-${p.parcela_par ?? ''}-${p.datavenci_par ?? ''}`;
        if (seenDivKeys.has(dedupKey)) continue;
        seenDivKeys.add(dedupKey);

        const desc = (p.descricao_rep || div.descricao_rep || div.descricao || 'IPTU / Carnê').trim();
        const isUnica = String(p.unica_par || '').toUpperCase() === 'S';
        const parcLabel = isUnica
          ? 'Cota Única'
          : p.parcela_par !== undefined && p.parcela_par !== null
            ? `Parcela ${p.parcela_par}`
            : 'Guia';
        const jurosMulta = round2(
          (Number(p.correcao) || 0) + (Number(p.multa) || 0) + (Number(p.juros) || 0),
        );
        const desconto = round2(Number(p.desconto) || 0);

        const fiorilliReleaseCandidates: Array<[string, string | undefined]> = [
          ['parcela.datadisponibilizacao', p.datadisponibilizacao],
          ['parcela.data_disponibilizacao', p.data_disponibilizacao],
          ['divida.datadisponibilizacao', div.datadisponibilizacao],
          ['divida.data_disponibilizacao', div.data_disponibilizacao],
          ['parcela.datacadast_div', p.datacadast_div],
          ['divida.datacadast_div', div.datacadast_div],
          ['parcela.dataemissao_doc', p.dataemissao_doc],
          ['divida.dataemissao_doc', div.dataemissao_doc],
          ['parcela.data_emissao', p.data_emissao],
          ['divida.data_emissao', div.data_emissao],
          ['parcela.datalanca_div', p.datalanca_div],
          ['divida.datalanca_div', div.datalanca_div],
          ['parcela.data_lancamento', p.data_lancamento],
          ['divida.data_lancamento', div.data_lancamento],
          ['parcela.datainclu_div', p.datainclu_div],
          ['divida.datainclu_div', div.datainclu_div],
          ['parcela.data_inclusao', p.data_inclusao],
          ['divida.data_inclusao', div.data_inclusao],
          ['parcela.data_cadastro', p.data_cadastro],
          ['divida.data_cadastro', div.data_cadastro],
          ['parcela.data_geracao', p.data_geracao],
          ['divida.data_geracao', div.data_geracao],
        ];
        const matchedFiorilliRelease = fiorilliReleaseCandidates.find(
          ([, v]) => typeof v === 'string' && v.trim().length > 0,
        );
        const campoDataEmissao = matchedFiorilliRelease?.[0];
        const rawEmissao = matchedFiorilliRelease?.[1]?.trim();
        const cadDisplay = cad.cod_cad || String(cad.codigo);
        const guidePortalUrl = buildDirectPortalUrl(cityId, cadDisplay) ?? portalUrl;
        const itemConsultadoEm = new Date().toISOString();
        const rawPayloadObj = {
          cod_div: div.cod_div,
          ano_div: div.ano_div,
          cadastro: div.cadastro ?? cadDisplay,
          datacadast_div: div.datacadast_div,
          dataemissao_doc: div.dataemissao_doc,
          data_emissao: div.data_emissao,
          parcela: p,
        };
        const payloadBrutoJson = JSON.stringify(rawPayloadObj, null, 2);
        const hashSha256 = crypto.createHash('sha256').update(payloadBrutoJson).digest('hex');
        const evidencia: GuiaEvidenciaPortal = {
          sistema: 'Fiorilli Portal de Serviços (SIA API)',
          endpointUrl: divUrl,
          portalPaginaUrl: guidePortalUrl,
          consultadoEm: itemConsultadoEm,
          registroId: [
            p.cod_div ?? div.cod_div ? `cod_div=${p.cod_div ?? div.cod_div}` : null,
            p.parcela_par !== undefined ? `parcela=${p.parcela_par}` : null,
          ]
            .filter(Boolean)
            .join(' · ') || undefined,
          campoDataEmissao,
          valorBrutoDataEmissao: rawEmissao,
          campoDataVencimento: 'datavenci_par',
          valorBrutoDataVencimento: p.datavenci_par || undefined,
          situacaoPortal: 'Em aberto',
          hashSha256,
          payloadBrutoJson,
        };

        guias.push({
          tributo: desc,
          categoria: /(\biptu\b|imposto\s+pred)/i.test(desc) ? 'IPTU' : 'Taxas',
          descricao: desc,
          parcela: parcLabel,
          vencimento: p.datavenci_par
            ? /\d{4}-\d{2}-\d{2}/.test(p.datavenci_par)
              ? formatIsoToBR(p.datavenci_par)
              : p.datavenci_par
            : '—',
          vencimentoIso: p.datavenci_par && /\d{4}-\d{2}-\d{2}/.test(p.datavenci_par)
            ? p.datavenci_par.slice(0, 10)
            : undefined,
          dataEmissao: rawEmissao
            ? /\d{4}-\d{2}-\d{2}/.test(rawEmissao)
              ? formatIsoToBR(rawEmissao)
              : rawEmissao
            : undefined,
          dataEmissaoIso: rawEmissao && /\d{4}-\d{2}-\d{2}/.test(rawEmissao)
            ? rawEmissao.slice(0, 10)
            : undefined,
          portalUrl: guidePortalUrl,
          valor: val,
          valorLancado: round2(Number(p.valor) || val),
          valorDesconto: desconto,
          valorMulta: round2(Number(p.multa) || 0),
          valorJuros: round2(Number(p.juros) || 0),
          valorCorrecao: round2(Number(p.correcao) || 0),
          jurosMultaCorrecao: jurosMulta,
          situacao: 'Em aberto',
          cadastro: cadDisplay,
          contribuinte:
            resolveUnmaskedContribuinte({
              rawName: cad.nome_cnt,
              rawDoc: cad.cnpj_cnt,
              cityTitulares: CITIES.find((c) => c.id === cityId)?.titulares,
              allTitulares: ALL_TITULARES,
            }).nome ||
            cad.nome_cnt ||
            undefined,
          cpfCnpj:
            resolveUnmaskedContribuinte({
              rawName: cad.nome_cnt,
              rawDoc: cad.cnpj_cnt,
              cityTitulares: CITIES.find((c) => c.id === cityId)?.titulares,
              allTitulares: ALL_TITULARES,
            }).documento || undefined,
          endereco: cad.endereco || undefined,
          exercicio: Number(p.ano_div ?? div.ano_div) || undefined,
          evidencia,
        });
      }
    }
  });

  const arrived = resolvedList.length > 0;
  const totalValor = round2(guias.reduce((acc, g) => acc + g.valor, 0));
  const contributors = Array.from(
    new Set(resolvedList.map((c) => c.nome_cnt?.trim()).filter((v): v is string => Boolean(v))),
  );

  return {
    cityId,
    cityNomeUf,
    portalUrl:
      buildDirectPortalUrl(
        cityId,
        resolvedList[0]?.cod_cad || resolvedList[0]?.codigo || identificador,
      ) ?? portalUrl,
    sistema: 'Fiorilli Portal de Serviços (SIA API)',
    identificadorConsultado:
      uniqueTargets.length > 1
        ? `${uniqueTargets.length} cadastros verificados`
        : identificador.trim(),
    tipoIdentificador: isProbablyCpfOrCnpj(identificador) ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: arrived,
    contribuinte: contributors[0] || null,
    cadastroRetornado: resolvedList[0]?.cod_cad || resolvedList[0]?.codigo || null,
    endereco: resolvedList[0]?.endereco || null,
    valorDevidoTotal: totalValor,
    valorAPagar: totalValor,
    qtdGuias: guias.length,
    guias,
    mensagemPortal: !arrived
      ? `Cadastro "${identificador.trim()}" não localizado no portal SIA de ${cityNomeUf}.`
      : guias.length > 0
        ? `${resolvedList.length} cadastro(s) verificado(s) ao vivo no portal SIA — ${guias.length} guia(s) em aberto.`
        : `Acesso direto ao vivo ao módulo de carnês/dívidas (${resolvedList.length} cadastro(s) verificado(s)) — sem guias em aberto.`,
    consultadoEm: new Date().toISOString(),
  };
}

export async function consultarSerafinaCorrea(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarFiorilliApiPortal({
    cityId: 'serafina-correa-rs',
    cityNomeUf: 'Serafina Corrêa/RS',
    baseUrl: 'https://serafinacorrea.portalservicos.app.br',
    portalUrl: 'https://serafinacorrea.portalservicos.app.br/carne?menu=5',
    identificador,
    identificadores,
  });
}

export async function consultarMirassolDOeste(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarFiorilliApiPortal({
    cityId: 'mirassol-d-oeste-mt',
    cityNomeUf: "Mirassol d'Oeste/MT",
    baseUrl: 'https://mirassoldoeste.portalservicos.app.br:2053',
    portalUrl: 'https://mirassoldoeste.portalservicos.app.br:2053/carne?menu=6',
    identificador,
    identificadores,
  });
}

async function consultarPronimCidade360(params: {
  cityId: string;
  cityNomeUf: string;
  origin: string;
  identificador: string;
  identificadores?: string[];
}): Promise<ConsultaMunicipioResponse> {
  const { cityId, cityNomeUf, origin, identificador, identificadores } = params;
  const indexUrl = `${origin}/iptu/index.php`;
  const buscaUrl = `${origin}/iptu/busca.php`;

  const r1 = await fetchWithTimeout(indexUrl);
  if (!r1.ok) {
    throw new Error(`Portal Pronim de ${cityNomeUf} retornou HTTP ${r1.status}.`);
  }
  let cookie = mergeCookies('', r1);
  const html1 = await r1.text();
  const csrf =
    html1.match(/id=["']csrf_token["'][^>]*value=["']([^"']+)["']/i)?.[1] ||
    html1.match(/name=["']csrf_token["'][^>]*value=["']([^"']+)["']/i)?.[1] ||
    '';

  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  // Prioriza CNPJ/CPF quando disponível para localizar todos os cadastros vinculados ao titular
  const uniqueTargets = Array.from(new Set(rawTargets.map((v) => v.trim()).filter(Boolean)))
    .sort((a, b) => Number(isProbablyCpfOrCnpj(b)) - Number(isProbablyCpfOrCnpj(a)))
    .slice(0, 10);

  const anoAtual = String(new Date().getFullYear());
  const guias: GuiaMunicipioItem[] = [];
  const seenRowKeys = new Set<string>();
  const matchedCadastros: string[] = [];
  let matchedContribuinte: string | null = null;
  let lastTarget = identificador.trim();
  let lastNotFound = true;
  let lastNoParcelas = false;

  for (const target of uniqueTargets) {
    lastTarget = target;
    const isDoc = isProbablyCpfOrCnpj(target);
    const formBody = new URLSearchParams({
      cpfaux: target,
      tipo_filtro: isDoc ? '1' : '1001',
      cadastro: isDoc ? '' : '0',
      ano_debito: anoAtual,
      searchValue: target,
      csrf_token: csrf,
    });

    const r2 = await fetchWithTimeout(buscaUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
        Cookie: cookie,
        Origin: origin,
        Referer: indexUrl,
      },
      body: formBody,
    });
    cookie = mergeCookies(cookie, r2);
    if (!r2.ok) {
      throw new Error(`Consulta Pronim de ${cityNomeUf} retornou HTTP ${r2.status}.`);
    }

    const html2 = await r2.text();
    const plain = htmlToPlainText(html2);

    const notFound = /Cadastro\s+n[ãa]o\s+encontrado|Nenhum\s+registro|n[ãa]o\s+localizado/i.test(plain);
    const noParcelas = /N[ãa]o\s+existem\s+parcela\(s\)/i.test(plain);
    const headerMatch = plain.match(
      /Cadastro\s+(?:Imobili[áa]rio|Econ[ôo]mico|Diversos|SEOSP|Cont\.\s*Eventual[^:]*):\s*(\d+)\s*[–-]\s*(.+?)(?:\s+(?:RUA|AV|AVENIDA|ROD|PR\s+\d|ESTRADA|TRAV|PRACA|PRAÇA|S\/N|N[ãa]o existem|Cadastro\s+))/i,
    );
    const allCads = [...plain.matchAll(/Cadastro\s+(?:Imobili[áa]rio|Econ[ôo]mico|Diversos|SEOSP|Cont\.\s*Eventual[^:]*):\s*(\d+)/gi)].map(
      (m) => m[1],
    );
    for (const c of allCads) {
      if (c && !matchedCadastros.includes(c)) matchedCadastros.push(c);
    }
    if (!matchedContribuinte && headerMatch?.[2]?.trim()) {
      matchedContribuinte = headerMatch[2].trim();
    }

    const itemConsultadoEm = new Date().toISOString();
    const guidePortalUrl = buildDirectPortalUrl(cityId, allCads[0] || target) ?? indexUrl;

    if (!notFound && !noParcelas) {
      for (const { headers, cells } of extractHtmlTableHeadersAndRows(html2)) {
        const moneyCell = cells.find((c) => /^\s*(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2}\s*$/.test(c));
        if (moneyCell && !/Total/i.test(cells.join(' '))) {
          const rowKey = `${allCads[0] || target}|${cells.join('|')}`;
          if (seenRowKeys.has(rowKey)) continue;
          seenRowKeys.add(rowKey);

          const dates = resolveDatesFromHtmlRow(headers, cells);
          const rawRowJson = JSON.stringify({ headers, cells }, null, 2);
          guias.push({
            tributo: 'IPTU / Parcela',
            categoria: 'IPTU',
            parcela: cells.find((c) => /Única|Unica|^\d{1,2}(\/\d{1,2})?$/i.test(c)) || cells[0] || 'Guia',
            vencimento: dates.vencimento,
            vencimentoIso: dates.vencimentoIso,
            dataEmissao: dates.dataEmissao,
            dataEmissaoIso: dates.dataEmissaoIso,
            portalUrl: guidePortalUrl,
            valor: parseBRLNumber(moneyCell),
            situacao: 'Em aberto',
            cadastro: allCads[0] || target,
            contribuinte: matchedContribuinte || undefined,
            evidencia: {
              sistema: 'Pronim IPTU (Cidade360)',
              endpointUrl: buscaUrl,
              portalPaginaUrl: guidePortalUrl,
              consultadoEm: itemConsultadoEm,
              campoDataEmissao: dates.campoDataEmissao,
              valorBrutoDataEmissao: dates.dataEmissao,
              campoDataVencimento: dates.campoDataVencimento,
              valorBrutoDataVencimento: dates.vencimento,
              situacaoPortal: 'Em aberto',
              hashSha256: crypto.createHash('sha256').update(rawRowJson).digest('hex'),
              payloadBrutoJson: rawRowJson,
            },
          });
        }
      }
    }

    lastNotFound = notFound;
    lastNoParcelas = noParcelas;
    if (!notFound && (allCads.length > 0 || noParcelas || guias.length > 0)) {
      if (isDoc) break;
    }
  }

  const arrived = matchedCadastros.length > 0 || (!lastNotFound && lastNoParcelas) || guias.length > 0;
  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));
  const primaryCad = matchedCadastros[0] || null;
  const firstIsDoc = isProbablyCpfOrCnpj(uniqueTargets[0] || identificador);

  return {
    cityId,
    cityNomeUf,
    portalUrl: buildDirectPortalUrl(cityId, primaryCad || uniqueTargets[0] || lastTarget) ?? indexUrl,
    sistema: 'Pronim IPTU (Cidade360)',
    identificadorConsultado:
      uniqueTargets.length > 1
        ? `${uniqueTargets[0]} (+${uniqueTargets.length - 1})`
        : lastTarget,
    tipoIdentificador: firstIsDoc ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: arrived,
    contribuinte: matchedContribuinte,
    cadastroRetornado: matchedCadastros.join(', ') || primaryCad,
    endereco: null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal: !arrived
      ? `Cadastro "${lastTarget}" não localizado no portal Pronim de ${cityNomeUf}.`
      : guias.length > 0
        ? `Acesso direto ao Pronim concluído com ${guias.length} guia(s) em aberto.`
        : `Acesso direto ao Pronim concluído (${matchedCadastros.length} cadastro(s) localizado(s)) — "Não existem parcela(s) do ano a serem impressa(s)."`,
    consultadoEm: new Date().toISOString(),
  };
}

export async function consultarMariopolis(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarPronimCidade360({
    cityId: 'mariopolis-pr',
    cityNomeUf: 'Mariópolis/PR',
    origin: 'https://webapp1-mariopolis.cidade360.cloud',
    identificador,
    identificadores,
  });
}

export async function consultarPatoBranco(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarPronimCidade360({
    cityId: 'pato-branco-pr',
    cityNomeUf: 'Pato Branco/PR',
    origin: 'https://webapp1-patobranco.cidade360.cloud',
    identificador,
    identificadores,
  });
}

export async function consultarSaltoDoLontra(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarPronimCidade360({
    cityId: 'salto-do-lontra-pr',
    cityNomeUf: 'Salto do Lontra/PR',
    origin: 'https://webapp1-saltodolontra.cidade360.cloud',
    identificador,
    identificadores,
  });
}

export async function consultarNazarePaulista(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const baseOrigin = 'http://spnazarepaulista.dcfiorilli.com.br:8080';
  const base = `${baseOrigin}/servicosweb`;
  const imovelUrl = `${base}/imovel.jsf`;
  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  const targetList = Array.from(
    new Set(rawTargets.map((v) => v.trim()).filter((v) => v && !isProbablyCpfOrCnpj(v))),
  );
  const cadastros = targetList.length > 0 ? targetList : [identificador.trim()];

  const ajaxHeaders = {
    'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
    'Faces-Request': 'partial/ajax',
    'X-Requested-With': 'XMLHttpRequest',
    Origin: baseOrigin,
    Referer: imovelUrl,
  };

  const guias: GuiaMunicipioItem[] = [];
  const contribuintes: string[] = [];
  const enderecos: string[] = [];
  const cadastrosRetornados: string[] = [];
  const mensagens: string[] = [];
  const itemConsultadoEm = new Date().toISOString();

  for (const trimmed of cadastros) {
    const r1 = await fetchWithTimeout(imovelUrl);
    if (!r1.ok) {
      mensagens.push(`Cadastro ${trimmed}: HTTP ${r1.status}`);
      continue;
    }
    let cookie = mergeCookies('', r1);
    const html1 = await r1.text();
    const vs1 = html1.match(/name="javax\.faces\.ViewState"[^>]*value="([^"]+)"/)?.[1] || '';

    const pValidate = new URLSearchParams({
      'javax.faces.partial.ajax': 'true',
      'javax.faces.source': 'compInformarImovel:formNumero:btnValidar',
      'javax.faces.partial.execute':
        'compInformarImovel:formNumero:itIdentText compInformarImovel:formNumero:btnValidar',
      'javax.faces.partial.render': 'compInformarImovel:formNumero',
      'compInformarImovel:formNumero:btnValidar': 'compInformarImovel:formNumero:btnValidar',
      'compInformarImovel:formNumero': 'compInformarImovel:formNumero',
      'compInformarImovel:formNumero:itIdentText': trimmed,
      'javax.faces.ViewState': vs1,
    });

    const r2 = await fetchWithTimeout(imovelUrl, {
      method: 'POST',
      headers: { ...ajaxHeaders, Cookie: cookie },
      body: pValidate,
    });
    cookie = mergeCookies(cookie, r2);
    const x2 = await r2.text();
    const vs2 =
      x2.match(/javax\.faces\.ViewState[^>]*><!\[CDATA\[([^\]]+)\]\]/)?.[1] || vs1;
    const validOk = /"validacaoOK"\s*:\s*true/.test(x2);

    if (!validOk) {
      const plainErr = htmlToPlainText(x2);
      mensagens.push(
        plainErr.match(/(?:não encontrado|inválid|obrigatório|não localizado)[^.<]{0,140}/i)?.[0] ||
          `Cadastro "${trimmed}" não validado no portal de Nazaré Paulista.`,
      );
      continue;
    }

    const pRedirect = new URLSearchParams({
      'compInformarImovel:formNumero': 'compInformarImovel:formNumero',
      'compInformarImovel:formNumero:itIdentText': trimmed,
      'compInformarImovel:formNumero:btnRedirect': '',
      'javax.faces.ViewState': vs2,
    });

    const r3 = await fetchWithTimeout(imovelUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
        Origin: baseOrigin,
        Referer: imovelUrl,
      },
      body: pRedirect,
    });
    cookie = mergeCookies(cookie, r3);
    const html3 = await r3.text();
    const vs3 = html3.match(/name="javax\.faces\.ViewState"[^>]*value="([^"]+)"/)?.[1] || vs2;

    const debitosBtnId =
      html3.match(/id="(formImobiliario:[^"]+)"[^>]*>[\s\S]{0,160}?D[ÉE]BITOS EM ABERTO/i)?.[1] ||
      'formImobiliario:repeat:1:j_idt362';
    const formImobUrl = `${base}/paginas/public/imobiliario/formImobiliario.jsf`;

    const pOpenDebitos = new URLSearchParams({
      'javax.faces.partial.ajax': 'true',
      'javax.faces.source': debitosBtnId,
      'javax.faces.partial.execute': '@all',
      [debitosBtnId]: debitosBtnId,
      formImobiliario: 'formImobiliario',
      'javax.faces.ViewState': vs3,
    });

    const r4 = await fetchWithTimeout(formImobUrl, {
      method: 'POST',
      headers: { ...ajaxHeaders, Referer: formImobUrl, Cookie: cookie },
      body: pOpenDebitos,
    });
    cookie = mergeCookies(cookie, r4);
    const x4 = await r4.text();
    const redirectTarget = x4.match(/<redirect\s+url="([^"]+)"/i)?.[1];
    const formDebitosUrl = redirectTarget
      ? `${baseOrigin}${redirectTarget}`
      : `${base}/paginas/public/imobiliario/formDebitos.jsf`;

    const r5 = await fetchWithTimeout(formDebitosUrl, {
      headers: { Cookie: cookie, Referer: formImobUrl },
    });
    cookie = mergeCookies(cookie, r5);
    const html5 = await r5.text();
    const vs5 = html5.match(/name="javax\.faces\.ViewState"[^>]*value="([^"]+)"/)?.[1] || vs3;
    const lazySource =
      html5.match(/lazyLoad\s*=\s*function\(\)\s*\{PrimeFaces\.ab\(\{s:"([^"]+)"/)?.[1] ||
      'formDebitos:j_idt874';
    const lazyUpdate =
      html5.match(/lazyLoad\s*=\s*function\(\)\s*\{PrimeFaces\.ab\(\{[^}]*u:"([^"]+)"/)?.[1] ||
      'formDebitos';

    const pLazy = new URLSearchParams({
      'javax.faces.partial.ajax': 'true',
      'javax.faces.source': lazySource,
      'javax.faces.partial.execute': '@all',
      'javax.faces.partial.render': lazyUpdate,
      [lazySource]: lazySource,
      formDebitos: 'formDebitos',
      'javax.faces.ViewState': vs5,
    });

    const r6 = await fetchWithTimeout(formDebitosUrl, {
      method: 'POST',
      headers: { ...ajaxHeaders, Referer: formDebitosUrl, Cookie: cookie },
      body: pLazy,
    });
    const x6 = await r6.text();
    const plain6 = htmlToPlainText(x6);
    const plain5 = htmlToPlainText(html5);
    const combinedPlain = `${plain5} ${plain6}`;

    const cadMatch = combinedPlain.match(/Cadastro:\s*(\d+)/i);
    const propMatch = combinedPlain.match(
      /Propriet[áa]rio:\s*(.+?)\s*(?:CPF:|CNPJ:|Informe\s+os|Endere[cç]o:|Bairro:|Valor\s+Venal:|Inscri[cç][aã]o:|O\s+im[óo]vel)/i,
    );
    const endMatch = combinedPlain.match(
      /Endere[cç]o:\s*(.+?)\s*(?:Bairro:|Valor\s+Venal:|Propriet[áa]rio:|Inscri[cç][aã]o:|O\s+im[óo]vel)/i,
    );

    const cadVal = cadMatch?.[1] || trimmed;
    cadastrosRetornados.push(cadVal);
    if (propMatch?.[1]?.trim()) contribuintes.push(propMatch[1].trim());
    if (endMatch?.[1]?.trim()) enderecos.push(endMatch[1].trim());

    const semDebitos = /n[ãa]o possui d[ée]bitos pendentes|nenhum d[ée]bito/i.test(plain6);
    const guidePortalUrl = buildDirectPortalUrl('nazare-paulista-sp', cadVal) ?? imovelUrl;

    if (!semDebitos) {
      for (const { headers, cells } of extractHtmlTableHeadersAndRows(x6)) {
        const moneyCell = cells.find((c) => /^\s*(?:R\$\s*)?\d{1,3}(?:\.\d{3})*,\d{2}\s*$/.test(c));
        if (moneyCell && !/Total/i.test(cells.join(' '))) {
          const dates = resolveDatesFromHtmlRow(headers, cells);
          const rawRowJson = JSON.stringify({ headers, cells }, null, 2);
          guias.push({
            tributo: cells.find((c) => /IPTU|TAXA|D[IÍ]VIDA/i.test(c)) || 'IPTU',
            categoria: 'IPTU',
            parcela: cells.find((c) => /Única|Unica|^\d{1,2}(\/\d{1,2})?$/i.test(c)) || 'Guia',
            vencimento: dates.vencimento,
            vencimentoIso: dates.vencimentoIso,
            dataEmissao: dates.dataEmissao,
            dataEmissaoIso: dates.dataEmissaoIso,
            portalUrl: guidePortalUrl,
            valor: parseBRLNumber(moneyCell),
            situacao: 'Em aberto',
            cadastro: cadVal,
            contribuinte: propMatch?.[1]?.trim() || undefined,
            endereco: endMatch?.[1]?.trim() || undefined,
            evidencia: {
              sistema: 'Fiorilli ServiçosWeb (formDebitos.jsf)',
              endpointUrl: formDebitosUrl,
              portalPaginaUrl: guidePortalUrl,
              consultadoEm: itemConsultadoEm,
              campoDataEmissao: dates.campoDataEmissao,
              valorBrutoDataEmissao: dates.dataEmissao,
              campoDataVencimento: dates.campoDataVencimento,
              valorBrutoDataVencimento: dates.vencimento,
              situacaoPortal: 'Em aberto',
              hashSha256: crypto.createHash('sha256').update(rawRowJson).digest('hex'),
              payloadBrutoJson: rawRowJson,
            },
          });
        }
      }
    }
  }

  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));

  return {
    cityId: 'nazare-paulista-sp',
    cityNomeUf: 'Nazaré Paulista/SP',
    portalUrl:
      buildDirectPortalUrl('nazare-paulista-sp', cadastrosRetornados[0] || cadastros[0]) ??
      imovelUrl,
    sistema: 'Fiorilli ServiçosWeb (formDebitos.jsf)',
    identificadorConsultado: cadastros.join(', '),
    tipoIdentificador: 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: cadastrosRetornados.length > 0,
    contribuinte: contribuintes[0] || null,
    cadastroRetornado: cadastrosRetornados[0] || null,
    endereco: enderecos[0] || null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `Acesso direto a formDebitos.jsf concluído com ${guias.length} guia(s) em aberto (${cadastros.length} cadastro(s) verificados).`
        : mensagens.join(' | ') ||
          'Acesso direto a formDebitos.jsf concluído — "O imóvel informado não possui débitos pendentes".',
    consultadoEm: itemConsultadoEm,
  };
}

function isoToBrDate(iso?: string | null): string {
  if (!iso) return '—';
  const m = iso.trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return iso;
  return `${m[3]}/${m[2]}/${m[1]}`;
}

async function openItaquiSession(): Promise<{ cookieHeader: string; xsrf: string }> {
  const rHome = await fetchWithTimeout('https://atendimento.itaqui.rs.gov.br/tributos/imovel');
  if (!rHome.ok) {
    throw new Error(`Portal de Itaqui/RS retornou HTTP ${rHome.status}.`);
  }
  const cookieHeader = mergeCookies('', rHome);
  const xsrf = decodeURIComponent(cookieHeader.match(/XSRF-TOKEN=([^;]+)/)?.[1] || '');
  return { cookieHeader, xsrf };
}

export async function consultarItaqui(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const baseOrigin = 'https://atendimento.itaqui.rs.gov.br';
  const portalUrl = buildDirectPortalUrl('itaqui-rs', identificador) ?? `${baseOrigin}/tributos/imovel`;
  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  const matriculas = Array.from(
    new Set(rawTargets.map((v) => v.trim()).filter((v) => v && !isProbablyCpfOrCnpj(v))),
  );
  const targetList = matriculas.length > 0 ? matriculas : [identificador.trim()];

  const { cookieHeader, xsrf } = await openItaquiSession();
  const apiHeaders = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Cookie: cookieHeader,
    'X-XSRF-TOKEN': xsrf,
    'X-Requested-With': 'XMLHttpRequest',
    Origin: baseOrigin,
    Referer: portalUrl,
  };

  const guias: GuiaMunicipioItem[] = [];
  const contribuintes: string[] = [];
  const enderecos: string[] = [];
  const mensagens: string[] = [];
  const itemConsultadoEm = new Date().toISOString();

  for (const mat of targetList) {
    const rMat = await fetchWithTimeout(
      `${baseOrigin}/api/iptu/matricula?matricula=${encodeURIComponent(mat)}`,
      { headers: { Accept: 'application/json', Cookie: cookieHeader } },
    );
    let propNome: string | undefined;
    let endTxt: string | undefined;
    if (rMat.ok) {
      const matJson = (await rMat.json().catch(() => null)) as {
        nome_proprietario?: string;
        logradouro?: { descricao?: string };
        bairro?: { descricao?: string };
        numero?: string | number | null;
      } | null;
      if (matJson && !Array.isArray(matJson) && matJson.nome_proprietario) {
        propNome = matJson.nome_proprietario.trim();
        contribuintes.push(propNome);
        const log = matJson.logradouro?.descricao?.trim();
        const bai = matJson.bairro?.descricao?.trim();
        const num = matJson.numero ? `, ${matJson.numero}` : '';
        endTxt = [log ? `${log}${num}` : null, bai].filter(Boolean).join(' - ') || undefined;
        if (endTxt) enderecos.push(endTxt);
      }
    }

    const rTipos = await fetchWithTimeout(`${baseOrigin}/api/debitos/tipo`, {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({ tipo: 'M', value: mat }),
    });
    if (!rTipos.ok) {
      mensagens.push(`Matrícula ${mat}: HTTP ${rTipos.status} ao consultar tipos de débito.`);
      continue;
    }

    const tiposJson = (await rTipos.json()) as {
      error?: boolean;
      message?: string;
      data?: {
        debitos?: Array<{ cod_tipo?: number; descr?: string }>;
      };
    };

    const tipos = tiposJson.data?.debitos ?? [];
    if (tipos.length === 0) {
      mensagens.push(`Matrícula ${mat}: ${tiposJson.message || 'sem débitos em aberto.'}`);
      continue;
    }

    for (const tipoItem of tipos) {
      if (!tipoItem.cod_tipo) continue;
      const rDeb = await fetchWithTimeout(`${baseOrigin}/api/debitos`, {
        method: 'POST',
        headers: apiHeaders,
        body: JSON.stringify({ tipo: 'M', value: mat, tipo_debito: tipoItem.cod_tipo }),
      });
      if (!rDeb.ok) continue;

      const debJson = (await rDeb.json()) as {
        error?: boolean;
        data?: {
          descr_origem?: string;
          debitos?: Array<{
            codigo_tipo_debito?: number;
            descricao_tipo_debito?: string;
            permitir_emitir_debito?: boolean;
            parcelas_unicas?: Array<{
              numero_debito?: number;
              numero_parcela?: number;
              data_vencimento?: string;
              valor_juros?: number;
              valor_multa?: number;
              valor_historico?: number;
              valor_corrigido?: number;
              valor_desconto?: number;
              valor_total?: number;
              descricao_receita?: string[];
            }>;
            parcelas?: Array<{
              numero_debito?: number;
              numero_parcela?: number;
              data_vencimento?: string;
              valor_juros?: number;
              valor_multa?: number;
              valor_historico?: number;
              valor_corrigido?: number;
              valor_desconto?: number;
              valor_total?: number;
              descricao_receita?: string[];
            }>;
          }>;
        };
      };

      for (const deb of debJson.data?.debitos ?? []) {
        const allParcelas = [
          ...(deb.parcelas_unicas ?? []).map((p) => ({ ...p, _isUnica: true })),
          ...(deb.parcelas ?? []).map((p) => ({ ...p, _isUnica: false })),
        ];
        const descrDeb = deb.descricao_tipo_debito || tipoItem.descr || 'IPTU';
        const isIptu = /iptu|imobili/i.test(`${descrDeb} ${debJson.data?.descr_origem || ''}`);

        for (const p of allParcelas) {
          const numDeb = p.numero_debito ?? 0;
          const numPar = p.numero_parcela ?? 0;
          const vencIso = p.data_vencimento || undefined;
          const vencBr = isoToBrDate(vencIso);
          const parcelaLabel = p._isUnica ? 'Cota Única' : `${numPar}ª Parcela`;
          const valTotal = round2(Number(p.valor_total ?? 0));
          const valHist = round2(Number(p.valor_historico ?? valTotal));
          const valDesc = round2(Number(p.valor_desconto ?? 0));
          const valMulta = round2(Number(p.valor_multa ?? 0));
          const valJuros = round2(Number(p.valor_juros ?? 0));
          const valCorr = round2(Math.max(0, Number(p.valor_corrigido ?? valHist) - valHist));
          const encargos = round2(valMulta + valJuros + valCorr);
          const rawJson = JSON.stringify(p, null, 2);
          const tokenGuia = `${tipoItem.cod_tipo}|${numDeb}|${numPar}|${vencIso || ''}`;

          guias.push({
            idDebito: numDeb || undefined,
            guiaRecolhimento: tokenGuia,
            podeEmitirBoleto: Boolean(deb.permitir_emitir_debito && numDeb > 0),
            tributo: descrDeb,
            categoria: isIptu ? 'IPTU' : 'Taxas',
            descricao: p.descricao_receita?.filter(Boolean).join(' + ') || descrDeb,
            parcela: parcelaLabel,
            vencimento: vencBr,
            vencimentoIso: vencIso,
            portalUrl,
            valor: valTotal,
            valorLancado: valHist,
            valorDesconto: valDesc,
            valorMulta: valMulta,
            valorJuros: valJuros,
            valorCorrecao: valCorr,
            jurosMultaCorrecao: encargos,
            situacao: encargos > 0 ? 'Em atraso' : 'Em aberto',
            cadastro: mat,
            contribuinte: propNome,
            endereco: endTxt,
            evidencia: {
              sistema: 'e-Cidade Online (Itaqui/RS)',
              endpointUrl: `${baseOrigin}/api/debitos`,
              portalPaginaUrl: portalUrl,
              consultadoEm: itemConsultadoEm,
              campoDataVencimento: 'data_vencimento',
              valorBrutoDataVencimento: vencIso,
              situacaoPortal: encargos > 0 ? 'Em atraso' : 'Em aberto',
              hashSha256: crypto.createHash('sha256').update(rawJson).digest('hex'),
              payloadBrutoJson: rawJson,
            },
          });
        }
      }
    }
  }

  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));

  return {
    cityId: 'itaqui-rs',
    cityNomeUf: 'Itaqui/RS',
    portalUrl,
    sistema: 'e-Cidade Online (Laravel API)',
    identificadorConsultado: targetList.join(', '),
    tipoIdentificador: 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: true,
    contribuinte: contribuintes[0] || null,
    cadastroRetornado: targetList[0] || null,
    endereco: enderecos[0] || null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `Consulta ao vivo concluída em Itaqui/RS com ${guias.length} guia(s) em aberto.`
        : mensagens.join(' | ') || 'Nenhum débito em aberto localizado para a matrícula informada em Itaqui/RS.',
    consultadoEm: itemConsultadoEm,
  };
}

export async function emitirBoletoItaqui(params: {
  cityId: string;
  cadastro: string;
  idDebito?: number;
  guiaRecolhimento?: string;
}): Promise<EmissaoMunicipioBoletoResponse> {
  const baseOrigin = 'https://atendimento.itaqui.rs.gov.br';
  const [rawTipo, rawDeb, rawPar, rawVenc] = (params.guiaRecolhimento || '').split('|');
  const tipoDebito = Number.parseInt(rawTipo || '128', 10) || 128;
  const numeroDebito = Number.parseInt(rawDeb || String(params.idDebito || '0'), 10);
  const numeroParcela = Number.parseInt(rawPar || '1', 10) || 1;
  if (!numeroDebito) {
    throw new Error('Identificador de débito ausente para emissão no portal de Itaqui/RS.');
  }

  const { cookieHeader, xsrf } = await openItaquiSession();
  const apiHeaders = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Cookie: cookieHeader,
    'X-XSRF-TOKEN': xsrf,
    'X-Requested-With': 'XMLHttpRequest',
    Origin: baseOrigin,
    Referer: `${baseOrigin}/tributos/imovel`,
  };

  const now = new Date();
  const todayIso = now.toISOString().slice(0, 10);
  const endMonthDate = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0));
  const endMonthIso = endMonthDate.toISOString().slice(0, 10);
  const plus5Date = new Date(now.getTime() + 5 * 86400000);
  const plus5Iso = plus5Date <= endMonthDate ? plus5Date.toISOString().slice(0, 10) : endMonthIso;
  const candidateVencs = Array.from(
    new Set(
      [
        rawVenc && rawVenc >= todayIso && rawVenc.slice(0, 7) === todayIso.slice(0, 7)
          ? rawVenc
          : null,
        plus5Iso,
        endMonthIso,
        todayIso,
      ].filter((v): v is string => Boolean(v)),
    ),
  );

  interface ItaquiEmittedData {
    valor_total?: number;
    qrcode_pix?: string;
    linha_digitavel?: string;
    numero_debito?: string | number;
    data_vencimento?: string;
  }

  let emittedData: ItaquiEmittedData | null = null;

  for (const venc of candidateVencs) {
    const rEmit = await fetchWithTimeout(`${baseOrigin}/api/debitos/emitir`, {
      method: 'POST',
      headers: apiHeaders,
      body: JSON.stringify({
        tipo: 'M',
        value: params.cadastro,
        tipo_debito: tipoDebito,
        data_vencimento: venc,
        debitos: [
          {
            numero_debito: numeroDebito,
            numero_parcela: numeroParcela,
            data_vencimento: rawVenc || venc,
            descricao_parcela: `${numeroParcela}ª Parcela`,
          },
        ],
      }),
    });
    if (rEmit.ok) {
      const json = (await rEmit.json().catch(() => null)) as {
        error?: boolean;
        data?: ItaquiEmittedData;
      } | null;
      if (json && !json.error && json.data) {
        emittedData = json.data;
        break;
      }
    }
  }

  if (!emittedData) {
    throw new Error('O portal de Itaqui/RS não retornou os dados do recibo para esta parcela.');
  }

  const receiptNumpre = String(emittedData.numero_debito || numeroDebito);
  const pdfProxyUrl = `/api/itaqui-pdf?matricula=${encodeURIComponent(params.cadastro)}&tipoDebito=${encodeURIComponent(String(tipoDebito))}&numpre=${encodeURIComponent(receiptNumpre)}`;

  return {
    cityId: params.cityId,
    cadastro: params.cadastro,
    idDebito: numeroDebito,
    urlImpressao: `${baseOrigin}/tributos/imovel`,
    pdfProxyUrl,
    linhaDigitavel: emittedData.linha_digitavel ?? null,
    qrCodePix: emittedData.qrcode_pix ?? null,
    valorAPagar: typeof emittedData.valor_total === 'number' ? round2(emittedData.valor_total) : null,
  };
}

export async function baixarItaquiPdfBuffer(params: {
  matricula: string;
  tipoDebito: number;
  numpre: string;
}): Promise<Buffer> {
  const baseOrigin = 'https://atendimento.itaqui.rs.gov.br';
  const { cookieHeader, xsrf } = await openItaquiSession();
  const rPdf = await fetchWithTimeout(`${baseOrigin}/api/debitos/emitir-pdf`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Cookie: cookieHeader,
      'X-XSRF-TOKEN': xsrf,
      'X-Requested-With': 'XMLHttpRequest',
      Origin: baseOrigin,
      Referer: `${baseOrigin}/tributos/imovel`,
    },
    body: JSON.stringify({
      numpre: params.numpre,
      tipo_debito: params.tipoDebito,
      tipo: 'M',
      value: params.matricula,
    }),
  });
  if (!rPdf.ok) {
    throw new Error(`Portal de Itaqui/RS retornou HTTP ${rPdf.status} ao gerar PDF.`);
  }
  const json = (await rPdf.json()) as { error?: boolean; data?: { pdf_content?: string } };
  const b64 = json.data?.pdf_content;
  if (!b64) {
    throw new Error('Portal de Itaqui/RS não retornou conteúdo PDF.');
  }
  return Buffer.from(b64, 'base64');
}

export async function consultarSeropedica(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const baseUrl = 'https://trbseropedica.servaux.com.br/trb';
  const formUrl = `${baseUrl}/form.jsp?sys=TR2&action=openform&formID=7607`;
  const openUrl = `${baseUrl}/openform.do?sys=TR2&action=openform&formID=7607`;
  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  const cadastros = Array.from(
    new Set(rawTargets.map((v) => v.trim()).filter((v) => v && !isProbablyCpfOrCnpj(v))),
  );
  const targetList = cadastros.length > 0 ? cadastros : [identificador.trim()];

  const rInit = await fetchWithTimeout(formUrl);
  if (!rInit.ok) {
    throw new Error(`Portal de Seropédica/RJ retornou HTTP ${rInit.status}.`);
  }
  let cookie = mergeCookies('', rInit);
  const rOpen = await fetchWithTimeout(openUrl, { headers: { Cookie: cookie } });
  cookie = mergeCookies(cookie, rOpen);

  const guias: GuiaMunicipioItem[] = [];
  const msgs: string[] = [];
  const itemConsultadoEm = new Date().toISOString();

  for (const cad of targetList) {
    const rawBody =
      `iframeId=R${Date.now()}&sys=TR2&formID=7607&action=executeRule` +
      `&ruleName=TR2+-+WEB+-+Imprimir+Carn%EA+IPTU+%28cota+unica%29` +
      `&P_0=${encodeURIComponent(cad)}&P_1=1&P_2=&P_3=&P_4=0&P_5=0`;
    const rRule = await fetchWithTimeout(`${baseUrl}/executeRule.do`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded; charset=ISO-8859-1',
        Cookie: cookie,
        Referer: openUrl,
      },
      body: rawBody,
    });
    const text = await rRule.text();
    const guidMatch = text.match(/GUID=([A-F0-9-]+)/i)?.[1];
    if (rRule.ok && guidMatch) {
      guias.push({
        tributo: 'IPTU (Carnê Cota Única)',
        categoria: 'IPTU',
        parcela: 'Cota Única',
        vencimento: '—',
        valor: 0,
        situacao: 'Guia gerada no portal',
        cadastro: cad,
        portalUrl: formUrl,
        podeEmitirBoleto: false,
        evidencia: {
          sistema: 'Servaux Webrun (Seropédica/RJ)',
          endpointUrl: `${baseUrl}/executeRule.do`,
          portalPaginaUrl: formUrl,
          consultadoEm: itemConsultadoEm,
          situacaoPortal: `GUID=${guidMatch}`,
          hashSha256: crypto.createHash('sha256').update(text).digest('hex'),
          payloadBrutoJson: JSON.stringify({ cadastro: cad, guid: guidMatch }),
        },
      });
    } else {
      const errMsg =
        text.match(/interactionErrorOld\(["']([^"']+)/)?.[1] ||
        htmlToPlainText(text).slice(0, 140) ||
        'IPTU Inexistente';
      msgs.push(`Cadastro ${cad}: ${errMsg}`);
    }
  }

  return {
    cityId: 'seropedica-rj',
    cityNomeUf: 'Seropédica/RJ',
    portalUrl: formUrl,
    sistema: 'Servaux Webrun (TR2)',
    identificadorConsultado: targetList.join(', '),
    tipoIdentificador: 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: true,
    contribuinte: null,
    cadastroRetornado: targetList[0] || null,
    endereco: null,
    valorDevidoTotal: 0,
    valorAPagar: 0,
    qtdGuias: guias.length,
    guias,
    mensagemPortal:
      guias.length > 0
        ? `Portal tributário de Seropédica/RJ gerou ${guias.length} guia(s) de IPTU.`
        : msgs.join(' | ') ||
          'Portal tributário de Seropédica/RJ consultado ao vivo: nenhum carnê de IPTU em aberto ("IPTU Inexistente").',
    consultadoEm: itemConsultadoEm,
  };
}

function parseGeneXusInputs(html: string): Record<string, string> {
  const map: Record<string, string> = {};
  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    const n = tag.match(/\bname=(?:"([^"]*)"|'([^']*)')/i);
    const v = tag.match(/\bvalue=(?:"([^"]*)"|'([^']*)')/i);
    const name = n?.[1] ?? n?.[2];
    const val = v?.[1] ?? v?.[2] ?? '';
    if (name) {
      map[name] = decodeHtmlEntities(val.replace(/&#x([0-9a-f]+);/gi, (_, h) =>
        String.fromCharCode(Number.parseInt(h, 16)),
      ));
    }
  }
  return map;
}

export async function consultarChapeco(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const base = 'https://chapeco.meumunicipio.online/tributario/servlet';
  const portalUrl = `${base}/hwpcgeracarneiptu`;
  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  const cadastros = Array.from(
    new Set(rawTargets.map((v) => v.trim()).filter((v) => v && !isProbablyCpfOrCnpj(v))),
  );
  const targetList = cadastros.length > 0 ? cadastros : [identificador.trim()];

  const guias: GuiaMunicipioItem[] = [];
  const contribuintes = new Set<string>();
  const enderecos = new Set<string>();
  const cadastrosConfirmados: string[] = [];
  const itemConsultadoEm = new Date().toISOString();

  await runWithConcurrency(targetList, 2, async (cad) => {
    const r0 = await fetchWithTimeout(`${base}/hwwccaptchavalida`, { redirect: 'manual' });
    let cookie = mergeCookies('', r0);
    const loc0 = r0.headers.get('location')
      ? new URL(r0.headers.get('location')!, `${base}/hwwccaptchavalida`).toString()
      : portalUrl;

    const r1 = await fetchWithTimeout(loc0, { headers: { Cookie: cookie } });
    cookie = mergeCookies(cookie, r1);
    if (!r1.ok) return;
    const h1 = await r1.text();
    const f1 = parseGeneXusInputs(h1);

    const r2 = await fetchWithTimeout(portalUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
        Referer: portalUrl,
      },
      body: new URLSearchParams({
        ...f1,
        vINIMOID: cad,
        _EventName: "E'REFRESHMANUAL'.",
        _EventGridId: '',
        _EventRowId: '',
      }),
    });
    cookie = mergeCookies(cookie, r2);
    if (!r2.ok) return;
    const h2 = await r2.text();
    const f2 = parseGeneXusInputs(h2);
    const gx2 = JSON.parse(f2.GXState || '{}') as Record<string, unknown>;
    const grid2Obj = JSON.parse(String(gx2.Grid2ContainerData || '{}')) as {
      '0'?: { Props?: Array<[string, ...unknown[]]> };
      Columns?: Array<{ Value?: string }>;
    };

    const props0 = grid2Obj['0']?.Props || [];
    const cols0 = grid2Obj.Columns || [];
    const rowFields: Record<string, string> = {};
    for (let i = 0; i < Math.min(props0.length, cols0.length); i++) {
      const fname = props0[i]?.[0];
      if (fname && !fname.includes('BOLETO')) {
        rowFields[fname] = String(cols0[i]?.Value ?? '');
      }
    }
    if (Object.keys(rowFields).length === 0) return;

    const r3 = await fetchWithTimeout(portalUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
        Referer: portalUrl,
      },
      body: new URLSearchParams({
        ...f2,
        ...rowFields,
        vINIMOID: cad,
        _EventName: 'EVGRID1BOLETO.CLICK.0001',
        _EventGridId: '58',
        _EventRowId: '0001',
      }),
    });
    cookie = mergeCookies(cookie, r3);
    const loc3 = r3.headers.get('location');
    if (!loc3) return;
    const printUrl = new URL(loc3, portalUrl).toString();

    const r4 = await fetchWithTimeout(printUrl, { headers: { Cookie: cookie } });
    if (!r4.ok) return;
    const h4 = await r4.text();
    const f4 = parseGeneXusInputs(h4);
    const gx4 = JSON.parse(f4.GXState || '{}') as Record<string, unknown>;
    const imoIdRet = String(gx4.vINIMOID ?? '').trim();
    if (imoIdRet !== cad && !h4.includes(`${cad} -`)) return;

    cadastrosConfirmados.push(cad);
    const contribName =
      rowFields.vGRID1CTBNOMERAZSOC_0001?.trim() ||
      htmlToPlainText(h4.match(/id="span_vDSPCONTRIBUINTE"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '')
        .replace(/^\d+\s*-\s*-?\s*/, '')
        .trim();
    if (contribName) contribuintes.add(contribName);
    const cpfCnpjRow = rowFields.vGRID1CTBCPFCNPJ_0001?.replace(/\D/g, '') || '';
    const logradouro = rowFields.vGRIDIMOLOGRADOURO_0001?.trim() || '';
    const numero = rowFields.vGRIDIMONUMERO_0001?.trim() || '';
    const endFull =
      htmlToPlainText(h4.match(/id="span_vDSPENDERECO"[^>]*>([\s\S]*?)<\/span>/i)?.[1] || '') ||
      [logradouro, numero].filter(Boolean).join(', ');
    if (endFull) enderecos.add(endFull);

    let rows: string[][] = [];
    try {
      rows = JSON.parse(f4.Grid1ContainerDataV || '[]') as string[][];
    } catch {
      rows = [];
    }

    for (const cols of rows) {
      if (!Array.isArray(cols) || cols.length < 19) continue;
      const tipoLabel = (cols[12] || '').trim();
      if (/^total$/i.test(tipoLabel)) continue;
      const valTotalRow = parseBRLNumber(cols[18]);
      const statusCol = (cols[10] || cols[11] || '').trim();
      if (valTotalRow <= 0 || statusCol === '3') continue;

      const guiaNum = (cols[6] || '').trim();
      const exercicio = Number.parseInt((cols[7] || '').trim(), 10);
      const dataEmissao = /\d{2}\/\d{2}\/\d{4}/.test(cols[8] || '') ? cols[8].trim() : undefined;
      const vencimento = /\d{2}\/\d{2}\/\d{4}/.test(cols[9] || '') ? cols[9].trim() : '—';
      const valOrig = parseBRLNumber(cols[13]);
      const valCorr = parseBRLNumber(cols[14]);
      const valMulta = parseBRLNumber(cols[15]);
      const valJuros = parseBRLNumber(cols[16]);
      const valDesc = parseBRLNumber(cols[17]);
      const rawJson = JSON.stringify({ cadastro: cad, cols });

      guias.push({
        idDebito: Number.parseInt(cols[21] || guiaNum || '0', 10) || undefined,
        podeEmitirBoleto: false,
        tributo: Number.isFinite(exercicio) ? `IPTU ${exercicio}` : 'IPTU',
        categoria: 'IPTU',
        parcela: tipoLabel || `Parcela ${statusCol || 'Única'}`,
        vencimento,
        vencimentoIso: brDateToIso(vencimento),
        dataEmissao,
        dataEmissaoIso: brDateToIso(dataEmissao),
        portalUrl,
        valor: valTotalRow,
        valorLancado: valOrig > 0 ? valOrig : valTotalRow,
        valorDesconto: valDesc,
        valorMulta: valMulta,
        valorJuros: valJuros,
        valorCorrecao: valCorr,
        jurosMultaCorrecao: round2(valCorr + valMulta + valJuros),
        situacao: 'Em aberto',
        cadastro: cad,
        contribuinte: contribName || undefined,
        cpfCnpj: cpfCnpjRow || undefined,
        endereco: endFull || undefined,
        exercicio: Number.isFinite(exercicio) ? exercicio : undefined,
        guiaRecolhimento: guiaNum || cols[21] || undefined,
        evidencia: {
          sistema: 'MeuMunicípio Online / GeneXus (Chapecó/SC)',
          endpointUrl: printUrl,
          portalPaginaUrl: portalUrl,
          consultadoEm: itemConsultadoEm,
          registroId: cols[21] || guiaNum || cad,
          campoDataEmissao: dataEmissao ? 'GUIAEMISSAO' : undefined,
          valorBrutoDataEmissao: dataEmissao,
          campoDataVencimento: 'GUIAVENCIMENTO',
          valorBrutoDataVencimento: vencimento,
          situacaoPortal: 'Em aberto',
          hashSha256: crypto.createHash('sha256').update(rawJson).digest('hex'),
          payloadBrutoJson: rawJson,
        },
      });
    }
  });

  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));
  const chegou = cadastrosConfirmados.length > 0;

  return {
    cityId: 'chapeco-sc',
    cityNomeUf: 'Chapecó/SC',
    portalUrl,
    sistema: 'MeuMunicípio Online (GeneXus)',
    identificadorConsultado: targetList.join(', '),
    tipoIdentificador: 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: chegou,
    contribuinte: Array.from(contribuintes).join(' · ') || null,
    cadastroRetornado: cadastrosConfirmados.join(', ') || null,
    endereco: Array.from(enderecos).join(' · ') || null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal: !chegou
      ? 'Nenhum dos cadastros informados pôde ser carregado no portal MeuMunicípio Online de Chapecó/SC.'
      : guias.length > 0
        ? `Consultados ${cadastrosConfirmados.length} imóveis em Chapecó/SC: ${guias.length} guia(s) em aberto.`
        : `Todos os ${cadastrosConfirmados.length} imóveis (${cadastrosConfirmados.join(', ')}) consultados na tela de emissão de IPTU 2026 sem guias em aberto (Total R$ 0,00).`,
    consultadoEm: itemConsultadoEm,
  };
}

// Agente TLS restrito exclusivamente a fazenda.guarulhos.sp.gov.br (cadeia intermediária incompleta no servidor)
const guarulhosHttpsAgent = new https.Agent({ rejectUnauthorized: false });
const guarulhosSessionCache = new Map<
  string,
  { cookie: string; sessionId: string; expiresAt: number }
>();

function formatGuarulhosInscricao(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{3}\.\d{2}\.\d{2}\.\d{4}\.\d{2}\.\d{3}$/.test(trimmed)) return trimmed;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 15) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 5)}.${digits.slice(5, 7)}.${digits.slice(7, 11)}.${digits.slice(11, 13)}.${digits.slice(13, 15)}`;
  }
  return trimmed;
}

function decodeApexEntities(input: string): string {
  return decodeHtmlEntities(
    input.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCharCode(Number.parseInt(h, 16))),
  );
}

function mergeNodeCookieHeader(existingCookie: string, setCookies: string[] | string | undefined): string {
  const jar = new Map<string, string>();
  for (const part of existingCookie.split(';')) {
    const t = part.trim();
    const idx = t.indexOf('=');
    if (idx > 0) jar.set(t.slice(0, idx).trim(), t.slice(idx + 1).trim());
  }
  const list = Array.isArray(setCookies) ? setCookies : setCookies ? [setCookies] : [];
  for (const sc of list) {
    const first = sc.split(';')[0]?.trim() || '';
    const idx = first.indexOf('=');
    if (idx > 0) jar.set(first.slice(0, idx).trim(), first.slice(idx + 1).trim());
  }
  return Array.from(jar.entries())
    .map(([k, v]) => `${k}=${v}`)
    .join('; ');
}

function guarulhosRequest(
  targetUrl: string,
  options: { method?: string; headers?: Record<string, string>; body?: string; timeoutMs?: number } = {},
): Promise<{ status: number; headers: IncomingMessage['headers']; body: Buffer }> {
  const u = new URL(targetUrl);
  if (u.hostname !== 'fazenda.guarulhos.sp.gov.br') {
    throw new Error('Host inválido para o conector de Guarulhos.');
  }
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port ? Number(u.port) : 443,
        path: `${u.pathname}${u.search}`,
        method: options.method || 'GET',
        agent: guarulhosHttpsAgent,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          ...(options.headers || {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    req.on('error', reject);
    req.setTimeout(options.timeoutMs ?? 20000, () => {
      req.destroy(new Error('Tempo esgotado na conexão com Fazenda Guarulhos.'));
    });
    if (options.body) req.write(options.body);
    req.end();
  });
}

async function loginGuarulhosApex(inscricao: string): Promise<{
  cookie: string;
  sessionId: string;
  page91Html: string;
  page91Url: string;
}> {
  const formattedInsc = formatGuarulhosInscricao(inscricao);
  let currentUrl = 'https://fazenda.guarulhos.sp.gov.br/ords/sirfpmg/f?p=2628:91';
  let cookie = '';
  let loginRes: { status: number; headers: IncomingMessage['headers']; body: Buffer } | null = null;

  for (let hop = 0; hop < 6; hop++) {
    loginRes = await guarulhosRequest(currentUrl, {
      headers: cookie ? { Cookie: cookie } : {},
    });
    cookie = mergeNodeCookieHeader(cookie, loginRes.headers['set-cookie']);
    if (loginRes.status >= 300 && loginRes.status < 400 && loginRes.headers.location) {
      currentUrl = new URL(loginRes.headers.location, currentUrl).toString();
    } else {
      break;
    }
  }

  if (!loginRes || loginRes.status >= 400) {
    throw new Error(`Portal de Guarulhos/SP retornou HTTP ${loginRes?.status ?? 502}.`);
  }

  const html = loginRes.body.toString('utf8');
  const byKey: Record<string, string> = {};
  const ckByFor: Record<string, string> = {};
  const radioGroups = new Map<string, string>();
  const itemNames: string[] = [];

  for (const m of html.matchAll(/<input\b[^>]*>/gi)) {
    const tag = m[0];
    const getAttr = (attr: string) => {
      const r = tag.match(new RegExp(`\\b${attr}=(?:"([^"]*)"|'([^']*)')`, 'i'));
      return r ? decodeApexEntities(r[1] ?? r[2] ?? '') : undefined;
    };
    const name = getAttr('name');
    const id = getAttr('id');
    const type = (getAttr('type') || 'text').toLowerCase();
    const val = getAttr('value') ?? '';
    const dataFor = getAttr('data-for');
    const checked = /\bchecked\b/i.test(tag);

    if (dataFor) {
      ckByFor[dataFor] = val;
      continue;
    }
    if (name) {
      if (!itemNames.includes(name)) itemNames.push(name);
      if (type === 'radio') {
        if (!radioGroups.has(name) || checked) radioGroups.set(name, val);
      } else if (type === 'checkbox') {
        if (checked) byKey[name] = val;
      } else {
        byKey[name] = val;
      }
    }
    if (id) byKey[id] = val;
  }
  for (const [k, v] of radioGroups) byKey[k] = v;

  const pItems: Array<{ n: string; v: string; ck?: string }> = [];
  for (const name of itemNames) {
    if (!/^(P101_|P0_)/.test(name)) continue;
    let v = byKey[name] ?? '';
    if (name === 'P101_TIPO_INSCRICAO') v = 'I';
    if (name === 'P101_INSCRICAO') v = formattedInsc;
    pItems.push(ckByFor[name] ? { n: name, v, ck: ckByFor[name] } : { n: name, v });
  }

  const formAction = decodeApexEntities(
    html.match(/<form\b[^>]*action=["']([^"']+)["']/i)?.[1] || 'wwv_flow.accept',
  );
  const actionUrl = new URL(formAction, currentUrl).toString();

  const postBody = new URLSearchParams({
    p_flow_id: byKey.pFlowId || '2628',
    p_flow_step_id: byKey.pFlowStepId || '101',
    p_instance: byKey.pInstance || '',
    p_debug: byKey.pDebug || '',
    p_request: 'LOGIN',
    p_reload_on_submit: 'S',
    p_page_submission_id: byKey.pPageSubmissionId || '',
    p_json: JSON.stringify({
      salt: byKey.pSalt || '',
      pageItems: {
        itemsToSubmit: pItems,
        protected: byKey.pPageItemsProtected || '',
        rowVersion: byKey.pPageItemsRowVersion || '',
        formRegionChecksums: [],
      },
    }),
  }).toString();

  const postRes = await guarulhosRequest(actionUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
      Cookie: cookie,
      Origin: 'https://fazenda.guarulhos.sp.gov.br',
      Referer: currentUrl,
      'X-Requested-With': 'XMLHttpRequest',
    },
    body: postBody,
  });
  cookie = mergeNodeCookieHeader(cookie, postRes.headers['set-cookie']);
  const postText = postRes.body.toString('utf8');

  let redirectPath: string | undefined;
  try {
    const json = JSON.parse(postText) as { redirectURL?: string };
    redirectPath = json.redirectURL;
  } catch {
    redirectPath = undefined;
  }

  if (!redirectPath) {
    throw new Error('Portal de Guarulhos/SP não liberou a sessão para a inscrição informada.');
  }

  const page91Url = new URL(redirectPath, currentUrl).toString();
  const page91Res = await guarulhosRequest(page91Url, {
    headers: { Cookie: cookie },
  });
  cookie = mergeNodeCookieHeader(cookie, page91Res.headers['set-cookie']);
  const page91Html = page91Res.body.toString('utf8');
  const sessionId = byKey.pInstance || page91Url.match(/p=2628:91:(\d+)/)?.[1] || '';

  if (sessionId) {
    guarulhosSessionCache.set(formattedInsc, {
      cookie,
      sessionId,
      expiresAt: Date.now() + 5 * 60 * 1000,
    });
  }

  return { cookie, sessionId, page91Html, page91Url };
}

export async function consultarGuarulhos(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const portalUrl = 'https://fazenda.guarulhos.sp.gov.br/ords/sirfpmg/f?p=2628:91';
  const cityMeta = CITIES.find((c) => c.id === 'guarulhos-sp');
  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  const inscricoes = Array.from(
    new Set(
      rawTargets
        .map((v) => v.trim())
        .filter((v) => v && !isProbablyCpfOrCnpj(v))
        .map(formatGuarulhosInscricao),
    ),
  );
  const targetList =
    inscricoes.length > 0 ? inscricoes : [formatGuarulhosInscricao(identificador)];

  const guias: GuiaMunicipioItem[] = [];
  const contribuintes = new Set<string>();
  const cadastros = new Set<string>();
  const enderecos = new Set<string>();
  const itemConsultadoEm = new Date().toISOString();
  let chegouAny = false;
  let lastMsg: string | null = null;

  for (const insc of targetList) {
    const session = await loginGuarulhosApex(insc);
    const plain = htmlToPlainText(session.page91Html);

    if (/Inscri[cç][aã]o\s+Inexistente/i.test(plain)) {
      lastMsg = `Inscrição ${insc} não localizada na Fazenda Guarulhos.`;
      continue;
    }

    if (!plain.includes('Inscrição') && !session.page91Html.includes('EMITE_SEGUNDA_VIA')) {
      lastMsg = `Portal de Guarulhos não retornou a consulta de débitos para ${insc}.`;
      continue;
    }

    chegouAny = true;
    const inscRet = plain.match(/Inscri[cç][aã]o:\s*([0-9.\-]+)/i)?.[1]?.trim() || insc;
    const cadRet = plain.match(/Cadastro:\s*(\d+)/i)?.[1]?.trim() || inscRet;
    const nomeRet = plain
      .match(/Nome:\s*(.+?)\s*(?:Endere[cç]o:|Tributos|$)/i)?.[1]
      ?.trim();
    const endRet = plain
      .match(/Endere[cç]o:\s*(.+?)\s*(?:Tributos|Imprimir|Ano\s+Lan[cç]amento|$)/i)?.[1]
      ?.trim();

    if (cadRet) cadastros.add(inscRet);
    if (nomeRet) contribuintes.add(nomeRet);
    if (endRet) enderecos.add(endRet);

    const resolvedContrib = resolveUnmaskedContribuinte({
      rawName: nomeRet,
      cityTitulares: cityMeta?.titulares,
      allTitulares: ALL_TITULARES,
    });

    for (const trMatch of session.page91Html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const trHtml = decodeApexEntities(trMatch[1]);
      const idMatch = trHtml.match(/EMITE_SEGUNDA_VIA:::P91_ID:(\d+)/i);
      if (!idMatch) continue;
      const p91Id = idMatch[1];
      const cells = [...trHtml.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) =>
        htmlToPlainText(m[1]),
      );
      if (cells.length < 8) continue;

      const ano = Number.parseInt(cells[1] || '', 10);
      const lancamento = (cells[2] || 'IPTU').trim();
      const recibo = (cells[3] || '').trim();
      const numGuia = (cells[4] || '').trim();
      const vencimento = (cells[5] || '—').trim();
      const valorParcela = parseBRLNumber(cells[6]);
      const valorAPagar = parseBRLNumber(cells[7]);
      if (valorAPagar <= 0) continue;

      const jurosMultaCorrecao = round2(Math.max(0, valorAPagar - valorParcela));
      const valorDesconto =
        valorParcela > valorAPagar ? round2(valorParcela - valorAPagar) : 0;
      const rawJson = JSON.stringify({ p91Id, inscricao: inscRet, cadastro: cadRet, cells });

      guias.push({
        idDebito: Number.parseInt(p91Id, 10) || undefined,
        podeEmitirBoleto: true,
        tributo: Number.isFinite(ano) ? `${lancamento} ${ano}` : lancamento,
        categoria: /iptu/i.test(lancamento) ? 'IPTU' : 'Taxas',
        parcela: numGuia ? `Parcela ${numGuia} (Recibo ${recibo})` : `Recibo ${recibo}`,
        vencimento,
        vencimentoIso: brDateToIso(vencimento),
        portalUrl,
        valor: valorAPagar,
        valorLancado: valorParcela > 0 ? valorParcela : valorAPagar,
        valorDesconto,
        jurosMultaCorrecao,
        situacao: 'Em aberto',
        cadastro: inscRet,
        contribuinte: resolvedContrib.nome || nomeRet || undefined,
        cpfCnpj: resolvedContrib.documento || undefined,
        endereco: endRet || undefined,
        exercicio: Number.isFinite(ano) ? ano : undefined,
        guiaRecolhimento: `${inscRet}|${p91Id}`,
        evidencia: {
          sistema: 'Oracle APEX Fazenda Guarulhos (p=2628:91)',
          endpointUrl: session.page91Url,
          portalPaginaUrl: portalUrl,
          consultadoEm: itemConsultadoEm,
          protocoloSessao: session.sessionId,
          registroId: p91Id,
          campoDataVencimento: 'Data Vencto',
          valorBrutoDataVencimento: vencimento,
          situacaoPortal: 'Em aberto',
          hashSha256: crypto.createHash('sha256').update(rawJson).digest('hex'),
          payloadBrutoJson: rawJson,
        },
      });
    }
  }

  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));

  return {
    cityId: 'guarulhos-sp',
    cityNomeUf: 'Guarulhos/SP',
    portalUrl,
    sistema: 'Oracle APEX Fazenda Guarulhos',
    identificadorConsultado: targetList.join(', '),
    tipoIdentificador: 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: chegouAny,
    contribuinte: Array.from(contribuintes).join(' · ') || null,
    cadastroRetornado: Array.from(cadastros).join(', ') || targetList[0] || null,
    endereco: Array.from(enderecos).join(' · ') || null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal: !chegouAny
      ? lastMsg || 'Inscrição não localizada no portal da Fazenda de Guarulhos.'
      : guias.length > 0
        ? `Acesso direto ao portal Fazenda Guarulhos (APEX): ${guias.length} guia(s) em aberto encontradas.`
        : 'Acesso direto ao portal Fazenda Guarulhos concluído — nenhuma guia em aberto.',
    consultadoEm: itemConsultadoEm,
  };
}

export async function emitirBoletoGuarulhos(params: {
  cityId: string;
  cadastro: string;
  idDebito?: number;
  guiaRecolhimento?: string;
}): Promise<EmissaoMunicipioBoletoResponse> {
  const parts = (params.guiaRecolhimento || '').split('|');
  const inscricao = formatGuarulhosInscricao(parts[0] || params.cadastro);
  const p91Id = Number.parseInt(parts[1] || String(params.idDebito || '0'), 10);
  if (!inscricao || !p91Id) {
    throw new Error('Identificador P91_ID ausente para emissão do PDF em Guarulhos/SP.');
  }

  return {
    cityId: params.cityId,
    cadastro: inscricao,
    idDebito: p91Id,
    urlImpressao: 'https://fazenda.guarulhos.sp.gov.br/ords/sirfpmg/f?p=2628:91',
    pdfProxyUrl: `/api/guarulhos-pdf?inscricao=${encodeURIComponent(inscricao)}&id=${encodeURIComponent(String(p91Id))}`,
    linhaDigitavel: null,
    qrCodePix: null,
    valorAPagar: null,
  };
}

export async function baixarGuarulhosPdfBuffer(
  inscricao: string,
  p91Id: string,
): Promise<Buffer> {
  const formattedInsc = formatGuarulhosInscricao(inscricao);
  const cleanId = p91Id.replace(/\D/g, '');
  if (!formattedInsc || !cleanId) {
    throw new Error('Parâmetros inválidos para download do PDF de Guarulhos/SP.');
  }

  const fetchPdfWithSession = async (cookie: string, sessionId: string): Promise<Buffer | null> => {
    const pdfUrl = `https://fazenda.guarulhos.sp.gov.br/ords/sirfpmg/f?p=2628:91:${sessionId}:EMITE_SEGUNDA_VIA:::P91_ID:${cleanId}`;
    const res = await guarulhosRequest(pdfUrl, {
      headers: {
        Cookie: cookie,
        Referer: `https://fazenda.guarulhos.sp.gov.br/ords/sirfpmg/f?p=2628:91:${sessionId}:::::`,
      },
      timeoutMs: 30000,
    });
    if (res.status >= 200 && res.status < 300 && res.body.subarray(0, 4).toString() === '%PDF') {
      return res.body;
    }
    return null;
  };

  const cached = guarulhosSessionCache.get(formattedInsc);
  if (cached && cached.expiresAt > Date.now()) {
    const buf = await fetchPdfWithSession(cached.cookie, cached.sessionId);
    if (buf) return buf;
  }

  const fresh = await loginGuarulhosApex(formattedInsc);
  const buf = await fetchPdfWithSession(fresh.cookie, fresh.sessionId);
  if (!buf) {
    throw new Error('O portal de Guarulhos/SP não retornou um arquivo PDF válido para esta guia.');
  }
  return buf;
}

export async function consultarBastos(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  return consultarFiorilliApiPortal({
    cityId: 'bastos-sp',
    cityNomeUf: 'Bastos/SP',
    baseUrl: 'https://bastos.portalservicos.app.br',
    portalUrl: 'https://bastos.portalservicos.app.br/carne?menu=5',
    identificador,
    identificadores,
  });
}

// ---------- DOURADOS/MS (CAC Dourados Next.js + SHA-256 PoW) ----------

const DOURADOS_BASE_URL = 'https://cac.dourados.ms.gov.br';
const DOURADOS_PORTAL_URL = 'https://cac.dourados.ms.gov.br/emissoes/tcrs';

interface DouradosGuardaDesafio {
  parameters: {
    algorithm: string;
    cost: number;
    expiresAt: string;
    keyLength: number;
    keyPrefix: string;
    nonce: string;
    salt: string;
  };
  signature: string;
}

interface DouradosImovelObj {
  id: number;
  codigo: number | string;
  inscricaoAnterior?: string | null;
  inscricaoImobiliariaFormatada?: string | null;
  enderecoFormatado?: string | null;
  responsavel?: {
    id: number;
    codigo?: number;
    nome?: string | null;
    cpfCnpj?: string | null;
  } | null;
}

interface DouradosDebitoRaw {
  id: number;
  idLancamentos?: number;
  ano?: number;
  parcela?: number;
  dtBase?: string;
  dtVcto?: string;
  dtCredito?: string;
  dhDebito?: string;
  situacao?: string;
  vlLancado?: number;
  vlDesconto?: number;
  unica?: string;
}

interface DouradosLancamentoDebito {
  idDebito: number;
  creditoTributario?: {
    id?: number;
    descricao?: string;
    abreviatura?: string;
  } | null;
  ano?: number;
  numeroParcela?: number;
  dataVencimento?: string;
  unica?: boolean;
  codigoReferente?: string;
  valorLancado?: number;
  valorDesconto?: number;
  valorBeneficio?: number;
  valorCorrecao?: number;
  valorJuro?: number;
  valorMulta?: number;
  valorDevido?: number;
  situacao?: {
    valor?: string;
    descricao?: string;
  } | null;
  receitasDebitos?: Array<{
    descricao?: string;
    abreviatura?: string;
  }>;
}

let douradosPasseCache: { passe: string; expiresAt: number } | null = null;
let douradosPasseInFlight: Promise<string> | null = null;
const douradosPdfBaixaCache = new Map<string, { numeroBaixa: string; expiresAt: number }>();

async function solveDouradosGuardaPasse(forceRefresh = false): Promise<string> {
  if (!forceRefresh && douradosPasseCache && douradosPasseCache.expiresAt > Date.now()) {
    return douradosPasseCache.passe;
  }
  if (!forceRefresh && douradosPasseInFlight) {
    return douradosPasseInFlight;
  }

  const run = async (): Promise<string> => {
    const desRes = await fetchWithTimeout(`${DOURADOS_BASE_URL}/api/guarda/desafio`, {}, 15000);
    if (!desRes.ok) {
      throw new Error(`Portal de Dourados/MS retornou HTTP ${desRes.status} ao obter desafio.`);
    }
    const challenge = (await desRes.json()) as DouradosGuardaDesafio;
    const { cost, keyLength, keyPrefix, nonce, salt } = challenge.parameters;
    const saltBuf = Buffer.from(salt, 'hex');
    const nonceBuf = Buffer.from(nonce, 'hex');
    const counterBuf = Buffer.alloc(4);
    const start = Date.now();
    let counter = 0;
    let derivedKey = '';

    while (counter < 5_000_000) {
      counterBuf.writeUInt32BE(counter, 0);
      let hashBuf: Buffer = Buffer.concat([saltBuf, nonceBuf, counterBuf]);
      for (let i = 0; i < cost; i++) {
        hashBuf = crypto.createHash('sha256').update(hashBuf).digest();
      }
      const hex = hashBuf.subarray(0, keyLength).toString('hex');
      if (hex.startsWith(keyPrefix)) {
        derivedKey = hex;
        break;
      }
      counter++;
    }

    if (!derivedKey) {
      throw new Error('Não foi possível resolver o desafio de proteção do portal CAC Dourados/MS.');
    }

    const passeRes = await fetchWithTimeout(
      `${DOURADOS_BASE_URL}/api/guarda/passe`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          challenge,
          solution: { counter, derivedKey, time: Date.now() - start },
        }),
      },
      15000,
    );
    if (!passeRes.ok) {
      throw new Error(`Portal de Dourados/MS retornou HTTP ${passeRes.status} ao validar passe.`);
    }
    const passeJson = (await passeRes.json()) as {
      passe?: string;
      validoPorMs?: number;
      expiraEm?: string;
    };
    if (!passeJson.passe) {
      throw new Error('Portal de Dourados/MS não retornou passe de acesso.');
    }

    const ttlMs =
      typeof passeJson.validoPorMs === 'number' && passeJson.validoPorMs > 120_000
        ? Math.min(passeJson.validoPorMs - 60_000, 15 * 60_000)
        : 10 * 60_000;
    douradosPasseCache = {
      passe: passeJson.passe,
      expiresAt: Date.now() + ttlMs,
    };
    return passeJson.passe;
  };

  douradosPasseInFlight = run().finally(() => {
    douradosPasseInFlight = null;
  });
  return douradosPasseInFlight;
}

async function douradosApiPost<T>(path: string, body: unknown): Promise<T> {
  let passe = await solveDouradosGuardaPasse();
  let res = await fetchWithTimeout(
    `${DOURADOS_BASE_URL}${path}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-cac-guarda': passe,
        Origin: DOURADOS_BASE_URL,
        Referer: DOURADOS_PORTAL_URL,
      },
      body: JSON.stringify(body),
    },
    20000,
  );
  if (res.status === 401 || res.status === 403) {
    passe = await solveDouradosGuardaPasse(true);
    res = await fetchWithTimeout(
      `${DOURADOS_BASE_URL}${path}`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cac-guarda': passe,
          Origin: DOURADOS_BASE_URL,
          Referer: DOURADOS_PORTAL_URL,
        },
        body: JSON.stringify(body),
      },
      20000,
    );
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Portal CAC Dourados/MS retornou HTTP ${res.status} em ${path}: ${errText.slice(0, 160)}`);
  }
  return (await res.json()) as T;
}

export async function consultarDourados(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const cityMeta = CITIES.find((c) => c.id === 'dourados-ms');
  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  const uniqueTargets = Array.from(
    new Set(rawTargets.map((v) => v.trim()).filter(Boolean)),
  );
  if (uniqueTargets.length === 0) {
    uniqueTargets.push(identificador.trim());
  }

  await solveDouradosGuardaPasse();

  const imoveisById = new Map<number, DouradosImovelObj>();
  let chegouAny = false;

  const lookupImovel = async (target: string) => {
    const isDoc = isProbablyCpfOrCnpj(target);
    const buscaRes = await douradosApiPost<{ content?: DouradosImovelObj[] }>('/api/imovel/buscar', {
      tipoBusca: isDoc ? 'cpfCnpj' : 'codigo',
      valor: isDoc ? target.replace(/\D/g, '') : target,
    });
    const list = Array.isArray(buscaRes.content) ? buscaRes.content : [];
    for (const imv of list) {
      if (imv && typeof imv.id === 'number') {
        chegouAny = true;
        if (!imoveisById.has(imv.id)) {
          imoveisById.set(imv.id, imv);
        }
      }
    }
  };

  for (let i = 0; i < uniqueTargets.length; i += 3) {
    await Promise.all(uniqueTargets.slice(i, i + 3).map(lookupImovel));
  }

  const guias: GuiaMunicipioItem[] = [];
  const seenDebitoIds = new Set<number>();
  const contribuintes = new Set<string>();
  const cadastros = new Set<string>();
  const enderecos = new Set<string>();
  const itemConsultadoEm = new Date().toISOString();

  const imovelList = Array.from(imoveisById.values());

  const processImovel = async (imovel: DouradosImovelObj) => {
    const cadStr = String(imovel.codigo ?? imovel.id);
    cadastros.add(cadStr);
    if (imovel.enderecoFormatado) {
      enderecos.add(imovel.enderecoFormatado);
    }
    const resolvedContrib = resolveUnmaskedContribuinte({
      rawName: imovel.responsavel?.nome,
      rawDoc: imovel.responsavel?.cpfCnpj,
      cityTitulares: cityMeta?.titulares,
      allTitulares: [...ALL_TITULARES].sort((a, b) => {
        const aMat = /\/0001-/.test(a.documento) ? 0 : 1;
        const bMat = /\/0001-/.test(b.documento) ? 0 : 1;
        return aMat - bMat;
      }),
    });
    if (resolvedContrib.nome) {
      contribuintes.add(resolvedContrib.nome);
    }

    const debRes = await douradosApiPost<{ content?: DouradosDebitoRaw[] }>('/api/debitos', {
      tipo: 'imovel',
      valor: String(imovel.id),
    });
    const rawDebs = (Array.isArray(debRes.content) ? debRes.content : []).filter(
      (d) => typeof d.id === 'number' && (!d.situacao || d.situacao === 'A'),
    );
    if (rawDebs.length === 0) return;

    const debById = new Map<number, DouradosDebitoRaw>();
    for (const d of rawDebs) {
      debById.set(d.id, d);
    }

    const codContrib = imovel.responsavel?.id;
    const idsDebitos = rawDebs.map((d) => d.id);
    const lancRes = await douradosApiPost<{ content?: DouradosLancamentoDebito[] }>(
      '/api/lancamentos/debitos',
      { idsDebitos, codContrib },
    );
    const lancList = Array.isArray(lancRes.content) ? lancRes.content : [];

    for (const lanc of lancList) {
      if (!lanc || typeof lanc.idDebito !== 'number') continue;
      if (seenDebitoIds.has(lanc.idDebito)) continue;
      if (lanc.situacao?.valor && lanc.situacao.valor !== 'ABERTO') continue;

      const valorDevido = round2(Number(lanc.valorDevido) || 0);
      if (valorDevido <= 0) continue;
      seenDebitoIds.add(lanc.idDebito);

      const rawDeb = debById.get(lanc.idDebito);
      const valorLancado = round2(Number(lanc.valorLancado) || valorDevido);
      const valorDesconto = round2(
        (Number(lanc.valorDesconto) || 0) + (Number(lanc.valorBeneficio) || 0),
      );
      const valorMulta = round2(Number(lanc.valorMulta) || 0);
      const valorJuros = round2(Number(lanc.valorJuro) || 0);
      const valorCorrecao = round2(Number(lanc.valorCorrecao) || 0);
      const jurosMultaCorrecao = round2(valorMulta + valorJuros + valorCorrecao);

      const descFull =
        lanc.creditoTributario?.descricao?.trim() ||
        lanc.receitasDebitos?.[0]?.descricao?.trim() ||
        'Tributo Imobiliário';
      const abrev = lanc.creditoTributario?.abreviatura?.trim();
      const isIptu = /\biptu\b|predial/i.test(descFull) || /^iptu$/i.test(abrev || '');
      const baseTributo = abrev ? `${abrev} ${lanc.ano || ''}`.trim() : `${descFull} ${lanc.ano || ''}`.trim();
      const parcelaLabel = lanc.unica
        ? 'Cota Única'
        : lanc.numeroParcela
          ? `Parcela ${lanc.numeroParcela}`
          : 'Única';

      const vencIso = lanc.dataVencimento?.slice(0, 10) || rawDeb?.dtVcto?.slice(0, 10);
      const vencBr = formatIsoToBR(vencIso);
      const rawEmissao = rawDeb?.dtCredito?.slice(0, 10) || rawDeb?.dhDebito?.slice(0, 10);
      const campoDataEmissao = rawDeb?.dtCredito
        ? 'debito.dtCredito'
        : rawDeb?.dhDebito
          ? 'debito.dhDebito'
          : undefined;
      const itemPortalUrl = isIptu
        ? 'https://cac.dourados.ms.gov.br/emissoes/iptu'
        : DOURADOS_PORTAL_URL;

      const payloadBrutoJson = JSON.stringify(
        { imovel: { id: imovel.id, codigo: imovel.codigo, inscricaoAnterior: imovel.inscricaoAnterior }, debito: rawDeb, lancamento: lanc },
        null,
        2,
      );

      guias.push({
        idDebito: lanc.idDebito,
        podeEmitirBoleto: true,
        tributo: baseTributo,
        categoria: isIptu ? 'IPTU' : 'Taxas',
        descricao: descFull,
        parcela: parcelaLabel,
        vencimento: vencBr,
        vencimentoIso: vencIso,
        dataEmissao: rawEmissao ? formatIsoToBR(rawEmissao) : undefined,
        dataEmissaoIso: rawEmissao,
        portalUrl: itemPortalUrl,
        valor: valorDevido,
        valorLancado,
        valorDesconto,
        valorMulta,
        valorJuros,
        valorCorrecao,
        jurosMultaCorrecao,
        situacao: jurosMultaCorrecao > 0 ? 'Em atraso' : 'Em aberto',
        cadastro: cadStr,
        contribuinte: resolvedContrib.nome || imovel.responsavel?.nome || undefined,
        cpfCnpj: resolvedContrib.documento || undefined,
        endereco: imovel.enderecoFormatado || undefined,
        exercicio: lanc.ano,
        guiaRecolhimento: `${cadStr}|${lanc.idDebito}`,
        evidencia: {
          sistema: 'CAC Dourados/MS (API Pública)',
          endpointUrl: `${DOURADOS_BASE_URL}/api/lancamentos/debitos`,
          portalPaginaUrl: itemPortalUrl,
          consultadoEm: itemConsultadoEm,
          registroId: `idDebito=${lanc.idDebito} · codImovel=${cadStr}`,
          campoDataEmissao,
          valorBrutoDataEmissao: rawEmissao,
          campoDataVencimento: 'dataVencimento',
          valorBrutoDataVencimento: vencIso || undefined,
          situacaoPortal: lanc.situacao?.descricao || 'Em Aberto',
          hashSha256: crypto.createHash('sha256').update(payloadBrutoJson).digest('hex'),
          payloadBrutoJson,
        },
      });
    }
  };

  for (let i = 0; i < imovelList.length; i += 3) {
    await Promise.all(imovelList.slice(i, i + 3).map(processImovel));
  }

  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));

  return {
    cityId: 'dourados-ms',
    cityNomeUf: 'Dourados/MS',
    portalUrl: DOURADOS_PORTAL_URL,
    sistema: 'CAC Dourados/MS',
    identificadorConsultado:
      uniqueTargets.length > 1 ? `${uniqueTargets.length} cadastros verificados` : identificador.trim(),
    tipoIdentificador: isProbablyCpfOrCnpj(identificador) ? 'CNPJ_CPF' : 'CADASTRO_IMOVEL',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: chegouAny,
    contribuinte: Array.from(contribuintes).join(' · ') || cityMeta?.titulares[0]?.titular || null,
    cadastroRetornado: Array.from(cadastros).join(', ') || null,
    endereco: Array.from(enderecos).slice(0, 3).join(' · ') || null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal: !chegouAny
      ? `Cadastro "${identificador.trim()}" não localizado no portal CAC Dourados/MS.`
      : guias.length > 0
        ? `${imovelList.length} imóvel(is) verificado(s) ao vivo no portal CAC Dourados/MS — ${guias.length} guia(s) em aberto.`
        : `Acesso direto ao vivo no portal CAC Dourados/MS (${imovelList.length} imóvel(is)) — sem débitos em aberto.`,
    consultadoEm: itemConsultadoEm,
  };
}

async function emitirGuiaDouradosInterno(cadastro: string, idDebito: number) {
  const buscaRes = await douradosApiPost<{ content?: DouradosImovelObj[] }>('/api/imovel/buscar', {
    tipoBusca: 'codigo',
    valor: cadastro,
  });
  const imovel = buscaRes.content?.[0];
  if (!imovel) {
    throw new Error(`Imóvel ${cadastro} não encontrado no CAC Dourados/MS.`);
  }
  const lancRes = await douradosApiPost<{ content?: DouradosLancamentoDebito[] }>(
    '/api/lancamentos/debitos',
    { idsDebitos: [idDebito], codContrib: imovel.responsavel?.id },
  );
  const lanc = lancRes.content?.find((l) => l.idDebito === idDebito) ?? lancRes.content?.[0];
  if (!lanc) {
    throw new Error(`Débito ${idDebito} não encontrado para o imóvel ${cadastro} em Dourados/MS.`);
  }

  const emitirRes = await douradosApiPost<{
    guias?: Array<{
      idDebito?: number;
      numeroBaixa?: string;
      representacaoNumerica?: string;
      valorDocumento?: number;
    }>;
  }>('/api/gera-guia/emitir', {
    debitos: [lanc],
    registro: false,
    imovel,
  });

  const guiaEmitida = emitirRes.guias?.[0];
  if (!guiaEmitida?.numeroBaixa) {
    throw new Error('Portal CAC Dourados/MS não retornou numeroBaixa ao emitir a guia.');
  }
  douradosPdfBaixaCache.set(`${cadastro}|${idDebito}`, {
    numeroBaixa: guiaEmitida.numeroBaixa,
    expiresAt: Date.now() + 10 * 60_000,
  });
  return guiaEmitida;
}

export async function emitirBoletoDourados(params: {
  cityId: string;
  cadastro: string;
  idDebito?: number;
  guiaRecolhimento?: string;
}): Promise<EmissaoMunicipioBoletoResponse> {
  const parts = (params.guiaRecolhimento || '').split('|');
  const cadastro = (parts[0] || params.cadastro).replace(/\D/g, '') || params.cadastro.trim();
  const idDebito = Number.parseInt(parts[1] || String(params.idDebito || '0'), 10);
  if (!cadastro || !idDebito) {
    throw new Error('Identificador de débito inválido para emissão em Dourados/MS.');
  }

  const guiaEmitida = await emitirGuiaDouradosInterno(cadastro, idDebito);
  return {
    cityId: params.cityId,
    cadastro,
    idDebito,
    urlImpressao: DOURADOS_PORTAL_URL,
    pdfProxyUrl: `/api/dourados-pdf?cadastro=${encodeURIComponent(cadastro)}&idDebito=${encodeURIComponent(String(idDebito))}`,
    linhaDigitavel: guiaEmitida.representacaoNumerica || null,
    qrCodePix: null,
    valorAPagar:
      typeof guiaEmitida.valorDocumento === 'number' ? round2(guiaEmitida.valorDocumento) : null,
  };
}

export async function baixarDouradosPdfBuffer(cadastro: string, idDebitoStr: string): Promise<Buffer> {
  const cleanCad = cadastro.replace(/\D/g, '') || cadastro.trim();
  const idDebito = Number.parseInt(idDebitoStr, 10);
  if (!cleanCad || !idDebito) {
    throw new Error('Parâmetros inválidos para download do PDF de Dourados/MS.');
  }

  const cacheKey = `${cleanCad}|${idDebito}`;
  let numeroBaixa =
    douradosPdfBaixaCache.get(cacheKey)?.expiresAt &&
    douradosPdfBaixaCache.get(cacheKey)!.expiresAt > Date.now()
      ? douradosPdfBaixaCache.get(cacheKey)!.numeroBaixa
      : undefined;

  if (!numeroBaixa) {
    const emitida = await emitirGuiaDouradosInterno(cleanCad, idDebito);
    numeroBaixa = emitida.numeroBaixa;
  }

  const fetchPdf = async (baixa: string): Promise<Buffer> => {
    let passe = await solveDouradosGuardaPasse();
    let res = await fetchWithTimeout(
      `${DOURADOS_BASE_URL}/api/gera-guia/pdf`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-cac-guarda': passe,
          Origin: DOURADOS_BASE_URL,
          Referer: DOURADOS_PORTAL_URL,
        },
        body: JSON.stringify({ numerosBaixa: [baixa] }),
      },
      30000,
    );
    if (res.status === 401 || res.status === 403) {
      passe = await solveDouradosGuardaPasse(true);
      res = await fetchWithTimeout(
        `${DOURADOS_BASE_URL}/api/gera-guia/pdf`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-cac-guarda': passe,
            Origin: DOURADOS_BASE_URL,
            Referer: DOURADOS_PORTAL_URL,
          },
          body: JSON.stringify({ numerosBaixa: [baixa] }),
        },
        30000,
      );
    }
    if (!res.ok) {
      throw new Error(`Portal CAC Dourados/MS retornou HTTP ${res.status} ao gerar PDF.`);
    }
    return Buffer.from(await res.arrayBuffer());
  };

  let buf = await fetchPdf(numeroBaixa!);
  if (buf.subarray(0, 4).toString() !== '%PDF') {
    const emitida = await emitirGuiaDouradosInterno(cleanCad, idDebito);
    buf = await fetchPdf(emitida.numeroBaixa!);
  }
  if (buf.subarray(0, 4).toString() !== '%PDF') {
    throw new Error('Portal CAC Dourados/MS não retornou um arquivo PDF válido.');
  }
  return buf;
}

// ---------- SORRISO/MT (Ágili Blue Portal + Stimulsoft PDF) ----------

const SORRISO_BASE_URL = 'https://prefsorriso-mt.agilicloud.com.br/portal/sorriso/';

interface SorrisoParcelaRaw {
  Id: number;
  IdLancamento: number;
  Descricao?: string | null;
  Contribuinte?: string | null;
  Economico?: string | null;
  InscricaoImovel?: string | null;
  ReceitaRefis?: string | null;
  EnderecoImobiliario?: string | null;
  Exercicio?: number | null;
  Lancamento?: string | null;
  DataVencimento?: string | null;
  Valor?: number | null;
  Parcela?: number | null;
  TotalParcelas?: number | null;
  ReducaoBeneficio?: number | null;
  OrigemDebito?: string | null;
  Correcao?: number | null;
  Juro?: number | null;
  Multa?: number | null;
  ValorDevidoDataIndicada?: number | null;
  Observacao?: string | null;
}

async function openSorrisoSessionCookie(): Promise<string> {
  const res = await fetchWithTimeout(SORRISO_BASE_URL, {}, 15000);
  if (!res.ok) {
    throw new Error(`Portal Ágili de Sorriso/MT retornou HTTP ${res.status}.`);
  }
  return mergeCookies('', res);
}

export async function consultarSorriso(
  identificador: string,
  identificadores?: string[],
): Promise<ConsultaMunicipioResponse> {
  const cityMeta = CITIES.find((c) => c.id === 'sorriso-mt');
  const rawTargets =
    identificadores && identificadores.length > 0 ? identificadores : [identificador];
  const docTargets = Array.from(
    new Set(
      rawTargets
        .map((v) => v.trim())
        .filter((v) => v && isProbablyCpfOrCnpj(v))
        .map((v) => v.replace(/\D/g, '')),
    ),
  );
  if (docTargets.length === 0) {
    const clean = identificador.replace(/\D/g, '');
    if (clean) docTargets.push(clean);
  }

  const cookie = await openSorrisoSessionCookie();
  const guias: GuiaMunicipioItem[] = [];
  const seenIds = new Set<number>();
  const contribuintes = new Set<string>();
  const cadastros = new Set<string>();
  const enderecos = new Set<string>();
  const itemConsultadoEm = new Date().toISOString();
  let chegouAny = false;

  for (const digits of docTargets) {
    const tipoPessoa = digits.length === 11 ? -1 : -2;
    const res = await fetchWithTimeout(
      `${SORRISO_BASE_URL}Home/GetParcelasBoletoPortal`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Cookie: cookie,
          Origin: 'https://prefsorriso-mt.agilicloud.com.br',
          Referer: SORRISO_BASE_URL,
        },
        body: JSON.stringify({
          limit: 100,
          page: 1,
          values: JSON.stringify({
            IdTipoEntidade: -1,
            TipoLancamento: 0,
            IdReceitaRefis: null,
            IdConvenioBancario: null,
            IdModeloRelatorioBin: null,
            SituacaoParcela: -1,
          }),
          filter: JSON.stringify({
            FlgTipoEntidade: -1,
            TipoLancamento: 0,
            FlgReceita: null,
            FlgTipoPessoa: tipoPessoa,
            CpfCnpj: digits,
            InscricaoImovel: null,
            InscricaoEconomico: null,
            SituacaoParcela: -1,
            DataNascimento: null,
            Exercicio: null,
          }),
        }),
      },
      20000,
    );
    if (!res.ok) {
      throw new Error(`Portal Ágili de Sorriso/MT retornou HTTP ${res.status} ao consultar ${digits}.`);
    }
    const json = (await res.json()) as { Parcelas?: SorrisoParcelaRaw[] };
    if (!Array.isArray(json.Parcelas)) continue;
    chegouAny = true;

    const docMatch = resolveUnmaskedContribuinte({
      rawDoc: digits,
      cityTitulares: cityMeta?.titulares,
      allTitulares: ALL_TITULARES,
    });
    if (docMatch.nome) {
      contribuintes.add(docMatch.nome);
    }

    for (const p of json.Parcelas) {
      if (!p || typeof p.Id !== 'number' || seenIds.has(p.Id)) continue;
      const valorAtual = round2(Number(p.ValorDevidoDataIndicada ?? p.Valor) || 0);
      if (valorAtual <= 0) continue;
      seenIds.add(p.Id);

      const valorLancado = round2(Number(p.Valor) || valorAtual);
      const valorDesconto = round2(Number(p.ReducaoBeneficio) || 0);
      const valorMulta = round2(Number(p.Multa) || 0);
      const valorJuros = round2(Number(p.Juro) || 0);
      const valorCorrecao = round2(Number(p.Correcao) || 0);
      const jurosMultaCorrecao = round2(valorMulta + valorJuros + valorCorrecao);

      const receita = p.ReceitaRefis?.trim() || 'Tributo Municipal';
      const tributo = p.Exercicio ? `${receita} ${p.Exercicio}` : receita;
      const isIptu = /\biptu\b|predial|territorial/i.test(receita);
      const cad =
        p.InscricaoImovel?.trim() ||
        p.Economico?.trim() ||
        p.Lancamento?.trim() ||
        docMatch.documento ||
        digits;
      cadastros.add(cad);
      if (p.EnderecoImobiliario?.trim()) {
        enderecos.add(p.EnderecoImobiliario.trim());
      }

      const vencIso = p.DataVencimento?.slice(0, 10);
      const vencBr = formatIsoToBR(vencIso);
      const parcelaLabel =
        p.Parcela && p.TotalParcelas && p.TotalParcelas > 0
          ? `Parcela ${p.Parcela}/${p.TotalParcelas}`
          : p.Parcela
            ? `Parcela ${p.Parcela}`
            : p.Lancamento
              ? `Lançamento ${p.Lancamento}`
              : 'Única';

      const situacaoCodigo = p.OrigemDebito === 'DE' ? -2 : -3;
      const payloadBrutoJson = JSON.stringify(p, null, 2);

      guias.push({
        idDebito: p.Id,
        podeEmitirBoleto: true,
        tributo,
        categoria: isIptu ? 'IPTU' : 'Taxas',
        descricao: p.Observacao?.trim() || receita,
        parcela: parcelaLabel,
        vencimento: vencBr,
        vencimentoIso: vencIso,
        portalUrl: SORRISO_BASE_URL,
        valor: valorAtual,
        valorLancado,
        valorDesconto,
        valorMulta,
        valorJuros,
        valorCorrecao,
        jurosMultaCorrecao,
        situacao: jurosMultaCorrecao > 0 ? 'Em atraso' : 'Em aberto',
        cadastro: cad,
        contribuinte: docMatch.nome || p.Contribuinte || undefined,
        cpfCnpj: docMatch.documento || undefined,
        endereco: p.EnderecoImobiliario?.trim() || p.Descricao?.trim() || undefined,
        exercicio: Number(p.Exercicio) || undefined,
        guiaRecolhimento: `${p.Id}|${p.IdLancamento}|${situacaoCodigo}|${digits}`,
        evidencia: {
          sistema: 'Ágili Blue Portal (Sorriso/MT)',
          endpointUrl: `${SORRISO_BASE_URL}Home/GetParcelasBoletoPortal`,
          portalPaginaUrl: SORRISO_BASE_URL,
          consultadoEm: itemConsultadoEm,
          registroId: `parcelaId=${p.Id} · lancamento=${p.IdLancamento}`,
          campoDataVencimento: 'DataVencimento',
          valorBrutoDataVencimento: vencIso || undefined,
          situacaoPortal: 'Em aberto',
          hashSha256: crypto.createHash('sha256').update(payloadBrutoJson).digest('hex'),
          payloadBrutoJson,
        },
      });
    }
  }

  const valorTotal = round2(guias.reduce((acc, g) => acc + g.valor, 0));

  return {
    cityId: 'sorriso-mt',
    cityNomeUf: 'Sorriso/MT',
    portalUrl: SORRISO_BASE_URL,
    sistema: 'Ágili Blue Portal',
    identificadorConsultado:
      docTargets.length > 1 ? `${docTargets.length} CNPJs verificados` : identificador.trim(),
    tipoIdentificador: 'CNPJ_CPF',
    status: guias.length > 0 ? 'COM_GUIAS' : 'SEM_GUIAS',
    chegouNaAbaGuias: chegouAny,
    contribuinte: Array.from(contribuintes).join(' · ') || cityMeta?.titulares[0]?.titular || null,
    cadastroRetornado: Array.from(cadastros).join(', ') || null,
    endereco: Array.from(enderecos).slice(0, 3).join(' · ') || null,
    valorDevidoTotal: valorTotal,
    valorAPagar: valorTotal,
    qtdGuias: guias.length,
    guias,
    mensagemPortal: !chegouAny
      ? `Portal Ágili de Sorriso/MT não retornou dados para ${identificador.trim()}.`
      : guias.length > 0
        ? `${docTargets.length} CNPJ(s) verificado(s) ao vivo no portal Ágili de Sorriso/MT — ${guias.length} guia(s) em aberto.`
        : `Acesso direto ao vivo no portal Ágili de Sorriso/MT (${docTargets.length} CNPJ(s)) — sem débitos em aberto.`,
    consultadoEm: itemConsultadoEm,
  };
}

export async function emitirBoletoSorriso(params: {
  cityId: string;
  cadastro: string;
  idDebito?: number;
  guiaRecolhimento?: string;
}): Promise<EmissaoMunicipioBoletoResponse> {
  const parts = (params.guiaRecolhimento || '').split('|');
  const parcelaId = Number.parseInt(parts[0] || String(params.idDebito || '0'), 10);
  const idLancamento = Number.parseInt(parts[1] || '0', 10);
  const situacao = Number.parseInt(parts[2] || '-2', 10);

  if (!parcelaId || !idLancamento) {
    throw new Error('Identificadores de parcela/lançamento ausentes para emissão em Sorriso/MT.');
  }

  return {
    cityId: params.cityId,
    cadastro: params.cadastro,
    idDebito: parcelaId,
    urlImpressao: SORRISO_BASE_URL,
    pdfProxyUrl: `/api/sorriso-pdf?parcelaId=${encodeURIComponent(String(parcelaId))}&idLancamento=${encodeURIComponent(String(idLancamento))}&situacao=${encodeURIComponent(String(situacao))}`,
    linhaDigitavel: null,
    qrCodePix: null,
    valorAPagar: null,
  };
}

export async function baixarSorrisoPdfBuffer(params: {
  parcelaId: string;
  idLancamento: string;
  situacao: string;
}): Promise<Buffer> {
  const parcelaIdNum = Number.parseInt(params.parcelaId, 10);
  const idLancNum = Number.parseInt(params.idLancamento, 10);
  const situacaoNum = Number.parseInt(params.situacao || '-2', 10);
  if (!parcelaIdNum || !idLancNum || !Number.isFinite(situacaoNum)) {
    throw new Error('Parâmetros inválidos para download do PDF de Sorriso/MT.');
  }

  let cookie = await openSorrisoSessionCookie();
  const modRes = await fetchWithTimeout(
    `${SORRISO_BASE_URL}Home/GetModeloEConvenioEmissaoDAM`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: 'https://prefsorriso-mt.agilicloud.com.br',
        Referer: SORRISO_BASE_URL,
      },
      body: JSON.stringify({
        idLancamento: idLancNum,
        ehCarne: false,
        situacao: situacaoNum,
      }),
    },
    15000,
  );
  if (!modRes.ok) {
    throw new Error(`Portal de Sorriso/MT retornou HTTP ${modRes.status} ao obter modelo do DAM.`);
  }
  cookie = mergeCookies(cookie, modRes);
  const mod = (await modRes.json()) as {
    IdConvenio?: number;
    IdModelo?: number;
    IdModeloBin?: number;
  };
  if (!mod.IdModelo) {
    throw new Error('Portal de Sorriso/MT não retornou modelo de DAM para esta guia.');
  }

  const now = new Date();
  const todayBR = `${String(now.getDate()).padStart(2, '0')}/${String(now.getMonth() + 1).padStart(2, '0')}/${now.getFullYear()}`;
  const cfgRes = await fetchWithTimeout(
    `${SORRISO_BASE_URL}GuiaUnificadaPortal/ConfigurarFiltro`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Cookie: cookie,
        Origin: 'https://prefsorriso-mt.agilicloud.com.br',
        Referer: SORRISO_BASE_URL,
      },
      body: JSON.stringify({
        values: JSON.stringify({
          parcelas: [{ id: parcelaIdNum }],
          IdConvenioBancario: mod.IdConvenio,
          DataProjecao: todayBR,
          Observacao: '',
          IdModeloRelatorioBin: mod.IdModeloBin,
          IdModeloRelatorio: mod.IdModelo,
          AtualizarObservacao: false,
          IdAplicacao: -71,
          IdTipoOrigemRelatorio: -27,
        }),
      }),
    },
    15000,
  );
  if (!cfgRes.ok) {
    throw new Error(`Portal de Sorriso/MT retornou HTTP ${cfgRes.status} ao configurar filtro do DAM.`);
  }
  cookie = mergeCookies(cookie, cfgRes);

  const relRes = await fetchWithTimeout(
    `${SORRISO_BASE_URL}Home/GerarRelatorio`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
        Origin: 'https://prefsorriso-mt.agilicloud.com.br',
        Referer: SORRISO_BASE_URL,
      },
      body: `valor=${Math.random()}`,
    },
    20000,
  );
  if (!relRes.ok) {
    throw new Error(`Portal de Sorriso/MT retornou HTTP ${relRes.status} ao gerar relatório do DAM.`);
  }
  cookie = mergeCookies(cookie, relRes);
  const relHtml = await relRes.text();

  const token = relHtml.match(/"requestToken":"([^"]+)"/)?.[1] || '';
  const guid = relHtml.match(/"clientGuid":"([^"]+)"/)?.[1];
  const reqUrl = relHtml.match(/"requestUrl":"([^"]+)"/)?.[1];
  const snapAction = relHtml.match(/"getReport":"([^"]+)"/)?.[1] || 'AglReportGetReportSnapshotHtml';
  const expAction = relHtml.match(/"exportReport":"([^"]+)"/)?.[1] || 'AglReportExportReportViewHtml';
  const routesRaw = relHtml.match(/"routes":(\{[^}]+\})/)?.[1] || '{}';
  if (!guid || !reqUrl) {
    throw new Error('Não foi possível inicializar o visualizador de DAM de Sorriso/MT.');
  }

  const buildStiUrl = (actionRaw: string) => {
    let url = reqUrl;
    let query = '';
    const qi = actionRaw.indexOf('?');
    let action = actionRaw;
    if (qi >= 0) {
      query = actionRaw.slice(qi + 1);
      action = actionRaw.slice(0, qi);
    }
    url = url.replace('{action}', action);
    if (query) url += (url.includes('?') ? '&' : '?') + query;
    return new URL(url, SORRISO_BASE_URL).toString();
  };

  const baseParams = {
    viewerId: 'jsMvcViewer',
    routes: JSON.parse(routesRaw),
    formValues: {},
    clientGuid: guid,
    cacheMode: 'ObjectCache',
    cacheTimeout: 60,
    cacheItemPriority: 'Default',
    pageNumber: 0,
    zoom: 100,
    viewMode: 'SinglePage',
    useRelativeUrls: true,
    passQueryParametersForResources: true,
    passQueryParametersToReport: false,
    version: '2022.1.6',
  };

  await fetchWithTimeout(
    buildStiUrl(snapAction),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
      },
      body: new URLSearchParams({
        stiweb_component: 'Viewer',
        stiweb_action: 'GetReport',
        stiweb_parameters: Buffer.from(
          JSON.stringify({ ...baseParams, action: 'GetReport' }),
          'utf8',
        ).toString('base64'),
        __RequestVerificationToken: token,
      }).toString(),
    },
    25000,
  );

  const expRes = await fetchWithTimeout(
    buildStiUrl(expAction),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Cookie: cookie,
      },
      body: new URLSearchParams({
        stiweb_component: 'Viewer',
        stiweb_action: 'ExportReport',
        stiweb_parameters: Buffer.from(
          JSON.stringify({
            ...baseParams,
            action: 'ExportReport',
            exportFormat: 'Pdf',
            exportSettings: { OpenAfterExport: false },
          }),
          'utf8',
        ).toString('base64'),
        __RequestVerificationToken: token,
      }).toString(),
    },
    30000,
  );
  if (!expRes.ok) {
    throw new Error(`Portal de Sorriso/MT retornou HTTP ${expRes.status} ao exportar o PDF.`);
  }
  const pdfBuf = Buffer.from(await expRes.arrayBuffer());
  if (pdfBuf.subarray(0, 4).toString() !== '%PDF') {
    throw new Error('Portal de Sorriso/MT não retornou um arquivo PDF válido.');
  }
  return pdfBuf;
}




