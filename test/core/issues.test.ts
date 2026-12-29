import { describe, expect, it, vi } from 'vitest';
import {
  buildIssueBody,
  buildIssueTitle,
  syncGitHubIssues,
  type GitHubIssue,
  type IssueClient,
} from '../../src/core/issues.js';
import type { SourceResult } from '../../src/core/types.js';

function makeResult(status: SourceResult['status'], daysRemaining: number): SourceResult {
  return {
    detector: 'security-txt',
    source: 'public/.well-known/security.txt',
    status,
    items: [
      {
        label: 'security.txt Expires',
        expiresAt: '2026-06-15T00:00:00.000Z',
        daysRemaining,
        status,
      },
    ],
  };
}

function createMockClient(): IssueClient & {
  listOpenIssues: ReturnType<typeof vi.fn>;
  createIssue: ReturnType<typeof vi.fn>;
  updateIssue: ReturnType<typeof vi.fn>;
  createComment: ReturnType<typeof vi.fn>;
} {
  return {
    listOpenIssues: vi.fn().mockResolvedValue([]),
    createIssue: vi.fn().mockResolvedValue({ number: 42 }),
    updateIssue: vi.fn().mockResolvedValue(undefined),
    createComment: vi.fn().mockResolvedValue(undefined),
  };
}

describe('syncGitHubIssues', () => {
  it('creates a new issue with the configured label when none is open', async () => {
    const client = createMockClient();
    const actions = await syncGitHubIssues({
      client,
      owner: 'org',
      repo: 'app',
      label: 'expiry-warning',
      titlePrefix: '[expiry]',
      warnDays: 30,
      results: [makeResult('WARNING', 14)],
      openIssues: [],
    });

    expect(actions).toEqual([
      {
        source: 'public/.well-known/security.txt',
        action: 'created',
        issueNumber: 42,
      },
    ]);
    expect(client.createIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        owner: 'org',
        repo: 'app',
        labels: ['expiry-warning'],
      }),
    );
  });

  it('updates an existing open issue when content changes and skips when unchanged', async () => {
    const initial = makeResult('WARNING', 14);
    const existingIssue: GitHubIssue = {
      number: 7,
      title: buildIssueTitle('[expiry]', initial),
      body: buildIssueBody(initial, { warnDays: 30 }),
    };

    const clientUnchanged = createMockClient();
    const unchanged = await syncGitHubIssues({
      client: clientUnchanged,
      owner: 'org',
      repo: 'app',
      label: 'expiry-warning',
      titlePrefix: '[expiry]',
      warnDays: 30,
      results: [initial],
      openIssues: [existingIssue],
    });
    expect(unchanged[0]?.action).toBe('unchanged');
    expect(clientUnchanged.updateIssue).not.toHaveBeenCalled();

    const clientUpdated = createMockClient();
    const updated = await syncGitHubIssues({
      client: clientUpdated,
      owner: 'org',
      repo: 'app',
      label: 'expiry-warning',
      titlePrefix: '[expiry]',
      warnDays: 30,
      results: [makeResult('WARNING', 10)],
      openIssues: [existingIssue],
    });
    expect(updated[0]?.action).toBe('updated');
    expect(clientUpdated.updateIssue).toHaveBeenCalledWith(
      expect.objectContaining({ issueNumber: 7 }),
    );
  });

  it('closes an open issue with a comment when artifact becomes OK', async () => {
    const prev = makeResult('WARNING', 10);
    const existingIssue: GitHubIssue = {
      number: 9,
      title: buildIssueTitle('[expiry]', prev),
      body: buildIssueBody(prev, { warnDays: 30 }),
    };

    const client = createMockClient();
    const actions = await syncGitHubIssues({
      client,
      owner: 'org',
      repo: 'app',
      label: 'expiry-warning',
      titlePrefix: '[expiry]',
      warnDays: 30,
      results: [makeResult('OK', 180)],
      openIssues: [existingIssue],
    });

    expect(actions[0]).toEqual({
      source: 'public/.well-known/security.txt',
      action: 'closed',
      issueNumber: 9,
    });
    expect(client.createComment).toHaveBeenCalledOnce();
    expect(client.updateIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        issueNumber: 9,
        state: 'closed',
        stateReason: 'completed',
      }),
    );
  });

  it('ignores pull requests returned by listOpenIssues', async () => {
    const prev = makeResult('WARNING', 10);
    const prItem: GitHubIssue = {
      number: 11,
      title: buildIssueTitle('[expiry]', prev),
      body: buildIssueBody(prev, { warnDays: 30 }),
      pull_request: { url: 'https://api.github.com/repos/org/app/pulls/11' },
    };

    const client = createMockClient();
    const actions = await syncGitHubIssues({
      client,
      owner: 'org',
      repo: 'app',
      label: 'expiry-warning',
      titlePrefix: '[expiry]',
      warnDays: 30,
      results: [prev],
      openIssues: [prItem],
    });

    expect(actions[0]?.action).toBe('created');
    expect(client.createIssue).toHaveBeenCalledOnce();
  });

  it('tracks separate issues per issueKey when items specify issueKey (e.g. PGP fingerprints)', async () => {
    const pgpResult: SourceResult = {
      detector: 'pgp-key',
      source: 'public/.well-known/pgp-key.txt',
      status: 'WARNING',
      items: [
        {
          label: 'Primary key AAAA1111',
          expiresAt: '2028-01-01T00:00:00.000Z',
          daysRemaining: 400,
          status: 'OK',
          issueKey: 'FP_PRIMARY',
        },
        {
          label: 'Subkey BBBB2222',
          expiresAt: '2026-06-15T00:00:00.000Z',
          daysRemaining: 14,
          status: 'WARNING',
          issueKey: 'FP_SUBKEY',
        },
      ],
    };

    const client = createMockClient();
    const actions = await syncGitHubIssues({
      client,
      owner: 'org',
      repo: 'app',
      label: 'expiry-warning',
      titlePrefix: '[expiry]',
      warnDays: 30,
      results: [pgpResult],
      openIssues: [],
    });

    expect(actions).toEqual([
      { source: 'public/.well-known/pgp-key.txt', issueKey: 'FP_PRIMARY', action: 'none' },
      {
        source: 'public/.well-known/pgp-key.txt',
        issueKey: 'FP_SUBKEY',
        action: 'created',
        issueNumber: 42,
      },
    ]);
    expect(client.createIssue).toHaveBeenCalledWith(
      expect.objectContaining({
        title: '[expiry] pgp-key: public/.well-known/pgp-key.txt / Subkey BBBB2222 (WARNING)',
        body: expect.stringContaining(
          '<!-- expiry-actions:key=pgp-key:public/.well-known/pgp-key.txt#FP_SUBKEY -->',
        ),
      }),
    );
  });
});
