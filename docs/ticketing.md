# Ego 2 ticketing — setup, testing and go-live

How the ticketing system works, how to run it locally, and how to take it live.

---

## How it works

```
Buyer ── /bileta ── /bileta/<id> ── POST /api/tickets/checkout
                                        │  reserve_seats()  ← one locked transaction: capacity check + pending order
                                        │  Stripe Checkout Session (30 min, metadata.order_id)
                                        ▼
                              Stripe hosted page (card / PayPal)
                                        │
             success_url ◄──────────────┤──────────────► webhook  POST /api/stripe/webhook
       /bileta/sukses (says "received",            signature verified on the raw body
        polls status, creates nothing)             complete_order()  ← claims event.id + marks paid + creates tickets, atomically
                                                   ticket email (Resend): inline PNG QR per ticket + PDF
                                                   "My tickets" link → /bileta/porosia/<secret>

Door ── /scan (staff) ── POST /api/scan/check-in → check_in_ticket()  ← single conditional UPDATE: one green per ticket, ever
Admin ── /admin/tickets (admin) — screenings, numbers, orders, CSV, resend, staff accounts
```

- **Only the webhook issues tickets.** The success page proves nothing and creates nothing.
- **Seats:** available = capacity − (paid + processing + pending orders still within their hold). Expired, failed and refunded orders simply stop counting, so their seats come back on their own. No cleanup job is needed.
- **Holds:** a pending order holds its seats for 60 minutes, while the Stripe session lasts 31. Normally seats come back after about 31 minutes, when Stripe sends `checkout.session.expired`, or immediately if the buyer clicks "back" on Stripe. The 60-minute hold is only a backstop, and its gap guarantees a payment made in the final minute is never sold out from under the buyer.
- **Idempotency:** every webhook handler records `event.id` in the same transaction as its change. A replayed event changes nothing.
- **Refunds:** a full refund voids every ticket in the order (red at the door) and releases its seats. A partial refund leaves the tickets valid and flags the order in the admin.

All database logic lives in `supabase/migrations/0001_ticketing.sql`, with comments.

---

## 1. Supabase

1. Create a project at [supabase.com](https://supabase.com). Pick an **EU region** (Frankfurt) for GDPR. Use a separate project for testing and for production.
2. **SQL Editor** → paste the whole of `supabase/migrations/0001_ticketing.sql` → Run.
3. **Authentication → Sign In / Providers**: turn **off** "Allow new users to sign up". Staff accounts are created from the admin panel only.
4. **Authentication → URL Configuration → Site URL**: the site's origin (e.g. `https://dh-prod-delta.vercel.app`).
5. **Project Settings → API**: copy the Project URL, the `anon` key and the `service_role` key into the env vars (see `.env.example`).

### First admin account

1. **Authentication → Users → Add user → Create new user**: Drilon's email plus a strong password, with "Auto confirm user" ticked.
2. **SQL Editor**:

   ```sql
   insert into public.staff_roles (user_id, email, role)
   select id, email, 'admin' from auth.users where email = 'drilon@example.com';
   ```

3. Sign in at `/admin/login`. Further staff (door scanners or extra admins) are added from **Admin → Staff**. The password is shown once; hand it over in person.

---

### Forgotten password

Any admin can give another staff member a new password from **Admin → Staff → New password**. If nobody can sign in (for example the only admin forgot theirs), run this on a computer that has the project's `.env.local`:

```bash
npm run admin:password -- someone@example.com
```

It asks for the new password twice without showing it, and saves it straight to Supabase. Keep **two admin accounts** (e.g. the owner and the developer) so one can always reset the other.

## 2. Local development and testing (Stripe test mode)

```bash
cp .env.example .env.local      # fill in TEST keys
npm run dev
```

In a second terminal, forward Stripe webhooks to the local app. Install the Stripe CLI from https://docs.stripe.com/stripe-cli first.

```bash
stripe listen --forward-to localhost:3000/api/stripe/webhook --events checkout.session.completed,checkout.session.async_payment_succeeded,checkout.session.async_payment_failed,checkout.session.expired,charge.refunded
```

It prints a `whsec_…` secret. Put it in `.env.local` as `STRIPE_WEBHOOK_SECRET` and restart `npm run dev`.

Manual test cards (any future expiry, any CVC):

| Card | Result |
|---|---|
| `4242 4242 4242 4242` | Paid |
| `4000 0000 0000 0002` | Declined |
| `4000 0000 0000 9995` | Insufficient funds |
| `4000 0025 0000 3155` | 3-D Secure challenge |

To test expiry without waiting 30 minutes, expire the session with the CLI: `stripe checkout sessions expire cs_test_…`.

### Automated end-to-end checks

With the app running and the env above in place:

```bash
npm run test:ticketing
```

The suite creates real test-mode Checkout Sessions and delivers signed webhook events for every outcome. It covers:

- a successful purchase, with QR codes in the email decoded back to their tokens
- abandon, cancel, decline and async failure
- concurrent overselling
- duplicate webhooks
- full and partial refunds
- every scanner verdict, including two phones scanning the same ticket at once
- admin create, stats and CSV
- access control and what the anon key can see
- rate limiting

It cleans up after itself. Never point it at production; it refuses `sk_live_` keys.

---

## 3. Going live

### Stripe (live mode)

1. Finish account activation (business details, bank account) in the Stripe dashboard.
2. **Settings → Payment methods**: enable **PayPal** (and keep cards on). Checkout shows whatever is enabled here; there is no PayPal code in the site.
3. **Settings → Branding**: upload the D.H logo and set the accent colour to `#C1121F`, so the Checkout page matches.
4. **Settings → Public details**: set a statement descriptor buyers will recognise (e.g. `DH PRODUCTION EGO2`).
5. **Developers → API keys** (live): copy the secret key `sk_live_…`.
6. **Developers → Webhooks → Add endpoint**:
   - URL: `https://<production-domain>/api/stripe/webhook`
   - Events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `checkout.session.expired`, `charge.refunded`
   - Copy the endpoint's **Signing secret** (`whsec_…`).

### Resend

1. **Domains → Add domain** (e.g. `drilonhoxha.com`) and add the DNS records it shows (SPF/DKIM) at the domain's DNS host. The domain is currently parked, so whoever controls its DNS has to do this.
2. Create an API key. Set `TICKETS_EMAIL_FROM` to an address on that domain, e.g. `D.H Production <bileta@drilonhoxha.com>`.

### Vercel

Project → Settings → Environment Variables. Add these for **Production**, and test-mode equivalents for Preview if you want working previews:

| Variable | Value |
|---|---|
| `SITE_URL` | `https://<production-domain>` |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase Project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | Supabase service_role key |
| `STRIPE_SECRET_KEY` | `sk_live_…` |
| `STRIPE_WEBHOOK_SECRET` | live endpoint `whsec_…` |
| `RESEND_API_KEY` | Resend key |
| `TICKETS_EMAIL_FROM` | verified sender |
| `TICKETS_EMAIL_REPLY_TO` | optional |

Redeploy after adding them. Never set `STRIPE_API_BASE` or `RESEND_API_BASE`; they exist only for the offline test harness.

### Final checks on production

1. Create a published screening at 0.50 € (capacity 2) in the admin, buy one ticket with a real card, receive the email, and scan it at `/scan`.
2. Refund it from the Stripe dashboard, then rescan: it should show red "Refunded".
3. Cancel the test screening.

---

## Free screenings and trying it on a phone

- **Free screenings:** set the price to `0` in the admin. Buyers then enter their email on the site and get their tickets immediately. Stripe is never involved. This is handy for premieres, guest lists and testing the whole flow before Stripe is connected.
- **QR codes are links** (`<site>/t/<ticket>`). Any phone camera opens the ticket's status page (valid, used, void), with no buyer details shown. The door scanner reads the same link. A signed-in staff member who opens the link also gets a **Check in** button, so the phone's own camera app works as a scanner too.
- **Testing on a phone** against `npm run dev`:
  - Set `SITE_URL` in `.env.local` to the Mac's Wi-Fi address (e.g. `http://192.168.0.17:3000`).
  - `next.config.ts` already allows any `192.168.x.x` address for the dev server. Restart the dev server after changing `SITE_URL`, and update `SITE_URL` whenever the router gives the Mac a new address (old QR codes keep pointing at the old one).
  - Open that address on the phone, which must be on the same Wi-Fi.
  - The in-browser camera on `/scan` needs HTTPS, so it only works on the deployed site or on `localhost`. Over plain Wi-Fi HTTP, use the phone's camera app plus the **Check in** button, or type the manual code.

## 4. Running the screenings

- **Create a screening:** Admin → New screening. Times are entered in the venue's local time; the timezone follows the country. Leave the status as **Draft** until everything is checked, then **Publish**.
- **Refunds:** Stripe dashboard → Payments → the payment → Refund. A full refund voids the tickets automatically. For a partial refund (e.g. one of three seats) the order is flagged; the tickets stay valid.
- **Cancelling a screening** stops sales and hides it from the list. It does **not** refund anyone; issue refunds in Stripe.
- **Email didn't arrive:** Admin → the screening → the order → **Resend**. The "My tickets" link in the email also shows the QR codes at any time.
- **At the door:** each staff phone opens `/scan`, signs in, and selects the screening. Turn screen brightness up on both sides. If the camera struggles, type the 16-character code printed under each QR code. The scanner needs mobile data or Wi-Fi.
- **Guest list:** Admin → the screening → "Export guest list (CSV)", a paper backup for the door.
- **Shared or forwarded tickets:** a QR code works like cash: whoever shows it first is let in, and every later scan of the same code is red ("Already used"). So one ticket can never admit two people, however many copies or screenshots exist. The red screen shows the time, the order reference and the **ticket holder's name**, so staff can see whose ticket someone else just used. The green screen shows the holder's name too; ask for it if you want to check. If the wrong person was admitted first, Admin → the screening → the order → **Undo check-in** puts that ticket back to valid (it cannot revive a refunded ticket).
- **Free screenings can't be hoarded:** one email can hold at most `max_per_email` tickets per screening (default 4; change it in the Supabase table editor, there is no admin field for it yet). A `+tag` alias such as `name+1@gmail.com` counts as the same address. This is a speed bump rather than proof of identity, since someone can still use several different mailboxes. Paid orders are never limited this way.
- **Lost tickets (`/bileta/gjej`, linked from `/bileta`):** the buyer enters their email and the ticket email is sent again for every paid order on that address whose screening has not happened yet (newest 5). It goes only to the address on the order, never to anything typed into the form. The page says the same thing whether or not the address has tickets, so it cannot be used to find out who bought what. It is limited to 5 requests per 10 minutes per IP and 3 per hour per address. There are no customer accounts or passwords: the inbox is the proof of ownership.
