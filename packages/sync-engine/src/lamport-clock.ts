/**
 * Lamport Logical Clock
 * Provides causal ordering across multiple offline-capable counter terminals.
 */
export class LamportClock {
  private counter: number;

  constructor(initialValue: number = 0) {
    this.counter = initialValue;
  }

  /**
   * Increments the clock for a local action (e.g. sale completed).
   */
  public tick(): number {
    this.counter += 1;
    return this.counter;
  }

  /**
   * Advances the clock when witnessing an incoming message from a peer.
   * L(c) = max(L(local), L(incoming)) + 1
   */
  public witness(incomingTime: number): number {
    this.counter = Math.max(this.counter, incomingTime) + 1;
    return this.counter;
  }

  public getTime(): number {
    return this.counter;
  }

  public setTime(time: number): void {
    this.counter = Math.max(this.counter, time);
  }
}

