import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  baixarFloripaPdfBuffer,
  consultarGuiaUnica20,
  emitirGuiaOficial,
  emitirGuiaUnificadaOficial,
} from './server/floripaTributos.ts';
import {
  baixarDouradosPdfBuffer,
  baixarGuarulhosPdfBuffer,
  baixarItaquiPdfBuffer,
  baixarOxyPdfBuffer,
  baixarSorrisoPdfBuffer,
  consultarBastos,
  consultarCampoGrande,
  consultarChapeco,
  consultarDourados,
  consultarDuqueDeCaxias,
  consultarGaurama,
  consultarGuarulhos,
  consultarItaqui,
  consultarMariopolis,
  consultarMedianeira,
  consultarMirassolDOeste,
  consultarNazarePaulista,
  consultarNovaSantaRita,
  consultarParanagua,
  consultarPatoBranco,
  consultarPiraiDoSul,
  consultarSaltoDoLontra,
  consultarSerafinaCorrea,
  consultarSeropedica,
  consultarSorriso,
  emitirBoletoDourados,
  emitirBoletoGuarulhos,
  emitirBoletoItaqui,
  emitirBoletoOxy,
  emitirBoletoSorriso,
} from './server/municipiosConectores.ts';
import { analyzeMemorialGuiaDocument } from './server/memorialAiReader.ts';
import {
  ProviderConfigError,
  ProviderUpstreamError,
  buildBrazilCollectorQueue,
  consultarViaApiOficial,
  diagnoseCityBatch,
  diagnoseCityPortal,
  getAutomacaoCatalog,
  getAutomacaoHistory,
  getProvedoresOverview,
  ingestBrazilCollectorResults,
  registerHumanInterventionNote,
  verifyCollectorAuthHeader,
  verifyNonCaptchaFailoverBatch,
  type CollectorQueueMode,
} from './server/automacao/index.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = 3000;

function validateInscricao(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const trimmed = input.trim();
  if (!trimmed || trimmed.length > 40) return null;
  if (!/^[0-9.\-\s]+$/.test(trimmed)) return null;
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 6 || digits.length > 25) return null;
  return trimmed;
}

function validatePositiveInt(input: unknown): number | null {
  if (typeof input !== 'number' || !Number.isInteger(input) || input <= 0) {
    return null;
  }
  return input;
}

async function startServer() {
  const app = express();

  app.post(
    '/api/memorial/ler-guia-ia',
    express.json({ limit: '15mb' }),
    async (req, res) => {
      const fileName = typeof req.body?.fileName === 'string' ? req.body.fileName : 'guia-iptu.pdf';
      const mimeType = typeof req.body?.mimeType === 'string' ? req.body.mimeType : '';
      const base64Data = typeof req.body?.base64Data === 'string' ? req.body.base64Data : '';
      const sourceLabel =
        typeof req.body?.sourceLabel === 'string' ? req.body.sourceLabel : undefined;
      const isReprocess = Boolean(req.body?.isReprocess);

      if (!mimeType || !base64Data) {
        res.status(400).json({
          error: 'Envie o arquivo (PDF ou imagem) e o tipo MIME para leitura por IA.',
        });
        return;
      }

      try {
        const analysis = await analyzeMemorialGuiaDocument({
          fileName,
          mimeType,
          base64Data,
          sourceLabel,
          isReprocess,
        });
        res.json(analysis);
      } catch (error) {
        const err = error as Error & { statusCode?: number; status?: number };
        const rawStatus = err.statusCode ?? err.status;
        const status =
          rawStatus && rawStatus >= 400 && rawStatus < 500 ? rawStatus : 502;
        res.status(status).json({
          error: err.message || 'Falha ao processar a guia com IA.',
        });
      }
    },
  );

  app.use(express.json({ limit: '64kb' }));

  app.post('/api/consultar-guia', async (req, res) => {
    const inscricao = validateInscricao(req.body?.inscricao);
    if (!inscricao) {
      res.status(400).json({
        error: 'Informe uma Inscrição Imobiliária válida (apenas dígitos, pontos ou traços).',
      });
      return;
    }

    try {
      const result = await consultarGuiaUnica20(inscricao);
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const status =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 502;
      res.status(status).json({
        error: err.message || 'Falha ao consultar o portal Tributos Floripa.',
      });
    }
  });

  app.post('/api/emitir-guia', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const debitoId = validatePositiveInt(req.body?.debitoId);
    const idConvenio = validatePositiveInt(req.body?.idConvenio);
    const idContribuinte = validatePositiveInt(req.body?.idContribuinte);

    if (!token || token.length > 4096 || !debitoId || !idConvenio || !idContribuinte) {
      res.status(400).json({
        error: 'Parâmetros inválidos para emissão da guia oficial.',
      });
      return;
    }

    try {
      const emissao = await emitirGuiaOficial({
        token,
        debitoId,
        idConvenio,
        idContribuinte,
      });
      res.json(emissao);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const status =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 502;
      res.status(status).json({
        error: err.message || 'Não foi possível gerar o boleto oficial agora. Tente em 1 minuto.',
      });
    }
  });

  app.post('/api/emitir-guia-unificada', async (req, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const idConvenio = validatePositiveInt(req.body?.idConvenio);
    const idContribuinte = validatePositiveInt(req.body?.idContribuinte);
    const idsDebitos = Array.isArray(req.body?.idsDebitos)
      ? (req.body.idsDebitos as unknown[])
          .map((item) => validatePositiveInt(item))
          .filter((item): item is number => item !== null)
      : [];

    if (!token || token.length > 4096 || !idConvenio || !idContribuinte || idsDebitos.length < 2) {
      res.status(400).json({
        error: 'Parâmetros inválidos para emissão da guia unificada.',
      });
      return;
    }

    try {
      const emissao = await emitirGuiaUnificadaOficial({
        token,
        idsDebitos,
        idConvenio,
        idContribuinte,
      });
      res.json(emissao);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const status =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 502;
      res.status(status).json({
        error: err.message || 'Não foi possível gerar a guia unificada agora. Tente em 1 minuto.',
      });
    }
  });

  app.get('/api/floripa-pdf/:execucaoId', async (req, res) => {
    const execucaoId = typeof req.params.execucaoId === 'string' ? req.params.execucaoId.trim() : '';
    const rawName = typeof req.query.filename === 'string' ? req.query.filename : 'guia-floripa.pdf';
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.pdf$/i, '') + '.pdf';
    const isInline = req.query.inline === '1' || req.query.inline === 'true';

    try {
      const pdfBuffer = await baixarFloripaPdfBuffer(execucaoId);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
      );
      res.send(pdfBuffer);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const status =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 502;
      res.status(status).json({
        error: err.message || 'Não foi possível baixar o arquivo PDF oficial.',
      });
    }
  });

  app.post('/api/emitir-boleto-municipio', async (req, res) => {
    const cityId = typeof req.body?.cityId === 'string' ? req.body.cityId.trim() : '';
    const cadastro = typeof req.body?.cadastro === 'string' ? req.body.cadastro.trim() : '';
    const idDebito =
      req.body?.idDebito !== undefined ? validatePositiveInt(req.body.idDebito) ?? undefined : undefined;
    const guiaRecolhimento =
      typeof req.body?.guiaRecolhimento === 'string' ? req.body.guiaRecolhimento.trim() : undefined;

    if (!cityId || !cadastro || cadastro.length > 40 || !/^[0-9A-Za-z.\-/\s]+$/.test(cadastro)) {
      res.status(400).json({
        error: 'Parâmetros inválidos para emissão de boleto municipal.',
      });
      return;
    }

    try {
      const emissao =
        cityId === 'itaqui-rs'
          ? await emitirBoletoItaqui({
              cityId,
              cadastro,
              idDebito,
              guiaRecolhimento,
            })
          : cityId === 'guarulhos-sp'
            ? await emitirBoletoGuarulhos({
                cityId,
                cadastro,
                idDebito,
                guiaRecolhimento,
              })
            : cityId === 'dourados-ms'
              ? await emitirBoletoDourados({
                  cityId,
                  cadastro,
                  idDebito,
                  guiaRecolhimento,
                })
              : cityId === 'sorriso-mt'
                ? await emitirBoletoSorriso({
                    cityId,
                    cadastro,
                    idDebito,
                    guiaRecolhimento,
                  })
                : await emitirBoletoOxy({
                    cityId,
                    cadastro,
                    idDebito,
                    guiaRecolhimento,
                  });
      res.json(emissao);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const status =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 502;
      res.status(status).json({
        error: err.message || 'Falha ao gerar o boleto oficial no portal municipal.',
      });
    }
  });

  app.get('/api/itaqui-pdf', async (req, res) => {
    const matricula = typeof req.query.matricula === 'string' ? req.query.matricula.trim() : '';
    const numpre = typeof req.query.numpre === 'string' ? req.query.numpre.trim() : '';
    const tipoDebito = Number.parseInt(
      typeof req.query.tipoDebito === 'string' ? req.query.tipoDebito : '128',
      10,
    );
    const rawName = typeof req.query.filename === 'string' ? req.query.filename : 'guia-itaqui.pdf';
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.pdf$/i, '') + '.pdf';
    const isInline = req.query.inline === '1' || req.query.inline === 'true';

    if (!matricula || !numpre || !Number.isFinite(tipoDebito)) {
      res.status(400).json({ error: 'Parâmetros inválidos para download do PDF de Itaqui/RS.' });
      return;
    }

    try {
      const pdfBuffer = await baixarItaquiPdfBuffer({ matricula, tipoDebito, numpre });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
      );
      res.send(pdfBuffer);
    } catch (error) {
      const err = error as Error;
      res.status(502).json({
        error: err.message || 'Não foi possível baixar o PDF oficial de Itaqui/RS.',
      });
    }
  });

  app.get('/api/oxy-pdf', async (req, res) => {
    const cityId = typeof req.query.cityId === 'string' ? req.query.cityId.trim() : '';
    const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawName = typeof req.query.filename === 'string' ? req.query.filename : 'boleto-municipal.pdf';
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.pdf$/i, '') + '.pdf';
    const isInline = req.query.inline === '1' || req.query.inline === 'true';

    if (!cityId || !url) {
      res.status(400).json({ error: 'Parâmetros inválidos para download do PDF.' });
      return;
    }

    try {
      const pdfBuffer = await baixarOxyPdfBuffer(cityId, url);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
      );
      res.send(pdfBuffer);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const status =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 502;
      res.status(status).json({
        error: err.message || 'Não foi possível baixar o arquivo PDF do boleto.',
      });
    }
  });

  app.get('/api/guarulhos-pdf', async (req, res) => {
    const inscricao = typeof req.query.inscricao === 'string' ? req.query.inscricao.trim() : '';
    const p91Id = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const rawName =
      typeof req.query.filename === 'string' ? req.query.filename : `guia-guarulhos-${p91Id}.pdf`;
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.pdf$/i, '') + '.pdf';
    const isInline = req.query.inline === '1' || req.query.inline === 'true';

    if (!inscricao || !/^[0-9.]+$/.test(inscricao) || !/^\d+$/.test(p91Id)) {
      res.status(400).json({ error: 'Parâmetros inválidos para download do PDF de Guarulhos/SP.' });
      return;
    }

    try {
      const pdfBuffer = await baixarGuarulhosPdfBuffer(inscricao, p91Id);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
      );
      res.send(pdfBuffer);
    } catch (error) {
      const err = error as Error;
      res.status(502).json({
        error: err.message || 'Não foi possível baixar o PDF oficial de Guarulhos/SP.',
      });
    }
  });

  app.get('/api/dourados-pdf', async (req, res) => {
    const cadastro = typeof req.query.cadastro === 'string' ? req.query.cadastro.trim() : '';
    const idDebito = typeof req.query.idDebito === 'string' ? req.query.idDebito.trim() : '';
    const rawName =
      typeof req.query.filename === 'string' ? req.query.filename : `guia-dourados-${idDebito}.pdf`;
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.pdf$/i, '') + '.pdf';
    const isInline = req.query.inline === '1' || req.query.inline === 'true';

    if (!cadastro || !/^\d+$/.test(cadastro) || !/^\d+$/.test(idDebito)) {
      res.status(400).json({ error: 'Parâmetros inválidos para download do PDF de Dourados/MS.' });
      return;
    }

    try {
      const pdfBuffer = await baixarDouradosPdfBuffer(cadastro, idDebito);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
      );
      res.send(pdfBuffer);
    } catch (error) {
      const err = error as Error;
      res.status(502).json({
        error: err.message || 'Não foi possível baixar o PDF oficial de Dourados/MS.',
      });
    }
  });

  app.get('/api/sorriso-pdf', async (req, res) => {
    const parcelaId = typeof req.query.parcelaId === 'string' ? req.query.parcelaId.trim() : '';
    const idLancamento =
      typeof req.query.idLancamento === 'string' ? req.query.idLancamento.trim() : '';
    const situacao = typeof req.query.situacao === 'string' ? req.query.situacao.trim() : '-2';
    const rawName =
      typeof req.query.filename === 'string' ? req.query.filename : `guia-sorriso-${parcelaId}.pdf`;
    const safeName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.pdf$/i, '') + '.pdf';
    const isInline = req.query.inline === '1' || req.query.inline === 'true';

    if (!/^\d+$/.test(parcelaId) || !/^\d+$/.test(idLancamento) || !/^-?\d+$/.test(situacao)) {
      res.status(400).json({ error: 'Parâmetros inválidos para download do PDF de Sorriso/MT.' });
      return;
    }

    try {
      const pdfBuffer = await baixarSorrisoPdfBuffer({ parcelaId, idLancamento, situacao });
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader(
        'Content-Disposition',
        `${isInline ? 'inline' : 'attachment'}; filename="${safeName}"`,
      );
      res.send(pdfBuffer);
    } catch (error) {
      const err = error as Error;
      res.status(502).json({
        error: err.message || 'Não foi possível baixar o PDF oficial de Sorriso/MT.',
      });
    }
  });

  app.post('/api/consultar-municipio', async (req, res) => {
    const cityId = typeof req.body?.cityId === 'string' ? req.body.cityId.trim() : '';
    const rawIdent =
      typeof req.body?.identificador === 'string' ? req.body.identificador.trim() : '';
    const rawList = Array.isArray(req.body?.identificadores)
      ? (req.body.identificadores as unknown[])
          .filter((item): item is string => typeof item === 'string')
          .map((item) => item.trim())
          .filter((item) => item.length > 0 && item.length <= 40 && /^[0-9A-Za-z.\-/\s]+$/.test(item))
          .slice(0, 80)
      : undefined;

    if (!cityId || !rawIdent || rawIdent.length > 40 || !/^[0-9A-Za-z.\-/\s]+$/.test(rawIdent)) {
      res.status(400).json({
        error: 'Informe um município e um identificador (Cadastro ou CPF/CNPJ) válidos.',
      });
      return;
    }

    try {
      if (cityId === 'duque-de-caxias-rj') {
        const result = await consultarDuqueDeCaxias(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'gaurama-rs') {
        const result = await consultarGaurama(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'campo-grande-ms') {
        const result = await consultarCampoGrande(rawIdent);
        res.json(result);
        return;
      }
      if (cityId === 'paranagua-pr') {
        const result = await consultarParanagua(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'medianeira-pr') {
        const result = await consultarMedianeira(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'serafina-correa-rs') {
        const result = await consultarSerafinaCorrea(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'mirassol-d-oeste-mt') {
        const result = await consultarMirassolDOeste(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'mariopolis-pr') {
        const result = await consultarMariopolis(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'nazare-paulista-sp') {
        const result = await consultarNazarePaulista(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'nova-santa-rita-rs') {
        const result = await consultarNovaSantaRita(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'pirai-do-sul-pr') {
        const result = await consultarPiraiDoSul(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'pato-branco-pr') {
        const result = await consultarPatoBranco(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'salto-do-lontra-pr') {
        const result = await consultarSaltoDoLontra(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'itaqui-rs') {
        const result = await consultarItaqui(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'seropedica-rj') {
        const result = await consultarSeropedica(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'chapeco-sc') {
        const result = await consultarChapeco(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'guarulhos-sp') {
        const result = await consultarGuarulhos(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'dourados-ms') {
        const result = await consultarDourados(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'sorriso-mt') {
        const result = await consultarSorriso(rawIdent, rawList);
        res.json(result);
        return;
      }
      if (cityId === 'bastos-sp') {
        const result = await consultarBastos(rawIdent, rawList);
        res.json(result);
        return;
      }
      res.status(404).json({
        error: 'Este município ainda não possui conector ao vivo habilitado.',
      });
    } catch (error) {
      const err = error as Error;
      res.status(502).json({
        error: err.message || 'Falha ao consultar o portal municipal.',
      });
    }
  });

  app.get('/api/automacao/catalogo', (_req, res) => {
    res.json(getAutomacaoCatalog());
  });

  app.get('/api/automacao/historico', (req, res) => {
    const rawLimit = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : 50;
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(rawLimit, 200)) : 50;
    const cityId =
      typeof req.query.cityId === 'string' && /^[a-z0-9-]+$/.test(req.query.cityId)
        ? req.query.cityId
        : undefined;
    res.json(getAutomacaoHistory(limit, cityId));
  });

  app.post('/api/automacao/diagnosticar', async (req, res) => {
    const cityId = typeof req.body?.cityId === 'string' ? req.body.cityId.trim() : '';
    if (!cityId || cityId.length > 64 || !/^[a-z0-9-]+$/.test(cityId)) {
      res.status(400).json({ error: 'Informe um identificador de município válido.' });
      return;
    }

    try {
      const result = await diagnoseCityPortal(cityId);
      res.json(result);
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const status =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 502;
      res.status(status).json({
        error: err.message || 'Falha ao executar diagnóstico do portal municipal.',
      });
    }
  });

  app.post('/api/automacao/diagnosticar-lote', async (req, res) => {
    const rawIds = Array.isArray(req.body?.cityIds) ? (req.body.cityIds as unknown[]) : [];
    const cityIds = rawIds
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter((item) => item.length > 0 && item.length <= 64 && /^[a-z0-9-]+$/.test(item))
      .slice(0, 10);

    if (cityIds.length === 0) {
      res.status(400).json({ error: 'Envie ao menos um cityId válido (máximo 10 por lote).' });
      return;
    }

    try {
      const results = await diagnoseCityBatch(cityIds);
      res.json({ resultados: results });
    } catch (error) {
      const err = error as Error;
      res.status(502).json({
        error: err.message || 'Falha ao executar diagnóstico em lote.',
      });
    }
  });

  app.post('/api/automacao/intervencao', (req, res) => {
    const cityId = typeof req.body?.cityId === 'string' ? req.body.cityId.trim() : '';
    const nota = typeof req.body?.nota === 'string' ? req.body.nota : undefined;
    if (!cityId || cityId.length > 64 || !/^[a-z0-9-]+$/.test(cityId)) {
      res.status(400).json({ error: 'Informe um identificador de município válido.' });
      return;
    }

    try {
      const record = registerHumanInterventionNote(cityId, nota);
      res.json({ record });
    } catch (error) {
      const err = error as Error & { statusCode?: number };
      const status =
        err.statusCode && err.statusCode >= 400 && err.statusCode < 500 ? err.statusCode : 500;
      res.status(status).json({
        error: err.message || 'Não foi possível registrar a verificação manual.',
      });
    }
  });

  app.get('/api/automacao/provedores', (_req, res) => {
    res.json(getProvedoresOverview());
  });

  app.post('/api/automacao/consultar-api', async (req, res) => {
    const cityId = typeof req.body?.cityId === 'string' ? req.body.cityId.trim() : '';
    const identificador =
      typeof req.body?.identificador === 'string' ? req.body.identificador.trim() : '';
    const rawAno = req.body?.ano;
    const rawParcela = req.body?.parcela;
    const numeroNotificacao =
      typeof req.body?.numeroNotificacao === 'string'
        ? req.body.numeroNotificacao.trim().slice(0, 40)
        : undefined;

    if (!cityId || cityId.length > 64 || !/^[a-z0-9-]+$/.test(cityId)) {
      res.status(400).json({ error: 'Informe um identificador de município válido.' });
      return;
    }
    if (
      !identificador ||
      identificador.length > 40 ||
      !/^[0-9A-Za-z.\-/\s]+$/.test(identificador)
    ) {
      res.status(400).json({
        error: 'Informe uma Inscrição Imobiliária, SQL ou CPF/CNPJ válido.',
      });
      return;
    }

    const ano =
      typeof rawAno === 'number' && Number.isInteger(rawAno) && rawAno >= 2000 && rawAno <= 2100
        ? rawAno
        : undefined;
    const parcela =
      typeof rawParcela === 'number' &&
      Number.isInteger(rawParcela) &&
      rawParcela >= 0 &&
      rawParcela <= 99
        ? rawParcela
        : undefined;

    try {
      const result = await consultarViaApiOficial({
        cityId,
        identificador,
        ano,
        parcela,
        numeroNotificacao: numeroNotificacao && /^[0-9A-Za-z.\-/]+$/.test(numeroNotificacao)
          ? numeroNotificacao
          : undefined,
      });
      res.json(result);
    } catch (error) {
      if (error instanceof ProviderConfigError) {
        res.status(503).json({
          code: 'CONFIGURACAO_PENDENTE',
          providerId: error.providerId,
          missingEnvVars: error.missingEnvVars,
          docsUrl: error.docsUrl,
          error: error.message,
        });
        return;
      }
      if (error instanceof ProviderUpstreamError) {
        res.status(error.statusCode >= 400 && error.statusCode < 600 ? error.statusCode : 502).json({
          providerId: error.providerId,
          error: error.message,
        });
        return;
      }
      const err = error as Error;
      res.status(502).json({
        error: err.message || 'Falha ao consultar a API oficial do provedor.',
      });
    }
  });

  app.get('/api/automacao/coletor/fila', (req, res) => {
    const rawMode = typeof req.query.mode === 'string' ? req.query.mode : 'fila-br';
    const mode: CollectorQueueMode =
      rawMode === 'prioritarias' || rawMode === 'captcha-cnpj' ? rawMode : 'fila-br';
    const cityId = typeof req.query.cityId === 'string' ? req.query.cityId.trim() : undefined;
    res.json(buildBrazilCollectorQueue(mode, cityId || undefined));
  });

  app.post('/api/automacao/coletor/resultado', (req, res) => {
    const auth = verifyCollectorAuthHeader(
      typeof req.headers.authorization === 'string' ? req.headers.authorization : undefined,
    );
    if (!auth.ok) {
      res.status(auth.status).json({ error: auth.error });
      return;
    }
    const rawItems = req.body?.resultados;
    if (!Array.isArray(rawItems)) {
      res.status(400).json({
        error: 'Envie um array válido em `resultados`.',
      });
      return;
    }
    const summary = ingestBrazilCollectorResults(rawItems);
    res.json(summary);
  });

  app.post('/api/automacao/verificar-failover', async (_req, res) => {
    try {
      const summary = await verifyNonCaptchaFailoverBatch();
      res.json(summary);
    } catch (error) {
      const err = error as Error;
      res.status(502).json({
        error: err.message || 'Falha ao verificar rotas alternativas (failover).',
      });
    }
  });

  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
