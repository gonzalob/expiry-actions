import * as core from '@actions/core';
import type { EvaluationSummary, Status } from './types.js';

const STATUS_BADGE: Record<Status, string> = {
  OK: 'OK',
  WARNING: 'WARNING',
  CRITICAL: 'CRITICAL',
  EXPIRED: 'EXPIRED',
};

export async function writeJobSummary(
  detector: string,
  summary: EvaluationSummary,
): Promise<void> {
  const rows: string[][] = [
    ['Source', 'Item', 'Status', 'Expires At (UTC)', 'Days Remaining'],
  ];

  for (const result of summary.results) {
    for (const item of result.items) {
      rows.push([
        result.source,
        item.label,
        STATUS_BADGE[item.status],
        item.expiresAt ?? 'No expiration',
        item.daysRemaining === null ? '—' : `${item.daysRemaining}d`,
      ]);
    }
  }

  await core.summary
    .addHeading(`Expiry Check: ${detector} (${summary.status})`, 2)
    .addTable(
      rows.map((row, index) =>
        index === 0 ? row.map((cell) => ({ data: cell, header: true })) : row,
      ),
    )
    .write();
}

export function setActionOutputs(summary: EvaluationSummary): void {
  core.setOutput('status', summary.status);
  core.setOutput('results-json', JSON.stringify(summary.results));
  core.setOutput('ok-count', String(summary.counts.ok));
  core.setOutput('warning-count', String(summary.counts.warning));
  core.setOutput('critical-count', String(summary.counts.critical));
  core.setOutput('expired-count', String(summary.counts.expired));
}
