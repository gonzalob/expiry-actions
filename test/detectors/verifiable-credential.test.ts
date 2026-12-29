import { describe, expect, it } from 'vitest';
import { detectVerifiableCredential } from '../../src/detectors/verifiable-credential.js';

function makeJwt(payload: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString(
    'base64url',
  );
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  return `${header}.${body}.fake-signature`;
}

describe('detectVerifiableCredential', () => {
  it('parses W3C VC v2.0 validUntil and StatusList credentials', () => {
    const vc = JSON.stringify({
      '@context': ['https://www.w3.org/ns/credentials/v2'],
      id: 'https://example.com/status/1',
      type: ['VerifiableCredential', 'BitstringStatusListCredential'],
      validUntil: '2027-04-01T00:00:00Z',
    });

    const items = detectVerifiableCredential(vc, { requireExpiration: true });
    expect(items).toHaveLength(1);
    expect(items[0]?.label).toContain('BitstringStatusListCredential');
    expect(items[0]?.expiresAt?.toISOString()).toBe('2027-04-01T00:00:00.000Z');
  });

  it('parses W3C VP with nested JSON-LD VC (v1.1) and nested VC-JWT', () => {
    const nestedJwt = makeJwt({
      jti: 'urn:uuid:jwt-1',
      exp: Math.floor(new Date('2027-05-01T00:00:00Z').getTime() / 1000),
      vc: {
        type: ['VerifiableCredential', 'DomainLinkageCredential'],
        expirationDate: '2027-05-01T00:00:00Z',
      },
    });

    const vp = JSON.stringify({
      type: ['VerifiablePresentation'],
      verifiableCredential: [
        {
          id: 'urn:uuid:vc-1',
          type: ['VerifiableCredential', 'IdentityCredential'],
          expirationDate: '2027-02-01T00:00:00Z',
        },
        nestedJwt,
      ],
    });

    const items = detectVerifiableCredential(vp, { requireExpiration: true });
    // JWT exp equals vc.expirationDate so it is deduplicated to 1 item
    expect(items).toHaveLength(2);
    expect(items[0]?.expiresAt?.toISOString()).toBe('2027-02-01T00:00:00.000Z');
    expect(items[1]?.expiresAt?.toISOString()).toBe('2027-05-01T00:00:00.000Z');
  });

  it('parses standalone SD-JWT with disclosure suffix', () => {
    const sdJwt = `${makeJwt({
      exp: Math.floor(new Date('2027-07-01T00:00:00Z').getTime() / 1000),
    })}~disclosure1~`;

    const items = detectVerifiableCredential(sdJwt, { requireExpiration: true });
    expect(items).toHaveLength(1);
    expect(items[0]?.expiresAt?.toISOString()).toBe('2027-07-01T00:00:00.000Z');
  });

  it('extracts proof.expires from VPs and VCs (single object or array)', () => {
    const vp = JSON.stringify({
      type: ['VerifiablePresentation'],
      proof: {
        type: 'DataIntegrityProof',
        expires: '2027-06-26T22:49:51.825Z',
      },
      verifiableCredential: [
        {
          id: 'urn:uuid:vc-1',
          type: ['VerifiableCredential', 'DomainLinkageCredential'],
          validUntil: '2028-03-22T22:34:51.059Z',
        },
      ],
    });

    const items = detectVerifiableCredential(vp, { requireExpiration: true });
    expect(items).toHaveLength(2);
    expect(items[0]?.label).toBe('VerifiablePresentation [proof.expires]');
    expect(items[0]?.expiresAt?.toISOString()).toBe('2027-06-26T22:49:51.825Z');
    expect(items[1]?.expiresAt?.toISOString()).toBe('2028-03-22T22:34:51.059Z');
  });

  it('handles missing expiration based on requireExpiration', () => {
    const vc = JSON.stringify({ type: ['VerifiableCredential'] });
    expect(() => detectVerifiableCredential(vc, { requireExpiration: true })).toThrow(
      'No expiration field',
    );

    const optional = detectVerifiableCredential(vc, { requireExpiration: false });
    expect(optional[0]?.expiresAt).toBeNull();
  });

  it('throws on invalid JSON/JWT content', () => {
    expect(() =>
      detectVerifiableCredential('<<<invalid>>>', { requireExpiration: true }),
    ).toThrow('Failed to parse Verifiable Credential');
  });
});
