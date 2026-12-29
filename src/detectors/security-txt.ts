import type { DetectedItem } from '../core/types.js';

const PGP_SIGNED_HEADER = '-----BEGIN PGP SIGNED MESSAGE-----';
const PGP_SIGNATURE_HEADER = '-----BEGIN PGP SIGNATURE-----';
const RFC3339_TZ_RE = /(?:Z|[+-]\d{2}:\d{2})$/i;

function unwrapClearsignedText(content: string): string {
  const normalized = content.replace(/\r\n/g, '\n');
  const startIdx = normalized.indexOf(PGP_SIGNED_HEADER);
  if (startIdx === -1) {
    return normalized;
  }

  const afterHeader = normalized.slice(startIdx + PGP_SIGNED_HEADER.length);
  const bodyStartMatch = afterHeader.match(/\n\n/);
  if (!bodyStartMatch || bodyStartMatch.index === undefined) {
    throw new Error('Malformed PGP clearsigned security.txt: missing blank line before body.');
  }

  const bodyWithSig = afterHeader.slice(bodyStartMatch.index + 2);
  const sigIdx = bodyWithSig.indexOf(PGP_SIGNATURE_HEADER);
  if (sigIdx === -1) {
    throw new Error('Malformed PGP clearsigned security.txt: missing PGP signature block.');
  }

  return bodyWithSig
    .slice(0, sigIdx)
    .split('\n')
    .map((line) => (line.startsWith('- ') ? line.slice(2) : line))
    .join('\n');
}

export function detectSecurityTxt(content: string): DetectedItem[] {
  const body = unwrapClearsignedText(content);
  const lines = body.split('\n');
  const expiresValues: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) {
      continue;
    }

    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      continue;
    }

    const field = line.slice(0, colonIdx).trim().toLowerCase();
    if (field === 'expires') {
      expiresValues.push(line.slice(colonIdx + 1).trim());
    }
  }

  if (expiresValues.length === 0) {
    throw new Error('Missing required "Expires" field in security.txt (RFC 9116).');
  }

  if (expiresValues.length > 1) {
    throw new Error(
      `Multiple "Expires" fields found in security.txt (${expiresValues.length}); RFC 9116 requires exactly one.`,
    );
  }

  const rawValue = expiresValues[0]!;
  if (!RFC3339_TZ_RE.test(rawValue)) {
    throw new Error(
      `Invalid "Expires" timestamp "${rawValue}": must include a timezone offset or "Z" (RFC 3339).`,
    );
  }

  const parsed = new Date(rawValue);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid "Expires" timestamp "${rawValue}" in security.txt.`);
  }

  return [
    {
      label: 'security.txt Expires',
      expiresAt: parsed,
    },
  ];
}
