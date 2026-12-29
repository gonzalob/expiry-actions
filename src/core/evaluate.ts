import type {
  DetectedItem,
  EvaluatedItem,
  EvaluationSummary,
  FailOnLevel,
  SourceResult,
  Status,
} from './types.js';

const MS_PER_DAY = 86_400_000;

export const STATUS_RANK: Record<Status, number> = {
  OK: 0,
  WARNING: 1,
  CRITICAL: 2,
  EXPIRED: 3,
};

export function worstStatus(statuses: Status[]): Status {
  let worst: Status = 'OK';
  for (const status of statuses) {
    if (STATUS_RANK[status] > STATUS_RANK[worst]) {
      worst = status;
    }
  }
  return worst;
}

export interface EvaluateOptions {
  warnDays: number;
  criticalDays?: number;
  now: Date;
}

export function evaluateItem(
  item: DetectedItem,
  options: EvaluateOptions,
): EvaluatedItem {
  const { now } = options;

  if (item.expiresAt === null) {
    return {
      label: item.label,
      expiresAt: null,
      daysRemaining: null,
      status: 'OK',
      ...(item.issueKey ? { issueKey: item.issueKey } : {}),
      ...(item.alertExpiredOnlyIfOpen ? { alertExpiredOnlyIfOpen: true } : {}),
      ...(item.details ? { details: item.details } : {}),
    };
  }

  const diffMs = item.expiresAt.getTime() - now.getTime();
  const rawDays = diffMs / MS_PER_DAY;
  const daysRemaining = Math.floor(rawDays);

  let status: Status;
  if (diffMs <= 0) {
    status = 'EXPIRED';
  } else if (options.criticalDays !== undefined && rawDays <= options.criticalDays) {
    status = 'CRITICAL';
  } else if (rawDays <= options.warnDays) {
    status = 'WARNING';
  } else {
    status = 'OK';
  }

  return {
    label: item.label,
    expiresAt: item.expiresAt.toISOString(),
    daysRemaining,
    status,
    ...(item.issueKey ? { issueKey: item.issueKey } : {}),
    ...(item.alertExpiredOnlyIfOpen ? { alertExpiredOnlyIfOpen: true } : {}),
    ...(item.details ? { details: item.details } : {}),
  };
}

export function evaluateSource(
  detector: string,
  source: string,
  items: DetectedItem[],
  options: EvaluateOptions,
): SourceResult {
  const evaluated = items.map((item) => evaluateItem(item, options));
  return {
    detector,
    source,
    status: worstStatus(evaluated.map((item) => item.status)),
    items: evaluated,
  };
}

export function summarizeResults(results: SourceResult[]): EvaluationSummary {
  const counts = { ok: 0, warning: 0, critical: 0, expired: 0 };

  for (const result of results) {
    switch (result.status) {
      case 'OK':
        counts.ok += 1;
        break;
      case 'WARNING':
        counts.warning += 1;
        break;
      case 'CRITICAL':
        counts.critical += 1;
        break;
      case 'EXPIRED':
        counts.expired += 1;
        break;
    }
  }

  return {
    status: worstStatus(results.map((r) => r.status)),
    results,
    counts,
  };
}

export function shouldFail(overallStatus: Status, failOn: FailOnLevel): boolean {
  switch (failOn) {
    case 'none':
      return false;
    case 'expired':
      return overallStatus === 'EXPIRED';
    case 'critical':
      return STATUS_RANK[overallStatus] >= STATUS_RANK.CRITICAL;
    case 'warning':
      return STATUS_RANK[overallStatus] >= STATUS_RANK.WARNING;
  }
}
