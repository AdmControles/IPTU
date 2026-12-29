import { PortalRateLimiter, withBoundedRetry, withTimeout } from '../resilience.ts';
import { automacaoLogger } from '../logger.ts';
import { ProviderUpstreamError, type ProviderId } from './config.ts';

export const providerRateLimiter = new PortalRateLimiter(600);

export interface JsonRequestOptions {
  providerId: ProviderId;
  cityId: string;
  url: URL;
  method?: 'GET' | 'POST';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  maxAttempts?: number;
}

export async function performJsonRequest<T>(opts: JsonRequestOptions): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? 15000;
  const maxAttempts = opts.maxAttempts ?? 2;
  const method = opts.method ?? 'GET';

  const { result } = await withBoundedRetry(
    async () =>
      providerRateLimiter.schedule(opts.url.hostname, async () =>
        withTimeout(
          async (signal) => {
            const headers: Record<string, string> = {
              Accept: 'application/json',
              ...(opts.headers ?? {}),
            };
            let bodyPayload: string | undefined;
            if (opts.body !== undefined && method !== 'GET') {
              headers['Content-Type'] = headers['Content-Type'] ?? 'application/json';
              bodyPayload =
                typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
            }

            const response = await fetch(opts.url.toString(), {
              method,
              headers,
              body: bodyPayload,
              signal,
              redirect: 'error',
            });

            const text = await response.text();
            if (!response.ok) {
              const snippet = text.replace(/\s+/g, ' ').slice(0, 240);
              const errStatus =
                response.status === 401 || response.status === 403
                  ? response.status
                  : response.status >= 500
                    ? 502
                    : response.status;
              throw new ProviderUpstreamError(
                opts.providerId,
                `API ${opts.providerId} respondeu HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`,
                errStatus,
              );
            }

            if (!text.trim()) {
              return {} as T;
            }
            try {
              return JSON.parse(text) as T;
            } catch {
              throw new ProviderUpstreamError(
                opts.providerId,
                `API ${opts.providerId} retornou conteúdo não-JSON inesperado.`,
                502,
              );
            }
          },
          timeoutMs,
          `${opts.providerId}:${opts.url.pathname}`,
        ),
      ),
    {
      maxAttempts,
      baseDelayMs: 600,
      shouldRetry: (error) => {
        if (error instanceof ProviderUpstreamError) {
          return error.statusCode >= 500 || error.statusCode === 429;
        }
        return true;
      },
      onRetry: (error, attempt, delayMs) => {
        automacaoLogger.warn(
          `provider:${opts.providerId}`,
          `Tentativa ${attempt} falhou; aguardando ${delayMs}ms para nova tentativa.`,
          {
            cityId: opts.cityId,
            meta: { reason: error instanceof Error ? error.message : 'erro desconhecido' },
          },
        );
      },
    },
  );

  return result;
}

export function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

export function asArray(value: unknown): unknown[] {
  if (Array.isArray(value)) return value;
  const rec = asRecord(value);
  if (!rec) return [];
  for (const key of ['content', 'data', 'items', 'lancamentos', 'debitos', 'guias', 'resultado']) {
    if (Array.isArray(rec[key])) return rec[key] as unknown[];
  }
  return [];
}

export function parseMoney(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return Math.round(value * 100) / 100;
  }
  if (typeof value !== 'string') return 0;
  const cleaned = value.replace(/[R$\s]/g, '').trim();
  if (!cleaned) return 0;
  const normalized =
    cleaned.includes(',') && cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? Math.round(parsed * 100) / 100 : 0;
}

export function pickString(obj: Record<string, unknown>, keys: string[]): string | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'string' && val.trim()) return val.trim();
    if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  }
  return null;
}

export function pickNumber(obj: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const val = obj[key];
    if (typeof val === 'number' && Number.isFinite(val)) return val;
    if (typeof val === 'string' && val.trim()) {
      const parsed = parseMoney(val);
      if (parsed !== 0 || /^0([.,]0+)?$/.test(val.trim())) return parsed;
    }
  }
  return null;
}

export function roundMoney(n: number): number {
  return Math.round(n * 100) / 100;
}

export function formatIsoToBR(raw: string | null): string {
  if (!raw) return '—';
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (isoMatch) {
    return `${isoMatch[3]}/${isoMatch[2]}/${isoMatch[1]}`;
  }
  const brMatch = /^(\d{2})\/(\d{2})\/(\d{4})/.exec(raw);
  if (brMatch) {
    return `${brMatch[1]}/${brMatch[2]}/${brMatch[3]}`;
  }
  return raw;
}

export function onlyDigits(input: string): string {
  return input.replace(/\D/g, '');
}

export function isDocumentIdent(input: string): boolean {
  const digits = onlyDigits(input);
  return digits.length === 11 || digits.length === 14;
}
