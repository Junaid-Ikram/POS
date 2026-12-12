import type { DatabaseSync } from 'node:sqlite';

export interface DailySalesSummary {
  totalGrossSalesCents: number;
  totalDiscountCents: number;
  totalTaxCents: number;
  totalPosChargesCents?: number;
  totalNetSalesCents: number;
  totalCostCents: number;
  netProfitCents: number;
  totalInvoices: number;
  averageOrderValueCents: number;
  paymentBreakdown: {
    cashCents: number;
    cardCents: number;
    jazzcashCents: number;
    easypaisaCents: number;
    raastCents: number;
    udhaarCents: number;
  };
}

export interface ProductPerformance {
  productId: string;
  name: string;
  sku: string;
  quantitySold: number;
  totalRevenueCents: number;
  totalCostCents: number;
  grossProfitCents: number;
  profitMarginPercent: number;
}

export interface UdhaarAgingSummary {
  totalOutstandingCents: number;
  totalCustomersWithDebt: number;
  debtors: {
    customerId: string;
    name: string;
    phone: string;
    creditLimitCents: number;
    currentBalanceCents: number;
    utilizationPercent: number;
  }[];
}

export interface InventoryValuation {
  totalItemsCount: number;
  totalUnitsInStock: number;
  totalCostValueCents: number;
  totalRetailValueCents: number;
  potentialProfitCents: number;
}

export class ReportRepository {
  private db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private resolveStoreId(storeId?: string): string {
    if (storeId) return storeId;
    const latest = this.db.prepare('SELECT id FROM stores ORDER BY created_at DESC LIMIT 1').get() as any;
    return latest?.id || 'store_default';
  }

  public getDailySalesSummary(storeId?: string, startDate?: string, endDate?: string): DailySalesSummary {
    const sid = this.resolveStoreId(storeId);
    let sql = `
      SELECT
        COUNT(*) as total_invoices,
        COALESCE(SUM(subtotal_cents), 0) as gross_cents,
        COALESCE(SUM(discount_cents), 0) as discount_cents,
        COALESCE(SUM(tax_cents), 0) as tax_cents,
        COALESCE(SUM(pos_charges_cents), 0) as pos_charges_cents,
        COALESCE(SUM(total_cents), 0) as net_cents
      FROM sales
      WHERE store_id = ? AND status != 'REFUNDED'
    `;
    const params: any[] = [sid];

    let costSql = `
      SELECT COALESCE(SUM(si.quantity * si.unit_cost_cents), 0) as cost_cents
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      WHERE s.store_id = ? AND s.status != 'REFUNDED'
    `;
    const costParams: any[] = [sid];

    if (startDate) {
      sql += ` AND created_at >= ?`;
      params.push(startDate);
      costSql += ` AND s.created_at >= ?`;
      costParams.push(startDate);
    }
    if (endDate) {
      sql += ` AND created_at <= ?`;
      params.push(endDate);
      costSql += ` AND s.created_at <= ?`;
      costParams.push(endDate);
    }

    const row = this.db.prepare(sql).get(...params) as any;
    const costRow = this.db.prepare(costSql).get(...costParams) as any;

    // Payment breakdown
    let pSql = `
      SELECT sp.method, COALESCE(SUM(sp.amount_cents - COALESCE(sp.change_cents, 0)), 0) as total_cents
      FROM sale_payments sp
      JOIN sales s ON sp.sale_id = s.id
      WHERE s.store_id = ? AND s.status != 'REFUNDED'
    `;
    const pParams: any[] = [sid];
    if (startDate) {
      pSql += ` AND s.created_at >= ?`;
      pParams.push(startDate);
    }
    if (endDate) {
      pSql += ` AND s.created_at <= ?`;
      pParams.push(endDate);
    }
    pSql += ` GROUP BY sp.method`;

    const paymentRows = this.db.prepare(pSql).all(...pParams) as any[];
    const breakdown = {
      cashCents: 0,
      cardCents: 0,
      jazzcashCents: 0,
      easypaisaCents: 0,
      raastCents: 0,
      udhaarCents: 0
    };

    for (const pr of paymentRows) {
      if (pr.method === 'CASH') breakdown.cashCents = pr.total_cents;
      else if (pr.method === 'CARD_1LINK') breakdown.cardCents = pr.total_cents;
      else if (pr.method === 'JAZZCASH_QR') breakdown.jazzcashCents = pr.total_cents;
      else if (pr.method === 'EASYPAISA_QR') breakdown.easypaisaCents = pr.total_cents;
      else if (pr.method === 'RAAST') breakdown.raastCents = pr.total_cents;
      else if (pr.method === 'UDHAAR_CREDIT') breakdown.udhaarCents = pr.total_cents;
    }

    const totalInvoices = row?.total_invoices || 0;
    const netSales = row?.net_cents || 0;
    const totalCostCents = Math.round(costRow?.cost_cents || 0);

    return {
      totalGrossSalesCents: row?.gross_cents || 0,
      totalDiscountCents: row?.discount_cents || 0,
      totalTaxCents: row?.tax_cents || 0,
      totalPosChargesCents: row?.pos_charges_cents || 0,
      totalNetSalesCents: netSales,
      totalCostCents,
      // Exclude pass-through government tax from store net profit so tax collection never inflates profit
      netProfitCents: (netSales - (row?.tax_cents || 0)) - totalCostCents,
      totalInvoices,
      averageOrderValueCents: totalInvoices > 0 ? Math.round(netSales / totalInvoices) : 0,
      paymentBreakdown: breakdown
    };
  }

  public getHourlyVelocity(storeId?: string, range: '1D' | '7D' | '30D' = '7D'): Array<{ label: string; value: number; salesCents: number }> {
    const sid = this.resolveStoreId(storeId);
    const now = Date.now();

    if (range === '1D') {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const rows = this.db.prepare(`
        SELECT created_at, total_cents
        FROM sales
        WHERE store_id = ? AND status != 'REFUNDED' AND created_at >= ?
        ORDER BY created_at ASC
      `).all(sid, startOfDay.toISOString()) as any[];

      const buckets = [8, 10, 12, 14, 16, 18, 20, 22].map((hr) => ({
        hour: hr,
        label: `${hr > 12 ? hr - 12 : hr}${hr >= 12 ? 'PM' : 'AM'}`,
        salesCents: 0
      }));

      for (const r of rows) {
        const h = new Date(r.created_at).getHours();
        const target = buckets.find((b) => h <= b.hour + 1) || buckets[buckets.length - 1];
        target.salesCents += r.total_cents || 0;
      }

      return buckets.map((b) => ({
        label: b.label,
        value: Math.round(b.salesCents / 100),
        salesCents: b.salesCents
      }));
    }

    const daysCount = range === '30D' ? 30 : 7;
    const sinceIso = new Date(now - daysCount * 86400000).toISOString();
    const rows = this.db.prepare(`
      SELECT substr(created_at, 1, 10) as day_key, COALESCE(SUM(total_cents), 0) as day_cents
      FROM sales
      WHERE store_id = ? AND status != 'REFUNDED' AND created_at >= ?
      GROUP BY day_key
      ORDER BY day_key ASC
    `).all(sid, sinceIso) as any[];

    const byDay = new Map<string, number>(rows.map((r) => [r.day_key, r.day_cents]));
    const points: Array<{ label: string; value: number; salesCents: number }> = [];
    const step = range === '30D' ? 5 : 1;

    for (let i = daysCount - 1; i >= 0; i -= step) {
      let bucketCents = 0;
      for (let j = 0; j < step && i - j >= 0; j++) {
        const dKey = new Date(now - (i - j) * 86400000).toISOString().slice(0, 10);
        bucketCents += byDay.get(dKey) || 0;
      }
      const labelDate = new Date(now - i * 86400000);
      const label = labelDate.toLocaleDateString('en-PK', { month: 'short', day: 'numeric' });
      points.push({
        label,
        value: Math.round(bucketCents / 100),
        salesCents: bucketCents
      });
    }

    return points;
  }

  public getProductPerformance(storeId?: string, limit: number = 10): ProductPerformance[] {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT
        p.id as product_id,
        p.name as product_name,
        p.sku as product_sku,
        COALESCE(SUM(si.quantity), 0) as quantity_sold,
        COALESCE(SUM(si.total_cents), 0) as total_revenue_cents,
        COALESCE(SUM(si.quantity * si.unit_cost_cents), 0) as total_cost_cents
      FROM sale_items si
      JOIN sales s ON si.sale_id = s.id
      JOIN products p ON si.product_id = p.id
      WHERE s.store_id = ? AND s.status != 'REFUNDED'
      GROUP BY p.id
      ORDER BY quantity_sold DESC
      LIMIT ?
    `).all(sid, limit) as any[];

    return rows.map((r) => {
      const revenue = r.total_revenue_cents || 0;
      const cost = r.total_cost_cents || 0;
      const profit = revenue - cost;
      const margin = revenue > 0 ? Number(((profit / revenue) * 100).toFixed(1)) : 0;

      return {
        productId: r.product_id,
        name: r.product_name,
        sku: r.product_sku,
        quantitySold: r.quantity_sold,
        totalRevenueCents: revenue,
        totalCostCents: cost,
        grossProfitCents: profit,
        profitMarginPercent: margin
      };
    });
  }

  public getUdhaarAgingReport(storeId?: string): UdhaarAgingSummary {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT id, name, phone, credit_limit_cents, current_balance_cents
      FROM customers
      WHERE store_id = ? AND is_active = 1 AND current_balance_cents > 0
      ORDER BY current_balance_cents DESC
    `).all(sid) as any[];

    let totalDebt = 0;
    const debtors = rows.map((r) => {
      totalDebt += r.current_balance_cents;
      const util = r.credit_limit_cents > 0 ? Number(((r.current_balance_cents / r.credit_limit_cents) * 100).toFixed(1)) : 100;

      return {
        customerId: r.id,
        name: r.name,
        phone: r.phone,
        creditLimitCents: r.credit_limit_cents,
        currentBalanceCents: r.current_balance_cents,
        utilizationPercent: util
      };
    });

    return {
      totalOutstandingCents: totalDebt,
      totalCustomersWithDebt: rows.length,
      debtors
    };
  }

  public getInventoryValuation(storeId?: string): InventoryValuation {
    const sid = this.resolveStoreId(storeId);
    const rows = this.db.prepare(`
      SELECT
        p.id,
        p.cost_price_cents,
        p.selling_price_cents,
        COALESCE(il.current_stock, 0) as current_stock
      FROM products p
      LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.store_id = ? AND il.variant_id IS NULL
      WHERE p.store_id = ? AND p.is_active = 1
    `).all(sid, sid) as any[];

    let totalUnits = 0;
    let totalCost = 0;
    let totalRetail = 0;

    for (const r of rows) {
      const stock = r.current_stock || 0;
      totalUnits += stock;
      totalCost += stock * (r.cost_price_cents || 0);
      totalRetail += stock * (r.selling_price_cents || 0);
    }

    return {
      totalItemsCount: rows.length,
      totalUnitsInStock: totalUnits,
      totalCostValueCents: totalCost,
      totalRetailValueCents: totalRetail,
      potentialProfitCents: totalRetail - totalCost
    };
  }
}
