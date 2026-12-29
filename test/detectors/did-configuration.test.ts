import { describe, expect, it } from 'vitest';
import { detectDidConfiguration } from '../../src/detectors/did-configuration.js';

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.fake-signature`;
}

describe('detectDidConfiguration', () => {
  it('parses DIF did-configuration.json with JWT and JSON-LD linked_dids', () => {
    const linkedJwt = makeJwt({
      iss: 'did:web:example.com',
      exp: Math.floor(new Date('2027-09-01T00:00:00Z').getTime() / 1000),
      vc: {
        type: ['VerifiableCredential', 'DomainLinkageCredential'],
        expirationDate: '2027-09-01T00:00:00.123Z',
      },
    });

    const content = JSON.stringify({
      '@context': 'https://identity.foundation/.well-known/did-configuration/v1',
      linked_dids: [
        linkedJwt,
        {
          id: 'urn:uuid:dl-2',
          type: ['VerifiableCredential', 'DomainLinkageCredential'],
          validUntil: '2027-10-01T00:00:00Z',
        },
      ],
    });

    const items = detectDidConfiguration(content, { requireExpiration: true });
    expect(items).toHaveLength(2);
    expect(items[0]?.expiresAt?.toISOString()).toBe('2027-09-01T00:00:00.123Z');
    expect(items[1]?.expiresAt?.toISOString()).toBe('2027-10-01T00:00:00.000Z');
  });

  it('throws when linked_dids is missing or empty', () => {
    expect(() =>
      detectDidConfiguration(JSON.stringify({ '@context': 'https://example.com' }), {
        requireExpiration: true,
      }),
    ).toThrow('missing non-empty "linked_dids"');

    expect(() =>
      detectDidConfiguration(JSON.stringify({ linked_dids: [] }), {
        requireExpiration: true,
      }),
    ).toThrow('missing non-empty "linked_dids"');
  });

  it('throws on invalid JSON', () => {
    expect(() =>
      detectDidConfiguration('not-json', { requireExpiration: true }),
    ).toThrow('Failed to parse did-configuration.json');
  });
});
