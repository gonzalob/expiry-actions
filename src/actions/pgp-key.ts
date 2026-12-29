import * as core from '@actions/core';
import { runExpiryAction } from '../core/runner.js';
import { detectPgpKey, type PgpKeyScope } from '../detectors/pgp-key.js';

const VALID_SCOPES: ReadonlySet<string> = new Set(['all', 'primary', 'subkeys']);

function parseScope(raw: string): PgpKeyScope {
  const normalized = (raw || 'all').trim().toLowerCase();
  if (!VALID_SCOPES.has(normalized)) {
    throw new Error(
      `Input "key-scope" must be one of all, primary, subkeys; got "${raw}".`,
    );
  }
  return normalized as PgpKeyScope;
}

function parseFingerprints(raw: string): string[] {
  return raw
    .split(/[\r\n,]+/)
    .map((v) => v.trim())
    .filter(Boolean);
}

void runExpiryAction({
  detector: 'pgp-key',
  detect: (content, _source, now) => {
    const scope = parseScope(core.getInput('key-scope'));
    const fingerprints = parseFingerprints(core.getInput('fingerprints'));
    const includeRevoked = core.getBooleanInput('include-revoked');
    const requireExpiration = core.getBooleanInput('require-expiration');

    return detectPgpKey(content, {
      scope,
      fingerprints,
      includeRevoked,
      requireExpiration,
      now,
    });
  },
});
