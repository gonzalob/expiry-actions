import { runExpiryAction } from '../core/runner.js';
import { detectSecurityTxt } from '../detectors/security-txt.js';

void runExpiryAction({
  detector: 'security-txt',
  detect: (content) => detectSecurityTxt(content),
});
