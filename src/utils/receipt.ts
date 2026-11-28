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
import { getPaymentBrand } from './paymentBrands';

export interface PaymentReceiptData {
  payment: Payment;
  loan?: Pick<Loan, 'loan_no' | 'outstanding_balance'> | undefined;
  borrowerName?: string;
  borrowerEmail?: string | null;
  borrowerMobile?: string | null;
  allocations: { allocation: PaymentAllocation; schedule: ScheduleRow | undefined }[];
}

const WIDTH = 60;
const rule = (char = '-') => char.repeat(WIDTH);
const center = (text: string) => ' '.repeat(Math.max(0, Math.floor((WIDTH - text.length) / 2))) + text;
const line = (label: string, value: string) => {
  const gap = Math.max(2, WIDTH - label.length - value.length);
  return `${label}${' '.repeat(gap)}${value}`;
};

function receiptFileName(data: PaymentReceiptData, ext: 'txt' | 'html'): string {
  const safe = data.payment.payment_no.replace(/[^A-Za-z0-9_-]+/g, '-');
  return `AniYaman-Receipt-${safe}.${ext}`;
}

function methodText(payment: Payment): string {
  return `${PAYMENT_CHANNEL_LABELS[payment.channel]}${payment.provider ? ` - ${payment.provider}` : ''}`;
}

function methodHtml(payment: Payment): string {
  const provider = payment.provider ?? '';
  const brand = getPaymentBrand(provider);
  const label = esc(PAYMENT_CHANNEL_LABELS[payment.channel]);
  if (!provider || !brand) return `${label}${provider ? ` · ${esc(provider)}` : ''}`;
  return `${label} · <strong class="provider-wordmark" style="color:${brand.color}">${esc(brand.name)}</strong>`;
}

function statusNote(payment: Payment): string | null {
  if (payment.status === 'pending') return 'This payment is awaiting verification. It is not an official receipt until verified.';
  if (payment.status === 'rejected') return `This payment was rejected and was not applied to the loan.${payment.rejection_reason ? ` Reason: ${payment.rejection_reason}` : ''}`;
  return null;
}

/** Plain-text receipt (UTF-8 with BOM so Windows Notepad shows the peso sign). */
function buildReceiptText(data: PaymentReceiptData): string {
  const { payment, loan } = data;
  const out: string[] = [
    center('ANIYAMAN'),
    center('Agricultural micro-lending'),
    center('PAYMENT RECEIPT'),
    rule('='),
    line('Receipt no.', payment.payment_no),
    line('Status', PAYMENT_STATUS_LABELS[payment.status]),
    line('Amount paid', formatPHP(payment.amount)),
    rule(),
    'BORROWER',
    line('Name', data.borrowerName ?? '-'),
    ...(data.borrowerEmail ? [line('Email', data.borrowerEmail)] : []),
    ...(data.borrowerMobile ? [line('Mobile', data.borrowerMobile)] : []),
    rule(),
    'TRANSACTION',
    line('Loan reference', loan?.loan_no ?? '-'),
    line('Payment method', methodText(payment)),
    line('Reference no.', payment.reference_number),
    line('Date paid', formatDate(payment.paid_on)),
    line('Recorded', formatDateTime(payment.created_at)),
    ...(payment.verified_at ? [line('Verified', formatDateTime(payment.verified_at))] : []),
  ];

  if (payment.status === 'verified') {
    out.push(rule(), 'ALLOCATION BREAKDOWN');
    if (data.allocations.length === 0) {
      out.push('No allocation details are available.');
    } else {
      out.push('Inst  Due date        Principal      Interest         Total');
      for (const { allocation: a, schedule: s } of data.allocations) {
        const inst = `#${s?.installment_no ?? '-'}`.padEnd(6);
        const due = formatDate(s?.due_date).padEnd(13);
        out.push(`${inst}${due}${formatPHP(a.principal_applied).padStart(12)}${formatPHP(a.interest_applied).padStart(14)}${formatPHP(a.amount_applied).padStart(14)}`);
      }
      out.push(line('Total applied', formatPHP(sumMoney(data.allocations.map(({ allocation }) => allocation.amount_applied)))));
    }
    if (loan) out.push(line('Loan balance now', formatPHP(remainingBalance(loan))));
  }

  const note = statusNote(payment);
  if (note) out.push(rule(), ...wrap(note));
  out.push(rule('='), `Generated ${formatDateTime(new Date().toISOString())} by AniYaman.`, rule('='), '');
  return `\uFEFF${out.join('\r\n')}`;
}

function wrap(text: string): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let current = '';
  for (const word of words) {
    if ((current + ' ' + word).trim().length > WIDTH) {
      lines.push(current);
      current = word;
    } else {
      current = (current + ' ' + word).trim();
    }
  }
  if (current) lines.push(current);
  return lines;
}

const esc = (value: string | number | null | undefined) =>
  String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Self-contained, printable HTML receipt. `logoDataUrl` is inlined so the file works offline. */
function buildReceiptHtml(data: PaymentReceiptData, logoDataUrl?: string | null): string {
  const { payment, loan } = data;
  const row = (label: string, value: string) => `<tr><th>${esc(label)}</th><td>${esc(value)}</td></tr>`;
  const note = statusNote(payment);
  const allocationRows = data.allocations
    .map(({ allocation: a, schedule: s }) => `<tr><td>#${esc(s?.installment_no ?? '-')}</td><td>${esc(formatDate(s?.due_date))}</td><td class="n">${esc(formatPHP(a.principal_applied))}</td><td class="n">${esc(formatPHP(a.interest_applied))}</td><td class="n"><strong>${esc(formatPHP(a.amount_applied))}</strong></td></tr>`)
    .join('');
  const tone = payment.status === 'verified' ? '#165B26' : payment.status === 'pending' ? '#7A5A00' : '#B3261E';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Receipt ${esc(payment.payment_no)} - AniYaman</title>
<style>
  :root{color-scheme:light}*{box-sizing:border-box}
  body{margin:0;background:#FBF8F0;color:#14231A;font:14px/1.5 "Plus Jakarta Sans",system-ui,-apple-system,"Segoe UI",sans-serif;font-variant-numeric:tabular-nums}
  .sheet{width:calc(100% - 24px);max-width:680px;margin:12px auto;padding:clamp(16px,4vw,28px);background:#FFFEFB;border:1px solid #E8E2D6;border-radius:12px}
  header{display:flex;flex-direction:column;align-items:center;gap:8px;border-bottom:2px solid #165B26;padding-bottom:16px;text-align:center}
  header img{height:64px;width:auto;max-width:100%}h1{margin:0;font-size:18px;color:#165B26}.ref{color:#5B6B60;font-size:12px;word-break:break-all;text-align:center}
  .amount{display:flex;justify-content:space-between;align-items:center;gap:12px;margin:20px 0 4px}.amount strong{font-size:30px;color:#165B26}
  .badge{padding:2px 12px;border-radius:999px;font-size:12px;font-weight:700;color:${tone};border:1px solid ${tone}}
  .provider-wordmark{display:inline-block;padding:2px 7px;border:1px solid #E8E2D6;border-radius:6px;background:#fff;font-size:12px}
  h2{font-size:12px;letter-spacing:.06em;text-transform:uppercase;color:#5B6B60;margin:22px 0 6px}
  table{width:100%;table-layout:fixed;border-collapse:collapse}th{text-align:left;font-weight:500;color:#5B6B60;width:38%}td,th{padding:6px 0;border-bottom:1px solid #E8E2D6;vertical-align:top;overflow-wrap:anywhere}
  td.n,th.n{text-align:right}.alloc th{width:auto;font-size:12px}.note{margin-top:16px;padding:10px 12px;border-radius:8px;background:#FDF4DC;color:#7A5A00;font-size:12px}
  .table-scroll{max-width:100%;overflow-x:auto}.alloc{min-width:520px;table-layout:auto}
  footer{margin-top:24px;color:#5B6B60;font-size:11px}
  @media print{body{background:#fff}.sheet{margin:0;border:0;max-width:none}}
</style></head><body><main class="sheet">
<header>${logoDataUrl ? `<img src="${logoDataUrl}" alt="AniYaman">` : '<h1>AniYaman</h1>'}<div class="ref">Agricultural micro-lending</div>
<div><h1>Payment receipt</h1><div class="ref">${esc(payment.payment_no)}</div></div></header>
<div class="amount"><strong>${esc(formatPHP(payment.amount))}</strong><span class="badge">${esc(PAYMENT_STATUS_LABELS[payment.status])}</span></div>
<h2>Borrower</h2><table>${row('Name', data.borrowerName ?? '-')}${data.borrowerEmail ? row('Email', data.borrowerEmail) : ''}${data.borrowerMobile ? row('Mobile', data.borrowerMobile) : ''}</table>
<h2>Transaction</h2><table>${row('Loan reference', loan?.loan_no ?? '-')}<tr><th>Payment method</th><td>${methodHtml(payment)}</td></tr>${row('Reference number', payment.reference_number)}${row('Date paid', formatDate(payment.paid_on))}${row('Recorded', formatDateTime(payment.created_at))}${payment.verified_at ? row('Verified', formatDateTime(payment.verified_at)) : ''}</table>
${payment.status === 'verified' ? `<h2>Allocation breakdown</h2>${data.allocations.length === 0 ? '<p>No allocation details are available.</p>' : `<div class="table-scroll"><table class="alloc"><thead><tr><th>Installment</th><th>Due</th><th class="n">Principal</th><th class="n">Interest</th><th class="n">Total</th></tr></thead><tbody>${allocationRows}</tbody></table></div>`}${loan ? `<p style="text-align:right;margin:10px 0 0">Loan balance now: <strong>${esc(formatPHP(remainingBalance(loan)))}</strong></p>` : ''}` : ''}
${note ? `<div class="note">${esc(note)}</div>` : ''}
<footer>Generated ${esc(formatDateTime(new Date().toISOString()))} by AniYaman.</footer></main></body></html>`;
}

function downloadFile(filename: string, content: string, mime: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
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

export function downloadReceiptText(data: PaymentReceiptData): void {
  downloadFile(receiptFileName(data, 'txt'), buildReceiptText(data), 'text/plain;charset=utf-8');
}

export async function downloadReceiptHtml(data: PaymentReceiptData): Promise<void> {
  downloadFile(receiptFileName(data, 'html'), buildReceiptHtml(data, await logoAsDataUrl()), 'text/html;charset=utf-8');
}
