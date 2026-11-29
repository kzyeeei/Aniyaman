# Supabase auth email templates & SMTP setup

## 1. Install the recovery template
1. Supabase Dashboard → **Authentication → Emails → Templates → Reset Password**.
2. Subject: `Your AniYaman password reset code: {{ .Token }}`
3. Paste the HTML from `recovery.html` (everything after the first comment) and **Save**.
4. **Authentication → Providers → Email**: keep **Email OTP length = 6** and **Email OTP expiration** at 3600 s (or lower).
   The app expects exactly 6 digits (`RECOVERY_CODE_LENGTH` in `src/lib/auth.ts`).
5. **Authentication → URL Configuration**: Site URL = your production URL; add `https://<your-domain>/reset-password` to Redirect URLs.

## 1b. Install the PIN reset ("Magic Link") template
The Profile screen's **Forgot PIN? Reset via email OTP** sends a 6-digit code with `supabase.auth.signInWithOtp` and verifies it with `verifyOtp({ type: 'email' })`, which uses the **Magic Link** template.
1. **Authentication → Emails → Templates → Magic Link**: Subject `Your AniYaman PIN reset code: {{ .Token }}`.
2. Paste the HTML from `pin-reset.html` and **Save**. The body must contain `{{ .Token }}`; a link-only template cannot be used with the code box.
3. Run `supabase/migrations/20261205000000_pin_lock_status_and_email_recovery.sql` in the SQL Editor (PIN lock countdown + `reset_borrower_pin_with_email_otp`).

## 2. Enable Custom SMTP (required for reliable Gmail delivery)
Supabase's built-in mailer is for testing only: it sends a handful of emails per hour for the whole project,
may only email project team members, and often lands in Spam. Use your own SMTP provider.

### Option A – Resend (recommended for production)
1. Create a Resend account → **Domains → Add Domain** and add the DNS records (SPF, DKIM, and ideally DMARC). Wait until it shows *Verified*.
2. **API Keys → Create API Key** (Sending access). Copy it.
3. Supabase → **Authentication → Emails → SMTP Settings** → turn on **Enable Custom SMTP**:
   - Sender email: `no-reply@yourdomain.com` (must be on the verified domain)
   - Sender name: `AniYaman`
   - Host: `smtp.resend.com`
   - Port: `465`
   - Username: `resend`
   - Password: *your Resend API key*
4. **Save**, then raise **Authentication → Rate Limits → Rate limit for sending emails** (e.g. 30/hour) – custom SMTP allows it.

### Option B – Gmail SMTP with an App Password (fine for small/internal use)
1. Use a Google account with **2-Step Verification** enabled (Google Account → Security).
2. Google Account → Security → **App passwords** (search "App passwords") → create one named `AniYaman Supabase`. Copy the 16-character password (no spaces).
3. Supabase → **Authentication → Emails → SMTP Settings** → **Enable Custom SMTP**:
   - Sender email: the same Gmail address (e.g. `aniyaman.app@gmail.com`) – Gmail rewrites other senders
   - Sender name: `AniYaman`
   - Host: `smtp.gmail.com`
   - Port: `465` (SSL) – or `587` (STARTTLS)
   - Username: the full Gmail address
   - Password: the 16-character App Password
4. **Save**. Gmail caps consumer accounts at roughly 500 emails/day; use Resend for anything larger.

### Test it
1. In the app: **Forgot password** → enter a registered Gmail address → the 6-digit code should arrive within seconds.
2. If nothing arrives: Supabase → **Logs → Auth** (look for `Error sending recovery email`), check Spam/Promotions, and confirm the sender domain is verified.
3. Common errors: `535 Authentication failed` (wrong App Password/username), `over_email_send_rate_limit` (raise the rate limit or use custom SMTP), `450/550 sender not allowed` (sender email not on the verified domain).
