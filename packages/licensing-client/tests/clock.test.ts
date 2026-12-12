import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { checkClockIntegrity } from '../src/clock/anomaly.ts';

describe('Clock Integrity & Rollback Detection (Client)', () => {
  it('should detect normal forward time progression', () => {
    const lastTrusted = 1756660000000;
    const current = lastTrusted + 60000;
    const status = checkClockIntegrity(lastTrusted, current);
    assert.equal(status.isNormal, true);
    assert.equal(status.rollbackDetected, false);
  });

  it('should tolerate minor backward timezone jitter within 1 hour', () => {
    const lastTrusted = 1756660000000;
    const current = lastTrusted - 1800000;
    const status = checkClockIntegrity(lastTrusted, current);
    assert.equal(status.isNormal, true);
    assert.equal(status.rollbackDetected, false);
  });

  it('should detect significant clock rollback (> 1 hour backward)', () => {
    const lastTrusted = 1756660000000;
    const current = lastTrusted - 7200000;
    const status = checkClockIntegrity(lastTrusted, current);
    assert.equal(status.isNormal, false);
    assert.equal(status.rollbackDetected, true);
  });
});
