import { createHmac, timingSafeEqual } from 'node:crypto';

export class SyncAuth {
  /**
   * Generates a deterministic HMAC SHA-256 signature for a sync envelope payload.
   */
  public static signPayload(payloadJson: string, secretKey: string): string {
    return createHmac('sha256', secretKey)
      .update(payloadJson)
      .digest('hex');
  }

  /**
   * Timing-safe verification of the signature.
   */
  public static verifySignature(
    payloadJson: string,
    signature: string,
    secretKey: string
  ): boolean {
    if (!signature) return false;
    try {
      const expected = createHmac('sha256', secretKey)
        .update(payloadJson)
        .digest('hex');

      const sigBuf = Buffer.from(signature, 'hex');
      const expBuf = Buffer.from(expected, 'hex');

      if (sigBuf.length !== expBuf.length) return false;
      return timingSafeEqual(sigBuf, expBuf);
    } catch {
      return false;
    }
  }
}

