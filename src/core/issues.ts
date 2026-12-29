import { STATUS_RANK } from './evaluate.js';
import type { SourceResult, Status } from './types.js';

export interface GitHubIssue {
  number: number;
  title: string;
  body?: string | null;
  pull_request?: unknown;
}

export interface IssueClient {
  listOpenIssues(params: { owner: string; repo: string; label: string }): Promise<GitHubIssue[]>;
  createIssue(params: {
    owner: string;
    repo: string;
    title: string;
    body: string;
    labels: string[];
  }): Promise<{ number: number }>;
  updateIssue(params: {
    owner: string;
    repo: string;
    issueNumber: number;
    title?: string;
    body?: string;
    state?: 'open' | 'closed';
    stateReason?: 'completed' | 'not_planned' | 'reopened';
  }): Promise<void>;
  createComment(params: {
    owner: string;
    repo: string;
    issueNumber: number;
    body: string;
  }): Promise<void>;
}

export interface SyncIssuesOptions {
  client: IssueClient;
  owner: string;
  repo: string;
  label: string;
  titlePrefix: string;
  warnDays: number;
  criticalDays?: number;
  results: SourceResult[];
  openIssues: GitHubIssue[];
}

export interface SyncIssueAction {
  source: string;
  issueKey?: string;
  action: 'created' | 'updated' | 'unchanged' | 'closed' | 'none';
  issueNumber?: number;
}

export function buildIssueMarker(
  detector: string,
  source: string,
  issueKey?: string,
): string {
  const suffix = issueKey ? `#${issueKey}` : '';
  return `<!-- expiry-actions:key=${detector}:${source}${suffix} -->`;
}

export function buildIssueTitle(
  titlePrefix: string,
  result: SourceResult,
  itemLabel?: string,
): string {
  const prefix = titlePrefix.trim();
  const target = itemLabel ? `${result.source} / ${itemLabel}` : result.source;
  const base = `${result.detector}: ${target} (${result.status})`;
  return prefix ? `${prefix} ${base}` : base;
}

export function buildIssueBody(
  result: SourceResult,
  options: { warnDays: number; criticalDays?: number; issueKey?: string },
): string {
  const marker = buildIssueMarker(result.detector, result.source, options.issueKey);
  const rows = result.items.map((item) => {
    const expires = item.expiresAt ?? 'No expiration';
    const days = item.daysRemaining === null ? '—' : `${item.daysRemaining}d`;
    return `| ${escapePipes(item.label)} | \`${item.status}\` | ${expires} | ${days} |`;
  });

  const thresholdInfo =
    options.criticalDays !== undefined
      ? `warn <= ${options.warnDays}d, critical <= ${options.criticalDays}d`
      : `warn <= ${options.warnDays}d`;

  return [
    `Expiration alert for **\`${result.source}\`** (detector: \`${result.detector}\`).`,
    '',
    `- **Status:** \`${result.status}\``,
    `- **Thresholds:** ${thresholdInfo}`,
    '',
    '| Item | Status | Expires At (UTC) | Days Remaining |',
    '| --- | --- | --- | --- |',
    ...rows,
    '',
    '_This issue is automatically managed by `expiry-actions` and will be closed once the artifact is renewed._',
    '',
    marker,
  ].join('\n');
}

function buildEscalationComment(
  result: SourceResult,
  previousStatus: Status,
): string {
  const rows = result.items.map((item) => {
    const expires = item.expiresAt ?? 'No expiration';
    const days = item.daysRemaining === null ? '—' : `${item.daysRemaining}d`;
    return `| ${escapePipes(item.label)} | \`${item.status}\` | ${expires} | ${days} |`;
  });

  return [
    `Severity escalated from \`${previousStatus}\` to \`${result.status}\` for **\`${result.source}\`**.`,
    '',
    '| Item | Status | Expires At (UTC) | Days Remaining |',
    '| --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

const BODY_STATUS_RE = /-\s+\*\*Status:\*\*\s+`(OK|WARNING|CRITICAL|EXPIRED)`/;

export function extractStatusFromIssueBody(body?: string | null): Status | null {
  if (!body) {
    return null;
  }
  const match = body.match(BODY_STATUS_RE);
  return (match?.[1] as Status | undefined) ?? null;
}

function buildCloseComment(result: SourceResult): string {
  const rows = result.items.map((item) => {
    const expires = item.expiresAt ?? 'No expiration';
    const days = item.daysRemaining === null ? '—' : `${item.daysRemaining}d`;
    return `| ${escapePipes(item.label)} | \`${item.status}\` | ${expires} | ${days} |`;
  });

  return [
    `Artifact **\`${result.source}\`** is now \`OK\`. Closing this issue automatically.`,
    '',
    '| Item | Status | Expires At (UTC) | Days Remaining |',
    '| --- | --- | --- | --- |',
    ...rows,
  ].join('\n');
}

function escapePipes(value: string): string {
  return value.replace(/\|/g, '\\|');
}

export function hasOpenIssueForMarker(openIssues: GitHubIssue[], marker: string): boolean {
  return openIssues.some((issue) => !issue.pull_request && Boolean(issue.body?.includes(marker)));
}

interface IssueTarget {
  result: SourceResult;
  issueKey?: string;
  itemLabel?: string;
}

function expandIssueTargets(results: SourceResult[]): IssueTarget[] {
  const targets: IssueTarget[] = [];

  for (const result of results) {
    const hasPerItemKeys = result.items.some((item) => Boolean(item.issueKey));
    if (!hasPerItemKeys) {
      targets.push({ result });
      continue;
    }

    for (const item of result.items) {
      targets.push({
        result: {
          detector: result.detector,
          source: result.source,
          status: item.status,
          items: [item],
        },
        issueKey: item.issueKey,
        itemLabel: item.label,
      });
    }
  }

  return targets;
}

export async function syncGitHubIssues(options: SyncIssuesOptions): Promise<SyncIssueAction[]> {
  const pureIssues = options.openIssues.filter((issue) => !issue.pull_request);
  const actions: SyncIssueAction[] = [];

  for (const target of expandIssueTargets(options.results)) {
    const { result, issueKey, itemLabel } = target;
    const marker = buildIssueMarker(result.detector, result.source, issueKey);
    const existing = pureIssues.find((issue) => issue.body?.includes(marker));

    if (result.status !== 'OK') {
      const title = buildIssueTitle(options.titlePrefix, result, itemLabel);
      const body = buildIssueBody(result, {
        warnDays: options.warnDays,
        criticalDays: options.criticalDays,
        issueKey,
      });

      if (existing) {
        if (existing.title === title && existing.body === body) {
          actions.push({
            source: result.source,
            ...(issueKey ? { issueKey } : {}),
            action: 'unchanged',
            issueNumber: existing.number,
          });
        } else {
          const previousStatus = extractStatusFromIssueBody(existing.body);
          const escalated =
            previousStatus !== null &&
            STATUS_RANK[result.status] > STATUS_RANK[previousStatus];

          await options.client.updateIssue({
            owner: options.owner,
            repo: options.repo,
            issueNumber: existing.number,
            title,
            body,
          });

          if (escalated && previousStatus !== null) {
            await options.client.createComment({
              owner: options.owner,
              repo: options.repo,
              issueNumber: existing.number,
              body: buildEscalationComment(result, previousStatus),
            });
          }

          actions.push({
            source: result.source,
            ...(issueKey ? { issueKey } : {}),
            action: 'updated',
            issueNumber: existing.number,
          });
        }
      } else {
        const created = await options.client.createIssue({
          owner: options.owner,
          repo: options.repo,
          title,
          body,
          labels: [options.label],
        });
        actions.push({
          source: result.source,
          ...(issueKey ? { issueKey } : {}),
          action: 'created',
          issueNumber: created.number,
        });
      }
    } else if (existing) {
      await options.client.createComment({
        owner: options.owner,
        repo: options.repo,
        issueNumber: existing.number,
        body: buildCloseComment(result),
      });
      await options.client.updateIssue({
        owner: options.owner,
        repo: options.repo,
        issueNumber: existing.number,
        state: 'closed',
        stateReason: 'completed',
      });
      actions.push({
        source: result.source,
        ...(issueKey ? { issueKey } : {}),
        action: 'closed',
        issueNumber: existing.number,
      });
    } else {
      actions.push({
        source: result.source,
        ...(issueKey ? { issueKey } : {}),
        action: 'none',
      });
    }
  }

  return actions;
}
