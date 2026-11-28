# AniYaman

Agricultural micro-lending web app (PWA-ready) for Filipino farmers. Vite + React + TypeScript + Tailwind v4 + Supabase.

## Setup

```bash
npm install
cp .env.example .env   # then fill in your Supabase URL and anon key
npm run dev
```

`.env` is git-ignored. Never commit real secrets; `.env.example` is the only env file that belongs in the repo.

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
