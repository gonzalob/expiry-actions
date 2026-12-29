import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  loadSourceContent,
  parseSourceLines,
  resolveSources,
} from '../../src/core/sources.js';

describe('parseSourceLines', () => {
  it('trims lines and skips blanks and comments', () => {
    const parsed = parseSourceLines(`
      # comment
      .well-known/security.txt

      https://example.com/.well-known/security.txt
    `);
    expect(parsed).toEqual([
      '.well-known/security.txt',
      'https://example.com/.well-known/security.txt',
    ]);
  });
});

describe('resolveSources & loadSourceContent', () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await mkdtemp(path.join(os.tmpdir(), 'expiry-actions-'));
    await writeFile(path.join(tmpDir, 'a.txt'), 'content-a', 'utf8');
    await writeFile(path.join(tmpDir, 'b.txt'), 'content-b', 'utf8');
  });

  afterEach(async () => {
    await rm(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('resolves local files, globs, and URLs', async () => {
    const sources = await resolveSources(
      ['*.txt', 'https://example.com/.well-known/security.txt'],
      tmpDir,
    );
    expect(sources.map((s) => s.displayName)).toEqual([
      'a.txt',
      'b.txt',
      'https://example.com/.well-known/security.txt',
    ]);

    const content = await loadSourceContent(sources[0]!, 5_000);
    expect(content).toBe('content-a');
  });

  it('throws on missing file or zero-match glob', async () => {
    await expect(resolveSources(['missing.txt'], tmpDir)).rejects.toThrow(
      'Source file not found',
    );
    await expect(resolveSources(['*.nope'], tmpDir)).rejects.toThrow(
      'matched 0 files',
    );
  });

  it('fetches remote URLs and throws on HTTP error', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Expires: 2027-01-01T00:00:00Z', { status: 200 }),
    );
    const okText = await loadSourceContent(
      {
        kind: 'url',
        displayName: 'https://example.com/security.txt',
        location: 'https://example.com/security.txt',
      },
      5_000,
    );
    expect(okText).toContain('Expires:');

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('Not found', { status: 404, statusText: 'Not Found' }),
    );
    await expect(
      loadSourceContent(
        {
          kind: 'url',
          displayName: 'https://example.com/missing.txt',
          location: 'https://example.com/missing.txt',
        },
        5_000,
      ),
    ).rejects.toThrow('HTTP 404');
  });
});
