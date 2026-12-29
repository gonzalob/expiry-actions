import * as openpgp from 'openpgp';
import type { DetectedItem } from '../core/types.js';

export type PgpKeyScope = 'all' | 'primary' | 'subkeys';

export interface PgpKeyOptions {
  scope: PgpKeyScope;
  fingerprints: string[];
  includeRevoked: boolean;
  requireExpiration: boolean;
  now: Date;
}

function normalizeFingerprint(value: string): string {
  return value.replace(/[\s:]/g, '').toUpperCase();
}

function matchesFingerprintFilter(
  fingerprint: string,
  keyId: string,
  filters: string[],
): string | null {
  for (const filter of filters) {
    if (fingerprint === filter || keyId === filter || fingerprint.endsWith(filter)) {
      return filter;
    }
  }
  return null;
}

function toExpirationDate(exp: Date | number | null): Date | null {
  if (exp === null || exp === Infinity || exp === -Infinity) {
    return null;
  }
  if (exp instanceof Date) {
    return Number.isNaN(exp.getTime()) ? null : exp;
  }
  const date = new Date(exp);
  return Number.isNaN(date.getTime()) ? null : date;
}

export async function detectPgpKey(
  content: string,
  options: PgpKeyOptions,
): Promise<DetectedItem[]> {
  const { scope, includeRevoked, requireExpiration, now } = options;
  const filters = options.fingerprints.map(normalizeFingerprint).filter(Boolean);
  const matchedFilters = new Set<string>();

  let keys: openpgp.Key[];
  try {
    keys = await openpgp.readKeys({ armoredKeys: content });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse PGP public key: ${message}`);
  }

  if (keys.length === 0) {
    throw new Error('No PGP public keys found in source.');
  }

  const items: DetectedItem[] = [];

  for (const key of keys) {
    const primaryFp = key.getFingerprint().toUpperCase();
    const primaryKeyId = key.getKeyID().toHex().toUpperCase();
    const primaryRevoked = await key.isRevoked();

    if (scope === 'all' || scope === 'primary') {
      const matched =
        filters.length === 0
          ? 'all'
          : matchesFingerprintFilter(primaryFp, primaryKeyId, filters);

      if (matched !== null) {
        if (matched !== 'all') {
          matchedFilters.add(matched);
        }

        if (!primaryRevoked || includeRevoked) {
          const rawExp = await key.getExpirationTime();
          const expiresAt = toExpirationDate(rawExp);

          if (requireExpiration && expiresAt === null) {
            throw new Error(
              `PGP primary key ${primaryKeyId} (${primaryFp}) has no expiration date.`,
            );
          }

          items.push({
            label: `Primary key ${primaryKeyId}`,
            expiresAt,
            issueKey: primaryFp,
            details: {
              fingerprint: primaryFp,
              keyId: primaryKeyId,
              role: 'primary',
            },
          });
        }
      }
    }

    if (scope === 'all' || scope === 'subkeys') {
      const subkeyItems: DetectedItem[] = [];

      for (const subkey of key.getSubkeys()) {
        const subFp = subkey.getFingerprint().toUpperCase();
        const subKeyId = subkey.getKeyID().toHex().toUpperCase();
        const matched =
          filters.length === 0
            ? 'all'
            : matchesFingerprintFilter(subFp, subKeyId, filters);

        if (matched === null) {
          continue;
        }
        if (matched !== 'all') {
          matchedFilters.add(matched);
        }

        const latestBinding = subkey.bindingSignatures.at(-1);
        const subRevoked =
          subkey.revocationSignatures.length > 0 && latestBinding !== undefined
            ? await subkey.isRevoked(latestBinding, key.keyPacket)
            : false;
        if (subRevoked && !includeRevoked) {
          continue;
        }

        const rawExp = await subkey.getExpirationTime();
        const expiresAt = toExpirationDate(rawExp);

        if (requireExpiration && expiresAt === null) {
          throw new Error(`PGP subkey ${subKeyId} (${subFp}) has no expiration date.`);
        }

        subkeyItems.push({
          label: `Subkey ${subKeyId}`,
          expiresAt,
          issueKey: subFp,
          details: {
            fingerprint: subFp,
            keyId: subKeyId,
            role: 'subkey',
            primaryKeyId,
          },
        });
      }

      const nowMs = now.getTime();
      const hasActiveSubkey = subkeyItems.some(
        (item) => item.expiresAt === null || item.expiresAt.getTime() > nowMs,
      );

      for (const item of subkeyItems) {
        // When explicit fingerprints are not requested and at least one subkey is active,
        // already-expired subkeys only alert if an open tracking Issue already exists for them.
        if (
          filters.length === 0 &&
          hasActiveSubkey &&
          item.expiresAt !== null &&
          item.expiresAt.getTime() <= nowMs
        ) {
          item.alertExpiredOnlyIfOpen = true;
        }
        items.push(item);
      }
    }
  }

  for (const filter of filters) {
    if (!matchedFilters.has(filter)) {
      throw new Error(`Requested PGP key/fingerprint "${filter}" was not found in source.`);
    }
  }

  if (items.length === 0) {
    throw new Error('No matching active PGP keys or subkeys found to evaluate.');
  }

  return items;
}
