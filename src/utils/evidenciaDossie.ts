import type { GuiaEvidenciaPortal } from '../types/tributos.ts';
import { formatBRL } from './formatters.ts';

export interface EvidenciaContestacaoItem {
  municipio?: string | null;
  tributo: string;
  parcela?: string | null;
  cadastro?: string | null;
  guiaRecolhimento?: string | null;
  contribuinte?: string | null;
  documento?: string | null;
  dataEmissao?: string | null;
  vencimento?: string | null;
  diasAposVencimento: number | null;
  disponibilizadaAposVencimento: boolean;
  valorOriginal?: number | null;
  valorAtual?: number | null;
  valorMulta?: number | null;
  valorJurosCorrecao?: number | null;
  valorEncargos?: number | null;
  portalUrl?: string | null;
  evidencia?: GuiaEvidenciaPortal | null;
}

export interface BrowserVerificationGuide {
  browserUrl: string | null;
  portalLabel: string;
  cadastroParaDigitar: string | null;
  steps: string[];
  observacaoTela: string | null;
}

export function formatConsultadoEmBR(iso?: string | null): string {
  if (!iso) return '—';
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return iso;
  return dt.toLocaleString('pt-BR', {
    dateStyle: 'short',
    timeStyle: 'medium',
  });
}

function sanitizeFilePart(raw: string | null | undefined, fallback: string): string {
  const clean = (raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
  return clean || fallback;
}

function escapeHtml(raw: string | null | undefined): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function buildPlainExplanation(item: EvidenciaContestacaoItem): string {
  const valorOrig = item.valorOriginal ?? item.valorAtual ?? 0;
  const valorAtual = item.valorAtual ?? valorOrig;
  const valorEnc = item.valorEncargos ?? 0;
  const diaWord = item.diasAposVencimento === 1 ? 'dia' : 'dias';

  if (item.disponibilizadaAposVencimento && item.diasAposVencimento !== null) {
    const encPart =
      valorEnc > 0
        ? ` Por causa desse atraso da própria Prefeitura, está sendo cobrado ${formatBRL(valorEnc)} a mais de multa e juros (o valor original era ${formatBRL(valorOrig)} e subiu para ${formatBRL(valorAtual)}). Como o contribuinte não tinha como pagar um boleto que ainda não existia no site, essa cobrança extra pode ser contestada.`
        : ` Como o boleto só passou a existir no site depois do prazo final, o contribuinte não teve como pagar antes do vencimento e pode pedir a revisão do prazo sem multa ou juros.`;
    return `Você pode contestar esta guia porque ela venceu em ${item.vencimento || '—'}, mas a Prefeitura só liberou o pagamento no site em ${item.dataEmissao || '—'} — ou seja, ${item.diasAposVencimento} ${diaWord} depois do vencimento.${encPart}`;
  }

  if (item.dataEmissao && valorEnc > 0) {
    return `A guia foi liberada no site da Prefeitura em ${item.dataEmissao}, com vencimento em ${item.vencimento || '—'}. Hoje ela aparece com ${formatBRL(valorEnc)} de multa e juros (valor original de ${formatBRL(valorOrig)} e total atual de ${formatBRL(valorAtual)}). Caso tenha ocorrido algum problema no recebimento ou no acesso ao site antes do vencimento, vale conferir os detalhes diretamente no portal da Prefeitura.`;
  }

  if (item.dataEmissao) {
    return `Não há atraso na liberação: a Prefeitura disponibilizou esta guia no site em ${item.dataEmissao}, antes do vencimento em ${item.vencimento || '—'}, no valor de ${formatBRL(valorAtual)}.`;
  }

  if (valorEnc > 0) {
    return `Esta guia aparece com acréscimo de ${formatBRL(valorEnc)} (valor original de ${formatBRL(valorOrig)} e total atual de ${formatBRL(valorAtual)}), com vencimento em ${item.vencimento || '—'}. O site público desta Prefeitura não mostra a data em que a guia foi criada; use o botão Abrir Portal da Prefeitura para conferir se houve atraso na publicação ou pedir revisão diretamente no atendimento municipal.`;
  }

  return `Consulta realizada diretamente no site oficial da Prefeitura (${item.municipio || 'Portal Municipal'}) para conferência da guia de ${item.tributo}, com vencimento em ${item.vencimento || '—'} e valor de ${formatBRL(valorAtual)}.`;
}

export function buildWhyContestBulletPoints(item: EvidenciaContestacaoItem): string[] {
  const valorOrig = item.valorOriginal ?? item.valorAtual ?? 0;
  const valorAtual = item.valorAtual ?? valorOrig;
  const valorEnc = item.valorEncargos ?? 0;
  const diaWord = item.diasAposVencimento === 1 ? 'dia' : 'dias';

  if (item.disponibilizadaAposVencimento && item.diasAposVencimento !== null) {
    const points = [
      `Data limite que estava na guia (vencimento): ${item.vencimento || '—'}.`,
      `Data real em que a Prefeitura colocou a guia no site: ${item.dataEmissao || '—'} (${item.diasAposVencimento} ${diaWord} depois do vencimento).`,
      'O contribuinte não pode ser multado por não pagar antes da data em que a própria Prefeitura liberou o boleto.',
    ];
    if (valorEnc > 0) {
      points.push(
        `Impacto financeiro cobrado indevidamente: +${formatBRL(valorEnc)} em multa e juros (valor subiu de ${formatBRL(valorOrig)} para ${formatBRL(valorAtual)}).`,
      );
    }
    return points;
  }

  if (valorEnc > 0) {
    return [
      `Vencimento registrado na guia: ${item.vencimento || '—'}.`,
      item.dataEmissao
        ? `Data de liberação informada no site: ${item.dataEmissao}.`
        : 'Este portal municipal não exibe na tela pública a data exata em que a guia foi criada.',
      `A guia possui ${formatBRL(valorEnc)} de multa e juros (valor original de ${formatBRL(valorOrig)} para ${formatBRL(valorAtual)}). Abra o site da Prefeitura para confirmar o histórico ou solicitar revisão.`,
    ];
  }

  return [
    `Vencimento da guia: ${item.vencimento || '—'}.`,
    item.dataEmissao
      ? `Disponibilizada no site da Prefeitura em ${item.dataEmissao}, dentro do prazo.`
      : 'Guia em aberto sem cobrança de multa ou juros.',
    `Valor atual para pagamento: ${formatBRL(valorAtual)}.`,
  ];
}

export function buildBrowserVerificationGuide(
  item: EvidenciaContestacaoItem,
): BrowserVerificationGuide {
  const browserUrl = item.evidencia?.portalPaginaUrl || item.portalUrl || null;
  const sistema = (item.evidencia?.sistema || '').toLowerCase();
  const urlLower = (browserUrl || '').toLowerCase();
  const cad = item.cadastro?.trim() || null;
  const tributoLabel = item.tributo || 'IPTU / Taxa';
  const venc = item.vencimento || '—';
  const emissao = item.dataEmissao || null;
  const valorAtual = formatBRL(item.valorAtual ?? item.valorOriginal ?? 0);

  if (sistema.includes('oxy') || urlLower.includes('oxy.elotech.com.br')) {
    return {
      browserUrl,
      portalLabel: `Site Oficial da Prefeitura — ${item.municipio || 'Portal do Contribuinte'}`,
      cadastroParaDigitar: cad,
      steps: [
        'Clique no botão "Abrir Portal da Prefeitura" (ou copie o endereço e cole no navegador).',
        cad
          ? `Na tela da Prefeitura, confira se o Cadastro ${cad} já está preenchido; se abrir em branco, escolha "Imobiliário", digite ${cad} e clique em Consultar.`
          : 'Na tela da Prefeitura, selecione "Imobiliário", informe o número do Cadastro do imóvel e clique em Consultar.',
        `Na lista de débitos que aparecer, localize "${tributoLabel}" com vencimento em ${venc} e valor de ${valorAtual}.`,
        'Compare o valor original com os juros cobrados e, se desejar, imprima a tela ou baixe o comprovante aqui do sistema para anexar no protocolo de contestação.',
      ],
      observacaoTela: emissao
        ? `Por que a data ${emissao} não aparece na tabela simples do site: o site da Prefeitura mostra na tela apenas o vencimento (${venc}) e o valor atualizado (${valorAtual}), mas o servidor oficial da Prefeitura envia o registro "${item.evidencia?.campoDataEmissao || 'dataLancamento'}: ${item.evidencia?.valorBrutoDataEmissao || emissao}" nos bastidores da mesma página. Veja no quadro "De onde veio esta data" logo abaixo o caminho exato para conferir isso com seus próprios olhos e o registro oficial salvo no comprovante.`
        : null,
    };
  }

  if (sistema.includes('betha') || urlLower.includes('floripa.sc.gov.br')) {
    return {
      browserUrl,
      portalLabel: 'Site Oficial da Prefeitura de Florianópolis',
      cadastroParaDigitar: cad,
      steps: [
        'Clique no botão "Abrir Portal da Prefeitura" para acessar a página oficial de guias de Florianópolis.',
        'Na tela do serviço "Emissão de Guias - IPTU, TCRS e COSISP", clique em "Iniciar".',
        cad
          ? `Informe a Inscrição Imobiliária ${cad} e avance para ver os lançamentos do imóvel.`
          : 'Informe a Inscrição Imobiliária do imóvel e avance para ver os lançamentos.',
        `Confira na tela a guia "${tributoLabel}" com vencimento em ${venc} e valor de ${valorAtual}.`,
      ],
      observacaoTela: null,
    };
  }

  if (sistema.includes('fiorilli') || urlLower.includes('portalservicos.app.br')) {
    return {
      browserUrl,
      portalLabel: `Site Oficial da Prefeitura — ${item.municipio || 'Portal do Contribuinte'}`,
      cadastroParaDigitar: cad,
      steps: [
        'Clique no botão "Abrir Portal da Prefeitura" para abrir a página oficial do município.',
        cad
          ? `Na opção "2ª Via de Carnê / Dívidas", informe o Cadastro ${cad} (ou o CPF/CNPJ do titular) e clique em Pesquisar.`
          : 'Na opção "2ª Via de Carnê / Dívidas", informe o Cadastro do imóvel ou CPF/CNPJ e clique em Pesquisar.',
        `Localize "${tributoLabel}" com vencimento em ${venc} e valor de ${valorAtual}${emissao ? ` (lançada no site em ${emissao})` : ''}.`,
      ],
      observacaoTela: null,
    };
  }

  if (urlLower.includes('campogrande.ms.gov.br')) {
    return {
      browserUrl,
      portalLabel: 'Site Oficial da Prefeitura de Campo Grande/MS',
      cadastroParaDigitar: cad,
      steps: [
        'Clique no botão "Abrir Portal da Prefeitura" para acessar o atendimento tributário de Campo Grande.',
        cad
          ? `Confira se o campo está preenchido com a Inscrição ${cad} e clique em Pesquisar.`
          : 'Informe a Inscrição Imobiliária ou CPF/CNPJ do imóvel e clique em Pesquisar.',
        'Consulte o extrato na tela (caso o site peça senha do contribuinte, utilize o acesso cadastrado da empresa/titular).',
      ],
      observacaoTela: null,
    };
  }

  return {
    browserUrl,
    portalLabel: `Site Oficial da Prefeitura — ${item.municipio || 'Município'}`,
    cadastroParaDigitar: cad,
    steps: [
      'Clique no botão "Abrir Portal da Prefeitura" para acessar diretamente o site do município.',
      cad
        ? `Na tela da Prefeitura, digite o Cadastro ${cad} no campo de busca e clique em Consultar.`
        : 'Na tela da Prefeitura, informe o número do Cadastro ou CPF/CNPJ e clique em Consultar.',
      `Localize a guia "${tributoLabel}" com vencimento em ${venc} e valor de ${valorAtual}${emissao ? ` (liberada em ${emissao})` : ''}.`,
    ],
    observacaoTela: null,
  };
}

export interface DateSourceAuditInfo {
  hasEvidence: boolean;
  sistema: string;
  endpointUrl: string | null;
  portalPaginaUrl: string | null;
  registroId: string | null;
  campoDataEmissao: string | null;
  valorBrutoDataEmissao: string | null;
  campoDataVencimento: string | null;
  valorBrutoDataVencimento: string | null;
  situacaoPortal: string | null;
  consultadoEm: string | null;
  hashSha256: string | null;
  payloadBrutoJson: string | null;
  isApiHiddenDate: boolean;
  browserInspectSteps: string[];
}

export function buildDateSourceAudit(item: EvidenciaContestacaoItem): DateSourceAuditInfo {
  const ev = item.evidencia;
  const sistema = ev?.sistema || 'Portal Municipal';
  const endpointUrl = ev?.endpointUrl || null;
  const portalPaginaUrl = ev?.portalPaginaUrl || item.portalUrl || null;
  const campoDataEmissao = ev?.campoDataEmissao || null;
  const valorBrutoDataEmissao = ev?.valorBrutoDataEmissao || null;
  const sistemaLower = sistema.toLowerCase();
  const endpointLower = (endpointUrl || '').toLowerCase();

  const isOxy = sistemaLower.includes('oxy') || endpointLower.includes('oxy.elotech.com.br');
  const isFiorilliSia = sistemaLower.includes('sia') || endpointLower.includes('/api/sia/');
  const isBethaApi = sistemaLower.includes('betha') || endpointLower.includes('tributos.floripa');
  const isApiHiddenDate = Boolean(
    endpointUrl && (isOxy || isFiorilliSia || isBethaApi || (campoDataEmissao && !campoDataEmissao.startsWith('coluna_'))),
  );

  const searchField = campoDataEmissao ? `"${campoDataEmissao.split('.').pop()}"` : '"dataLancamento"';
  const expectedVal = valorBrutoDataEmissao || item.dataEmissao || '';
  const endpointFileHint = isOxy
    ? 'debitos?vencidos=true (ou debitos?vencidos=false)'
    : isFiorilliSia
      ? 'dividas?fields=...'
      : endpointUrl?.split('/').pop()?.slice(0, 48) || 'resposta da consulta';

  let browserInspectSteps: string[] = [];
  if (isOxy || isFiorilliSia || isBethaApi) {
    browserInspectSteps = [
      `Abra a página oficial da Prefeitura no navegador (${portalPaginaUrl || 'botão Abrir Portal da Prefeitura'}) e faça a consulta normalmente pelo Cadastro ${item.cadastro || 'do imóvel'}.`,
      'Com a tela da Prefeitura aberta mostrando os débitos, aperte a tecla F12 do teclado (ou clique com o botão direito na tela → "Inspecionar").',
      'Na janela que abrir, clique na aba "Rede" (ou "Network") e clique no filtro "Fetch/XHR".',
      'Aperte F5 para recarregar a página (ou clique em "Consultar" novamente no site da Prefeitura).',
      `Na lista de chamadas feitas pelo próprio site da Prefeitura, clique na linha "${endpointFileHint}".`,
      `Abra a sub-aba "Resposta" (ou "Response" / "Visualizar") e procure por ${searchField} — lá aparecerá exatamente ${searchField}: "${expectedVal}" vindo direto do servidor da Prefeitura.`,
    ];
  } else if (campoDataEmissao) {
    browserInspectSteps = [
      `Abra a página oficial da Prefeitura (${portalPaginaUrl || 'botão Abrir Portal da Prefeitura'}) e consulte o Cadastro ${item.cadastro || 'do imóvel'}.`,
      `Na tabela de débitos exibida pelo site, verifique a coluna "${campoDataEmissao}" onde consta "${expectedVal}".`,
    ];
  }

  return {
    hasEvidence: Boolean(ev),
    sistema,
    endpointUrl,
    portalPaginaUrl,
    registroId: ev?.registroId || null,
    campoDataEmissao,
    valorBrutoDataEmissao,
    campoDataVencimento: ev?.campoDataVencimento || null,
    valorBrutoDataVencimento: ev?.valorBrutoDataVencimento || null,
    situacaoPortal: ev?.situacaoPortal || null,
    consultadoEm: ev?.consultadoEm || null,
    hashSha256: ev?.hashSha256 || null,
    payloadBrutoJson: ev?.payloadBrutoJson || null,
    isApiHiddenDate,
    browserInspectSteps,
  };
}

export function buildContestacaoComEvidenciaText(item: EvidenciaContestacaoItem): string {
  const ev = item.evidencia;
  const audit = buildDateSourceAudit(item);
  const diaWord = item.diasAposVencimento === 1 ? 'dia' : 'dias';
  const valorOrig = item.valorOriginal ?? item.valorAtual ?? 0;
  const valorAtual = item.valorAtual ?? valorOrig;
  const valorEnc = item.valorEncargos ?? 0;
  const valorMulta = item.valorMulta ?? 0;
  const valorJuros =
    item.valorJurosCorrecao ?? Math.max(0, Math.round((valorEnc - valorMulta) * 100) / 100);
  const guide = buildBrowserVerificationGuide(item);

  const lines: string[] = [
    item.disponibilizadaAposVencimento
      ? 'PEDIDO DE REVISÃO / CONTESTAÇÃO — GUIA LIBERADA APÓS O VENCIMENTO'
      : 'COMPROVANTE DE CONSULTA — SITE OFICIAL DA PREFEITURA',
    '',
    'POR QUE CONTESTAR / RESUMO CLARO',
    buildPlainExplanation(item),
    '',
    '1. IDENTIFICAÇÃO DO IMÓVEL E DA GUIA',
    `• Cidade: ${item.municipio || 'Portal Municipal'}`,
    `• Tributo: ${item.tributo}${item.parcela ? ` (${item.parcela})` : ''}`,
    `• Cadastro / Inscrição do imóvel: ${item.cadastro || '—'}${item.guiaRecolhimento ? ` · Guia ${item.guiaRecolhimento}` : ''}`,
    ...(item.contribuinte || item.documento
      ? [
          `• Titular / Razão Social: ${item.contribuinte || '—'}${item.documento ? ` · CPF/CNPJ ${item.documento}` : ''}`,
        ]
      : []),
    '',
    '2. COMPARAÇÃO DE DATAS E VALORES',
    `• Data de vencimento original: ${item.vencimento || '—'}`,
    `• Data em que ficou disponível no site: ${item.dataEmissao || 'Não informada pelo site público'}`,
    ...(item.disponibilizadaAposVencimento && item.diasAposVencimento !== null
      ? [`• Diferença de prazo: liberada ${item.diasAposVencimento} ${diaWord} após o vencimento`]
      : []),
    `• Valor original da guia: ${formatBRL(valorOrig)}`,
    ...(valorEnc > 0
      ? [
          `• Multa e juros cobrados: +${formatBRL(valorEnc)} (Multa: ${formatBRL(valorMulta)} | Juros e correção: ${formatBRL(valorJuros)})`,
        ]
      : []),
    `• Valor total cobrado atualmente: ${formatBRL(valorAtual)}`,
    '',
    '3. COMO CONFERIR NO SITE DA PREFEITURA',
    `• Endereço do site oficial: ${guide.browserUrl || '—'}`,
    ...guide.steps.map((step, i) => `${i + 1}. ${step}`),
    ...(guide.observacaoTela ? [`Observação: ${guide.observacaoTela}`] : []),
    '',
    '4. ORIGEM REAL DA DATA E PROVA DO SERVIDOR DA PREFEITURA',
    `• Sistema municipal: ${audit.sistema}`,
    ...(audit.endpointUrl ? [`• Endereço oficial da resposta (API/Página): ${audit.endpointUrl}`] : []),
    ...(audit.registroId ? [`• Identificação interna na Prefeitura: ${audit.registroId}`] : []),
    ...(audit.campoDataEmissao || audit.valorBrutoDataEmissao
      ? [
          `• Campo e valor original da data de criação/lançamento: ${audit.campoDataEmissao || 'campo'} = ${audit.valorBrutoDataEmissao || item.dataEmissao || '—'}`,
        ]
      : []),
    ...(audit.campoDataVencimento || audit.valorBrutoDataVencimento
      ? [
          `• Campo e valor original do vencimento: ${audit.campoDataVencimento || 'vencimento'} = ${audit.valorBrutoDataVencimento || item.vencimento || '—'}`,
        ]
      : []),
    ...(ev?.consultadoEm
      ? [`• Data e hora da consulta no servidor da Prefeitura: ${formatConsultadoEmBR(ev.consultadoEm)}`]
      : []),
    ...(audit.hashSha256 ? [`• Assinatura SHA-256 do registro original: ${audit.hashSha256}`] : []),
    ...(audit.browserInspectSteps.length > 0
      ? [
          '',
          'Como ver esse registro exato no navegador:',
          ...audit.browserInspectSteps.map((s, idx) => `  ${idx + 1}. ${s}`),
        ]
      : []),
  ];

  return lines.join('\n');
}

export function buildDossieHtmlDocument(item: EvidenciaContestacaoItem): string {
  const ev = item.evidencia;
  const audit = buildDateSourceAudit(item);
  const diaWord = item.diasAposVencimento === 1 ? 'dia' : 'dias';
  const valorOrig = item.valorOriginal ?? item.valorAtual ?? 0;
  const valorAtual = item.valorAtual ?? valorOrig;
  const valorEnc = item.valorEncargos ?? 0;
  const valorMulta = item.valorMulta ?? 0;
  const valorJuros =
    item.valorJurosCorrecao ?? Math.max(0, Math.round((valorEnc - valorMulta) * 100) / 100);
  const guide = buildBrowserVerificationGuide(item);
  const portalHref = guide.browserUrl || '';
  const tituloDoc = item.disponibilizadaAposVencimento
    ? 'Comprovante para Contestação — Guia Liberada Após o Vencimento'
    : 'Comprovante de Consulta — Site Oficial da Prefeitura';
  const bulletPoints = buildWhyContestBulletPoints(item);

  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(tituloDoc)}</title>
  <style>
    * { box-sizing: border-box; }
    body {
      margin: 0;
      padding: 28px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      color: #0f172a;
      background: #ffffff;
      font-size: 13px;
      line-height: 1.55;
    }
    .doc { max-width: 820px; margin: 0 auto; }
    .header {
      border-bottom: 2px solid #0f2b5b;
      padding-bottom: 14px;
      margin-bottom: 18px;
    }
    .badge {
      display: inline-block;
      padding: 4px 10px;
      border-radius: 4px;
      font-size: 11px;
      font-weight: 700;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      background: ${item.disponibilizadaAposVencimento ? '#fff7ed' : '#eff6ff'};
      color: ${item.disponibilizadaAposVencimento ? '#c2410c' : '#0f2b5b'};
      border: 1px solid ${item.disponibilizadaAposVencimento ? '#fdba74' : '#bfdbfe'};
    }
    h1 { margin: 8px 0 4px; font-size: 19px; color: #0f172a; }
    .sub { margin: 0; color: #475569; font-size: 12px; }
    .summary-box {
      border: 1px solid ${item.disponibilizadaAposVencimento ? '#fdba74' : '#bfdbfe'};
      background: ${item.disponibilizadaAposVencimento ? '#fff7ed' : '#eff6ff'};
      border-radius: 8px;
      padding: 14px 16px;
      margin-top: 12px;
      font-size: 13.5px;
      color: #0f172a;
    }
    .summary-box ul { margin: 10px 0 0 18px; padding: 0; }
    .summary-box li { margin-bottom: 4px; }
    h2 {
      margin: 22px 0 8px;
      font-size: 13px;
      text-transform: uppercase;
      letter-spacing: 0.05em;
      color: #0f2b5b;
      border-bottom: 1px solid #cbd5e1;
      padding-bottom: 4px;
    }
    .grid-3 {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      margin-top: 10px;
    }
    .card {
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 12px;
      background: #f8fafc;
    }
    .card.alert {
      border-color: #fdba74;
      background: #fff7ed;
    }
    .label { font-size: 11px; color: #64748b; font-weight: 600; text-transform: uppercase; }
    .value { font-size: 17px; font-weight: 700; margin-top: 4px; }
    .card.alert .value { color: #c2410c; }
    .meta-raw { margin-top: 4px; font-size: 11.5px; color: #475569; }
    .url-box {
      border: 1px solid #93c5fd;
      background: #eff6ff;
      border-radius: 6px;
      padding: 10px 12px;
      font-size: 12px;
      color: #1e3a8a;
      word-break: break-all;
      margin: 8px 0 10px;
    }
    .code-box {
      border: 1px solid #cbd5e1;
      background: #f8fafc;
      border-radius: 6px;
      padding: 10px 12px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 11px;
      line-height: 1.45;
      color: #0f172a;
      white-space: pre-wrap;
      word-break: break-word;
      margin-top: 8px;
    }
    table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 12.5px; }
    th, td {
      border: 1px solid #cbd5e1;
      padding: 7px 10px;
      text-align: left;
      vertical-align: top;
      word-break: break-word;
    }
    th { width: 230px; background: #f1f5f9; color: #334155; font-weight: 600; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11.5px; }
    .steps { margin: 8px 0 0 18px; padding: 0; }
    .steps li { margin-bottom: 6px; }
    .note {
      margin-top: 10px;
      padding: 10px 12px;
      border-radius: 6px;
      background: #f8fafc;
      border: 1px solid #cbd5e1;
      font-size: 12px;
      color: #334155;
    }
    @media print {
      body { padding: 0; }
    }
    @media (max-width: 640px) {
      .grid-3 { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
  <div class="doc">
    <div class="header">
      <span class="badge">${escapeHtml(
        item.disponibilizadaAposVencimento
          ? 'Comprovante para Contestação'
          : 'Comprovante do Site da Prefeitura',
      )}</span>
      <h1>${escapeHtml(item.tributo)} — ${escapeHtml(item.municipio || 'Portal Municipal')}</h1>
      <p class="sub">Consulta realizada no site oficial da Prefeitura em ${escapeHtml(
        formatConsultadoEmBR(ev?.consultadoEm),
      )}</p>
    </div>

    <div class="summary-box">
      <strong>Por que contestar / Resumo claro:</strong> ${escapeHtml(buildPlainExplanation(item))}
      <ul>
        ${bulletPoints.map((pt) => `<li>${escapeHtml(pt)}</li>`).join('\n        ')}
      </ul>
    </div>

    <h2>1. Comparação de Datas e Valores</h2>
    <div class="grid-3">
      <div class="card">
        <div class="label">Data de Vencimento</div>
        <div class="value">${escapeHtml(item.vencimento || '—')}</div>
        <div class="meta-raw">Prazo original para pagamento sem multa</div>
      </div>
      <div class="card ${item.disponibilizadaAposVencimento ? 'alert' : ''}">
        <div class="label">Quando ficou disponível</div>
        <div class="value">${escapeHtml(item.dataEmissao || 'Não informada')}</div>
        <div class="meta-raw">${escapeHtml(
          audit.campoDataEmissao
            ? `Campo oficial: ${audit.campoDataEmissao} (${audit.valorBrutoDataEmissao || item.dataEmissao || '—'})`
            : 'Data em que a Prefeitura liberou a guia no site',
        )}</div>
      </div>
      <div class="card ${item.disponibilizadaAposVencimento ? 'alert' : ''}">
        <div class="label">Diferença e Encargos</div>
        <div class="value">${
          item.disponibilizadaAposVencimento && item.diasAposVencimento !== null
            ? `+${item.diasAposVencimento} ${diaWord} após venc.`
            : valorEnc > 0
              ? `+${formatBRL(valorEnc)}`
              : 'No prazo'
        }</div>
        <div class="meta-raw">Acréscimos cobrados: ${escapeHtml(formatBRL(valorEnc))}</div>
      </div>
    </div>

    <h2>2. Como Conferir Direto no Site da Prefeitura</h2>
    <p style="margin:6px 0 4px;">Endereço oficial da página de consulta:</p>
    <div class="url-box">${escapeHtml(portalHref || 'Endereço não informado')}</div>
    <ol class="steps">
      ${guide.steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('\n      ')}
    </ol>
    ${guide.observacaoTela ? `<div class="note">${escapeHtml(guide.observacaoTela)}</div>` : ''}

    <h2>3. Origem Real da Data e Registro Oficial da Prefeitura</h2>
    <table>
      <tr><th>Sistema Municipal</th><td>${escapeHtml(audit.sistema)}</td></tr>
      <tr><th>Endereço do Servidor (API/Página)</th><td class="mono">${escapeHtml(audit.endpointUrl || '—')}</td></tr>
      <tr><th>Identificação do Registro</th><td class="mono">${escapeHtml(audit.registroId || '—')}</td></tr>
      <tr><th>Campo de Criação / Liberação</th><td class="mono">${escapeHtml(
        audit.campoDataEmissao
          ? `${audit.campoDataEmissao} = "${audit.valorBrutoDataEmissao || item.dataEmissao || '—'}"`
          : item.dataEmissao || 'Não informado',
      )}</td></tr>
      <tr><th>Campo de Vencimento</th><td class="mono">${escapeHtml(
        audit.campoDataVencimento
          ? `${audit.campoDataVencimento} = "${audit.valorBrutoDataVencimento || item.vencimento || '—'}"`
          : item.vencimento || '—',
      )}</td></tr>
      <tr><th>Data/Hora Exata da Captura</th><td class="mono">${escapeHtml(
        audit.consultadoEm ? `${formatConsultadoEmBR(audit.consultadoEm)} (${audit.consultadoEm})` : '—',
      )}</td></tr>
      ${
        audit.hashSha256
          ? `<tr><th>Hash de Integridade (SHA-256)</th><td class="mono">${escapeHtml(audit.hashSha256)}</td></tr>`
          : ''
      }
    </table>
    ${
      audit.browserInspectSteps.length > 0
        ? `<p style="margin:12px 0 4px;font-weight:600;">Passo a passo para conferir esse registro com os próprios olhos no navegador:</p>
    <ol class="steps">
      ${audit.browserInspectSteps.map((s) => `<li>${escapeHtml(s)}</li>`).join('\n      ')}
    </ol>`
        : ''
    }
    ${
      audit.payloadBrutoJson
        ? `<p style="margin:12px 0 4px;font-weight:600;">Registro bruto capturado do servidor da Prefeitura:</p>
    <pre class="code-box">${escapeHtml(audit.payloadBrutoJson)}</pre>`
        : ''
    }

    <h2>4. Dados do Imóvel e da Guia</h2>
    <table>
      <tr><th>Cidade</th><td>${escapeHtml(item.municipio || '—')}</td></tr>
      <tr><th>Tributo / Parcela</th><td>${escapeHtml(item.tributo)}${
        item.parcela ? ` · ${escapeHtml(item.parcela)}` : ''
      }</td></tr>
      <tr><th>Cadastro / Guia</th><td>${escapeHtml(item.cadastro || '—')}${
        item.guiaRecolhimento ? ` · Guia ${escapeHtml(item.guiaRecolhimento)}` : ''
      }</td></tr>
      <tr><th>Titular / Razão Social</th><td>${escapeHtml(item.contribuinte || '—')}${
        item.documento ? ` · CPF/CNPJ ${escapeHtml(item.documento)}` : ''
      }</td></tr>
      <tr><th>Resumo Financeiro</th><td>Original: ${escapeHtml(formatBRL(valorOrig))} | Multa: ${escapeHtml(
        formatBRL(valorMulta),
      )} | Juros e Correção: ${escapeHtml(formatBRL(valorJuros))} | Total Cobrado: ${escapeHtml(
        formatBRL(valorAtual),
      )}</td></tr>
    </table>
  </div>
</body>
</html>`;
}

export function downloadDossieHtml(item: EvidenciaContestacaoItem): void {
  const html = buildDossieHtmlDocument(item);
  const blob = new Blob([html], { type: 'text/html;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const cad = sanitizeFilePart(item.cadastro, 'guia');
  const guia = sanitizeFilePart(item.guiaRecolhimento || item.tributo, 'evidencia');
  link.href = url;
  link.download = `comprovante-evidencia-${cad}-${guia}.html`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(url), 2500);
}

export function printDossieViaIframe(item: EvidenciaContestacaoItem): boolean {
  try {
    const html = buildDossieHtmlDocument(item);
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      document.body.removeChild(iframe);
      return false;
    }

    doc.open();
    doc.write(html);
    doc.close();

    window.setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } finally {
        window.setTimeout(() => {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        }, 1500);
      }
    }, 150);

    return true;
  } catch {
    return false;
  }
}
