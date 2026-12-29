import type { DetectedItem } from '../core/types.js';

export interface VerifiableCredentialOptions {
  requireExpiration: boolean;
}

const JWT_RE = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$/;

function parseIsoDate(raw: unknown, fieldName: string, contextLabel: string): Date {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new Error(`Invalid "${fieldName}" value in ${contextLabel}: expected ISO 8601 string.`);
  }
  const date = new Date(raw);
  if (Number.isNaN(date.getTime())) {
    throw new Error(`Invalid "${fieldName}" timestamp "${raw}" in ${contextLabel}.`);
  }
  return date;
}

function getDocumentLabel(obj: Record<string, unknown>, fallback: string): string {
  const types = Array.isArray(obj.type)
    ? obj.type.filter((t): t is string => typeof t === 'string')
    : typeof obj.type === 'string'
      ? [obj.type]
      : [];

  const specificType =
    types.find(
      (t) => t !== 'VerifiableCredential' && t !== 'VerifiablePresentation',
    ) ??
    types[0] ??
    fallback;

  const id = typeof obj.id === 'string' && obj.id.trim().length > 0 ? obj.id.trim() : null;
  return id ? `${specificType} (${id})` : specificType;
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const coreJwt = token.split('~')[0] ?? token;
  const parts = coreJwt.split('.');
  if (parts.length !== 3 || !parts[1]) {
    throw new Error('Malformed JWT: expected 3 dot-separated segments.');
  }

  let decoded: string;
  try {
    decoded = Buffer.from(parts[1], 'base64url').toString('utf8');
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to base64url-decode JWT payload: ${message}`);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(decoded);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse JWT payload as JSON: ${message}`);
  }

  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) {
    throw new Error('JWT payload must be a JSON object.');
  }

  return payload as Record<string, unknown>;
}

export function extractCredentialEntry(
  entry: unknown,
  fallbackLabel: string,
  items: DetectedItem[],
): void {
  if (typeof entry === 'string') {
    extractFromJwt(entry.trim(), fallbackLabel, items);
  } else if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
    extractFromObject(entry as Record<string, unknown>, fallbackLabel, items);
  } else {
    throw new Error(`Invalid credential entry in ${fallbackLabel}: expected JWT string or JSON object.`);
  }
}

function extractFromObject(
  obj: Record<string, unknown>,
  fallbackLabel: string,
  items: DetectedItem[],
): void {
  const label = getDocumentLabel(obj, fallbackLabel);

  if (obj.validUntil !== undefined) {
    items.push({
      label: `${label} [validUntil]`,
      expiresAt: parseIsoDate(obj.validUntil, 'validUntil', label),
    });
  }

  if (obj.expirationDate !== undefined) {
    items.push({
      label: `${label} [expirationDate]`,
      expiresAt: parseIsoDate(obj.expirationDate, 'expirationDate', label),
    });
  }

  if (obj.proof !== undefined) {
    const proofs = Array.isArray(obj.proof) ? obj.proof : [obj.proof];
    proofs.forEach((proof, index) => {
      if (typeof proof === 'object' && proof !== null && !Array.isArray(proof)) {
        const proofObj = proof as Record<string, unknown>;
        if (proofObj.expires !== undefined) {
          const suffix = proofs.length > 1 ? `proof[${index}].expires` : 'proof.expires';
          items.push({
            label: `${label} [${suffix}]`,
            expiresAt: parseIsoDate(proofObj.expires, suffix, label),
          });
        }
      }
    });
  }

  if (obj.verifiableCredential !== undefined) {
    const nested = Array.isArray(obj.verifiableCredential)
      ? obj.verifiableCredential
      : [obj.verifiableCredential];

    nested.forEach((entry, index) => {
      extractCredentialEntry(entry, `verifiableCredential[${index}]`, items);
    });
  }
}

function extractFromJwt(
  token: string,
  fallbackLabel: string,
  items: DetectedItem[],
): void {
  const payload = decodeJwtPayload(token);
  const jwtId =
    typeof payload.jti === 'string' && payload.jti.trim().length > 0
      ? `JWT (${payload.jti.trim()})`
      : fallbackLabel;

  let expDate: Date | null = null;
  if (payload.exp !== undefined) {
    if (typeof payload.exp !== 'number' || !Number.isFinite(payload.exp)) {
      throw new Error(`Invalid JWT "exp" claim in ${jwtId}: expected numeric timestamp.`);
    }
    expDate = new Date(payload.exp * 1000);
    items.push({
      label: `${jwtId} [exp]`,
      expiresAt: expDate,
    });
  }

  const beforeNested = items.length;
  extractFromObject(payload, jwtId, items);

  if (typeof payload.vc === 'object' && payload.vc !== null && !Array.isArray(payload.vc)) {
    extractFromObject(payload.vc as Record<string, unknown>, `${jwtId} vc`, items);
  }

  if (typeof payload.vp === 'object' && payload.vp !== null && !Array.isArray(payload.vp)) {
    extractFromObject(payload.vp as Record<string, unknown>, `${jwtId} vp`, items);
  }

  // Avoid duplicate entries if nested vc/vp had the same second-precision timestamp as JWT exp
  if (expDate !== null && items.length > beforeNested) {
    const expSec = Math.floor(expDate.getTime() / 1000);
    const firstExpIdx = beforeNested - 1;
    const hasIdenticalNested = items
      .slice(beforeNested)
      .some((item) => item.expiresAt !== null && Math.floor(item.expiresAt.getTime() / 1000) === expSec);
    if (hasIdenticalNested && items[firstExpIdx]) {
      items.splice(firstExpIdx, 1);
    }
  }
}

function isJwtString(value: string): boolean {
  const coreJwt = value.split('~')[0] ?? value;
  return JWT_RE.test(coreJwt);
}

export function detectVerifiableCredential(
  content: string,
  options: VerifiableCredentialOptions,
): DetectedItem[] {
  const { requireExpiration } = options;
  const trimmed = content.trim();

  if (trimmed.length === 0) {
    throw new Error('Verifiable Credential source is empty.');
  }

  const items: DetectedItem[] = [];

  if (isJwtString(trimmed)) {
    extractFromJwt(trimmed, 'VC-JWT', items);
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      throw new Error(`Failed to parse Verifiable Credential as JSON or JWT: ${message}`);
    }

    if (typeof parsed === 'string' && isJwtString(parsed.trim())) {
      extractFromJwt(parsed.trim(), 'VC-JWT', items);
    } else if (Array.isArray(parsed)) {
      parsed.forEach((entry, index) => {
        if (typeof entry === 'string' && isJwtString(entry.trim())) {
          extractFromJwt(entry.trim(), `credential[${index}]`, items);
        } else if (typeof entry === 'object' && entry !== null && !Array.isArray(entry)) {
          extractFromObject(entry as Record<string, unknown>, `credential[${index}]`, items);
        }
      });
    } else if (typeof parsed === 'object' && parsed !== null) {
      extractFromObject(parsed as Record<string, unknown>, 'VerifiableCredential', items);
    } else {
      throw new Error('Verifiable Credential JSON must be an object, array, or JWT string.');
    }
  }

  if (items.length === 0) {
    if (requireExpiration) {
      throw new Error(
        'No expiration field ("validUntil", "expirationDate", or JWT "exp") found in Verifiable Credential/Presentation.',
      );
    }
    return [
      {
        label: 'VerifiableCredential',
        expiresAt: null,
      },
    ];
  }

  return items;
}
