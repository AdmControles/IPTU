export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogEntry {
  timestamp: string;
  level: LogLevel;
  scope: string;
  message: string;
  cityId?: string;
  correlationId?: string;
  meta?: Record<string, unknown>;
}

const MAX_LOG_ENTRIES = 400;
const logBuffer: StructuredLogEntry[] = [];

function emit(
  level: LogLevel,
  scope: string,
  message: string,
  context?: {
    cityId?: string;
    correlationId?: string;
    meta?: Record<string, unknown>;
  },
): StructuredLogEntry {
  const entry: StructuredLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    scope,
    message,
    ...(context?.cityId ? { cityId: context.cityId } : {}),
    ...(context?.correlationId ? { correlationId: context.correlationId } : {}),
    ...(context?.meta ? { meta: sanitizeMeta(context.meta) } : {}),
  };

  logBuffer.push(entry);
  if (logBuffer.length > MAX_LOG_ENTRIES) {
    logBuffer.splice(0, logBuffer.length - MAX_LOG_ENTRIES);
  }

  const line = JSON.stringify(entry);
  if (level === 'error') {
    console.error(line);
  } else if (level === 'warn') {
    console.warn(line);
  } else if (level === 'info') {
    console.log(line);
  } else if (process.env.AUTOMACAO_DEBUG === '1') {
    console.debug(line);
  }

  return entry;
}

const SENSITIVE_KEY_PATTERN = /token|password|senha|secret|authorization|cookie|apikey|api_key/i;

function sanitizeMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(meta)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      clean[key] = '[REDACTED]';
    } else if (typeof value === 'string' && value.length > 500) {
      clean[key] = `${value.slice(0, 500)}…`;
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export const automacaoLogger = {
  debug: (scope: string, message: string, context?: Parameters<typeof emit>[3]) =>
    emit('debug', scope, message, context),
  info: (scope: string, message: string, context?: Parameters<typeof emit>[3]) =>
    emit('info', scope, message, context),
  warn: (scope: string, message: string, context?: Parameters<typeof emit>[3]) =>
    emit('warn', scope, message, context),
  error: (scope: string, message: string, context?: Parameters<typeof emit>[3]) =>
    emit('error', scope, message, context),
  getRecent: (limit = 100, cityId?: string): StructuredLogEntry[] => {
    const filtered = cityId ? logBuffer.filter((e) => e.cityId === cityId) : logBuffer;
    return filtered.slice(-Math.max(1, Math.min(limit, MAX_LOG_ENTRIES))).reverse();
  },
};
