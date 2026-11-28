# AniYaman: project structure (Step 1)

```
aniyaman/
├─ public/
│  └─ logo.png                      # brand logo (transparent background)
├─ supabase/
│  └─ migrations/
│     └─ 20261121000000_aniyaman_schema.sql
├─ src/
│  ├─ main.tsx
│  ├─ App.tsx                       # router + providers
│  ├─ index.css                     # Tailwind v4 theme tokens + component classes
│  ├─ lib/
│  │  └─ supabase.ts                # createClient<Database>()
│  ├─ types/
│  │  ├─ database.types.ts          # generated: supabase gen types typescript
│  │  ├─ domain.ts                  # app-level types/enums, view row types
│  │  └─ roles.ts                   # UserRole + route-access map
│  ├─ context/
│  │  └─ AuthContext.tsx            # session + profile + role
│  ├─ hooks/                        # useAuth, useNotifications, useDebounce
│  ├─ routes/
│  │  ├─ ProtectedRoute.tsx         # must be signed in
│  │  ├─ RoleRoute.tsx              # must hold one of the allowed roles
│  │  └─ routeConfig.ts             # nav items per role (sidebar + bottom nav)
│  ├─ services/                     # ALL Supabase calls live here
│  │  ├─ authService.ts             ├─ loanProductService.ts
│  │  ├─ applicationService.ts      ├─ documentService.ts      (Storage uploads)
│  │  ├─ evaluationService.ts       ├─ loanService.ts
│  │  ├─ paymentService.ts          ├─ collectionService.ts
│  │  ├─ notificationService.ts     └─ borrowerDirectoryService.ts
│  ├─ utils/
│  │  ├─ money.ts                   # decimal.js helpers, PHP formatting, 2-dp rounding
│  │  ├─ dates.ts                   # Asia/Manila date helpers
│  │  ├─ validators.ts              # PH mobile, required fields
│  ├─ components/
│  │  ├─ ui/                        # Button, Input, Select, Badge, Card, Modal, DataTable, FileDropzone
│  │  ├─ layout/                    # AppShell, Sidebar (desktop), BottomNav (mobile), Header
│  │  ├─ borrower/                  # LoanCard, ScheduleTable, PaymentForm, ApplicationStepper
│  │  └─ staff/                     # EvaluationPanel, DocumentChecklist, CollectionQueueTable, FollowUpForm
│  └─ pages/
│     ├─ auth/                      # Login, Register, VerifyEmail
│     ├─ borrower/                  # Dashboard, Apply, MyApplications, MyLoans, LoanDetail, Pay, Notifications
│     ├─ credit/                    # ApplicationQueue, EvaluateApplication
│     ├─ collections/               # CollectionQueue, LoanFollowUps, PaymentVerification
│     ├─ records/                   # BorrowerDirectory, BorrowerProfile  (Module 7)
│     └─ admin/                     # Users & Roles, Loan Products, Audit Log
├─ index.html                       # Google Fonts: Plus Jakarta Sans + Fraunces
├─ vite.config.ts
├─ .env.example
```

## Role to route map

| Role | Lands on | Can open |
|---|---|---|
| borrower | `/app` | Dashboard, Apply, My Loans, Pay, Notifications |
| credit_officer | `/staff/credit` | Application queue, Evaluate, Borrower records, Audit activity |
| collection_staff | `/staff/collections` | Collection queue, Payment verification, Borrower records, Audit activity |
| admin | `/staff/admin` | Everything above, plus Users, Loan Products, Audit activity |

Routing is only a convenience. RLS in the database is what enforces access.

## Setup checklist

1. `npm create vite@latest aniyaman -- --template react-ts`, then copy these files over it.
2. `npm i @supabase/supabase-js react-router-dom decimal.js` and
   `npm i -D tailwindcss @tailwindcss/vite`
3. Supabase dashboard > Authentication > Providers > Email: turn **Confirm email** ON
   (loan applications require a verified email).
4. Run the Supabase migrations in chronological order, including
   `20261130000000_activity_logs.sql` to provision the RLS-protected real-time activity feed.
5. Sign up once in the app, then promote yourself:
   `update public.profiles set role = 'admin' where email = 'you@example.com';`
6. `npx supabase gen types typescript --project-id <id> > src/types/database.types.ts`
7. In `index.html` add the Google Fonts link for Plus Jakarta Sans and Fraunces.
8. (Optional) Enable pg_cron and schedule the daily job (see the comment in section 12 of the SQL).
