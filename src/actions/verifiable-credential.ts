import * as core from '@actions/core';
import { runExpiryAction } from '../core/runner.js';
import { detectVerifiableCredential } from '../detectors/verifiable-credential.js';

void runExpiryAction({
  detector: 'verifiable-credential',
  detect: (content) => {
    const requireExpiration = core.getBooleanInput('require-expiration');
    return detectVerifiableCredential(content, { requireExpiration });
  },
});
