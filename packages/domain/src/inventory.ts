import {
  InventoryMovementType,
  type InventoryMovement,
  type ProductBatch
} from '../../shared-types/src/index.ts';

export interface BatchDepletionAllocation {
  batchId: string;
  batchNumber: string;
  expiryDate: string;
  depletedQuantity: number;
  unitCostCents: number;
  totalCostCents: number;
}

export interface FIFODepletionResult {
  isFullyFulfilled: boolean;
  requestedQuantity: number;
  fulfilledQuantity: number;
  unfulfilledQuantity: number;
  totalCogsCents: number;
  allocations: BatchDepletionAllocation[];
  updatedBatches: { batchId: string; newRemainingQty: number }[];
}

export class InventoryEngine {
  /**
   * Automatically allocates stock from product batches using First-In, First-Out (Earliest Expiry First).
   */
  public static allocateFIFOBatches(
    batches: ProductBatch[],
    requestedQuantity: number
  ): FIFODepletionResult {
    if (requestedQuantity <= 0) {
      return {
        isFullyFulfilled: true,
        requestedQuantity: 0,
        fulfilledQuantity: 0,
        unfulfilledQuantity: 0,
        totalCogsCents: 0,
        allocations: [],
        updatedBatches: []
      };
    }

    // Sort valid non-recalled batches by expiry date ascending
    const sorted = [...batches]
      .filter((b) => !b.isRecalled && b.remainingQty > 0)
      .sort((a, b) => new Date(a.expiryDate).getTime() - new Date(b.expiryDate).getTime());

    let remainingNeeded = requestedQuantity;
    let fulfilledQuantity = 0;
    let totalCogsCents = 0;
    const allocations: BatchDepletionAllocation[] = [];
    const updatedBatches: { batchId: string; newRemainingQty: number }[] = [];

    for (const batch of sorted) {
      if (remainingNeeded <= 0) break;

      const toDeplete = Math.min(batch.remainingQty, remainingNeeded);
      const totalCostCents = toDeplete * batch.costPriceCents;

      allocations.push({
        batchId: batch.id,
        batchNumber: batch.batchNumber,
        expiryDate: batch.expiryDate,
        depletedQuantity: toDeplete,
        unitCostCents: batch.costPriceCents,
        totalCostCents
      });

      updatedBatches.push({
        batchId: batch.id,
        newRemainingQty: batch.remainingQty - toDeplete
      });

      totalCogsCents += totalCostCents;
      fulfilledQuantity += toDeplete;
      remainingNeeded -= toDeplete;
    }

    return {
      isFullyFulfilled: remainingNeeded === 0,
      requestedQuantity,
      fulfilledQuantity,
      unfulfilledQuantity: remainingNeeded,
      totalCogsCents,
      allocations,
      updatedBatches
    };
  }

  /**
   * Generates immutable inventory ledger movement entries for a sale.
   */
  public static generateSaleMovement(
    storeId: string,
    productId: string,
    quantity: number,
    currentStock: number,
    unitCostCents: number,
    saleId: string,
    userId: string,
    variantId?: string,
    batchId?: string
  ): Omit<InventoryMovement, 'id'> {
    return {
      storeId,
      productId,
      variantId,
      batchId,
      type: InventoryMovementType.SALE,
      quantity: -Math.abs(quantity), // Negative reduction for sale
      balanceAfter: currentStock - Math.abs(quantity),
      unitCostCents,
      referenceId: saleId,
      reason: `Sale ${saleId}`,
      userId,
      createdAt: new Date().toISOString()
    };
  }
}
