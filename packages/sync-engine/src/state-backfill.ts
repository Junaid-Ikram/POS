import type { DatabaseSync } from 'node:sqlite';

/**
 * Ensures any existing local SQLite records for the active license/store (created during
 * onboarding or prior to multi-terminal sync) are deterministically seeded into `sync_outbox`
 * in foreign-key dependency order so newly joining terminals receive 100% of business state.
 */
export function enqueueLocalStateBackfill(
  db: DatabaseSync,
  licenseId: string,
  storeId?: string
): number {
  if (!licenseId) return 0;

  const now = new Date().toISOString();
  let enqueued = 0;

  const insertOutbox = db.prepare(`
    INSERT OR IGNORE INTO sync_outbox (
      id, entity_type, entity_id, change_type, payload_json, status, attempts, last_error, created_at, updated_at
    ) VALUES (?, ?, ?, 'UPSERT', ?, 'PENDING', 0, NULL, ?, ?)
  `);

  const queueOnce = (seedKey: string, entityType: string, entityId: string, payload: any, createdAt?: string) => {
    const res = insertOutbox.run(
      seedKey,
      entityType,
      entityId,
      JSON.stringify(payload),
      createdAt || now,
      now
    );
    if (res.changes > 0) enqueued++;
  };

  db.exec('BEGIN IMMEDIATE;');
  try {
    // 1. Stores for this license
    const stores = db.prepare('SELECT * FROM stores WHERE license_id = ?').all(licenseId) as any[];
    const storeIds = new Set<string>(stores.map((s) => s.id));
    if (storeId && storeId !== 'store_default') storeIds.add(storeId);

    for (const s of stores) {
      queueOnce(`seed_${licenseId}_store_${s.id}`, 'STORE', s.id, {
        id: s.id,
        name: s.name,
        code: s.code,
        vertical: s.vertical,
        licenseId: s.license_id,
        businessId: s.business_id,
        phone: s.phone,
        address: s.address,
        city: s.city,
        currency: s.currency,
        taxRegistrationNumber: s.tax_registration_number,
        isHeadquarters: Boolean(s.is_headquarters),
        createdAt: s.created_at,
        updatedAt: s.updated_at
      }, s.created_at);

      // 2. Store Operational Settings (including custom POS charges & business receipt design)
      const st = db.prepare('SELECT * FROM store_settings WHERE store_id = ?').get(s.id) as any;
      if (st) {
        let posCharges: any[] = [];
        let receiptConfig: any = undefined;
        try {
          if (st.pos_charges_json) posCharges = JSON.parse(st.pos_charges_json);
        } catch { /* ignore */ }
        try {
          if (st.receipt_config_json) receiptConfig = JSON.parse(st.receipt_config_json);
        } catch { /* ignore */ }

        queueOnce(`seed_${licenseId}_settings_${s.id}`, 'STORE_SETTINGS', s.id, {
          storeId: s.id,
          licenseId,
          shiftMode: st.shift_mode,
          receiptHeader: st.receipt_header,
          receiptFooter: st.receipt_footer,
          enableBarcodePrinting: Boolean(st.enable_barcode_printing),
          defaultTaxRateId: st.default_tax_rate_id,
          defaultTaxRateIdCleared: !st.default_tax_rate_id,
          roundToNearestRupee: Boolean(st.round_to_nearest_rupee),
          allowCashierToggleCharges: st.allow_cashier_toggle_charges !== undefined ? Boolean(st.allow_cashier_toggle_charges) : true,
          posCharges,
          posChargesJson: st.pos_charges_json || '[]',
          receiptConfig,
          receiptConfigJson: st.receipt_config_json || '{}',
          tradeSubvertical: st.trade_subvertical || null,
          paperInvoiceConfigJson: st.paper_invoice_config_json || null,
          defaulterSettingsJson: st.defaulter_settings_json || null,
          createdAt: st.created_at,
          updatedAt: st.updated_at
        }, st.created_at);
      }
    }

    // If stores exist, sync shared catalog, roles, users, customers, sales
    if (stores.length > 0) {
      // 3. Custom Roles
      const roles = db.prepare('SELECT * FROM custom_roles WHERE license_id = ?').all(licenseId) as any[];
      for (const r of roles) {
        queueOnce(`seed_${licenseId}_role_${r.id}`, 'CUSTOM_ROLE', r.id, {
          id: r.id,
          licenseId: r.license_id,
          storeId: r.store_id,
          name: r.name,
          description: r.description,
          isSystemRole: Boolean(r.is_system_role),
          permissionsJson: r.permissions_json,
          createdAt: r.created_at,
          updatedAt: r.updated_at
        }, r.created_at);
      }

      // 4. Users (Admin, Cashiers, Waiters, Pharmacists — with PBKDF2 pin_hash & salt!)
      const users = db.prepare('SELECT * FROM users WHERE license_id = ?').all(licenseId) as any[];
      for (const u of users) {
        queueOnce(`seed_${licenseId}_user_${u.id}`, 'USER', u.id, {
          id: u.id,
          storeId: u.store_id,
          licenseId: u.license_id,
          businessId: u.business_id,
          username: u.username,
          fullName: u.full_name,
          email: u.email,
          phone: u.phone,
          pinHash: u.pin_hash,
          salt: u.salt,
          role: u.role,
          isActive: Boolean(u.is_active),
          requiresPinChange: Boolean(u.requires_pin_change),
          isInitialSeed: Boolean(u.is_initial_seed),
          permissionsJson: u.permissions_json,
          createdAt: u.created_at,
          updatedAt: u.updated_at
        }, u.created_at);
      }

      // 5. Tax Rates
      const taxes = db.prepare('SELECT * FROM tax_rates').all() as any[];
      for (const t of taxes) {
        queueOnce(`seed_${licenseId}_tax_${t.id}`, 'TAX_RATE', t.id, t, t.created_at);
      }

      // 6. Categories
      const categories = db.prepare('SELECT * FROM categories').all() as any[];
      for (const c of categories) {
        queueOnce(`seed_${licenseId}_cat_${c.id}`, 'CATEGORY', c.id, c, c.created_at);
      }

      // 7. Brands
      const brands = db.prepare('SELECT * FROM brands').all() as any[];
      for (const b of brands) {
        queueOnce(`seed_${licenseId}_brand_${b.id}`, 'BRAND', b.id, b, b.created_at);
      }

      // 8. Products + Variants + Current Stock Levels + Batches
      for (const sid of storeIds) {
        const products = db.prepare(`
          SELECT p.*, il.current_stock, il.reorder_point
          FROM products p
          LEFT JOIN inventory_levels il ON p.id = il.product_id AND il.variant_id IS NULL AND il.store_id = p.store_id
          WHERE p.store_id = ?
        `).all(sid) as any[];

        for (const p of products) {
          const variants = db.prepare(`
            SELECT pv.*, il.current_stock
            FROM product_variants pv
            LEFT JOIN inventory_levels il ON pv.product_id = il.product_id AND pv.id = il.variant_id
            WHERE pv.product_id = ?
          `).all(p.id) as any[];

          queueOnce(`seed_${licenseId}_prod_${p.id}`, 'PRODUCT', p.id, {
            ...p,
            currentStock: p.current_stock ?? 0,
            reorderPoint: p.reorder_point ?? 10,
            variants
          }, p.created_at);

          const batches = db.prepare('SELECT * FROM product_batches WHERE product_id = ?').all(p.id) as any[];
          for (const b of batches) {
            queueOnce(`seed_${licenseId}_batch_${b.id}`, 'PRODUCT_BATCH', b.id, b, b.created_at);
          }
        }

        // 9. Customers & Ledger
        const customers = db.prepare('SELECT * FROM customers WHERE store_id = ?').all(sid) as any[];
        for (const c of customers) {
          queueOnce(`seed_${licenseId}_cust_${c.id}`, 'CUSTOMER', c.id, c, c.created_at);

          const ledger = db.prepare('SELECT * FROM customer_ledger WHERE customer_id = ? ORDER BY created_at ASC').all(c.id) as any[];
          for (const l of ledger) {
            queueOnce(`seed_${licenseId}_cled_${l.id}`, 'CUSTOMER_LEDGER', l.id, l, l.created_at);
          }
        }

        // 10. Historical Sales (marked isHistoricalBackfill: true so stock isn't double-deducted)
        const sales = db.prepare('SELECT * FROM sales WHERE store_id = ? ORDER BY created_at ASC').all(sid) as any[];
        for (const s of sales) {
          const items = db.prepare('SELECT * FROM sale_items WHERE sale_id = ?').all(s.id) as any[];
          const payments = db.prepare('SELECT * FROM sale_payments WHERE sale_id = ?').all(s.id) as any[];
          queueOnce(`seed_${licenseId}_sale_${s.id}`, 'SALE', s.id, {
            ...s,
            items,
            payments,
            isHistoricalBackfill: true
          }, s.created_at);
        }

        // 11. Operational Modules (Shifts, Parked Sales, Restaurant Floors/Tables/KOTs, Suppliers, POs, Sizing Charts)
        try {
          const sessions = db.prepare('SELECT * FROM cash_sessions WHERE store_id = ?').all(sid) as any[];
          for (const cs of sessions) {
            queueOnce(`seed_${licenseId}_csess_${cs.id}`, 'CASH_SESSION', cs.id, cs, cs.created_at);
          }
          const parked = db.prepare('SELECT * FROM parked_sales WHERE store_id = ?').all(sid) as any[];
          for (const pk of parked) {
            queueOnce(`seed_${licenseId}_park_${pk.id}`, 'PARKED_SALE', pk.id, pk, pk.created_at);
          }
          const floors = db.prepare('SELECT * FROM restaurant_floors WHERE store_id = ?').all(sid) as any[];
          for (const fl of floors) {
            queueOnce(`seed_${licenseId}_rflr_${fl.id}`, 'RESTAURANT_FLOOR', fl.id, fl, fl.created_at);
          }
          const tables = db.prepare('SELECT * FROM restaurant_tables WHERE store_id = ?').all(sid) as any[];
          for (const tb of tables) {
            queueOnce(`seed_${licenseId}_rtbl_${tb.id}`, 'RESTAURANT_TABLE', tb.id, tb, tb.created_at);
          }
          const kots = db.prepare('SELECT * FROM kot_orders WHERE store_id = ?').all(sid) as any[];
          for (const kt of kots) {
            queueOnce(`seed_${licenseId}_rkot_${kt.id}`, 'RESTAURANT_KOT', kt.id, kt, kt.created_at);
          }
          const suppliers = db.prepare('SELECT * FROM suppliers WHERE store_id = ? OR store_id IS NULL').all(sid) as any[];
          for (const sp of suppliers) {
            queueOnce(`seed_${licenseId}_supp_${sp.id}`, 'SUPPLIER', sp.id, sp, sp.created_at);
          }
          const pos = db.prepare('SELECT * FROM purchase_orders WHERE store_id = ?').all(sid) as any[];
          for (const po of pos) {
            queueOnce(`seed_${licenseId}_po_${po.id}`, 'PURCHASE_ORDER', po.id, po, po.created_at);
          }
          const charts = db.prepare('SELECT * FROM sizing_charts WHERE store_id = ?').all(sid) as any[];
          for (const sc of charts) {
            queueOnce(`seed_${licenseId}_szc_${sc.id}`, 'SIZING_CHART', sc.id, sc, sc.created_at);
          }

          // 12. Trade / Electronics / Solar / Computer / Sanitary Entities & Public Invoice Seals (NEVER private keys!)
          const pubKeys = db
            .prepare('SELECT key_id, store_id, license_id, business_id, public_key_raw_b64url, authority_cert_b64url, created_at FROM store_invoice_signing_keys WHERE store_id = ?')
            .all(sid) as any[];
          for (const pk of pubKeys) {
            queueOnce(`seed_${licenseId}_invpk_${pk.key_id}`, 'INVOICE_SIGNING_PUBKEY', pk.key_id, {
              keyId: pk.key_id,
              storeId: pk.store_id,
              licenseId: pk.license_id || licenseId,
              businessId: pk.business_id || sid,
              publicKeyRawBase64Url: pk.public_key_raw_b64url,
              authorityCertBase64Url: pk.authority_cert_b64url || null,
              createdAt: pk.created_at
            }, pk.created_at);
          }

          const serials = db.prepare('SELECT * FROM product_serials WHERE store_id = ?').all(sid) as any[];
          for (const sr of serials) {
            queueOnce(`seed_${licenseId}_pser_${sr.id}`, 'PRODUCT_SERIAL', sr.id, sr, sr.created_at);
          }

          const docs = db.prepare('SELECT * FROM commercial_documents WHERE store_id = ?').all(sid) as any[];
          for (const cd of docs) {
            queueOnce(`seed_${licenseId}_cdoc_${cd.id}`, 'COMMERCIAL_DOCUMENT', cd.id, cd, cd.created_at);
          }

          const contracts = db.prepare('SELECT * FROM installment_contracts WHERE store_id = ?').all(sid) as any[];
          for (const ic of contracts) {
            const schedules = db
              .prepare('SELECT * FROM installment_schedules WHERE contract_id = ? ORDER BY sequence_no ASC')
              .all(ic.id) as any[];
            queueOnce(`seed_${licenseId}_emic_${ic.id}`, 'INSTALLMENT_CONTRACT', ic.id, { ...ic, schedules }, ic.created_at);
          }

          const emiPayments = db.prepare('SELECT * FROM installment_payments WHERE store_id = ?').all(sid) as any[];
          for (const ep of emiPayments) {
            queueOnce(`seed_${licenseId}_emip_${ep.id}`, 'INSTALLMENT_PAYMENT', ep.id, ep, ep.created_at);
          }

          const invSigs = db.prepare('SELECT * FROM invoice_signatures WHERE store_id = ?').all(sid) as any[];
          for (const isg of invSigs) {
            queueOnce(`seed_${licenseId}_isig_${isg.id}`, 'INVOICE_SIGNATURE', isg.id, {
              id: isg.id,
              storeId: isg.store_id,
              docKind: isg.doc_kind,
              refId: isg.ref_id,
              invoiceNumber: isg.invoice_number,
              keyId: isg.key_id,
              publicKeyRawBase64Url: isg.public_key_raw_b64url,
              prevChainHash: isg.prev_chain_hash,
              chainHash: isg.chain_hash,
              payloadSha256: isg.payload_sha256,
              signatureBase64Url: isg.signature_b64url,
              sealCode: isg.seal_code,
              compactToken: isg.compact_token,
              verificationUrl: isg.verification_url,
              qrSvg: isg.qr_svg,
              canonicalPayloadJson: isg.canonical_payload_json,
              isRevoked: Boolean(isg.is_revoked),
              signedAt: isg.signed_at
            }, isg.signed_at);
          }

          const draftSales = db.prepare('SELECT * FROM trade_draft_sales WHERE store_id = ?').all(sid) as any[];
          for (const dr of draftSales) {
            queueOnce(`seed_${licenseId}_tdrf_${dr.id}`, 'TRADE_DRAFT_SALE', dr.id, dr, dr.created_at);
          }

          const repairs = db.prepare('SELECT * FROM repair_tickets WHERE store_id = ?').all(sid) as any[];
          for (const rt of repairs) {
            queueOnce(`seed_${licenseId}_rpr_${rt.id}`, 'REPAIR_TICKET', rt.id, rt, rt.created_at);
          }
        } catch {
          // Optional operational tables if running against minimal test schema
        }
      }
    }

    db.exec('COMMIT;');
  } catch (err) {
    try { db.exec('ROLLBACK;'); } catch { /* ignore */ }
    throw err;
  }

  return enqueued;
}
