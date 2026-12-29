import crypto from 'node:crypto';
import {
  detectChallengeAndDom,
  type ChallengeDetectionResult,
} from './challengeDetector.ts';
import {
  getAllPendingCitySpecs,
  getCityAutomationSpec,
  type AutomacaoClassificacao,
  type CityAutomationSpec,
} from './cityRegistry.ts';
import { automacaoLogger } from './logger.ts';
import {
  ExecutionHistoryStore,
  PortalRateLimiter,
  TimeoutError,
  runIsolatedBatch,
  withBoundedRetry,
  withTimeout,
  type ExecutionRecord,
} from './resilience.ts';

const portalRateLimiter = new PortalRateLimiter(1200);
const executionHistory = new ExecutionHistoryStore();

const MAX_BODY_BYTES = 256 * 1024;
const PROBE_TIMEOUT_MS = 6500;
const MAX_RETRY_ATTEMPTS = 2;

export interface CityDiagnosticResult {
  spec: CityAutomationSpec;
  record: ExecutionRecord;
  detection: ChallengeDetectionResult | null;
}

export interface AutomacaoCatalogResponse {
  geradoEm: string;
  resumo: {
    totalCatalogadas: number;
    bloqueadasComPortal: number;
    semCadastroPlanilha: number;
    semiautomaticas: number;
    pendentes: number;
    automaticasNovasValidadas: number;
  };
  cidades: Array<{
    spec: CityAutomationSpec;
    ultimaExecucao: ExecutionRecord | null;
  }>;
}

function isAllowedPublicHttpUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    // Bloqueia endereços internos / loopback por segurança (SSRF guard)
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '::1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      host.startsWith('169.254.') ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host)
    ) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) return '';
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { value, done } = await reader.read();
      if (done || !value) break;
      const remaining = maxBytes - total;
      if (value.byteLength > remaining) {
        chunks.push(value.subarray(0, remaining));
        total += remaining;
        break;
      }
      chunks.push(value);
      total += value.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const contentType = response.headers.get('content-type') || '';
  const charset = /charset=iso-8859-1|latin1/i.test(contentType) ? 'latin1' : 'utf-8';
  return new TextDecoder(charset).decode(merged);
}

function classifyNetworkError(err: unknown): { summary: string; retryable: boolean } {
  if (err instanceof TimeoutError) {
    return { summary: err.message, retryable: true };
  }
  const e = err as Error & { cause?: { code?: string; message?: string } };
  const code = e?.cause?.code || '';
  if (code === 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' || code === 'CERT_HAS_EXPIRED' || /DEPTH_ZERO_SELF_SIGNED/i.test(code)) {
    return {
      summary: `Erro de certificado TLS no portal (${code}). Recomenda-se acesso assistido via navegador ou confirmação com a prefeitura.`,
      retryable: false,
    };
  }
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') {
    return { summary: `Falha de DNS ao localizar o portal (${code}).`, retryable: false };
  }
  if (code === 'ECONNREFUSED') {
    return { summary: `Conexão recusada pelo servidor municipal (${code}).`, retryable: false };
  }
  if (code === 'ECONNRESET' || code === 'ETIMEDOUT' || e?.name === 'AbortError') {
    return { summary: `Conexão interrompida ou expirada (${code || e?.name}).`, retryable: true };
  }
  return {
    summary: `Falha de rede ao consultar portal: ${e?.message || 'erro desconhecido'}.`,
    retryable: true,
  };
}

function mapDetectionToOutcome(detection: ChallengeDetectionResult): ExecutionRecord['outcome'] {
  if (detection.isMaintenance) return 'INDISPONIVEL_MANUTENCAO';
  if (detection.isWafBlock) return 'BLOQUEADO_WAF';
  if (detection.requiresAuthentication) return 'REQUER_AUTENTICACAO';
  if (detection.requiresHumanIntervention) return 'REQUER_INTERVENCAO_HUMANA';
  if (detection.domStatus === 'DOM_ALTERADO') return 'DOM_ALTERADO';
  return 'ACESSIVEL_SEM_CAPTCHA';
}

export function recordExecutionResult(record: ExecutionRecord): void {
  executionHistory.add(record);
}

/**
 * Executa diagnóstico passivo e resiliente (com failover automático entre rotas oficiais)
 * em um portal municipal cadastrado no registro. Nunca tenta contornar CAPTCHAs ou WAF.
 */
export async function diagnoseCityPortal(cityId: string): Promise<CityDiagnosticResult> {
  const spec = getCityAutomationSpec(cityId);
  if (!spec) {
    const err = new Error('Município não encontrado na lista de diagnóstico ou já possui conector automático ativo.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }

  const startedAt = new Date().toISOString();
  const t0 = Date.now();
  const execId = crypto.randomUUID();

  const candidateUrls = Array.from(
    new Set([spec.portalUrl, ...(spec.fallbackUrls ?? [])].filter((u): u is string => Boolean(u))),
  );

  if (candidateUrls.length === 0) {
    const record: ExecutionRecord = {
      id: execId,
      cityId: spec.cityId,
      cityNomeUf: `${spec.nome}/${spec.uf}`,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      attempts: 0,
      httpStatus: null,
      challengeType: 'NONE',
      domStatus: 'NAO_APLICAVEL',
      outcome: 'TIMEOUT_OU_REDE',
      requiresHumanIntervention: false,
      summary: 'URL oficial do portal ainda não mapeada para este município.',
      portalUrl: null,
    };
    executionHistory.add(record);
    return { spec, record, detection: null };
  }

  const validUrls = candidateUrls
    .map((raw) => isAllowedPublicHttpUrl(raw))
    .filter((u): u is URL => u !== null);

  if (validUrls.length === 0) {
    const record: ExecutionRecord = {
      id: execId,
      cityId: spec.cityId,
      cityNomeUf: `${spec.nome}/${spec.uf}`,
      startedAt,
      finishedAt: new Date().toISOString(),
      durationMs: Date.now() - t0,
      attempts: 0,
      httpStatus: null,
      challengeType: 'NONE',
      domStatus: 'NAO_APLICAVEL',
      outcome: 'TIMEOUT_OU_REDE',
      requiresHumanIntervention: false,
      summary: 'URL registrada não é um endereço HTTP/HTTPS público permitido.',
      portalUrl: spec.portalUrl,
    };
    executionHistory.add(record);
    return { spec, record, detection: null };
  }

  let totalAttempts = 0;
  let lastError: unknown = null;

  for (let idx = 0; idx < validUrls.length; idx++) {
    const parsedUrl = validUrls[idx];
    const isFallback = idx > 0;
    automacaoLogger.info(
      'diagnostic-runner',
      `Verificando ${isFallback ? 'rota alternativa' : 'rota principal'} de ${spec.nome}/${spec.uf}`,
      {
        cityId: spec.cityId,
        correlationId: execId,
        meta: { host: parsedUrl.host, tentativaRota: idx + 1, totalRotas: validUrls.length },
      },
    );

    try {
      const { result, attempts } = await withBoundedRetry(
        async () =>
          portalRateLimiter.schedule(parsedUrl.host, async () => {
            const response = await withTimeout(
              (signal) =>
                fetch(parsedUrl.toString(), {
                  method: 'GET',
                  redirect: 'follow',
                  signal,
                  headers: {
                    Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,*/*;q=0.8',
                  },
                }),
              PROBE_TIMEOUT_MS,
              `GET ${parsedUrl.host}`,
            );
            const body = await readLimitedText(response, MAX_BODY_BYTES);
            const headers: Record<string, string> = {};
            response.headers.forEach((value, key) => {
              headers[key.toLowerCase()] = value;
            });
            // Retry somente em falhas transitórias 5xx
            if (response.status >= 502 && response.status <= 504) {
              throw new Error(`HTTP transitório ${response.status}`);
            }
            return {
              status: response.status,
              headers,
              body,
              finalUrl: response.url || parsedUrl.toString(),
            };
          }),
        {
          maxAttempts: idx === 0 ? MAX_RETRY_ATTEMPTS : 1,
          baseDelayMs: 500,
          shouldRetry: (error) => {
            if (error instanceof Error && /^HTTP transitório 50[234]$/.test(error.message)) {
              return true;
            }
            return classifyNetworkError(error).retryable;
          },
          onRetry: (error, attempt, delayMs) => {
            automacaoLogger.warn(
              'diagnostic-runner',
              `Retentativa ${attempt} agendada para ${spec.cityId} em ${delayMs}ms`,
              {
                cityId: spec.cityId,
                correlationId: execId,
                meta: { reason: error instanceof Error ? error.message : String(error) },
              },
            );
          },
        },
      );
      totalAttempts += attempts;

      // Se a rota principal retornou 404/403 e há rota alternativa oficial, testa failover antes de concluir
      if ((result.status === 404 || result.status === 403) && idx < validUrls.length - 1) {
        automacaoLogger.warn(
          'diagnostic-runner',
          `Rota ${parsedUrl.host} respondeu HTTP ${result.status}; testando rota alternativa oficial.`,
          { cityId: spec.cityId, correlationId: execId },
        );
        continue;
      }

      const detection = detectChallengeAndDom({
        httpStatus: result.status,
        headers: result.headers,
        body: result.body,
        finalUrl: result.finalUrl,
        expectedSelectors: spec.seletoresEsperados,
        fallbackCaptchaType: spec.captchaTipo,
      });

      const failoverNote = isFallback ? ` (via rota alternativa ${parsedUrl.host})` : '';
      const record: ExecutionRecord = {
        id: execId,
        cityId: spec.cityId,
        cityNomeUf: `${spec.nome}/${spec.uf}`,
        startedAt,
        finishedAt: new Date().toISOString(),
        durationMs: Date.now() - t0,
        attempts: totalAttempts,
        httpStatus: result.status,
        challengeType: detection.challengeType,
        domStatus: detection.domStatus,
        outcome: mapDetectionToOutcome(detection),
        requiresHumanIntervention: detection.requiresHumanIntervention,
        summary: `${detection.message}${failoverNote}`,
        portalUrl: parsedUrl.toString(),
      };
      executionHistory.add(record);
      return { spec, record, detection };
    } catch (err) {
      totalAttempts += 1;
      lastError = err;
    }
  }

  const info = classifyNetworkError(lastError);
  const record: ExecutionRecord = {
    id: execId,
    cityId: spec.cityId,
    cityNomeUf: `${spec.nome}/${spec.uf}`,
    startedAt,
    finishedAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    attempts: totalAttempts,
    httpStatus: null,
    challengeType: spec.captchaTipo,
    domStatus: 'NAO_APLICAVEL',
    outcome: 'TIMEOUT_OU_REDE',
    requiresHumanIntervention: false,
    summary:
      validUrls.length > 1
        ? `${info.summary} (testadas ${validUrls.length} rotas oficiais sem resposta).`
        : info.summary,
    portalUrl: spec.portalUrl,
  };
  executionHistory.add(record);
  return { spec, record, detection: null };
}

export async function diagnoseCityBatch(cityIds: string[]): Promise<
  Array<{
    cityId: string;
    ok: boolean;
    result?: CityDiagnosticResult;
    error?: string;
  }>
> {
  const uniqueIds = Array.from(new Set(cityIds.map((id) => id.trim()).filter(Boolean))).slice(
    0,
    10,
  );
  const batchResults = await runIsolatedBatch(
    uniqueIds,
    2,
    (id) => diagnoseCityPortal(id),
    (id) => id,
  );
  return batchResults.map((item) => ({
    cityId: item.key,
    ok: item.ok,
    ...(item.value ? { result: item.value } : {}),
    ...(item.error ? { error: item.error } : {}),
  }));
}

/**
 * Registra confirmação de verificação/intervenção humana legítima (sem gerar dados fictícios).
 */
export function registerHumanInterventionNote(
  cityId: string,
  nota?: string,
): ExecutionRecord {
  const spec = getCityAutomationSpec(cityId);
  if (!spec) {
    const err = new Error('Município não encontrado na lista de diagnóstico.');
    (err as Error & { statusCode?: number }).statusCode = 404;
    throw err;
  }
  const now = new Date().toISOString();
  const safeNote = (nota || '').trim().slice(0, 280);
  const record: ExecutionRecord = {
    id: crypto.randomUUID(),
    cityId: spec.cityId,
    cityNomeUf: `${spec.nome}/${spec.uf}`,
    startedAt: now,
    finishedAt: now,
    durationMs: 0,
    attempts: 1,
    httpStatus: null,
    challengeType: spec.captchaTipo,
    domStatus: 'NAO_APLICAVEL',
    outcome: 'CHECK_MANUAL_REGISTRADO',
    requiresHumanIntervention: false,
    summary: safeNote
      ? `Verificação manual registrada: ${safeNote}`
      : 'Intervenção humana concluída / registrada pelo operador.',
    portalUrl: spec.portalUrl,
  };
  executionHistory.add(record);
  return record;
}

export function getAutomacaoCatalog(): AutomacaoCatalogResponse {
  const specs = getAllPendingCitySpecs();
  const latestMap = executionHistory.getLatestMap();

  const bloqueadasComPortal = specs.filter((s) => s.plataforma !== 'Não mapeado').length;
  const semCadastroPlanilha = specs.filter((s) => !s.hasInscricao).length;
  const semiautomaticas = specs.filter((s) => s.classificacao === 'SEMIAUTOMATICA').length;
  const pendentes = specs.filter((s) => s.classificacao === 'PENDENTE').length;
  const automaticasNovasValidadas = specs.filter(
    (s) => s.classificacao === 'AUTOMATICA',
  ).length;

  return {
    geradoEm: new Date().toISOString(),
    resumo: {
      totalCatalogadas: specs.length,
      bloqueadasComPortal,
      semCadastroPlanilha,
      semiautomaticas,
      pendentes,
      automaticasNovasValidadas,
    },
    cidades: specs.map((spec) => ({
      spec,
      ultimaExecucao: latestMap[spec.cityId] ?? null,
    })),
  };
}

export function getAutomacaoHistory(limit = 50, cityId?: string) {
  return {
    historico: executionHistory.getRecent(limit, cityId),
    logs: automacaoLogger.getRecent(limit, cityId),
  };
}

export type { AutomacaoClassificacao, CityAutomationSpec, ExecutionRecord };
