-- STEP 1 of 2. Run this file ON ITS OWN first (SQL Editor: paste, Run).
-- A new enum value can only be used after the transaction that adds it has committed,
-- so it must not share a transaction with the functions/backfill in the next file.
alter type public.notification_type
  add value if not exists 'loan_product_update';
