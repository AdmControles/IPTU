import crypto from 'node:crypto';
import { CITIES } from '../../src/data/cities.ts';
import { getAllPendingCitySpecs, getCityAutomationSpec } from './cityRegistry.ts';
import { diagnoseCityBatch, recordExecutionResult } from './diagnosticRunner.ts';
import { automacaoLogger } from './logger.ts';
import type { ExecutionRecord } from './resilience.ts';

export type CollectorQueueMode = 'fila-br' | 'prioritarias' | 'captcha-cnpj';

export interface BrazilCollectorTask {
  cityId: string;
  nomeUf: string;
  plataforma: string;
  executionMode: 'REDE_BRASIL_NECESSARIA' | 'MANUTENCAO_MONITORADA' | 'NUVEM_OK';
  primaryUrl: string;
  fallbackUrls: string[];
  identificadoresExemplo: string[];
  titulares: Array<{ documento: string; titular: string }>;
  imoveisCount: number;
  motivo: string;
}

export interface BrazilCollectorQueueResponse {
  geradoEm: string;
  mode: CollectorQueueMode;
  totalCidades: number;
  instrucoes: string;
  tarefas: BrazilCollectorTask[];
}

export interface CollectorSubmissionItem {
  cityId: string;
  portalUrl: string;
  httpStatus: number | null;
  durationMs: number;
  challengeType?: string;
  outcome:
    | 'ACESSIVEL_SEM_CAPTCHA'
    | 'REQUER_INTERVENCAO_HUMANA'
    | 'REQUER_AUTENTICACAO'
    | 'BLOQUEADO_WAF'
    | 'INDISPONIVEL_MANUTENCAO'
    | 'TIMEOUT_OU_REDE';
  summary: string;
}

const ALLOWED_OUTCOMES = new Set<CollectorSubmissionItem['outcome']>([
  'ACESSIVEL_SEM_CAPTCHA',
  'REQUER_INTERVENCAO_HUMANA',
  'REQUER_AUTENTICACAO',
  'BLOQUEADO_WAF',
  'INDISPONIVEL_MANUTENCAO',
  'TIMEOUT_OU_REDE',
]);

const PRIORITY_CITY_IDS = new Set([
  'varzea-grande-mt',
  'ribeirao-das-neves-mg',
  'itabuna-ba',
  'carambei-pr',
]);

/**
 * Gera a fila estruturada de municípios para o agente/robô em rede brasileira
 * ou para o modo semiautomático agrupado por CNPJ.
 */
export function buildBrazilCollectorQueue(
  mode: CollectorQueueMode = 'fila-br',
  cityIdFilter?: string,
): BrazilCollectorQueueResponse {
  const safeMode: CollectorQueueMode =
    mode === 'prioritarias' || mode === 'captcha-cnpj' ? mode : 'fila-br';

  const allPending = getAllPendingCitySpecs().filter((s) => Boolean(s.portalUrl));
  const selected = cityIdFilter
    ? allPending.filter((s) => s.cityId === cityIdFilter)
    : allPending.filter((s) => {
        if (safeMode === 'prioritarias') {
          return PRIORITY_CITY_IDS.has(s.cityId);
        }
        if (safeMode === 'captcha-cnpj') {
          return (
            s.captchaTipo === 'RECAPTCHA_V2' ||
            s.captchaTipo === 'RECAPTCHA_V3' ||
            s.captchaTipo === 'CAPTCHA_IMAGEM_MUNICIPAL' ||
            s.captchaTipo === 'CLOUDFLARE_TURNSTILE'
          );
        }
        return (
          s.executionMode === 'REDE_BRASIL_NECESSARIA' ||
          s.executionMode === 'MANUTENCAO_MONITORADA'
        );
      });

  const tarefas: BrazilCollectorTask[] = selected
    .map((spec) => {
      const city = CITIES.find((c) => c.id === spec.cityId);
      const idents = new Set<string>();
      if (city?.inscricaoPadrao) idents.add(city.inscricaoPadrao);
      for (const im of city?.imoveis ?? []) {
        if (im.cadastroPrefeitura) idents.add(im.cadastroPrefeitura);
        if (idents.size >= 5) break;
      }

      const titulares = (city?.titulares ?? [])
        .filter((t) => Boolean(t.documento))
        .slice(0, 10)
        .map((t) => ({ documento: t.documento, titular: t.titular }));

      return {
        cityId: spec.cityId,
        nomeUf: `${spec.nome}/${spec.uf}`,
        plataforma: spec.plataforma,
        executionMode: (spec.executionMode ?? 'NUVEM_OK') as BrazilCollectorTask['executionMode'],
        primaryUrl: spec.portalUrl!,
        fallbackUrls: spec.fallbackUrls ?? [],
        identificadoresExemplo: Array.from(idents),
        titulares,
        imoveisCount: city?.imoveis?.length ?? 0,
        motivo: spec.possibilidadeAutomacao,
      };
    })
    .sort((a, b) => {
      if (safeMode === 'captcha-cnpj') return b.imoveisCount - a.imoveisCount;
      return a.nomeUf.localeCompare(b.nomeUf, 'pt-BR');
    });

  return {
    geradoEm: new Date().toISOString(),
    mode: safeMode,
    totalCidades: tarefas.length,
    instrucoes:
      'Execute `APP_URL=<url-do-app> COLETOR_API_KEY=<chave-dos-secrets> npx tsx scripts/coletor-local-br.ts` em um computador na rede brasileira (sem bypass de CAPTCHA/WAF).',
    tarefas,
  };
}

export function verifyCollectorAuthHeader(authHeader: string | undefined): {
  ok: boolean;
  status: number;
  error?: string;
} {
  const expectedKey = (process.env.COLETOR_API_KEY ?? '').trim();
  if (!expectedKey) {
    return {
      ok: false,
      status: 503,
      error:
        'Defina COLETOR_API_KEY nos Secrets do servidor para autorizar o envio de resultados do coletor em rede brasileira.',
    };
  }
  const supplied = (authHeader ?? '').replace(/^Bearer\s+/i, '').trim();
  if (!supplied) {
    return {
      ok: false,
      status: 401,
      error: 'Envie o cabeçalho Authorization: Bearer <COLETOR_API_KEY>.',
    };
  }

  const a = Buffer.from(expectedKey, 'utf8');
  const b = Buffer.from(supplied, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return {
      ok: false,
      status: 401,
      error: 'Chave do coletor inválida.',
    };
  }
  return { ok: true, status: 200 };
}

export function ingestBrazilCollectorResults(rawItems: unknown[]): {
  aceitos: number;
  rejeitados: number;
  registros: ExecutionRecord[];
} {
  const registros: ExecutionRecord[] = [];
  let rejeitados = 0;

  for (const raw of rawItems.slice(0, 50)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      rejeitados++;
      continue;
    }
    const obj = raw as Record<string, unknown>;
    const cityId = typeof obj.cityId === 'string' ? obj.cityId.trim() : '';
    const spec = cityId ? getCityAutomationSpec(cityId) : null;
    if (!spec) {
      rejeitados++;
      continue;
    }

    const portalUrlRaw = typeof obj.portalUrl === 'string' ? obj.portalUrl.trim() : '';
    const allowedUrls = new Set([spec.portalUrl, ...(spec.fallbackUrls ?? [])].filter(Boolean));
    const safeUrl = allowedUrls.has(portalUrlRaw) ? portalUrlRaw : spec.portalUrl;

    const rawStatus = obj.httpStatus;
    const httpStatus =
      typeof rawStatus === 'number' &&
      Number.isInteger(rawStatus) &&
      rawStatus >= 100 &&
      rawStatus <= 599
        ? rawStatus
        : null;

    const outcome =
      typeof obj.outcome === 'string' &&
      ALLOWED_OUTCOMES.has(obj.outcome as CollectorSubmissionItem['outcome'])
        ? (obj.outcome as CollectorSubmissionItem['outcome'])
        : 'TIMEOUT_OU_REDE';

    const durationMs =
      typeof obj.durationMs === 'number' && Number.isFinite(obj.durationMs)
        ? Math.max(0, Math.min(Math.round(obj.durationMs), 60_000))
        : 0;

    const challengeType =
      typeof obj.challengeType === 'string' && /^[A-Z0-9_]{1,40}$/.test(obj.challengeType)
        ? obj.challengeType
        : spec.captchaTipo;

    const summaryRaw = typeof obj.summary === 'string' ? obj.summary.trim() : '';
    const summary = `[Coletor BR] ${summaryRaw.slice(0, 260) || 'Verificação recebida da rede brasileira.'}`;

    const now = new Date().toISOString();
    const record: ExecutionRecord = {
      id: crypto.randomUUID(),
      cityId: spec.cityId,
      cityNomeUf: `${spec.nome}/${spec.uf}`,
      startedAt: now,
      finishedAt: now,
      durationMs,
      attempts: 1,
      httpStatus,
      challengeType,
      domStatus: outcome === 'ACESSIVEL_SEM_CAPTCHA' ? 'OK' : 'NAO_APLICAVEL',
      outcome,
      requiresHumanIntervention: outcome === 'REQUER_INTERVENCAO_HUMANA',
      summary,
      portalUrl: safeUrl,
    };

    recordExecutionResult(record);
    registros.push(record);
  }

  automacaoLogger.info(
    'brazil-collector',
    `Ingestão concluída: ${registros.length} aceito(s), ${rejeitados} rejeitado(s).`,
  );

  return { aceitos: registros.length, rejeitados, registros };
}

/**
 * Executa verificação com failover multi-rota para todas as cidades monitoradas/regionais.
 */
export async function verifyNonCaptchaFailoverBatch() {
  const queue = buildBrazilCollectorQueue();
  const ids = queue.tarefas.map((t) => t.cityId).slice(0, 10);
  const results = await diagnoseCityBatch(ids);
  return {
    verificados: results.length,
    resultados: results,
  };
}
