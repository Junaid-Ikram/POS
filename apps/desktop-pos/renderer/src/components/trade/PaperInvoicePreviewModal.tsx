import React, { useState } from 'react';
import { Printer, X, ShieldCheck, CheckCircle2, MessageSquare, Barcode } from 'lucide-react';
import { POSBridge } from '../../api/pos-bridge.ts';
import { Money } from '../../../../../../packages/domain/src/money.ts';
import { renderBarcodeSvgMarkup } from '../../../../../../packages/domain/src/barcode-svg.ts';
import type { PaperInvoiceTemplateConfig } from '../../../../../../packages/shared-types/src/index.ts';
import { WarrantyStickerPrintModal, type WarrantyStickerUnitItem } from './WarrantyStickerPrintModal.tsx';

export interface PrintableCommercialDocData {
  docTitle: string; // e.g. 'COMMERCIAL INVOICE', 'INSTALLMENT SALE AGREEMENT & INVOICE', 'QUOTATION / ESTIMATE', 'DELIVERY CHALLAN', 'INSTALLMENT PAYMENT RECEIPT'
  docNumber: string;
  issuedAt: string;
  validUntil?: string;
  projectTitle?: string;
  isDeliveryChallanOnly?: boolean; // Hides prices when used as warehouse/site gate pass
  customerName: string;
  customerPhone?: string;
  customerCnic?: string;
  customerAddress?: string;
  salesmanName?: string;
  cashierName?: string;
  items: Array<{
    name: string;
    sku?: string;
    unit?: string;
    quantity: number;
    unitPriceCents: number;
    discountCents?: number;
    totalCents: number;
    serialNumber?: string;
    warrantyDays?: number;
    technicalSpecs?: string;
  }>;
  subtotalCents: number;
  discountCents: number;
  taxCents: number;
  markupCents?: number;
  totalCents: number;
  paidCents: number;
  balanceDueCents: number;
  notes?: string;
  installmentContract?: any | null;
  signatureSeal?: {
    sealCode: string;
    payloadSha256: string;
    chainHash: string;
    prevChainHash?: string;
    keyId: string;
    verificationUrl: string;
    qrSvg: string;
  } | null;
  whatsappShareUrl?: string;
  warrantyStickers?: WarrantyStickerUnitItem[];
}

function escHtml(v: unknown): string {
  return String(v ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatWarrantyLabel(days?: number): string {
  const d = Number(days || 0);
  if (d <= 0) return 'No Warranty';
  if (d % 365 === 0) {
    const yrs = d / 365;
    return `${yrs} Year${yrs > 1 ? 's' : ''}`;
  }
  if (d % 30 === 0) {
    const mos = d / 30;
    return `${mos} Month${mos > 1 ? 's' : ''}`;
  }
  return `${d} Days`;
}

/**
 * Generates self-contained, print-accurate A4 or A5 HTML with vector micro-guilloche anti-forgery
 * pattern, customizable letterhead, serial/warranty columns, installment schedule, guarantor blocks,
 * and Ed25519 QR Cryptographic Seal.
 */
export function buildSignedPaperInvoiceHtml(params: {
  storeName: string;
  storePhone?: string;
  storeAddress?: string;
  storeCity?: string;
  config: PaperInvoiceTemplateConfig;
  doc: PrintableCommercialDocData;
}): string {
  const { storeName, storePhone, storeAddress, storeCity, config, doc } = params;
  const isA5 = config.paperSize === 'A5';
  const pageWidthMm = isA5 ? 148 : 210;
  const pageHeightMm = isA5 ? 210 : 297;
  const accent = config.accentColorHex || '#1e40af';
  const hidePrices = Boolean(doc.isDeliveryChallanOnly);

  const isExecutive = config.templateStyle === 'EXECUTIVE_MINIMAL';
  const isEngineering = config.templateStyle === 'SOLAR_ENGINEERING';
  const isLedger = config.templateStyle === 'CLASSIC_LEDGER';

  // Vector Guilloche SVG pattern (distorts visibly if someone attempts raster AI image editing over totals/seal)
  const guillocheBgSvg = encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="120" height="40" viewBox="0 0 120 40"><path d="M0 20 Q 30 2, 60 20 T 120 20 M0 20 Q 30 38, 60 20 T 120 20 M0 10 Q 30 28, 60 10 T 120 10 M0 30 Q 30 12, 60 30 T 120 30" fill="none" stroke="${accent}" stroke-opacity="0.09" stroke-width="0.7"/></svg>`
  );

  const rowsHtml = doc.items
    .map((it, idx) => {
      const warrantyStr = formatWarrantyLabel(it.warrantyDays);
      return `
        <tr>
          <td class="c-center mono">${idx + 1}</td>
          <td>
            <div class="item-title">${escHtml(it.name)}</div>
            ${
              config.showTechnicalSpecs && it.technicalSpecs
                ? `<div class="item-spec">${escHtml(it.technicalSpecs)}</div>`
                : ''
            }
            ${
              config.showSerialNumbers && it.serialNumber
                ? `<div class="item-serial mono">S/N • IMEI: ${escHtml(it.serialNumber)}</div>`
                : ''
            }
          </td>
          ${config.showUnitColumn ? `<td class="c-center">${escHtml(it.unit || 'PC')}</td>` : ''}
          ${config.showWarrantyColumn ? `<td class="c-center">${escHtml(warrantyStr)}</td>` : ''}
          <td class="c-center mono"><strong>${escHtml(it.quantity)}</strong></td>
          ${
            !hidePrices
              ? `
                <td class="c-right mono">${escHtml(Money.formatPKR(it.unitPriceCents))}</td>
                ${
                  config.showDiscountColumn
                    ? `<td class="c-right mono">${it.discountCents ? escHtml(Money.formatPKR(it.discountCents)) : '—'}</td>`
                    : ''
                }
                <td class="c-right mono"><strong>${escHtml(Money.formatPKR(it.totalCents))}</strong></td>
              `
              : ''
          }
        </tr>
      `;
    })
    .join('');

  const emi = doc.installmentContract;
  const emiScheduleHtml =
    config.showInstallmentSchedule && emi && Array.isArray(emi.schedules) && emi.schedules.length > 0
      ? `
        <div class="section-box">
          <div class="section-title">INSTALLMENT (EMI / QIST) PAYMENT SCHEDULE — CONTRACT ${escHtml(emi.contractNumber)}</div>
          <div class="emi-meta">
            <span><strong>Cash Price:</strong> ${escHtml(Money.formatPKR(emi.cashPriceCents))}</span>
            <span><strong>Installment Markup:</strong> ${escHtml(Money.formatPKR(emi.markupCents || 0))}</span>
            <span><strong>Down Payment Paid:</strong> ${escHtml(Money.formatPKR(emi.downPaymentCents))}</span>
            <span><strong>Financed Principal:</strong> ${escHtml(Money.formatPKR(emi.financedPrincipalCents))} (${escHtml(emi.tenureCount)} × ${escHtml(emi.frequency)})</span>
          </div>
          <table class="emi-table">
            <thead>
              <tr>
                <th>Inst #</th>
                <th>Due Date</th>
                <th class="c-right">Installment Amount</th>
                <th class="c-right">Paid</th>
                <th class="c-right">Balance</th>
                <th class="c-center">Status</th>
              </tr>
            </thead>
            <tbody>
              ${emi.schedules
                .slice(0, 18)
                .map(
                  (s: any) => `
                  <tr>
                    <td class="mono">#${escHtml(s.sequenceNo)}</td>
                    <td class="mono">${escHtml(s.dueDate)}</td>
                    <td class="c-right mono">${escHtml(Money.formatPKR(s.amountCents))}</td>
                    <td class="c-right mono">${escHtml(Money.formatPKR(s.paidCents || 0))}</td>
                    <td class="c-right mono"><strong>${escHtml(Money.formatPKR(s.remainingCents ?? s.amountCents))}</strong></td>
                    <td class="c-center"><strong>${escHtml(s.status)}</strong></td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      `
      : '';

  const g1 = emi?.guarantor1;
  const g2 = emi?.guarantor2;
  const hasGuarantors = Boolean(config.showGuarantorBlock && emi && (g1?.name || g2?.name));
  const guarantorHtml = hasGuarantors
    ? `
      <div class="guarantor-grid">
        ${
          g1?.name
            ? `<div class="g-box">
                <div class="g-hdr">GUARANTOR #1 (ZAMIN)</div>
                <div><strong>${escHtml(g1.name)}</strong> ${g1.relation ? `(${escHtml(g1.relation)})` : ''}</div>
                <div class="mono">Phone: ${escHtml(g1.phone || '—')} | CNIC: ${escHtml(g1.cnic || '—')}</div>
                ${g1.address ? `<div>Address: ${escHtml(g1.address)}</div>` : ''}
              </div>`
            : ''
        }
        ${
          g2?.name
            ? `<div class="g-box">
                <div class="g-hdr">GUARANTOR #2 (ZAMIN)</div>
                <div><strong>${escHtml(g2.name)}</strong> ${g2.relation ? `(${escHtml(g2.relation)})` : ''}</div>
                <div class="mono">Phone: ${escHtml(g2.phone || '—')} | CNIC: ${escHtml(g2.cnic || '—')}</div>
                ${g2.address ? `<div>Address: ${escHtml(g2.address)}</div>` : ''}
              </div>`
            : ''
        }
      </div>
    `
    : '';

  const hasBankInfo =
    config.showBankPaymentBox &&
    Boolean(config.bankName || config.accountNumber || config.ibanNumber || config.raastId);

  return `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8" />
  <title>${escHtml(doc.docNumber)} — ${escHtml(storeName)}</title>
  <style>
    @page {
      size: ${pageWidthMm}mm ${pageHeightMm}mm;
      margin: 8mm;
    }
    * {
      box-sizing: border-box;
      -webkit-print-color-adjust: exact;
      print-color-adjust: exact;
    }
    body {
      margin: 0;
      padding: 0;
      background: #ffffff;
      color: #0f172a;
      font-family: 'Segoe UI', Inter, -apple-system, Arial, sans-serif;
      font-size: ${isA5 ? '10px' : '11.5px'};
      line-height: 1.4;
    }
    .sheet {
      width: 100%;
      max-width: ${pageWidthMm - 16}mm;
      margin: 0 auto;
      padding: ${isA5 ? '4mm' : '6mm'};
      border: ${isLedger ? `2px double ${accent}` : isEngineering ? `1.5px solid ${accent}` : '1px solid #cbd5e1'};
      border-radius: ${isLedger ? '0' : '8px'};
      position: relative;
      background: #ffffff;
    }
    .mono { font-family: 'JetBrains Mono', Consolas, 'Courier New', monospace; }
    .hdr {
      display: flex;
      justify-content: space-between;
      align-items: flex-start;
      gap: 16px;
      padding-bottom: 12px;
      border-bottom: ${isExecutive ? `1px solid #0f172a` : `3px solid ${accent}`};
      ${
        !isExecutive && !isLedger
          ? `background: linear-gradient(90deg, ${accent}0d, transparent); padding: 12px; border-radius: 6px 6px 0 0;`
          : ''
      }
    }
    .brand-left { display: flex; gap: 12px; align-items: center; }
    .logo-img { max-height: 54px; max-width: 110px; object-fit: contain; }
    .store-name { font-size: ${isA5 ? '16px' : '21px'}; font-weight: 900; color: ${isExecutive ? '#0f172a' : accent}; letter-spacing: -0.02em; }
    .tagline { font-size: 10.5px; color: #475569; font-weight: 600; margin-top: 2px; }
    .store-contact { font-size: 10px; color: #64748b; margin-top: 3px; }
    .doc-badge-box { text-align: right; }
    .doc-type-pill {
      display: inline-block;
      padding: 4px 12px;
      background: ${accent};
      color: #ffffff;
      font-weight: 800;
      font-size: ${isA5 ? '11px' : '12.5px'};
      border-radius: 4px;
      letter-spacing: 0.04em;
    }
    .doc-meta { margin-top: 6px; font-size: 10.5px; color: #334155; }
    .party-bar {
      display: grid;
      grid-template-columns: 1.3fr 1fr;
      gap: 12px;
      margin-top: 12px;
      padding: 10px 12px;
      background: #f8fafc;
      border: 1px solid #e2e8f0;
      border-radius: 6px;
    }
    .party-lbl { font-size: 9.5px; font-weight: 800; text-transform: uppercase; color: ${accent}; letter-spacing: 0.05em; }
    .items-table {
      width: 100%;
      border-collapse: collapse;
      margin-top: 12px;
    }
    .items-table th {
      background: ${isExecutive ? '#f1f5f9' : accent};
      color: ${isExecutive ? '#0f172a' : '#ffffff'};
      padding: 7px 8px;
      font-size: 10px;
      font-weight: 800;
      text-transform: uppercase;
      letter-spacing: 0.04em;
      border: 1px solid ${isExecutive ? '#cbd5e1' : accent};
      text-align: left;
    }
    .items-table td {
      padding: 7px 8px;
      border: 1px solid #e2e8f0;
      vertical-align: top;
    }
    .items-table tbody tr:nth-child(even) { background: #fcfdff; }
    .item-title { font-weight: 700; color: #0f172a; }
    .item-spec { font-size: 9.8px; color: #475569; margin-top: 2px; }
    .item-serial { font-size: 9.8px; color: ${accent}; font-weight: 700; margin-top: 2px; }
    .c-center { text-align: center !important; }
    .c-right { text-align: right !important; }
    .summary-row {
      display: grid;
      grid-template-columns: 1.25fr 1fr;
      gap: 14px;
      margin-top: 12px;
      align-items: start;
    }
    .totals-card {
      border: 1.5px solid ${accent};
      border-radius: 6px;
      padding: 10px 12px;
      ${
        config.showGuillocheWatermark
          ? `background-image: url("data:image/svg+xml,${guillocheBgSvg}"); background-repeat: repeat;`
          : 'background: #f8fafc;'
      }
    }
    .t-line { display: flex; justify-content: space-between; padding: 3px 0; font-size: 11px; }
    .t-grand {
      display: flex;
      justify-content: space-between;
      padding: 6px 0;
      margin-top: 4px;
      border-top: 1.5px solid ${accent};
      border-bottom: 1px solid #cbd5e1;
      font-size: 13.5px;
      font-weight: 900;
      color: ${accent};
    }
    .bank-box {
      padding: 8px 10px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      background: #f8fafc;
      font-size: 10px;
      margin-bottom: 8px;
    }
    .terms-box { font-size: 9.5px; color: #475569; white-space: pre-line; }
    .section-box {
      margin-top: 12px;
      border: 1px solid #cbd5e1;
      border-radius: 6px;
      padding: 8px 10px;
    }
    .section-title { font-size: 10px; font-weight: 900; color: ${accent}; margin-bottom: 5px; }
    .emi-meta { display: flex; flex-wrap: wrap; gap: 12px; font-size: 10px; margin-bottom: 6px; color: #334155; }
    .emi-table { width: 100%; border-collapse: collapse; font-size: 9.8px; }
    .emi-table th, .emi-table td { border: 1px solid #e2e8f0; padding: 4px 6px; }
    .emi-table th { background: #f1f5f9; text-align: left; }
    .guarantor-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; margin-top: 10px; }
    .g-box { border: 1px solid #cbd5e1; border-radius: 6px; padding: 7px 9px; font-size: 9.8px; background: #fafafa; }
    .g-hdr { font-weight: 800; color: ${accent}; font-size: 9px; margin-bottom: 2px; }
    .sig-row {
      display: grid;
      grid-template-columns: ${hasGuarantors ? '1fr 1fr 1fr' : '1fr 1fr'};
      gap: 20px;
      margin-top: 22px;
      padding-top: 8px;
      align-items: end;
    }
    .sig-line {
      border-top: 1px solid #475569;
      padding-top: 5px;
      text-align: center;
      font-size: 10px;
      font-weight: 700;
      color: #334155;
    }
    .stamp-img { display: block; max-height: 54px; margin: 0 auto 4px auto; object-fit: contain; }
    .antiforgery-strip {
      margin-top: 14px;
      padding: 10px 12px;
      border: 1.5px solid #0f172a;
      border-radius: 7px;
      display: flex;
      gap: 12px;
      align-items: center;
      ${
        config.showGuillocheWatermark
          ? `background-image: url("data:image/svg+xml,${guillocheBgSvg}"); background-color: #f8fafc;`
          : 'background: #f8fafc;'
      }
    }
    .qr-holder svg { width: 82px; height: 82px; display: block; }
    .seal-title { font-size: 10.5px; font-weight: 900; color: #0f172a; text-transform: uppercase; letter-spacing: 0.03em; }
    .seal-code {
      display: inline-block;
      margin-top: 3px;
      padding: 2px 8px;
      background: #0f172a;
      color: #38bdf8;
      border-radius: 4px;
      font-weight: 800;
      font-size: 11px;
    }
    .seal-sub { font-size: 9px; color: #475569; margin-top: 4px; word-break: break-all; }
  </style>
</head>
<body>
  <div class="sheet">
    <div class="hdr">
      <div class="brand-left">
        ${config.logoDataUrl ? `<img class="logo-img" src="${escHtml(config.logoDataUrl)}" alt="Logo" />` : ''}
        <div>
          <div class="store-name">${escHtml(storeName)}</div>
          ${config.companyTagline ? `<div class="tagline">${escHtml(config.companyTagline)}</div>` : ''}
          <div class="store-contact">
            ${[storeAddress, storeCity, storePhone ? `Tel: ${storePhone}` : ''].filter(Boolean).map(escHtml).join(' • ')}
            ${config.ntnNumber || config.strnNumber ? `<br/>${[config.ntnNumber ? `NTN: ${escHtml(config.ntnNumber)}` : '', config.strnNumber ? `STRN: ${escHtml(config.strnNumber)}` : ''].filter(Boolean).join(' | ')}` : ''}
          </div>
        </div>
      </div>
      <div class="doc-badge-box">
        <div class="doc-type-pill">${escHtml(doc.docTitle)}</div>
        <div class="doc-meta mono">
          <div><strong>No:</strong> ${escHtml(doc.docNumber)}</div>
          <div><strong>Date:</strong> ${escHtml(new Date(doc.issuedAt).toLocaleString('en-PK'))}</div>
          ${doc.validUntil ? `<div><strong>Valid Until:</strong> ${escHtml(doc.validUntil)}</div>` : ''}
        </div>
      </div>
    </div>

    <div class="party-bar">
      <div>
        <div class="party-lbl">Billed / Dispatched To</div>
        <div style="font-size:13px;font-weight:800;margin-top:2px;">${escHtml(doc.customerName || 'Walk-in Customer')}</div>
        <div style="font-size:10.5px;color:#334155;">
          ${[doc.customerPhone ? `Phone: ${doc.customerPhone}` : '', doc.customerCnic ? `CNIC: ${doc.customerCnic}` : ''].filter(Boolean).map(escHtml).join(' • ')}
          ${doc.customerAddress ? `<br/>Address: ${escHtml(doc.customerAddress)}` : ''}
        </div>
      </div>
      <div>
        <div class="party-lbl">Payment &amp; Reference</div>
        <div style="font-size:11px;margin-top:2px;">
          <div><strong>Mode:</strong> ${emi ? `Installment Contract (${escHtml(emi.tenureCount)} ${escHtml(emi.frequency)})` : doc.balanceDueCents > 0 ? 'Credit / Receivable' : 'Paid in Full'}</div>
          ${doc.salesmanName ? `<div><strong>Salesman:</strong> ${escHtml(doc.salesmanName)}</div>` : ''}
          ${doc.cashierName ? `<div><strong>Cashier:</strong> ${escHtml(doc.cashierName)}</div>` : ''}
          ${doc.projectTitle ? `<div><strong>Site / Project:</strong> ${escHtml(doc.projectTitle)}</div>` : ''}
          ${doc.notes ? `<div><strong>Remarks:</strong> ${escHtml(doc.notes)}</div>` : ''}
        </div>
      </div>
    </div>

    <table class="items-table">
      <thead>
        <tr>
          <th style="width:34px;" class="c-center">#</th>
          <th>Item Description, Model &amp; Serial / IMEI</th>
          ${config.showUnitColumn ? `<th style="width:52px;" class="c-center">Unit</th>` : ''}
          ${config.showWarrantyColumn ? `<th style="width:72px;" class="c-center">Warranty</th>` : ''}
          <th style="width:52px;" class="c-center">Qty</th>
          ${
            !hidePrices
              ? `
                <th style="width:92px;" class="c-right">Unit Rate</th>
                ${config.showDiscountColumn ? `<th style="width:76px;" class="c-right">Disc</th>` : ''}
                <th style="width:102px;" class="c-right">Total</th>
              `
              : ''
          }
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>

    ${
      !hidePrices
        ? `
      <div class="summary-row">
        <div>
          ${
            hasBankInfo
              ? `<div class="bank-box">
                  <div style="font-weight:800;color:${accent};margin-bottom:2px;">BANK / RAAST PAYMENT DETAILS</div>
                  ${config.bankName ? `<div><strong>Bank:</strong> ${escHtml(config.bankName)} ${config.bankTitle ? `(${escHtml(config.bankTitle)})` : ''}</div>` : ''}
                  ${config.accountNumber ? `<div class="mono"><strong>A/C #:</strong> ${escHtml(config.accountNumber)}</div>` : ''}
                  ${config.ibanNumber ? `<div class="mono"><strong>IBAN:</strong> ${escHtml(config.ibanNumber)}</div>` : ''}
                  ${config.raastId ? `<div class="mono"><strong>Raast ID:</strong> ${escHtml(config.raastId)}</div>` : ''}
                </div>`
              : ''
          }
          ${config.warrantyTermsText ? `<div class="terms-box"><strong>Warranty &amp; Sale Terms:</strong>\n${escHtml(config.warrantyTermsText)}</div>` : ''}
        </div>
        <div class="totals-card">
          <div class="t-line"><span>Gross Subtotal</span><span class="mono">${escHtml(Money.formatPKR(doc.subtotalCents))}</span></div>
          ${doc.discountCents > 0 ? `<div class="t-line"><span>Total Discount</span><span class="mono">- ${escHtml(Money.formatPKR(doc.discountCents))}</span></div>` : ''}
          ${doc.taxCents > 0 ? `<div class="t-line"><span>Applicable Tax</span><span class="mono">${escHtml(Money.formatPKR(doc.taxCents))}</span></div>` : ''}
          ${doc.markupCents && doc.markupCents > 0 ? `<div class="t-line"><span>Installment Financing Markup</span><span class="mono">${escHtml(Money.formatPKR(doc.markupCents))}</span></div>` : ''}
          <div class="t-grand"><span>Net Total</span><span class="mono">${escHtml(Money.formatPKR(doc.totalCents))}</span></div>
          <div class="t-line" style="margin-top:4px;color:#059669;font-weight:800;"><span>Amount Paid</span><span class="mono">${escHtml(Money.formatPKR(doc.paidCents))}</span></div>
          <div class="t-line" style="color:${doc.balanceDueCents > 0 ? '#dc2626' : '#059669'};font-weight:900;font-size:12px;">
            <span>${emi ? 'Financed Installment Balance' : 'Balance Due'}</span>
            <span class="mono">${escHtml(Money.formatPKR(doc.balanceDueCents))}</span>
          </div>
        </div>
      </div>
    `
        : `<div style="margin-top:12px;" class="terms-box"><strong>Gate Pass / Site Delivery Note:</strong> Received above material &amp; serial numbers in good order and condition.</div>`
    }

    ${emiScheduleHtml}
    ${guarantorHtml}

    <div class="sig-row">
      <div class="sig-line">Customer Signature &amp; Thumb / CNIC</div>
      ${hasGuarantors ? `<div class="sig-line">Guarantor (Zamin) Signature</div>` : ''}
      <div>
        ${config.stampDataUrl ? `<img class="stamp-img" src="${escHtml(config.stampDataUrl)}" alt="Authorized Stamp" />` : ''}
        <div class="sig-line">${escHtml(config.authorizedSignatoryLabel || 'Authorized Dealer Signature & Stamp')}</div>
      </div>
    </div>

    ${
      config.showAntiForgerySeal && doc.signatureSeal
        ? `
      <div class="antiforgery-strip">
        <div class="qr-holder">${doc.signatureSeal.qrSvg}</div>
        <div style="flex:1;">
          <div class="seal-title">Ed25519 Anti-Forgery Cryptographic Invoice Seal (Tamper-Proof)</div>
          <div style="display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;margin-top:3px;">
            <div class="seal-code mono">${escHtml(doc.signatureSeal.sealCode)}</div>
            <div style="background:#ffffff;padding:2px 6px;border:1px solid #cbd5e1;border-radius:4px;">
              ${renderBarcodeSvgMarkup(doc.signatureSeal.sealCode, { height: 30, fontSize: 8 })}
            </div>
          </div>
          <div class="seal-sub mono">
            Key: ${escHtml(doc.signatureSeal.keyId)} • SHA-256: ${escHtml(doc.signatureSeal.payloadSha256.slice(0, 32))}… • Chain: ${escHtml(doc.signatureSeal.chainHash)}
          </div>
          <div style="font-size:9px;color:#334155;margin-top:3px;">
            ${escHtml(config.footerDisclaimerText)} Scan QR or 1D Seal Barcode with handheld scanner or phone to verify authentic amounts, serials &amp; paid status.
          </div>
        </div>
      </div>
    `
        : ''
    }
  </div>
</body>
</html>`;
}

export const PaperInvoicePreviewModal: React.FC<{
  isOpen: boolean;
  onClose: () => void;
  storeName: string;
  storePhone?: string;
  storeAddress?: string;
  storeCity?: string;
  config: PaperInvoiceTemplateConfig;
  doc: PrintableCommercialDocData | null;
}> = ({ isOpen, onClose, storeName, storePhone, storeAddress, storeCity, config, doc }) => {
  const [isPrinting, setIsPrinting] = useState(false);
  const [printNotice, setPrintNotice] = useState<string | null>(null);
  const [isStickerModalOpen, setIsStickerModalOpen] = useState(false);

  if (!isOpen || !doc) return null;

  const stickerUnits: WarrantyStickerUnitItem[] =
    Array.isArray(doc.warrantyStickers) && doc.warrantyStickers.length > 0
      ? doc.warrantyStickers
      : doc.items.flatMap((it) => {
          if (!it.serialNumber) return [];
          return String(it.serialNumber)
            .split(',')
            .map((chunk) => chunk.trim())
            .filter(Boolean)
            .map((chunk) => {
              const m = chunk.match(/^(.+?)\s*\[Sticker:([^\]]+)\]$/i);
              const sn = m ? m[1].trim() : chunk;
              const bc = m ? m[2].trim() : chunk;
              let expYmd: string | null = null;
              if (Number(it.warrantyDays || 0) > 0 && doc.issuedAt) {
                const exp = new Date(doc.issuedAt);
                if (!Number.isNaN(exp.getTime())) {
                  exp.setDate(exp.getDate() + Number(it.warrantyDays));
                  expYmd = exp.toISOString().slice(0, 10);
                }
              }
              return {
                productName: it.name,
                unitBarcode: bc,
                serialNumber: sn,
                invoiceNumber: doc.docNumber,
                warrantyDays: Number(it.warrantyDays || 0),
                warrantyExpiresAt: expYmd
              };
            });
        });

  const html = buildSignedPaperInvoiceHtml({
    storeName,
    storePhone,
    storeAddress,
    storeCity,
    config,
    doc
  });

  const handlePrint = async () => {
    setIsPrinting(true);
    setPrintNotice(null);
    try {
      const res = await POSBridge.trade.printA4Html({ html, silent: false });
      if (res?.success) {
        setPrintNotice('Sent to Windows Print / Save-as-PDF dialog.');
      } else {
        setPrintNotice(res?.error || 'Print dialog closed.');
      }
    } finally {
      setIsPrinting(false);
    }
  };

  return (
    <div className="modal-overlay" style={{ zIndex: 9400 }}>
      <div
        className="modal-content"
        style={{
          maxWidth: '960px',
          width: '95vw',
          height: '92vh',
          display: 'flex',
          flexDirection: 'column',
          overflow: 'hidden'
        }}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ShieldCheck size={18} color="var(--accent-emerald)" />
            <div>
              <h3 style={{ margin: 0, fontSize: '15px', fontWeight: 800 }}>
                {doc.docTitle} — {doc.docNumber} ({config.paperSize} Paper)
              </h3>
              {doc.signatureSeal && (
                <div className="mono" style={{ fontSize: '11px', color: 'var(--accent-emerald)', fontWeight: 700 }}>
                  Ed25519 Signed Seal: {doc.signatureSeal.sealCode}
                </div>
              )}
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
            {stickerUnits.length > 0 && (
              <button
                type="button"
                className="btn-secondary"
                style={{ color: 'var(--accent-indigo)', borderColor: 'rgba(99, 102, 241, 0.4)', fontWeight: 800 }}
                onClick={() => setIsStickerModalOpen(true)}
              >
                <Barcode size={14} />
                <span>Print Warranty Seal Stickers ({stickerUnits.length})</span>
              </button>
            )}
            {doc.whatsappShareUrl && (
              <button
                type="button"
                className="btn-secondary"
                style={{ color: 'var(--accent-emerald)', borderColor: 'rgba(16, 185, 129, 0.35)' }}
                onClick={() => POSBridge.trade.openWhatsAppReminder({ url: doc.whatsappShareUrl! })}
              >
                <MessageSquare size={14} />
                <span>Send on WhatsApp Web</span>
              </button>
            )}
            <button type="button" className="btn-primary" onClick={handlePrint} disabled={isPrinting}>
              <Printer size={14} />
              <span>{isPrinting ? 'Opening Print / PDF...' : `Print / Save ${config.paperSize} PDF`}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', padding: '4px' }}
            >
              <X size={18} />
            </button>
          </div>
        </div>

        {printNotice && (
          <div
            style={{
              padding: '8px 18px',
              backgroundColor: 'rgba(16, 185, 129, 0.12)',
              borderBottom: '1px solid rgba(16, 185, 129, 0.25)',
              color: 'var(--accent-emerald)',
              fontSize: '12px',
              fontWeight: 700,
              display: 'flex',
              alignItems: 'center',
              gap: '6px'
            }}
          >
            <CheckCircle2 size={14} />
            <span>{printNotice}</span>
          </div>
        )}

        <div style={{ flex: 1, backgroundColor: '#cbd5e1', padding: '16px', overflowY: 'auto' }}>
          <iframe
            title="Signed A4 Paper Invoice Preview"
            srcDoc={html}
            style={{
              width: '100%',
              minHeight: '1040px',
              border: 'none',
              borderRadius: '8px',
              backgroundColor: '#ffffff',
              boxShadow: '0 10px 30px rgba(15, 23, 42, 0.22)'
            }}
          />
        </div>
      </div>

      <WarrantyStickerPrintModal
        isOpen={isStickerModalOpen}
        onClose={() => setIsStickerModalOpen(false)}
        storeName={storeName}
        storePhone={storePhone}
        units={stickerUnits}
      />
    </div>
  );
};
