import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import * as glob from '@actions/glob';
import type { ResolvedSource } from './types.js';

const GLOB_PATTERN_RE = /[*?[\]{}]/;

export function parseSourceLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'));
}

export function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function toPosixRelative(fullPath: string, cwd: string): string {
  const rel = path.relative(cwd, fullPath);
  return rel.split(path.sep).join('/');
}

export async function resolveSources(
  entries: string[],
  cwd: string,
): Promise<ResolvedSource[]> {
  if (entries.length === 0) {
    throw new Error('At least one source must be provided in the "source" input.');
  }

  const resolved: ResolvedSource[] = [];
  const seen = new Set<string>();

  for (const entry of entries) {
    if (isHttpUrl(entry)) {
      if (!seen.has(entry)) {
        seen.add(entry);
        resolved.push({
          kind: 'url',
          displayName: entry,
          location: entry,
        });
      }
      continue;
    }

    if (GLOB_PATTERN_RE.test(entry)) {
      const pattern = path.isAbsolute(entry) ? entry : path.resolve(cwd, entry);
      const globber = await glob.create(pattern, { followSymbolicLinks: true });
      const matches = (await globber.glob()).sort();
      if (matches.length === 0) {
        throw new Error(`Source glob pattern matched 0 files: ${entry}`);
      }
      for (const match of matches) {
        const displayName = toPosixRelative(match, cwd);
        if (!seen.has(displayName)) {
          seen.add(displayName);
          resolved.push({
            kind: 'file',
            displayName,
            location: match,
          });
        }
      }
      continue;
    }

    const fullPath = path.isAbsolute(entry) ? entry : path.resolve(cwd, entry);
    try {
      await access(fullPath);
    } catch {
      throw new Error(`Source file not found: ${entry}`);
    }

    const displayName = toPosixRelative(fullPath, cwd);
    if (!seen.has(displayName)) {
      seen.add(displayName);
      resolved.push({
        kind: 'file',
        displayName,
        location: fullPath,
      });
    }
  }

  return resolved;
}

export async function loadSourceContent(
  source: ResolvedSource,
  timeoutMs: number,
): Promise<string> {
  if (source.kind === 'file') {
    return readFile(source.location, 'utf8');
  }

  let response: Response;
  try {
    response = await fetch(source.location, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        'User-Agent': 'expiry-actions',
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to fetch ${source.location}: ${message}`);
  }

  if (!response.ok) {
    throw new Error(
      `Failed to fetch ${source.location}: HTTP ${response.status} ${response.statusText}`,
    );
  }

  return response.text();
}
