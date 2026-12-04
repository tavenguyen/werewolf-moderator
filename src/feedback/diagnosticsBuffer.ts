import type { FeedbackDiagnostics } from './feedbackSchema';

export const MAX_DIAGNOSTIC_ERRORS = 15;

const GITHUB_FINE_PAT_PATTERN = /github_pat_[A-Za-z0-9_]+/g;
const GITHUB_CLASSIC_PAT_PATTERN = /ghp_[A-Za-z0-9]+/g;
const GITHUB_OAUTH_PATTERN = /gho_[A-Za-z0-9]+/g;
const BEARER_PATTERN = /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const SENSITIVE_KV_PATTERN =
  /((?:player|host)?token|authorization|secret)\s*[:=]\s*["']?[^\s"',;})]+["']?/gi;
const CONTROL_CHARS_PATTERN = /[\u0000-\u001F\u007F]/g;

const recentDiagnosticErrors: string[] = [];
let globalDiagnosticsInstalled = false;

/**
 * Redacts tokens, bearer headers, and sensitive key/value pairs, strips control chars, and caps at 240 chars.
 */
export function sanitizeDiagnosticText(raw: string): string {
  const redacted = raw
    .replace(GITHUB_FINE_PAT_PATTERN, '[REDACTED]')
    .replace(GITHUB_CLASSIC_PAT_PATTERN, '[REDACTED]')
    .replace(GITHUB_OAUTH_PATTERN, '[REDACTED]')
    .replace(BEARER_PATTERN, '[REDACTED]')
    .replace(SENSITIVE_KV_PATTERN, '[REDACTED]')
    .replace(CONTROL_CHARS_PATTERN, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (redacted.length <= 240) {
    return redacted;
  }
  return redacted.slice(0, 240);
}

/**
 * Appends a redacted diagnostic error entry to the bounded ring buffer (max 15 items).
 */
export function recordDiagnosticError(source: string, rawMessage: string): void {
  const safeSource = sanitizeDiagnosticText(source).slice(0, 32) || 'app';
  const safeMessage = sanitizeDiagnosticText(rawMessage);
  if (!safeMessage) {
    return;
  }

  const entry = sanitizeDiagnosticText(`[${safeSource}] ${safeMessage}`);
  recentDiagnosticErrors.push(entry);
  while (recentDiagnosticErrors.length > MAX_DIAGNOSTIC_ERRORS) {
    recentDiagnosticErrors.shift();
  }
}

/**
 * Returns a snapshot of the most recent redacted diagnostic error strings.
 */
export function getRecentDiagnosticErrors(): ReadonlyArray<string> {
  return [...recentDiagnosticErrors];
}

/**
 * Clears the diagnostic ring buffer (for deterministic unit tests).
 */
export function clearDiagnosticErrorsForTests(): void {
  recentDiagnosticErrors.length = 0;
}

function extractRejectionMessage(reason: unknown): string {
  if (reason instanceof Error) {
    return reason.message || reason.name;
  }
  if (typeof reason === 'string') {
    return reason;
  }
  try {
    return JSON.stringify(reason);
  } catch {
    return 'Unhandled promise rejection';
  }
}

/**
 * Installs idempotent global browser error/unhandledrejection listeners feeding the ring buffer.
 */
export function installGlobalDiagnosticsCapture(): void {
  if (globalDiagnosticsInstalled || typeof window === 'undefined') {
    return;
  }
  globalDiagnosticsInstalled = true;

  window.addEventListener('error', (event) => {
    const raw = event.message || (event.error instanceof Error ? event.error.message : 'Window error');
    recordDiagnosticError('window.error', raw);
  });

  window.addEventListener('unhandledrejection', (event) => {
    recordDiagnosticError('unhandledrejection', extractRejectionMessage(event.reason));
  });
}

function shortenUserAgent(userAgent: string): string {
  const cleaned = sanitizeDiagnosticText(userAgent);
  return cleaned.length > 120 ? cleaned.slice(0, 120) : cleaned;
}

/**
 * Collects safe, non-secret runtime diagnostics for feedback submissions (never reads roles or tokens).
 */
export function collectSafeDiagnostics(input: {
  readonly appVersion: string;
  readonly deviceMode: 'SINGLE_DEVICE' | 'MULTI_DEVICE';
  readonly hostMode: 'CENTER_BOARD' | 'PLAYER_HOST';
  readonly phase?: string | null;
  readonly roundNumber?: number;
  readonly isPaused?: boolean;
  readonly isConnected?: boolean;
  readonly audioStatus?: string;
  readonly amplifierPercent?: number;
  readonly isMuted?: boolean;
  readonly isVoiceMuted?: boolean;
}): FeedbackDiagnostics {
  const hasWindow = typeof window !== 'undefined';
  const hasNavigator = typeof navigator !== 'undefined';

  const viewport =
    hasWindow && Number.isFinite(window.innerWidth) && Number.isFinite(window.innerHeight)
      ? `${window.innerWidth}x${window.innerHeight}`
      : undefined;

  const userAgentShort =
    hasNavigator && typeof navigator.userAgent === 'string' && navigator.userAgent.length > 0
      ? shortenUserAgent(navigator.userAgent)
      : undefined;

  const online =
    hasNavigator && typeof navigator.onLine === 'boolean' ? navigator.onLine : undefined;

  return {
    appVersion: input.appVersion,
    deviceMode: input.deviceMode,
    hostMode: input.hostMode,
    ...(typeof input.phase === 'string' && input.phase.length > 0 ? { phase: input.phase } : {}),
    ...(input.roundNumber !== undefined && Number.isFinite(input.roundNumber)
      ? { roundNumber: input.roundNumber }
      : {}),
    ...(input.isPaused !== undefined ? { isPaused: input.isPaused } : {}),
    ...(input.isConnected !== undefined ? { isConnected: input.isConnected } : {}),
    ...(input.audioStatus !== undefined ? { audioStatus: input.audioStatus } : {}),
    ...(input.amplifierPercent !== undefined && Number.isFinite(input.amplifierPercent)
      ? { amplifierPercent: input.amplifierPercent }
      : {}),
    ...(input.isMuted !== undefined ? { isMuted: input.isMuted } : {}),
    ...(input.isVoiceMuted !== undefined ? { isVoiceMuted: input.isVoiceMuted } : {}),
    ...(viewport !== undefined ? { viewport } : {}),
    ...(userAgentShort !== undefined ? { userAgentShort } : {}),
    ...(online !== undefined ? { online } : {}),
    timestampIso: new Date().toISOString(),
    recentErrors: getRecentDiagnosticErrors(),
  };
}
