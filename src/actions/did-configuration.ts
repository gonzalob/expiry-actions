import * as core from '@actions/core';
import { runExpiryAction } from '../core/runner.js';
import { detectDidConfiguration } from '../detectors/did-configuration.js';

void runExpiryAction({
  detector: 'did-configuration',
  detect: (content) => {
    const requireExpiration = core.getBooleanInput('require-expiration');
    return detectDidConfiguration(content, { requireExpiration });
  },
});
