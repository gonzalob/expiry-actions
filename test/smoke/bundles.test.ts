import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as openpgp from 'openpgp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const ACTIONS = [
  'security-txt',
  'pgp-key',
  'verifiable-credential',
  'did-configuration',
] as const;

describe('compiled action bundles (.cjs)', () => {
  let tmpDir: string;
  let secPath: string;
  let pgpPath: string;
  let vcPath: string;
  let didConfigPath: string;

  beforeAll(async () => {
    const missingBundle = ACTIONS.some(
      (name) => !existsSync(path.resolve(name, 'dist', 'index.cjs')),
    );
    if (missingBundle) {
      const buildRes = spawnSync('node', [path.resolve('scripts', 'build.mjs')], {
        encoding: 'utf8',
      });
      if (buildRes.status !== 0) {
        throw new Error(`Build failed:\n${buildRes.stderr}\n${buildRes.stdout}`);
      }
    }

    tmpDir = mkdtempSync(path.join(os.tmpdir(), 'expiry-smoke-'));

    secPath = path.join(tmpDir, 'security.txt');
    writeFileSync(secPath, 'Contact: mailto:sec@example.com\nExpires: 2027-01-10T00:00:00Z\n');

    pgpPath = path.join(tmpDir, 'pgp-key.asc');
    const { publicKey } = await openpgp.generateKey({
      type: 'ecc',
      curve: 'ed25519Legacy',
      userIDs: [{ name: 'Smoke', email: 'smoke@example.com' }],
      keyExpirationTime: 60 * 60 * 24 * 20,
    });
    writeFileSync(pgpPath, publicKey);

    vcPath = path.join(tmpDir, 'whois.vp.json');
    writeFileSync(
      vcPath,
      JSON.stringify({
        type: ['VerifiablePresentation'],
        verifiableCredential: [
          {
            id: 'urn:uuid:smoke-1',
            type: ['VerifiableCredential', 'DomainLinkageCredential'],
            validUntil: '2027-06-01T00:00:00Z',
          },
        ],
      }),
    );

    const jwtHeader = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT' })).toString(
      'base64url',
    );
    const jwtBody = Buffer.from(
      JSON.stringify({
        exp: Math.floor(new Date('2027-09-01T00:00:00Z').getTime() / 1000),
      }),
    ).toString('base64url');

    didConfigPath = path.join(tmpDir, 'did-configuration.json');
    writeFileSync(
      didConfigPath,
      JSON.stringify({
        '@context': 'https://identity.foundation/.well-known/did-configuration/v1',
        linked_dids: [`${jwtHeader}.${jwtBody}.sig`],
      }),
    );
  });

  afterAll(() => {
    if (tmpDir) {
      rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  function runBundle(action: (typeof ACTIONS)[number], envVars: Record<string, string>) {
    const outFile = path.join(tmpDir, `${action}-output.txt`);
    const sumFile = path.join(tmpDir, `${action}-summary.md`);
    writeFileSync(outFile, '');
    writeFileSync(sumFile, '');

    const res = spawnSync('node', [path.resolve(action, 'dist', 'index.cjs')], {
      env: {
        ...process.env,
        ...envVars,
        GITHUB_OUTPUT: outFile,
        GITHUB_STEP_SUMMARY: sumFile,
      },
      encoding: 'utf8',
    });

    return {
      status: res.status,
      stdout: res.stdout,
      stderr: res.stderr,
      outputs: readFileSync(outFile, 'utf8'),
      summary: readFileSync(sumFile, 'utf8'),
    };
  }

  it('runs security-txt/dist/index.cjs end-to-end', () => {
    const res = runBundle('security-txt', {
      INPUT_SOURCE: secPath,
      'INPUT_WARN-DAYS': '30',
      'INPUT_CRITICAL-DAYS': '7',
    });
    expect(res.status, res.stderr).toBe(0);
    expect(res.outputs).toContain('status<<');
    expect(res.summary).toContain('Expiry Check: security-txt');
  });

  it('runs pgp-key/dist/index.cjs end-to-end', () => {
    const res = runBundle('pgp-key', {
      INPUT_SOURCE: pgpPath,
      'INPUT_WARN-DAYS': '30',
      'INPUT_KEY-SCOPE': 'all',
      'INPUT_INCLUDE-REVOKED': 'false',
      'INPUT_REQUIRE-EXPIRATION': 'false',
    });
    expect(res.status, res.stderr).toBe(0);
    expect(res.outputs).toContain('status<<');
    expect(res.summary).toContain('Expiry Check: pgp-key');
  });

  it('runs verifiable-credential/dist/index.cjs end-to-end', () => {
    const res = runBundle('verifiable-credential', {
      INPUT_SOURCE: vcPath,
      'INPUT_WARN-DAYS': '30',
      'INPUT_REQUIRE-EXPIRATION': 'true',
    });
    expect(res.status, res.stderr).toBe(0);
    expect(res.outputs).toContain('status<<');
    expect(res.summary).toContain('Expiry Check: verifiable-credential');
  });

  it('runs did-configuration/dist/index.cjs end-to-end', () => {
    const res = runBundle('did-configuration', {
      INPUT_SOURCE: didConfigPath,
      'INPUT_WARN-DAYS': '30',
      'INPUT_REQUIRE-EXPIRATION': 'true',
    });
    expect(res.status, res.stderr).toBe(0);
    expect(res.outputs).toContain('status<<');
    expect(res.summary).toContain('Expiry Check: did-configuration');
  });
});
