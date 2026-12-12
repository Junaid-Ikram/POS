/**
 * Activation Code Validation & Typo Normalizer (Client-Safe)
 */

export const CROCKFORD_ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ'; // 32 chars (no I, L, O, U)

/**
 * Computes a weighted checksum character over Crockford Base32 string.
 */
export function computeChecksum(input: string): string {
  let sum = 0;
  for (let i = 0; i < input.length; i++) {
    const char = input[i];
    const val = CROCKFORD_ALPHABET.indexOf(char);
    if (val !== -1) {
      sum = (sum * 3 + val * (i + 1)) % 32;
    }
  }
  return CROCKFORD_ALPHABET[sum];
}

/**
 * Normalizes user-typed activation code (strips dashes, spaces, fixes O/I/L/U).
 */
export function normalizeActivationCode(input: string): string {
  let cleaned = input.toUpperCase().trim().replace(/[^0-9A-Z]/g, '');
  if (cleaned.startsWith('BMT')) {
    cleaned = cleaned.slice(3);
  }
  return cleaned
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/U/g, 'V');
}

/**
 * Validates the checksum of a human activation code.
 */
export function validateActivationCode(code: string): boolean {
  const normalized = normalizeActivationCode(code);
  if (normalized.length !== 12) {
    return false;
  }
  const body = normalized.slice(0, 11);
  const providedChecksum = normalized[11];
  const expectedChecksum = computeChecksum(body);
  return providedChecksum === expectedChecksum;
}
