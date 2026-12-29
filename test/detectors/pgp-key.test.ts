import * as openpgp from 'openpgp';
import { beforeAll, describe, expect, it } from 'vitest';
import { detectPgpKey, type PgpKeyOptions } from '../../src/detectors/pgp-key.js';

const BASE_OPTS: PgpKeyOptions = {
  scope: 'all',
  fingerprints: [],
  includeRevoked: false,
  requireExpiration: false,
  now: new Date(),
};

describe('detectPgpKey', () => {
  let expiringArmored: string;
  let primaryKeyId: string;
  let subkeyId: string;
  let nonExpiringArmored: string;

  beforeAll(async () => {
    const generated = await openpgp.generateKey({
      type: 'ecc',
      curve: 'ed25519Legacy',
      userIDs: [{ name: 'Test User', email: 'test@example.com' }],
      keyExpirationTime: 60 * 60 * 24 * 90, // 90 days
    });
    expiringArmored = generated.publicKey;

    const parsed = await openpgp.readKey({ armoredKey: expiringArmored });
    primaryKeyId = parsed.getKeyID().toHex().toUpperCase();
    subkeyId = parsed.getSubkeys()[0]!.getKeyID().toHex().toUpperCase();

    const noExp = await openpgp.generateKey({
      type: 'ecc',
      curve: 'ed25519Legacy',
      userIDs: [{ name: 'No Exp', email: 'noexp@example.com' }],
    });
    nonExpiringArmored = noExp.publicKey;
  });

  it('extracts expiration from primary key and subkeys', async () => {
    const items = await detectPgpKey(expiringArmored, BASE_OPTS);
    expect(items.length).toBeGreaterThanOrEqual(2);
    expect(items[0]?.label).toBe(`Primary key ${primaryKeyId}`);
    expect(items[0]?.expiresAt).toBeInstanceOf(Date);
    expect(items[1]?.label).toBe(`Subkey ${subkeyId}`);
  });

  it('supports key-scope=primary and key-scope=subkeys', async () => {
    const primaryOnly = await detectPgpKey(expiringArmored, { ...BASE_OPTS, scope: 'primary' });
    expect(primaryOnly).toHaveLength(1);
    expect(primaryOnly[0]?.details?.role).toBe('primary');

    const subkeysOnly = await detectPgpKey(expiringArmored, { ...BASE_OPTS, scope: 'subkeys' });
    expect(subkeysOnly).toHaveLength(1);
    expect(subkeysOnly[0]?.details?.role).toBe('subkey');
  });

  it('filters by specific key ID / fingerprint and throws if not found', async () => {
    const filtered = await detectPgpKey(expiringArmored, {
      ...BASE_OPTS,
      fingerprints: [subkeyId],
    });
    expect(filtered).toHaveLength(1);
    expect(filtered[0]?.details?.keyId).toBe(subkeyId);

    await expect(
      detectPgpKey(expiringArmored, { ...BASE_OPTS, fingerprints: ['DEADBEEF12345678'] }),
    ).rejects.toThrow('was not found');
  });

  it('handles non-expiring keys according to requireExpiration', async () => {
    const allowed = await detectPgpKey(nonExpiringArmored, {
      ...BASE_OPTS,
      requireExpiration: false,
    });
    expect(allowed[0]?.expiresAt).toBeNull();

    await expect(
      detectPgpKey(nonExpiringArmored, { ...BASE_OPTS, requireExpiration: true }),
    ).rejects.toThrow('has no expiration date');
  });

  it('throws on invalid PGP input', async () => {
    await expect(detectPgpKey('not a pgp key', BASE_OPTS)).rejects.toThrow(
      'Failed to parse PGP public key',
    );
  });
});
