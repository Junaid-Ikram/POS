/**
 * Sliding Window Rate Limiter for Activation Endpoints
 * Limits failed activation attempts to 5 per 10-minute window per IP / Device.
 */

export interface RateLimitStatus {
  isAllowed: boolean;
  remainingAttempts: number;
  retryAfterSeconds: number;
}

interface AttemptRecord {
  timestamps: number[];
}

export class SlidingWindowRateLimiter {
  private attempts: Map<string, AttemptRecord> = new Map();
  private maxAttempts: number;
  private windowMs: number;

  constructor(maxAttempts: number = 5, windowMs: number = 600000) {
    this.maxAttempts = maxAttempts;
    this.windowMs = windowMs;
  }

  /**
   * Checks if an identifier (IP / Device ID) is within permitted rate limits.
   */
  public check(identifier: string): RateLimitStatus {
    const now = Date.now();
    const record = this.attempts.get(identifier) || { timestamps: [] };

    // Clean up timestamps outside the sliding window
    record.timestamps = record.timestamps.filter((ts) => now - ts < this.windowMs);
    this.attempts.set(identifier, record);

    if (record.timestamps.length >= this.maxAttempts) {
      const oldestTimestamp = record.timestamps[0];
      const retryAfterSeconds = Math.ceil((oldestTimestamp + this.windowMs - now) / 1000);
      return {
        isAllowed: false,
        remainingAttempts: 0,
        retryAfterSeconds: Math.max(1, retryAfterSeconds)
      };
    }

    return {
      isAllowed: true,
      remainingAttempts: this.maxAttempts - record.timestamps.length,
      retryAfterSeconds: 0
    };
  }

  /**
   * Records a failed attempt for an identifier.
   */
  public recordFailure(identifier: string): void {
    const now = Date.now();
    const record = this.attempts.get(identifier) || { timestamps: [] };
    record.timestamps.push(now);
    this.attempts.set(identifier, record);
  }

  /**
   * Resets rate limit upon successful activation.
   */
  public reset(identifier: string): void {
    this.attempts.delete(identifier);
  }
}
