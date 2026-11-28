# AniYaman

Agricultural micro-lending web app (PWA-ready) for Filipino farmers. Vite + React + TypeScript + Tailwind v4 + Supabase.

## Setup

```bash
npm install
cp .env.example .env   # then fill in your Supabase URL and anon key
npm run dev
```

`.env` is git-ignored. Never commit real secrets; `.env.example` is the only env file that belongs in the repo.

## Supabase password recovery (email code flow)

Flow: **Sign in → Forgot password** (`/forgot-password`, enter email) → **Enter code** (`/reset-password`, 6-digit code from Gmail, resend timer) → **New password** (same page, show/hide toggles + live rules) → back to **Sign in** with a green "Password updated" banner.

Dashboard setup (Supabase → your project):

1. **Authentication → URL Configuration**
   - Site URL: `https://aniyaman.vercel.app`
   - Redirect URLs (add all):
     - `https://aniyaman.vercel.app/**`
     - `http://127.0.0.1:5173/**`
     - `http://localhost:5173/**` (optional, if you ever open the dev server that way)
2. **Authentication → Email Templates → Reset Password**: paste `supabase/templates/recovery.html`. The template must contain `{{ .Token }}`, otherwise the email has no code. Keep `{{ .ConfirmationURL }}` as the fallback link.
3. **Authentication → SMTP Settings**: enable **custom SMTP** before going live. Supabase's built-in mailer is for testing only (very low hourly cap, and only delivers to your project's team members), so real borrowers will not get codes without custom SMTP.
4. **Email OTP length** must be `6` (matches `RECOVERY_CODE_LENGTH` in `src/lib/auth.ts`). Default **Email OTP expiration** is 1 hour; shorten it if you prefer (e.g. 900 seconds).
5. No SQL migration is needed. Password rules are enforced in the app (`validatePassword`: 8+ characters, a letter and a number); set **Authentication → Sign In / Providers → Email → Minimum password length** to 8 so the server agrees.

`vercel.json` rewrites every path to `/index.html` so refreshing `/reset-password` or `/forgot-password` works in production. The dev server is pinned to `http://127.0.0.1:5173` (`vite.config.ts`, `strictPort`) so it always matches the Redirect URL allow-list.

### If the Gmail code never arrives

Work through these in order (the app gives the same neutral message whether or not the address is registered, so the cause is almost always on the Supabase side):

1. **Authentication → Logs** (Auth logs): look for `Error sending recovery email` (SMTP problem), `over_email_send_rate_limit` (hourly cap) or a 200 with no mail (address not registered, or the mailer is restricted to team members).
2. **Custom SMTP not set** is the usual cause. Authentication → SMTP Settings → enable custom SMTP. For Gmail: host `smtp.gmail.com`, port `465`, username = the Gmail address, password = a Google **App Password** (needs 2-Step Verification), sender email = the same address. Gmail caps daily sending, so use Resend/Brevo/Postmark with a verified domain for production.
3. **Template**: the code only appears if **Email Templates → Reset Password** contains `{{ .Token }}` (not the Magic Link template, and `{{ .TokenHash }}` is not needed).
4. **Account**: the address must belong to an existing user (Authentication → Users). Check Spam and Promotions.
5. Wait for the resend timer; Supabase allows one reset email per address per ~60 seconds.

## Notifications (staff and borrower bell)

Notifications are created by `SECURITY DEFINER` database triggers, never by the browser, and delivered with Supabase Realtime (plus a 60 s refresh, or 15 s if the live channel drops).

| Event | Trigger | Recipients | Opens |
| --- | --- | --- | --- |
| Application submitted | `loan_applications_notify_staff` (+ `_insert`) | active `credit_officer` and `admin` | `/staff?tab=credit&applicationId=…` |
| Loan product created or re-activated | `loan_products_notify_borrowers` (+ `_reopened`) | active `borrower`s | `/app/products?product=…` |

Apply in the Supabase SQL Editor, in this order, running each file on its own: `20261204000000_notification_enum_loan_product_update.sql`, then `20261204000001_notification_pipeline_repair.sql`. Verify with `supabase/diagnostics/notifications_check.sql`.

## Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Vite dev server |
| `npm run build` | Type-check (`tsc -b`) and build to `dist/` |
| `npx tsc --noEmit` | Type-check only |
| `npm run lint` | Run Oxlint |
| `npm run preview` | Serve the production build locally |

## Loan and payment math

All loan and payment figures come from `src/utils/amortization.ts` (built on the centavo-safe helpers in `src/utils/money.ts`):

- `estimateLoan` / `calcInstallment` mirror `public.calc_installment()` and `public.build_repayment_schedule()`.
- `productTermOptions` / `formatTermRange` give the selectable terms for a product (`allowed_terms`, or min–max).
- `remainingBalance`, `loanPaymentAmounts` and `nextPaymentAmount` define the remaining balance and the **1x installment** and **Full payment** amounts shown on loan pages and the payment form.

Do not re-implement this arithmetic in components. Call the helpers and format with `formatPHP` (use `tabular-nums` for displayed money).

## Database

Supabase migrations live in `supabase/migrations/`. The linked project ref is `urchpqfyhcfebbeocwyz`.
