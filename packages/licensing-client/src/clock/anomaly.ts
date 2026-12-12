/**
 * Clock Tamper & Rollback Detection Utility
 */

export interface ClockStatus {
  isNormal: boolean;
  rollbackDetected: boolean;
  timeSkewMs: number;
  lastTrustedTimestamp: number;
  currentTimestamp: number;
}

export function checkClockIntegrity(
  lastTrustedTimestamp: number,
  currentTimestamp: number = Date.now(),
  allowedToleranceMs: number = 3600000 // 1 hour tolerance
): ClockStatus {
  const timeSkewMs = lastTrustedTimestamp - currentTimestamp;
  const rollbackDetected = currentTimestamp < lastTrustedTimestamp - allowedToleranceMs;

  return {
    isNormal: !rollbackDetected,
    rollbackDetected,
    timeSkewMs,
    lastTrustedTimestamp,
    currentTimestamp
  };
}
