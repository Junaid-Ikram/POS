import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeJson } from '../src/canonicalization/jcs.ts';

describe('RFC 8785 JSON Canonicalization Scheme (JCS)', () => {
  it('should sort object keys lexicographically', () => {
    const raw = { z: 1, a: 2, m: 3 };
    const canonical = canonicalizeJson(raw);
    assert.equal(canonical, '{"a":2,"m":3,"z":1}');
  });

  it('should sort nested object keys recursively', () => {
    const raw = {
      user: { name: 'Ali', id: '123' },
      plan: 'pro'
    };
    const canonical = canonicalizeJson(raw);
    assert.equal(canonical, '{"plan":"pro","user":{"id":"123","name":"Ali"}}');
  });

  it('should preserve array element order', () => {
    const raw = { list: [3, 1, 2] };
    const canonical = canonicalizeJson(raw);
    assert.equal(canonical, '{"list":[3,1,2]}');
  });

  it('should eliminate whitespace outside string literals', () => {
    const raw = { message: 'hello world', count: 42 };
    const canonical = canonicalizeJson(raw);
    assert.equal(canonical, '{"count":42,"message":"hello world"}');
  });

  it('should discard undefined and function values', () => {
    const raw = {
      valid: true,
      hidden: undefined,
      fn: () => {}
    };
    const canonical = canonicalizeJson(raw);
    assert.equal(canonical, '{"valid":true}');
  });
});
