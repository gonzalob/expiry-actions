import * as core from '@actions/core';
import * as github from '@actions/github';
import { evaluateSource, shouldFail, summarizeResults, worstStatus } from './evaluate.js';
import {
  buildIssueMarker,
  hasOpenIssueForMarker,
  syncGitHubIssues,
  type GitHubIssue,
  type IssueClient,
} from './issues.js';
import { loadSourceContent, parseSourceLines, resolveSources } from './sources.js';
import { setActionOutputs, writeJobSummary } from './summary.js';
import type { FailOnLevel, RunnerOptions, SourceResult } from './types.js';

const VALID_FAIL_ON: ReadonlySet<string> = new Set(['none', 'expired', 'critical', 'warning']);

function parseNonNegativeNumber(name: string, raw: string): number {
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Input "${name}" must be a non-negative number, got "${raw}".`);
  }
  return value;
}

function parseFailOn(raw: string): FailOnLevel {
  const normalized = (raw || 'none').trim().toLowerCase();
  if (!VALID_FAIL_ON.has(normalized)) {
    throw new Error(
      `Input "fail-on" must be one of none, expired, critical, warning; got "${raw}".`,
    );
  }
  return normalized as FailOnLevel;
}

function createOctokitIssueClient(token: string): IssueClient {
  const octokit = github.getOctokit(token);

  return {
    async listOpenIssues({ owner, repo, label }) {
      const issues = await octokit.paginate(octokit.rest.issues.listForRepo, {
        owner,
        repo,
        state: 'open',
        labels: label,
        per_page: 100,
      });
      return issues as GitHubIssue[];
    },
    async createIssue({ owner, repo, title, body, labels }) {
      const { data } = await octokit.rest.issues.create({
        owner,
        repo,
        title,
        body,
        labels,
      });
      return { number: data.number };
    },
    async updateIssue({ owner, repo, issueNumber, title, body, state, stateReason }) {
      await octokit.rest.issues.update({
        owner,
        repo,
        issue_number: issueNumber,
        ...(title !== undefined ? { title } : {}),
        ...(body !== undefined ? { body } : {}),
        ...(state !== undefined ? { state } : {}),
        ...(stateReason !== undefined ? { state_reason: stateReason } : {}),
      });
    },
    async createComment({ owner, repo, issueNumber, body }) {
      await octokit.rest.issues.createComment({
        owner,
        repo,
        issue_number: issueNumber,
        body,
      });
    },
  };
}

export async function runExpiryAction(options: RunnerOptions): Promise<void> {
  try {
    const rawSource = core.getInput('source', { required: true });
    const warnDays = parseNonNegativeNumber(
      'warn-days',
      core.getInput('warn-days', { required: true }),
    );
    const rawCriticalDays = core.getInput('critical-days').trim();
    const criticalDays =
      rawCriticalDays.length > 0
        ? parseNonNegativeNumber('critical-days', rawCriticalDays)
        : undefined;

    if (criticalDays !== undefined && criticalDays > warnDays) {
      throw new Error(
        `Input "critical-days" (${criticalDays}) cannot be greater than "warn-days" (${warnDays}).`,
      );
    }

    const failOn = parseFailOn(core.getInput('fail-on'));
    const githubToken = core.getInput('github-token').trim();
    const issueLabel = core.getInput('issue-label').trim() || 'expiry-warning';
    const issueTitlePrefix = core.getInput('issue-title-prefix').trim() || '[expiry]';
    const rawTimeout = core.getInput('fetch-timeout-ms').trim();
    const fetchTimeoutMs =
      rawTimeout.length > 0 ? parseNonNegativeNumber('fetch-timeout-ms', rawTimeout) : 15_000;

    const entries = parseSourceLines(rawSource);
    const sources = await resolveSources(entries, process.cwd());
    const now = new Date();

    const issueClient = githubToken ? createOctokitIssueClient(githubToken) : null;
    const openIssues = issueClient
      ? await issueClient.listOpenIssues({
          owner: github.context.repo.owner,
          repo: github.context.repo.repo,
          label: issueLabel,
        })
      : [];

    const results: SourceResult[] = [];
    for (const source of sources) {
      core.info(`Checking ${options.detector} source: ${source.displayName}`);
      const content = await loadSourceContent(source, fetchTimeoutMs);
      const detected = await options.detect(content, source, now);
      if (detected.length === 0) {
        throw new Error(`No checkable items found in ${source.displayName}.`);
      }
      const rawResult = evaluateSource(options.detector, source.displayName, detected, {
        warnDays,
        criticalDays,
        now,
      });

      let skippedHistorical = 0;
      const activeItems = rawResult.items.filter((item) => {
        if (item.alertExpiredOnlyIfOpen && item.status === 'EXPIRED') {
          const marker = buildIssueMarker(
            options.detector,
            source.displayName,
            item.issueKey,
          );
          if (!hasOpenIssueForMarker(openIssues, marker)) {
            skippedHistorical += 1;
            return false;
          }
        }
        return true;
      });

      if (skippedHistorical > 0) {
        core.info(
          `  Skipping ${skippedHistorical} historical expired item(s) without an open tracking issue.`,
        );
      }

      const result: SourceResult = {
        ...rawResult,
        items: activeItems,
        status: worstStatus(activeItems.map((item) => item.status)),
      };
      results.push(result);

      for (const item of result.items) {
        const expInfo = item.expiresAt
          ? `${item.expiresAt} (${item.daysRemaining}d remaining)`
          : 'no expiration';
        core.info(`  [${item.status}] ${item.label}: ${expInfo}`);
      }
    }

    const summary = summarizeResults(results);
    setActionOutputs(summary);

    if (process.env.GITHUB_STEP_SUMMARY) {
      await writeJobSummary(options.detector, summary);
    }

    if (issueClient) {
      const { owner, repo } = github.context.repo;
      const issueActions = await syncGitHubIssues({
        client: issueClient,
        owner,
        repo,
        label: issueLabel,
        titlePrefix: issueTitlePrefix,
        warnDays,
        criticalDays,
        results,
        openIssues,
      });

      for (const act of issueActions) {
        if (act.action !== 'none') {
          core.info(`GitHub Issue #${act.issueNumber} (${act.action}) for ${act.source}`);
        }
      }
    }

    if (shouldFail(summary.status, failOn)) {
      core.setFailed(
        `Expiry check status is ${summary.status}, which meets fail-on=${failOn}.`,
      );
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    core.setFailed(message);
  }
}
