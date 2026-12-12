# RFC 8785 JSON Canonicalization Scheme (JCS) — Billmate Licensing

## 1. Purpose
This document specifies the exact **JSON Canonicalization Scheme (JCS - RFC 8785)** rules applied before cryptographic signing and verification in the **Billmate Licensing Subsystem**.

## 2. The Deterministic Canonicalization Problem
Standard `JSON.stringify()` does **not** guarantee deterministic output:
- Property keys can be ordered arbitrarily (`{"a":1,"b":2}` vs `{"b":2,"a":1}`).
- Whitespace and line breaks can vary across platforms (`\r\n` vs `\n`).
- Floating-point numbers can format differently (`1.0` vs `1`, `1e-6` vs `0.000001`).
- Unicode characters can have multiple valid encodings (NFC vs NFD normalization).

Without canonicalization, two logically identical JSON objects produce different SHA-512 hashes, breaking cryptographic signature verification.

## 3. RFC 8785 Canonicalization Rules
1. **Lexicographical Key Ordering**: Object property keys are sorted lexicographically by their UTF-16 code units.
2. **Zero Whitespace**: No spaces, tabs, or newlines outside of string literal values (delimiters are strictly `,` and `:`).
3. **ECMAScript Number Serialization**: Numbers are formatted using standard ECMAScript `7.1.12.1 ToString Applied to the Number Type` (e.g. integer `10`, no trailing `.0`).
4. **Unicode Escape Sequences**: Only structural control characters (`"`, `\`, and U+0000 through U+001F) are escaped; other Unicode characters are preserved in UTF-8 without escaping.

## 4. JCS Implementation (`packages/licensing/src/canonicalization/jcs.ts`)

```typescript
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    const elements = value.map((item) => canonicalizeJson(item));
    return `[${elements.join(',')}]`;
  }

  const obj = value as Record<string, unknown>;
  const sortedKeys = Object.keys(obj).sort();
  const pairs: string[] = [];

  for (const key of sortedKeys) {
    const val = obj[key];
    if (val !== undefined && typeof val !== 'function' && typeof val !== 'symbol') {
      pairs.push(`${JSON.stringify(key)}:${canonicalizeJson(val)}`);
    }
  }

  return `{${pairs.join(',')}}`;
}
```

## 5. Cross-Platform Test Vectors
- Input: `{"plan":"pro","max_devices":5,"features":["pos","inventory"]}`
- Canonical Output: `{"features":["pos","inventory"],"max_devices":5,"plan":"pro"}`
- Test suites in `packages/licensing/tests/canonicalization.test.ts` verify parity against RFC 8785 official reference fixtures.
