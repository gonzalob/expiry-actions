export type Status = 'OK' | 'WARNING' | 'CRITICAL' | 'EXPIRED';

export type FailOnLevel = 'none' | 'expired' | 'critical' | 'warning';

export interface DetectedItem {
  label: string;
  expiresAt: Date | null;
  /** Optional unique key for per-item GitHub Issue tracking (e.g. PGP fingerprint). */
  issueKey?: string;
  /** When true, an EXPIRED item is only reported/updated if an open Issue already exists for it. */
  alertExpiredOnlyIfOpen?: boolean;
  details?: Record<string, string>;
}

export interface EvaluatedItem {
  label: string;
  expiresAt: string | null;
  daysRemaining: number | null;
  status: Status;
  issueKey?: string;
  alertExpiredOnlyIfOpen?: boolean;
  details?: Record<string, string>;
}

export interface SourceResult {
  detector: string;
  source: string;
  status: Status;
  items: EvaluatedItem[];
}

export interface EvaluationSummary {
  status: Status;
  results: SourceResult[];
  counts: {
    ok: number;
    warning: number;
    critical: number;
    expired: number;
  };
}

export interface ResolvedSource {
  kind: 'file' | 'url';
  /** Normalized display identifier (POSIX relative path for files, URL for remote). */
  displayName: string;
  /** Absolute path for files, or full URL for remote. */
  location: string;
}

export type DetectorFn = (
  content: string,
  source: ResolvedSource,
  now: Date,
) => Promise<DetectedItem[]> | DetectedItem[];

export interface RunnerOptions {
  detector: string;
  detect: DetectorFn;
}
