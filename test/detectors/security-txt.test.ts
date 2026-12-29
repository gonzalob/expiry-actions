import { describe, expect, it } from 'vitest';
import { detectSecurityTxt } from '../../src/detectors/security-txt.js';

describe('detectSecurityTxt', () => {
  it('parses a standard RFC 9116 security.txt', () => {
    const content = `
# Security contact
Contact: mailto:security@example.com
Expires: 2027-03-15T12:00:00Z
Preferred-Languages: en, es
`;
    const items = detectSecurityTxt(content);
    expect(items).toHaveLength(1);
    expect(items[0]?.expiresAt?.toISOString()).toBe('2027-03-15T12:00:00.000Z');
  });

  it('parses a PGP clearsigned security.txt', () => {
    const content = `-----BEGIN PGP SIGNED MESSAGE-----
Hash: SHA512

Contact: mailto:security@example.com
Expires: 2027-06-01T00:00:00+02:00
-----BEGIN PGP SIGNATURE-----

iQIzBAEBCgAdFiEEfakeSignatureData
-----END PGP SIGNATURE-----
`;
    const items = detectSecurityTxt(content);
    expect(items).toHaveLength(1);
    expect(items[0]?.expiresAt?.toISOString()).toBe('2027-05-31T22:00:00.000Z');
  });

  it('throws when Expires is missing', () => {
    expect(() => detectSecurityTxt('Contact: mailto:security@example.com\n')).toThrow(
      'Missing required "Expires"',
    );
  });

  it('throws when multiple Expires fields exist', () => {
    const content = `
Expires: 2027-01-01T00:00:00Z
Expires: 2027-06-01T00:00:00Z
`;
    expect(() => detectSecurityTxt(content)).toThrow('Multiple "Expires"');
  });

  it('throws when Expires has no timezone offset', () => {
    expect(() => detectSecurityTxt('Expires: 2027-01-01T00:00:00\n')).toThrow(
      'timezone offset',
    );
  });
});
