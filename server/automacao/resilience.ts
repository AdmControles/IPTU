import { automacaoLogger } from './logger.ts';

export class TimeoutError extends Error {
  public readonly timeoutMs: number;

  constructor(message: string, timeoutMs: number) {
    super(message);
    this.name = 'TimeoutError';
    this.timeoutMs = timeoutMs;
  }
}

export interface RetryOptions {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs?: number;
  shouldRetry?: (error: unknown, attempt: number) => boolean;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withTimeout<T>(
  operation: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number,
  label = 'operação',
): Promise<T> {
  const controller = new AbortController();
  let timer: NodeJS.Timeout | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(new TimeoutError(`Tempo limite de ${timeoutMs}ms excedido em ${label}.`, timeoutMs));
    }, timeoutMs);
  });

  try {
    return await Promise.race([operation(controller.signal), timeoutPromise]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function withBoundedRetry<T>(
  operation: (attempt: number) => Promise<T>,
  options: RetryOptions,
): Promise<{ result: T; attempts: number }> {
  const maxAttempts = Math.max(1, Math.min(options.maxAttempts, 5));
  const maxDelayMs = options.maxDelayMs ?? 4000;
  let lastError: unknown;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const result = await operation(attempt);
      return { result, attempts: attempt };
    } catch (error) {
      lastError = error;
      const canRetry =
        attempt < maxAttempts && (options.shouldRetry ? options.shouldRetry(error, attempt) : true);
      if (!canRetry) {
        throw error;
      }
      const exp = Math.min(maxDelayMs, options.baseDelayMs * Math.pow(2, attempt - 1));
      const jitter = Math.floor(Math.random() * Math.min(300, Math.max(50, exp * 0.25)));
      const delayMs = exp + jitter;
      options.onRetry?.(error, attempt, delayMs);
      await sleep(delayMs);
    }
  }

  throw lastError instanceof Error ? lastError : new Error('Falha após retentativas.');
}

/**
 * Controlador de taxa por host municipal para evitar sobrecarga nos portais governamentais.
 */
export class PortalRateLimiter {
  private readonly minIntervalMs: number;
  private readonly lastHitByHost = new Map<string, number>();
  private readonly queueByHost = new Map<string, Promise<void>>();

  constructor(minIntervalMs = 1200) {
    this.minIntervalMs = Math.max(250, minIntervalMs);
  }

  public async schedule<T>(host: string, task: () => Promise<T>): Promise<T> {
    const key = host.toLowerCase();
    const prev = this.queueByHost.get(key) ?? Promise.resolve();

    let releaseNext!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseNext = resolve;
    });
    const chained = prev.then(() => gate);
    this.queueByHost.set(key, chained);

    await prev;
    try {
      const lastHit = this.lastHitByHost.get(key) ?? 0;
      const waitMs = this.minIntervalMs - (Date.now() - lastHit);
      if (waitMs > 0) {
        await sleep(waitMs);
      }
      this.lastHitByHost.set(key, Date.now());
      return await task();
    } finally {
      releaseNext();
      if (this.queueByHost.get(key) === chained) {
        this.queueByHost.delete(key);
      }
    }
  }
}

export interface ExecutionRecord {
  id: string;
  cityId: string;
  cityNomeUf: string;
  startedAt: string;
  finishedAt: string;
  durationMs: number;
  attempts: number;
  httpStatus: number | null;
  challengeType: string;
  domStatus: 'OK' | 'DOM_ALTERADO' | 'NAO_APLICAVEL';
  outcome:
    | 'ACESSIVEL_SEM_CAPTCHA'
    | 'REQUER_INTERVENCAO_HUMANA'
    | 'REQUER_AUTENTICACAO'
    | 'BLOQUEADO_WAF'
    | 'INDISPONIVEL_MANUTENCAO'
    | 'TIMEOUT_OU_REDE'
    | 'DOM_ALTERADO'
    | 'CHECK_MANUAL_REGISTRADO';
  requiresHumanIntervention: boolean;
  summary: string;
  portalUrl: string | null;
}

const MAX_HISTORY_RECORDS = 300;

export class ExecutionHistoryStore {
  private readonly records: ExecutionRecord[] = [];
  private readonly latestByCity = new Map<string, ExecutionRecord>();

  public add(record: ExecutionRecord): void {
    this.records.push(record);
    this.latestByCity.set(record.cityId, record);
    if (this.records.length > MAX_HISTORY_RECORDS) {
      this.records.splice(0, this.records.length - MAX_HISTORY_RECORDS);
    }
    automacaoLogger.info('execution-history', `Registro salvo: ${record.cityId} -> ${record.outcome}`, {
      cityId: record.cityId,
      meta: {
        httpStatus: record.httpStatus,
        challengeType: record.challengeType,
        durationMs: record.durationMs,
        attempts: record.attempts,
      },
    });
  }

  public getLatestForCity(cityId: string): ExecutionRecord | undefined {
    return this.latestByCity.get(cityId);
  }

  public getLatestMap(): Record<string, ExecutionRecord> {
    const map: Record<string, ExecutionRecord> = {};
    for (const [cityId, rec] of this.latestByCity.entries()) {
      map[cityId] = rec;
    }
    return map;
  }

  public getRecent(limit = 50, cityId?: string): ExecutionRecord[] {
    const list = cityId ? this.records.filter((r) => r.cityId === cityId) : this.records;
    return list.slice(-Math.max(1, Math.min(limit, MAX_HISTORY_RECORDS))).reverse();
  }
}

export async function runIsolatedBatch<TItem, TResult>(
  items: TItem[],
  concurrency: number,
  worker: (item: TItem) => Promise<TResult>,
  getKey: (item: TItem) => string,
): Promise<Array<{ key: string; ok: boolean; value?: TResult; error?: string }>> {
  const results: Array<{ key: string; ok: boolean; value?: TResult; error?: string }> = [];
  const safeConcurrency = Math.max(1, Math.min(concurrency, 4));
  let index = 0;

  async function next(): Promise<void> {
    while (index < items.length) {
      const currentIndex = index++;
      const item = items[currentIndex];
      const key = getKey(item);
      try {
        const value = await worker(item);
        results[currentIndex] = { key, ok: true, value };
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Erro desconhecido';
        automacaoLogger.warn('batch-runner', `Falha isolada em ${key}: ${message}`, {
          cityId: key,
        });
        results[currentIndex] = { key, ok: false, error: message };
      }
    }
  }

  const runners = Array.from({ length: Math.min(safeConcurrency, items.length) }, () => next());
  await Promise.all(runners);
  return results;
}
