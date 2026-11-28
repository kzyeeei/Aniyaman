import { forwardRef, type CSSProperties, type ReactNode } from 'react';
import { PAYMENT_STATUS_LABELS } from '../types/domain';
import { formatDate, formatDateTime } from '../utils/dates';
import { remainingBalance } from '../utils/amortization';
import { formatPHP } from '../utils/money';
import { receiptMethodText, receiptStamp, receiptStatusNote, receiptTotals, type PaymentReceiptData } from '../utils/receipt';

/*
 * The e-receipt is styled with explicit hex colors and inline styles on purpose: the PNG export
 * re-renders this exact element, so it must not depend on Tailwind variables, dark-mode or the viewport.
 */
const C = {
  forest: '#1B4D2B',
  forestDark: '#123820',
  soft: '#EBF1E7',
  ink: '#17251C',
  muted: '#56665B',
  line: '#E1E6DB',
  white: '#FFFFFF',
  gold: '#7A5A00',
  goldSoft: '#FAF2DB',
  danger: '#B3261E',
  dangerSoft: '#FCEAE8',
};

const STATUS_STYLE = {
  verified: { fg: '#165B26', bg: '#DDF0DF', dot: '#2F7D45' },
  pending: { fg: C.gold, bg: C.goldSoft, dot: '#D9A62E' },
  rejected: { fg: C.danger, bg: C.dangerSoft, dot: C.danger },
} as const;

const FONT_SANS = "'Plus Jakarta Sans', system-ui, -apple-system, 'Segoe UI', sans-serif";
const FONT_DISPLAY = "'Fraunces', Georgia, 'Times New Roman', serif";

const wrapText: CSSProperties = { minWidth: 0, overflowWrap: 'anywhere' };

function Line({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, padding: '7px 0', fontSize: 13, lineHeight: 1.4 }}>
      <span style={{ color: C.muted, flexShrink: 0 }}>{label}</span>
      <span style={{ ...wrapText, textAlign: 'right', fontWeight: 600, color: C.ink }}>{value}</span>
    </div>
  );
}

function SectionTitle({ children }: { children: ReactNode }) {
  return <p style={{ margin: '16px 0 2px', fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: C.muted }}>{children}</p>;
}

function CheckIcon({ color }: { color: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M5 12.5 10 17l9-10" />
    </svg>
  );
}

function ClockIcon({ color }: { color: string }) {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </svg>
  );
}

/** GCash-inspired digital receipt. Used for the post-submission confirmation and for viewing any payment receipt. */
export const ReceiptCard = forwardRef<HTMLDivElement, { data: PaymentReceiptData }>(function ReceiptCard({ data }, ref) {
  const { payment, loan } = data;
  const status = STATUS_STYLE[payment.status];
  const note = receiptStatusNote(payment);
  const totals = receiptTotals(data);
  const verified = payment.status === 'verified';
  const statusTitle = verified ? 'Payment verified' : payment.status === 'pending' ? 'Payment submitted' : 'Payment not accepted';

  return (
    <div
      ref={ref}
      style={{
        width: '100%',
        maxWidth: '100%',
        boxSizing: 'border-box',
        overflow: 'hidden',
        background: C.white,
        color: C.ink,
        fontFamily: FONT_SANS,
        borderRadius: 20,
        border: `1px solid ${C.line}`,
        boxShadow: '0 10px 30px -18px rgba(27,77,43,0.45)',
      }}
    >
      {/* Brand header: logo centered on a white badge so it stays crisp and visible against the green */}
      <div style={{ background: `linear-gradient(160deg, ${C.forest} 0%, ${C.forestDark} 100%)`, padding: '20px 20px 56px', color: C.white, textAlign: 'center' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', background: C.white, borderRadius: 14, padding: '8px 16px', boxShadow: '0 4px 14px -6px rgba(0,0,0,0.45)' }}>
          <img src="/logo-mark.png" alt="AniYaman" width={458} height={307} decoding="async" style={{ height: 48, width: 'auto', maxWidth: '100%', display: 'block', objectFit: 'contain' }} />
        </span>
        <p style={{ margin: '10px 0 0', fontSize: 11, fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase', opacity: 0.9 }}>E-Receipt</p>
      </div>

      {/* Overlapping summary */}
      <div style={{ margin: '-40px 14px 0', position: 'relative', background: C.white, border: `1px solid ${C.line}`, borderRadius: 16, padding: '18px 16px', textAlign: 'center', boxShadow: '0 6px 18px -12px rgba(23,37,28,0.35)' }}>
        <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: 36, height: 36, borderRadius: 999, background: status.bg }}>
          {verified ? <CheckIcon color={status.fg} /> : <ClockIcon color={status.fg} />}
        </span>
        <p style={{ margin: '8px 0 0', fontSize: 13, fontWeight: 600, color: C.muted }}>{statusTitle}</p>
        <p style={{ margin: '4px 0 0', fontFamily: FONT_DISPLAY, fontSize: 34, lineHeight: 1.1, fontWeight: 700, color: C.forest, fontVariantNumeric: 'tabular-nums', overflowWrap: 'anywhere' }}>
          {formatPHP(payment.amount)}
        </p>
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 10, padding: '4px 12px', borderRadius: 999, background: status.bg, color: status.fg, fontSize: 12, fontWeight: 700 }}>
          <span style={{ width: 7, height: 7, borderRadius: 999, background: status.dot }} />
          {PAYMENT_STATUS_LABELS[payment.status]}
        </span>
      </div>

      <div style={{ padding: '4px 20px 18px' }}>
        {note && (
          <p style={{ margin: '14px 0 0', padding: '9px 12px', borderRadius: 10, background: payment.status === 'rejected' ? C.dangerSoft : C.goldSoft, color: payment.status === 'rejected' ? C.danger : C.gold, fontSize: 12, lineHeight: 1.45 }}>{note}</p>
        )}

        <SectionTitle>Borrower</SectionTitle>
        <div style={{ borderTop: `1px solid ${C.line}` }}>
          <Line label="Name" value={data.borrowerName ?? '—'} />
          {data.borrowerEmail && <Line label="Email" value={data.borrowerEmail} />}
          {data.borrowerMobile && <Line label="Mobile" value={data.borrowerMobile} />}
        </div>

        <SectionTitle>Transaction</SectionTitle>
        <div style={{ borderTop: `1px solid ${C.line}` }}>
          <Line label="Loan number" value={loan?.loan_no ?? '—'} />
          <Line label="Payment method" value={receiptMethodText(payment)} />
          <Line label="Reference no." value={payment.reference_number} />
          <Line label="Date paid" value={formatDate(payment.paid_on)} />
          <Line label="Recorded" value={formatDateTime(payment.created_at)} />
          {payment.verified_at && <Line label={payment.status === 'rejected' ? 'Reviewed' : 'Verified'} value={formatDateTime(payment.verified_at)} />}
        </div>

        {verified && (
          <>
            <SectionTitle>Installment breakdown</SectionTitle>
            <div style={{ borderTop: `1px solid ${C.line}` }}>
              {data.allocations.length === 0 ? (
                <p style={{ margin: '8px 0', fontSize: 13, color: C.muted }}>No allocation details are available.</p>
              ) : (
                data.allocations.map(({ allocation: a, schedule: s }) => (
                  <div key={a.id} style={{ padding: '9px 0', borderBottom: `1px solid ${C.line}` }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, fontWeight: 700 }}>
                      <span>Installment #{s?.installment_no ?? '—'}</span>
                      <span style={{ color: C.muted, fontWeight: 500 }}>Due {formatDate(s?.due_date)}</span>
                    </div>
                    <Line label="Principal" value={formatPHP(a.principal_applied)} />
                    <Line label="Interest" value={formatPHP(a.interest_applied)} />
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 13, fontWeight: 700, color: C.forest }}>
                      <span>Total</span>
                      <span>{formatPHP(a.amount_applied)}</span>
                    </div>
                  </div>
                ))
              )}
              {data.allocations.length > 1 && (
                <div style={{ padding: '9px 0', fontSize: 12, color: C.muted, display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                  <span>Total applied</span>
                  <span style={{ fontWeight: 600, color: C.ink }}>
                    {formatPHP(totals.principal)} + {formatPHP(totals.interest)} = {formatPHP(totals.total)}
                  </span>
                </div>
              )}
            </div>
            {loan && (
              <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, background: C.soft, borderRadius: 12, padding: '12px 14px' }}>
                <span style={{ fontSize: 13, color: C.muted, fontWeight: 600 }}>Updated loan balance</span>
                <span style={{ fontSize: 17, fontWeight: 800, color: C.forest, fontVariantNumeric: 'tabular-nums', ...wrapText }}>{formatPHP(remainingBalance(loan))}</span>
              </div>
            )}
          </>
        )}

        {/* Authenticity footer */}
        <div style={{ marginTop: 18, paddingTop: 12, borderTop: `1px dashed ${C.line}`, textAlign: 'center' }}>
          <p style={{ margin: 0, fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', color: C.forest }}>Ref. stamp {receiptStamp(payment)}</p>
          <p style={{ margin: '3px 0 0', fontSize: 10.5, color: C.muted }}>{payment.payment_no} · System-generated by AniYaman</p>
        </div>
      </div>
    </div>
  );
});
