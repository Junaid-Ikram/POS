import type { InventoryDeltaPayload } from './types.ts';

export interface StockLevelSnapshot {
  storeId: string;
  productId: string;
  currentStock: number;
}

/**
 * Commutative Conflict-Free Replicated Data Type (CRDT) Resolver for Stock.
 * Guaranteed to reach identical stock levels regardless of message arrival order.
 */
export class InventoryDeltaResolver {
  /**
   * Applies an incoming signed delta (+/- quantity) to the current stock.
   */
  public static applyDelta(
    currentStock: number,
    delta: InventoryDeltaPayload
  ): number {
    return currentStock + delta.deltaQty;
  }

  /**
   * Commutative aggregation of a batch of deltas.
   * Order of execution does not alter the mathematical outcome.
   */
  public static aggregateDeltas(
    initialStock: number,
    deltas: InventoryDeltaPayload[]
  ): number {
    return deltas.reduce((acc, d) => acc + d.deltaQty, initialStock);
  }
}

