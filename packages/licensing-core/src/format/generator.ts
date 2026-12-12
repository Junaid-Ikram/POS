import * as crypto from 'node:crypto';
import { CROCKFORD_ALPHABET, computeChecksum } from '../../../licensing-client/src/format/validator.ts';

/**
 * Generates a new random human activation code: BMT-XXXX-XXXX-XXXX
 * Authority-only function (merchants/cashiers do not generate codes).
 */
export function generateActivationCode(): string {
  let body = '';
  const randomBytes = crypto.randomBytes(11);

  for (let i = 0; i < 11; i++) {
    body += CROCKFORD_ALPHABET[randomBytes[i] % CROCKFORD_ALPHABET.length];
  }

  const checksumChar = computeChecksum(body);
  const fullCode = body + checksumChar;

  return `BMT-${fullCode.slice(0, 4)}-${fullCode.slice(4, 8)}-${fullCode.slice(8, 12)}`;
}
