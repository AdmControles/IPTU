import type { BoletoEmissaoResult } from '../components/BoletosChecklistSection.tsx';
import type {
  ConsultaGuiaResponse,
  EmissaoGuiaResponse,
  EmissaoMunicipioBoletoResponse,
  GuiaMunicipioItem,
  LancamentoItem,
} from '../types/tributos.ts';
import { formatBRL } from './formatters.ts';

export function buildFloripaBoletoShareKey(itemId: number): string {
  return `floripa-item-${itemId}`;
}

export function buildFloripaUnificadaShareKey(iptuId: number, tcrsId: number): string {
  return `floripa-unificada-${iptuId}-${tcrsId}`;
}

export function buildMunicipioBoletoShareKey(params: {
  cityId: string;
  idDebito?: number;
  guiaRecolhimento?: string | null;
  cadastro?: string | null;
  tributo: string;
  parcela: string;
  vencimento: string;
}): string {
  const ident =
    params.idDebito ??
    (params.guiaRecolhimento || `${params.tributo}-${params.parcela}-${params.vencimento}`);
  const cad = (params.cadastro || '').trim();
  return `${params.cityId}::${ident}::${cad}`;
}

export async function emitFloripaIndividual(
  data: ConsultaGuiaResponse,
  item: LancamentoItem,
): Promise<BoletoEmissaoResult> {
  if (!item.convenioId) {
    throw new Error(`Convênio de emissão não configurado para ${item.abreviatura}.`);
  }
  const response = await fetch('/api/emitir-guia', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: data.sessionToken,
      debitoId: item.id,
      idConvenio: item.convenioId,
      idContribuinte: data.imovel.idContribuinte,
    }),
  });
  const payload = (await response.json()) as EmissaoGuiaResponse & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || 'Não foi possível emitir o boleto oficial.');
  }
  return {
    pdfProxyUrl: payload.pdfProxyUrl ?? null,
    fallbackUrl: payload.urlDocumento ?? null,
    linhaDigitavel: payload.representacaoNumerica ?? null,
    qrCodePix: payload.qrCodePix ?? null,
  };
}

export async function emitFloripaUnificada(
  data: ConsultaGuiaResponse,
): Promise<BoletoEmissaoResult> {
  if (!data.guiaIptu || !data.guiaTcrs || !data.unificadaConvenioId) {
    throw new Error('Guia unificada indisponível para estes lançamentos.');
  }
  const response = await fetch('/api/emitir-guia-unificada', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      token: data.sessionToken,
      idsDebitos: [data.guiaIptu.id, data.guiaTcrs.id],
      idConvenio: data.unificadaConvenioId,
      idContribuinte: data.imovel.idContribuinte,
    }),
  });
  const payload = (await response.json()) as EmissaoGuiaResponse & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || 'Não foi possível emitir a guia unificada oficial.');
  }
  return {
    pdfProxyUrl: payload.pdfProxyUrl ?? null,
    fallbackUrl: payload.urlDocumento ?? null,
    linhaDigitavel: payload.representacaoNumerica ?? null,
    qrCodePix: payload.qrCodePix ?? null,
  };
}

export async function emitMunicipalBoleto(
  cityId: string,
  guia: GuiaMunicipioItem,
  fallbackCadastro: string,
): Promise<BoletoEmissaoResult> {
  const cadastro = guia.cadastro || fallbackCadastro;
  const response = await fetch('/api/emitir-boleto-municipio', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      cityId,
      cadastro,
      idDebito: guia.idDebito,
      guiaRecolhimento: guia.guiaRecolhimento,
    }),
  });

  const payload = (await response.json()) as EmissaoMunicipioBoletoResponse & { error?: string };
  if (!response.ok) {
    throw new Error(payload.error || 'Não foi possível gerar o boleto PDF oficial.');
  }

  return {
    pdfProxyUrl: payload.pdfProxyUrl ?? null,
    fallbackUrl: payload.urlImpressao ?? null,
    linhaDigitavel: payload.linhaDigitavel ?? null,
    qrCodePix: payload.qrCodePix ?? null,
  };
}

export type SituacaoPagamento = 'Pendente' | 'Paga';

export function resolvePagamentoSituacao(
  rawSituacao?: string | null,
  valorFinal?: number,
): SituacaoPagamento {
  if (typeof valorFinal === 'number' && valorFinal <= 0) {
    return 'Paga';
  }
  const normalized = (rawSituacao || '').trim();
  if (/\b(pag[oa]|quitad[oa]|baixad[oa]|liquidad[oa])\b/i.test(normalized)) {
    return 'Paga';
  }
  return 'Pendente';
}

export function buildContestarInfo(params: {
  diasAposVencimento: number | null;
  dataEmissaoBr: string;
  vencimentoBr: string;
  encargosAtraso: number;
}): { contestar: boolean; observacao: string } {
  const { diasAposVencimento, dataEmissaoBr, vencimentoBr, encargosAtraso } = params;
  const isLateRelease = diasAposVencimento !== null && diasAposVencimento > 0;

  if (!isLateRelease || diasAposVencimento === null) {
    return { contestar: false, observacao: '—' };
  }

  const diaWord = diasAposVencimento === 1 ? 'dia' : 'dias';
  const observacao =
    encargosAtraso > 0
      ? `Guia disponibilizada no portal ${diasAposVencimento} ${diaWord} após o vencimento (emissão ${dataEmissaoBr} > venc. ${vencimentoBr}), gerando ${formatBRL(encargosAtraso)} de encargos indevidos.`
      : `Guia disponibilizada no portal ${diasAposVencimento} ${diaWord} após o vencimento (emissão ${dataEmissaoBr} > venc. ${vencimentoBr}); solicitar revisão de prazo e encargos.`;

  return { contestar: true, observacao };
}
