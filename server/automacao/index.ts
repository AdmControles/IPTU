export {
  detectChallengeAndDom,
  type ChallengeDetectionResult,
  type ChallengeType,
  type RecommendedStrategy,
} from './challengeDetector.ts';
export {
  getAllPendingCitySpecs,
  getCityAutomationSpec,
  getExplicitBlockedCitySpecs,
  isWorkingAutomaticCity,
  type AutomacaoClassificacao,
  type CityAutomationSpec,
  type ConsultaPortalTipo,
} from './cityRegistry.ts';
export {
  diagnoseCityBatch,
  diagnoseCityPortal,
  getAutomacaoCatalog,
  getAutomacaoHistory,
  recordExecutionResult,
  registerHumanInterventionNote,
  type AutomacaoCatalogResponse,
  type CityDiagnosticResult,
} from './diagnosticRunner.ts';
export {
  buildBrazilCollectorQueue,
  ingestBrazilCollectorResults,
  verifyCollectorAuthHeader,
  verifyNonCaptchaFailoverBatch,
  type BrazilCollectorQueueResponse,
  type BrazilCollectorTask,
  type CollectorQueueMode,
  type CollectorSubmissionItem,
} from './routeResolver.ts';
export { automacaoLogger, type LogLevel, type StructuredLogEntry } from './logger.ts';
export {
  ExecutionHistoryStore,
  PortalRateLimiter,
  TimeoutError,
  runIsolatedBatch,
  withBoundedRetry,
  withTimeout,
  type ExecutionRecord,
} from './resilience.ts';
export {
  ProviderConfigError,
  ProviderUpstreamError,
  consultarViaApiOficial,
  findProviderForCity,
  getCityProviderCapability,
  getProvedoresOverview,
  getProvidersConfigStatus,
  type OfficialApiQueryInput,
  type ProvedoresCatalogResponse,
  type ProviderCapability,
  type ProviderId,
  type ProviderStatusView,
} from './providers/index.ts';

