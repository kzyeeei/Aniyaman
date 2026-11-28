import {
  PAYMENT_CHANNEL_LABELS,
  PAYMENT_STATUS_LABELS,
  type Loan,
  type Payment,
  type PaymentAllocation,
  type ScheduleRow,
} from '../types/domain';
import { formatDate, formatDateTime } from './dates';
import { remainingBalance } from './amortization';
import { formatPHP, sumMoney } from './money';

export interface PaymentReceiptData {
  payment: Payment;
  loan?: Pick<Loan, 'loan_no' | 'outstanding_balance'> | undefined;
  borrowerName?: string;
  borrowerEmail?: string | null;
  borrowerMobile?: string | null;
  allocations: { allocation: PaymentAllocation; schedule: ScheduleRow | undefined }[];
}

/* ---------- Shared helpers ---------- */

export function receiptFileName(data: PaymentReceiptData, ext: 'png' | 'pdf'): string {
  const safe = data.payment.payment_no.replace(/[^A-Za-z0-9_-]+/g, '-');
  return `AniYaman-Receipt-${safe}.${ext}`;
}

export function receiptMethodText(payment: Payment): string {
  return `${PAYMENT_CHANNEL_LABELS[payment.channel]}${payment.provider ? ` · ${payment.provider}` : ''}`;
}

export function receiptStatusNote(payment: Payment): string | null {
  if (payment.status === 'pending') return 'This payment is awaiting verification. It is not an official receipt until verified.';
  if (payment.status === 'rejected') return `This payment was rejected and was not applied to the loan.${payment.rejection_reason ? ` Reason: ${payment.rejection_reason}` : ''}`;
  return null;
}

/** Short, human-checkable reference stamp derived from the receipt's own fields (a visual marker, not a security token). */
export function receiptStamp(payment: Payment): string {
  const source = `${payment.payment_no}|${payment.reference_number}|${payment.amount}|${payment.created_at}`;
  let hash = 5381;
  for (let i = 0; i < source.length; i += 1) hash = ((hash << 5) + hash + source.charCodeAt(i)) >>> 0;
  return `ANY-${hash.toString(16).toUpperCase().padStart(8, '0')}`;
}

export function receiptTotals(data: PaymentReceiptData) {
  return {
    principal: sumMoney(data.allocations.map(({ allocation }) => allocation.principal_applied)),
    interest: sumMoney(data.allocations.map(({ allocation }) => allocation.interest_applied)),
    total: sumMoney(data.allocations.map(({ allocation }) => allocation.amount_applied)),
  };
}

function triggerDownload(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function logoAsDataUrl(): Promise<string | null> {
  try {
    const res = await fetch('/logo-mark.png');
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/* ---------- PNG: exact export of the on-screen e-receipt card ---------- */

/** Renders the card element to a crisp PNG (3x) and downloads it immediately. */
export async function downloadReceiptPng(node: HTMLElement, data: PaymentReceiptData): Promise<void> {
  const { toBlob } = await import('html-to-image');
  if (document.fonts?.ready) await document.fonts.ready.catch(() => undefined);
  const options = { pixelRatio: 3, backgroundColor: '#FFFFFF', cacheBust: true } as const;
  let blob: Blob | null = null;
  try {
    blob = await toBlob(node, options);
  } catch {
    // Cross-origin font stylesheets can block font embedding; retry without embedding them.
    blob = await toBlob(node, { ...options, skipFonts: true });
  }
  if (!blob) throw new Error('The receipt image could not be created.');
  triggerDownload(receiptFileName(data, 'png'), blob);
}

/* ---------- PDF: vector, printable official receipt ---------- */

// jsPDF's built-in fonts cannot draw the peso sign, so the PDF writes amounts as "PHP 1,234.00".
const pdfMoney = (value: Parameters<typeof formatPHP>[0]) => formatPHP(value).replace('₱', 'PHP ');

export async function downloadReceiptPdf(data: PaymentReceiptData): Promise<void> {
  const [{ jsPDF }, logo] = await Promise.all([import('jspdf'), logoAsDataUrl()]);
  const { payment, loan } = data;
  const doc = new jsPDF({ unit: 'pt', format: 'a4', compress: true });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 48;
  const innerW = W - M * 2;
  const forest: [number, number, number] = [27, 77, 43];
  const ink: [number, number, number] = [23, 37, 28];
  const muted: [number, number, number] = [86, 102, 91];
  const line: [number, number, number] = [225, 230, 219];
  const statusColor: [number, number, number] = payment.status === 'verified' ? [22, 91, 38] : payment.status === 'pending' ? [122, 90, 0] : [179, 38, 30];
  let y = 44;

  const ensure = (needed: number) => {
    if (y + needed > H - 70) {
      doc.addPage();
      y = 48;
    }
  };

  // Header: dark green band with the logo centered on a white badge so it never blends into the green
  const BAND_H = 112;
  const BADGE_W = 132;
  const BADGE_H = 80;
  const badgeX = (W - BADGE_W) / 2;
  const badgeY = (BAND_H - BADGE_H) / 2;
  doc.setFillColor(...forest);
  doc.rect(0, 0, W, BAND_H, 'F');
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(badgeX, badgeY, BADGE_W, BADGE_H, 14, 14, 'F');
  let drewLogo = false;
  if (logo) {
    try {
      // Logo is 458x307: fit inside the badge with padding, preserving aspect ratio.
      const logoH = 56;
      const logoW = (458 / 307) * logoH;
      doc.addImage(logo, 'PNG', (W - logoW) / 2, badgeY + (BADGE_H - logoH) / 2, logoW, logoH);
      drewLogo = true;
    } catch {
      /* logo is decorative; fall back to the wordmark */
    }
  }
  if (!drewLogo) doc.setFont('helvetica', 'bold').setFontSize(22).setTextColor(...forest).text('AniYaman', W / 2, badgeY + BADGE_H / 2 + 8, { align: 'center' });
  y = BAND_H + 30;
  doc.setFont('helvetica', 'bold').setFontSize(15).setTextColor(...ink).text('OFFICIAL PAYMENT RECEIPT', W / 2, y, { align: 'center' });
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(...muted).text(`${payment.payment_no}  |  Agricultural micro-lending`, W / 2, y + 17, { align: 'center' });
  y += 36;
  doc.setDrawColor(...forest).setLineWidth(1.5).line(M, y, W - M, y);
  y += 30;

  // Amount + status
  doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(...muted).text('AMOUNT PAID', M, y);
  y += 28;
  doc.setFont('helvetica', 'bold').setFontSize(30).setTextColor(...forest).text(pdfMoney(payment.amount), M, y);
  const statusLabel = PAYMENT_STATUS_LABELS[payment.status].toUpperCase();
  doc.setFontSize(9).setFont('helvetica', 'bold');
  const pillW = doc.getTextWidth(statusLabel) + 24;
  doc.setDrawColor(...statusColor).setLineWidth(1).roundedRect(W - M - pillW, y - 20, pillW, 22, 11, 11, 'S');
  doc.setTextColor(...statusColor).text(statusLabel, W - M - pillW / 2, y - 5, { align: 'center' });
  y += 26;

  const section = (title: string) => {
    ensure(40);
    doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(...muted).text(title.toUpperCase(), M, y);
    y += 8;
    doc.setDrawColor(...line).setLineWidth(0.75).line(M, y, W - M, y);
    y += 16;
  };
  const row = (k: string, v: string) => {
    doc.setFont('helvetica', 'bold').setFontSize(10.5);
    const lines = doc.splitTextToSize(v || '—', innerW * 0.6) as string[];
    ensure(lines.length * 14 + 6);
    doc.setFont('helvetica', 'normal').setTextColor(...muted).text(k, M, y);
    doc.setFont('helvetica', 'bold').setTextColor(...ink).text(lines, W - M, y, { align: 'right' });
    y += lines.length * 14 + 4;
  };

  section('Borrower');
  row('Name', data.borrowerName ?? '—');
  if (data.borrowerEmail) row('Email', data.borrowerEmail);
  if (data.borrowerMobile) row('Mobile', data.borrowerMobile);
  y += 10;

  section('Transaction');
  row('Loan number', loan?.loan_no ?? '—');
  row('Payment method', receiptMethodText(payment).replace('·', '-'));
  row('Reference number', payment.reference_number);
  row('Date paid', formatDate(payment.paid_on));
  row('Recorded', formatDateTime(payment.created_at));
  if (payment.verified_at) row('Verified', formatDateTime(payment.verified_at));
  y += 10;

  if (payment.status === 'verified') {
    section('Installment breakdown');
    if (data.allocations.length === 0) {
      row('Allocation', 'No allocation details available');
    } else {
      const cols = { inst: M, due: M + 70, principal: W - M - 190, interest: W - M - 95, total: W - M };
      doc.setFont('helvetica', 'bold').setFontSize(9).setTextColor(...muted);
      doc.text('Installment', cols.inst, y);
      doc.text('Due', cols.due, y);
      doc.text('Principal', cols.principal, y, { align: 'right' });
      doc.text('Interest', cols.interest, y, { align: 'right' });
      doc.text('Total', cols.total, y, { align: 'right' });
      y += 16;
      for (const { allocation: a, schedule: s } of data.allocations) {
        ensure(20);
        doc.setFont('helvetica', 'normal').setFontSize(10).setTextColor(...ink);
        doc.text(`#${s?.installment_no ?? '-'}`, cols.inst, y);
        doc.text(formatDate(s?.due_date), cols.due, y);
        doc.text(pdfMoney(a.principal_applied), cols.principal, y, { align: 'right' });
        doc.text(pdfMoney(a.interest_applied), cols.interest, y, { align: 'right' });
        doc.setFont('helvetica', 'bold').text(pdfMoney(a.amount_applied), cols.total, y, { align: 'right' });
        y += 18;
      }
      const totals = receiptTotals(data);
      ensure(30);
      doc.setDrawColor(...line).line(M, y - 8, W - M, y - 8);
      doc.setFont('helvetica', 'bold').setFontSize(10).setTextColor(...forest);
      doc.text('Total applied', cols.inst, y + 6);
      doc.text(pdfMoney(totals.principal), cols.principal, y + 6, { align: 'right' });
      doc.text(pdfMoney(totals.interest), cols.interest, y + 6, { align: 'right' });
      doc.text(pdfMoney(totals.total), cols.total, y + 6, { align: 'right' });
      y += 28;
    }
    if (loan) {
      ensure(54);
      doc.setFillColor(235, 241, 231).roundedRect(M, y, innerW, 38, 8, 8, 'F');
      doc.setFont('helvetica', 'normal').setFontSize(10.5).setTextColor(...muted).text('Updated loan balance', M + 14, y + 24);
      doc.setFont('helvetica', 'bold').setFontSize(14).setTextColor(...forest).text(pdfMoney(remainingBalance(loan)), W - M - 14, y + 25, { align: 'right' });
      y += 54;
    }
  }

  const note = receiptStatusNote(payment);
  if (note) {
    doc.setFont('helvetica', 'normal').setFontSize(10);
    const lines = doc.splitTextToSize(note, innerW - 24) as string[];
    ensure(lines.length * 13 + 30);
    doc.setFillColor(250, 242, 219).roundedRect(M, y, innerW, lines.length * 13 + 16, 8, 8, 'F');
    doc.setTextColor(111, 82, 0).text(lines, M + 12, y + 18);
    y += lines.length * 13 + 30;
  }

  // Footer on every page
  const stamp = receiptStamp(payment);
  const generated = formatDateTime(new Date().toISOString());
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(...line).setLineWidth(0.75).line(M, H - 58, W - M, H - 58);
    doc.setFont('helvetica', 'normal').setFontSize(8.5).setTextColor(...muted);
    doc.text(`Generated ${generated} by AniYaman. This is a system-generated receipt.`, M, H - 42);
    doc.text(`Reference stamp ${stamp}  |  ${payment.payment_no}`, M, H - 29);
    doc.text(`Page ${p} of ${pages}`, W - M, H - 29, { align: 'right' });
  }

  triggerDownload(receiptFileName(data, 'pdf'), doc.output('blob'));
}
