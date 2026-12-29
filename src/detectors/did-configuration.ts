import type { DetectedItem } from '../core/types.js';
import { extractCredentialEntry } from './verifiable-credential.js';

export interface DidConfigurationOptions {
  requireExpiration: boolean;
}

export function detectDidConfiguration(
  content: string,
  options: DidConfigurationOptions,
): DetectedItem[] {
  const { requireExpiration } = options;
  const trimmed = content.trim();

  if (trimmed.length === 0) {
    throw new Error('DID Configuration source is empty.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(`Failed to parse did-configuration.json as JSON: ${message}`);
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('did-configuration.json must be a JSON object.');
  }

  const record = parsed as Record<string, unknown>;
  if (!Array.isArray(record.linked_dids) || record.linked_dids.length === 0) {
    throw new Error(
      'Invalid did-configuration.json: missing non-empty "linked_dids" array.',
    );
  }

  const items: DetectedItem[] = [];
  record.linked_dids.forEach((entry, index) => {
    extractCredentialEntry(entry, `linked_dids[${index}]`, items);
  });

  if (items.length === 0) {
    if (requireExpiration) {
      throw new Error(
        'No expiration field ("exp", "validUntil", "expirationDate", or "proof.expires") found in did-configuration.json linked_dids.',
      );
    }
    return [
      {
        label: 'did-configuration.json',
        expiresAt: null,
      },
    ];
  }

  return items;
}
