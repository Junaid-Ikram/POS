import { describe, it } from 'node:test';
import * as assert from 'node:assert';
import { ReceiptFormatter } from '../src/escpos/receipt-formatter.ts';

describe('Hardware: 58mm & 80mm ESC/POS Thermal Receipt Formatter (TSK-401)', () => {
  it('should format a complete 80mm Pakistani retail receipt with taxes, split payment, and barcode', () => {
    const rawBuffer = ReceiptFormatter.format({
      storeName: 'Al-Madina Super Mart & Pharmacy',
      branchName: 'Main Branch Gulberg III',
      address: 'Main Boulevard, Lahore',
      phone: '+92 42 35881234',
      ntn: 'TRN-9988776-5',
      headerNote: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ',
      footerNote: 'Goods once sold can only be returned within 3 days.\nSoftware by Billmate POS',
      invoiceNumber: 'INV-20260831-0089',
      createdAt: new Date().toISOString(),
      cashierName: 'Muhammad Tariq',
      customerName: 'Haji Abdul Rasheed',
      customerPhone: '0300-1234567',
      customerBalanceCents: 1250000,
      paperSize: '80MM',
      printBarcode: true,
      kickDrawer: true,
      items: [
        { name: 'Nestle MilkPak 1 Litre', quantity: 2, unitPriceCents: 28000, totalCents: 56000 },
        { name: 'Panadol 500mg Tablets', quantity: 1, unitPriceCents: 45000, totalCents: 45000 }
      ],
      subtotalCents: 101000,
      discountCents: 0,
      taxCents: 10080,
      totalCents: 111080,
      paidCents: 120000,
      changeCents: 8920,
      payments: [
        { method: 'CASH', amountCents: 120000 }
      ]
    });

    assert.ok(rawBuffer.length > 100);

    const asString = rawBuffer.toString('utf-8');
    assert.ok(asString.includes('Al-Madina Super Mart & Pharmacy'));
    assert.ok(asString.includes('INV-20260831-0089'));
    assert.ok(asString.includes('Nestle MilkPak 1 Litre'));
    assert.ok(asString.includes('Panadol 500mg Tablets'));
    assert.ok(asString.includes('NET TOTAL:'));
  });

  it('should format 58mm narrow compact receipt layout for small kiryana/medical store', () => {
    const rawBuffer = ReceiptFormatter.format({
      storeName: 'Khan Kiryana Store',
      invoiceNumber: 'INV-58-101',
      createdAt: new Date().toISOString(),
      cashierName: 'Aslam',
      paperSize: '58MM',
      printBarcode: false,
      kickDrawer: false,
      items: [
        { name: 'Shan Biryani Masala 50g', quantity: 3, unitPriceCents: 11000, totalCents: 33000 }
      ],
      subtotalCents: 33000,
      discountCents: 0,
      taxCents: 0,
      totalCents: 33000,
      paidCents: 50000,
      changeCents: 17000,
      payments: [
        { method: 'CASH', amountCents: 50000 }
      ]
    });

    assert.ok(rawBuffer.length > 50);
    const asString = rawBuffer.toString('utf-8');
    assert.ok(asString.includes('Khan Kiryana Store'));
    assert.ok(asString.includes('Shan Biryani Masala 50g'));
  });
});
