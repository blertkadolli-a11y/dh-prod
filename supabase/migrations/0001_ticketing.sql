-- ─────────────────────────────────────────────────────────────────────────────
-- Ego 2 ticketing — schema, row level security and the atomic functions.
--
-- Trust model
--   • anon / authenticated (the browser): may read published screenings and
--     their seat counts, nothing else. No direct writes anywhere.
--   • service_role (Next.js API routes only): every write, always through the
--     functions below so each multi-step change is one transaction.
--
-- Every function is SECURITY DEFINER with an empty search_path and fully
-- qualified names, and EXECUTE is revoked from the public roles unless the
-- function is meant for them.
-- ─────────────────────────────────────────────────────────────────────────────

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

-- ── Types ───────────────────────────────────────────────────────────────────

create type public.screening_status as enum ('draft', 'published', 'cancelled');

-- pending     seats held while the buyer is on Stripe Checkout
-- processing  checkout finished but the payment has not settled yet (async
--             methods); seats stay held, no tickets yet
-- paid        tickets issued
-- expired     checkout abandoned / cancelled / timed out; seats released
-- failed      an async payment failed after checkout; seats released
-- refunded    fully refunded; tickets voided, seats released
create type public.order_status as enum ('pending', 'processing', 'paid', 'expired', 'failed', 'refunded');

create type public.ticket_status as enum ('valid', 'used', 'void');
create type public.staff_role as enum ('staff', 'admin');
create type public.email_status as enum ('pending', 'sent', 'failed');

-- ── Tables ──────────────────────────────────────────────────────────────────

create table public.screenings (
    id              uuid primary key default gen_random_uuid(),
    film            text not null default 'Ego 2' check (length(film) between 1 and 120),
    -- ISO 3166 alpha-2. XK is the code Stripe and most registries use for Kosovo.
    country         text not null check (country in ('XK', 'AL', 'DE', 'CH')),
    city            text not null check (length(city) between 1 and 120),
    venue           text not null check (length(venue) between 1 and 160),
    address         text not null check (length(address) between 1 and 300),
    -- Optional override; otherwise the site builds a maps search from address.
    map_url         text check (map_url is null or map_url ~ '^https://'),
    starts_at       timestamptz not null,
    -- IANA zone the times are shown in. All four markets are CET/CEST, but the
    -- zone is stored so daylight-saving changes are always resolved correctly.
    timezone        text not null default 'Europe/Berlin'
                    check (timezone in ('Europe/Belgrade', 'Europe/Tirane', 'Europe/Berlin', 'Europe/Zurich')),
    capacity        integer not null check (capacity between 1 and 100000),
    -- Minor units (cents / Rappen). Stripe's minimum charge is 0.50.
    price_minor     integer not null check (price_minor between 50 and 10000000),
    currency        text not null check (currency in ('EUR', 'CHF')),
    max_per_order   integer not null default 10 check (max_per_order between 1 and 50),
    sales_open_at   timestamptz,
    -- Null means sales close when the screening starts.
    sales_close_at  timestamptz,
    status          public.screening_status not null default 'draft',
    created_at      timestamptz not null default now(),
    updated_at      timestamptz not null default now()
);

create table public.orders (
    id                        uuid primary key default gen_random_uuid(),
    -- Human-friendly, shown in emails and the admin. Not a secret.
    reference                 text not null unique,
    -- Secret for the private "My tickets" URL (256 bits).
    access_token              text not null unique,
    screening_id              uuid not null references public.screenings (id) on delete restrict,
    email                     text,
    name                      text,
    quantity                  integer not null check (quantity between 1 and 50),
    unit_amount_minor         integer not null,
    amount_minor              integer not null,
    currency                  text not null,
    lang                      text not null default 'sq' check (lang in ('sq', 'en')),
    status                    public.order_status not null default 'pending',
    stripe_session_id         text unique,
    stripe_payment_intent_id  text,
    -- End of the seat hold for a pending order.
    expires_at                timestamptz not null,
    paid_at                   timestamptz,
    refunded_amount_minor     integer not null default 0,
    -- Something an admin should look at: 'partial_refund', 'late_payment'.
    flag                      text,
    email_status              public.email_status,
    email_error               text,
    email_sent_at             timestamptz,
    created_at                timestamptz not null default now(),
    updated_at                timestamptz not null default now()
);

create index orders_screening_status_idx on public.orders (screening_id, status);
create index orders_payment_intent_idx on public.orders (stripe_payment_intent_id);
create index orders_email_idx on public.orders (lower(email));

create table public.tickets (
    id            uuid primary key default gen_random_uuid(),
    order_id      uuid not null references public.orders (id) on delete cascade,
    screening_id  uuid not null references public.screenings (id) on delete restrict,
    -- 1..quantity. unique (order_id, seq) is what makes issuing idempotent.
    seq           integer not null check (seq >= 1),
    -- Encoded in the QR code. 256 bits from a CSPRNG.
    token         text not null unique,
    -- 16-character manual fallback code (80 bits), typed at the door if the
    -- camera fails. Only usable through the staff-only scanner.
    code          text not null unique,
    status        public.ticket_status not null default 'valid',
    used_at       timestamptz,
    used_by       uuid references auth.users (id) on delete set null,
    created_at    timestamptz not null default now(),
    unique (order_id, seq)
);

create index tickets_screening_status_idx on public.tickets (screening_id, status);

-- Every Stripe event that changed state, so redeliveries are ignored.
create table public.stripe_events (
    event_id      text primary key,
    type          text not null,
    processed_at  timestamptz not null default now()
);

create table public.staff_roles (
    user_id     uuid primary key references auth.users (id) on delete cascade,
    email       text not null,
    role        public.staff_role not null,
    created_at  timestamptz not null default now()
);

-- Fixed-window counters for API rate limiting (checkout, scanner, ticket pages).
create table public.rate_limits (
    key           text not null,
    window_start  timestamptz not null,
    hits          integer not null default 0,
    primary key (key, window_start)
);

-- ── updated_at ──────────────────────────────────────────────────────────────

create or replace function public.ticketing_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    new.updated_at := now();
    return new;
end;
$$;

create trigger screenings_touch before update on public.screenings
    for each row execute function public.ticketing_touch_updated_at();
create trigger orders_touch before update on public.orders
    for each row execute function public.ticketing_touch_updated_at();

-- ── Random identifiers ──────────────────────────────────────────────────────

-- URL-safe base64 of n random bytes from pgcrypto's CSPRNG.
create or replace function public.ticketing_token(p_bytes integer default 32)
returns text
language sql
volatile
set search_path = ''
as $$
    select translate(rtrim(encode(extensions.gen_random_bytes(p_bytes), 'base64'), '='), E'+/\n', '-_');
$$;

-- n characters from a 32-symbol alphabet with no look-alikes (no O/0, I/1).
-- 256 is a multiple of 32, so `byte % 32` is unbiased: 5 bits per character.
create or replace function public.ticketing_code(p_length integer)
returns text
language plpgsql
volatile
set search_path = ''
as $$
declare
    alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    bytes bytea := extensions.gen_random_bytes(p_length);
    result text := '';
begin
    for i in 0 .. p_length - 1 loop
        result := result || substr(alphabet, (get_byte(bytes, i) % 32) + 1, 1);
    end loop;

    return result;
end;
$$;

-- ── Seat accounting ─────────────────────────────────────────────────────────

-- Seats that are not available to a new buyer: paid orders, orders whose
-- payment is still settling, and pending orders whose hold has not run out.
-- Expired / failed / refunded orders are simply not counted, which is how
-- their seats come back without any cleanup job.
create or replace function public.seats_taken(p_screening_id uuid)
returns integer
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce(sum(o.quantity), 0)::integer
    from public.orders o
    where o.screening_id = p_screening_id
      and (
          o.status in ('paid', 'processing')
          or (o.status = 'pending' and o.expires_at > now())
      );
$$;

-- "Few left" threshold: 10% of the hall, at least 5 seats.
create or replace function public.few_left_threshold(p_capacity integer)
returns integer
language sql
immutable
set search_path = ''
as $$
    select greatest(5, ceil(p_capacity * 0.1)::integer);
$$;

-- ── Public read: the only data the browser can see ─────────────────────────

-- Upcoming published (and cancelled, so an old link explains itself)
-- screenings with live availability. No order or ticket data leaves here.
create or replace function public.public_screenings(p_id uuid default null)
returns table (
    id              uuid,
    film            text,
    country         text,
    city            text,
    venue           text,
    address         text,
    map_url         text,
    starts_at       timestamptz,
    timezone        text,
    price_minor     integer,
    currency        text,
    max_per_order   integer,
    sales_open_at   timestamptz,
    sales_close_at  timestamptz,
    seats_left      integer,
    availability    text
)
language sql
stable
security definer
set search_path = ''
as $$
    select
        s.id, s.film, s.country, s.city, s.venue, s.address, s.map_url,
        s.starts_at, s.timezone, s.price_minor, s.currency, s.max_per_order,
        s.sales_open_at, s.sales_close_at,
        seats.left_count,
        case
            when s.status = 'cancelled' then 'cancelled'
            when now() >= coalesce(s.sales_close_at, s.starts_at) then 'sales_closed'
            when s.sales_open_at is not null and now() < s.sales_open_at then 'not_open'
            when seats.left_count <= 0 then 'sold_out'
            when seats.left_count <= public.few_left_threshold(s.capacity) then 'few_left'
            else 'available'
        end
    from public.screenings s
    cross join lateral (
        select greatest(s.capacity - public.seats_taken(s.id), 0) as left_count
    ) seats
    where s.status in ('published', 'cancelled')
      and s.starts_at > now()
      and (p_id is null or s.id = p_id)
    order by s.starts_at;
$$;

-- ── Checkout: the atomic seat reservation ──────────────────────────────────

-- Checks capacity and inserts the pending order in ONE transaction.
--
-- `select … for update` takes a row lock on the screening, so concurrent
-- reservations for the same screening queue up behind each other. Postgres
-- runs each statement in READ COMMITTED with a fresh snapshot, so the count
-- below — which runs after the lock is granted — already includes the order
-- the previous holder of the lock committed. Two buyers can therefore never
-- both take the last seat. Different screenings do not block each other.
create or replace function public.reserve_seats(
    p_screening_id  uuid,
    p_quantity      integer,
    p_lang          text,
    p_hold_minutes  integer
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    s public.screenings%rowtype;
    v_available integer;
    v_order public.orders%rowtype;
begin
    select * into s from public.screenings where id = p_screening_id for update;

    if not found or s.status <> 'published' then
        return jsonb_build_object('ok', false, 'error', 'not_found');
    end if;

    if now() >= coalesce(s.sales_close_at, s.starts_at) then
        return jsonb_build_object('ok', false, 'error', 'sales_closed');
    end if;

    if s.sales_open_at is not null and now() < s.sales_open_at then
        return jsonb_build_object('ok', false, 'error', 'not_open');
    end if;

    if p_quantity is null or p_quantity < 1 or p_quantity > s.max_per_order then
        return jsonb_build_object('ok', false, 'error', 'invalid_quantity', 'max', s.max_per_order);
    end if;

    v_available := greatest(s.capacity - public.seats_taken(s.id), 0);

    if p_quantity > v_available then
        return jsonb_build_object(
            'ok', false,
            'error', case when v_available = 0 then 'sold_out' else 'not_enough' end,
            'remaining', v_available
        );
    end if;

    -- Price comes from the screening row, never from the request.
    insert into public.orders (
        reference, access_token, screening_id, quantity,
        unit_amount_minor, amount_minor, currency, lang, status, expires_at
    ) values (
        'DH-' || public.ticketing_code(8),
        public.ticketing_token(32),
        s.id,
        p_quantity,
        s.price_minor,
        s.price_minor * p_quantity,
        s.currency,
        case when p_lang = 'en' then 'en' else 'sq' end,
        'pending',
        now() + make_interval(mins => p_hold_minutes)
    )
    returning * into v_order;

    return jsonb_build_object(
        'ok', true,
        'order_id', v_order.id,
        'reference', v_order.reference,
        'access_token', v_order.access_token,
        'amount_minor', v_order.amount_minor,
        'remaining', v_available - p_quantity
    );
end;
$$;

-- ── Stripe webhook handlers ─────────────────────────────────────────────────
--
-- Each one claims the Stripe event id in the SAME transaction as the change it
-- makes. A redelivered event finds the id already claimed and changes nothing;
-- an attempt that fails part-way rolls back the claim too, so Stripe's retry
-- starts clean. That is the whole idempotency story.

-- checkout.session.completed / checkout.session.async_payment_succeeded
create or replace function public.complete_order(
    p_event_id        text,
    p_event_type      text,
    p_order_id        uuid,
    p_session_id      text,
    p_payment_intent  text,
    p_email           text,
    p_name            text,
    p_paid            boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    o public.orders%rowtype;
    v_late boolean;
    v_issued integer;
    v_capacity integer;
begin
    insert into public.stripe_events (event_id, type) values (p_event_id, p_event_type)
    on conflict (event_id) do nothing;
    if not found then
        return jsonb_build_object('result', 'duplicate');
    end if;

    select * into o from public.orders where id = p_order_id for update;
    if not found then
        return jsonb_build_object('result', 'order_not_found');
    end if;

    -- The order id travels in metadata we set ourselves, but cross-check it
    -- against the session it was created with anyway.
    if o.stripe_session_id is not null and o.stripe_session_id <> p_session_id then
        return jsonb_build_object('result', 'session_mismatch', 'order_id', o.id);
    end if;

    if o.status in ('paid', 'refunded') then
        return jsonb_build_object('result', 'already_' || o.status::text, 'order_id', o.id);
    end if;

    -- Checkout finished but money has not arrived (async payment method).
    -- Hold the seats indefinitely, issue nothing.
    if not p_paid then
        update public.orders set
            status = 'processing',
            stripe_session_id = p_session_id,
            stripe_payment_intent_id = coalesce(p_payment_intent, stripe_payment_intent_id),
            email = coalesce(p_email, email),
            name = coalesce(p_name, name)
        where id = o.id;

        return jsonb_build_object('result', 'processing', 'order_id', o.id);
    end if;

    -- Paid after the hold lapsed. The customer has paid, so tickets are issued
    -- regardless, but the order is flagged in case the seats were resold.
    v_late := o.status in ('expired', 'failed') or (o.status = 'pending' and o.expires_at <= now());

    update public.orders set
        status = 'paid',
        paid_at = now(),
        stripe_session_id = p_session_id,
        stripe_payment_intent_id = coalesce(p_payment_intent, stripe_payment_intent_id),
        email = coalesce(p_email, email),
        name = coalesce(p_name, name),
        email_status = 'pending',
        flag = case when v_late then 'late_payment' else flag end
    where id = o.id;

    -- One ticket per seat. ON CONFLICT on (order_id, seq) makes a second run
    -- a no-op even if the event-id claim were ever bypassed.
    insert into public.tickets (order_id, screening_id, seq, token, code)
    select o.id, o.screening_id, g, public.ticketing_token(32), public.ticketing_code(16)
    from generate_series(1, o.quantity) as g
    on conflict (order_id, seq) do nothing;

    get diagnostics v_issued = row_count;

    select capacity into v_capacity from public.screenings where id = o.screening_id;

    return jsonb_build_object(
        'result', 'issued',
        'order_id', o.id,
        'tickets', v_issued,
        'late', v_late,
        'oversold', public.seats_taken(o.screening_id) > v_capacity
    );
end;
$$;

-- checkout.session.expired → 'expired'; checkout.session.async_payment_failed → 'failed'
create or replace function public.close_order(
    p_event_id    text,
    p_event_type  text,
    p_order_id    uuid,
    p_session_id  text,
    p_status      public.order_status
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_changed integer;
begin
    if p_status not in ('expired', 'failed') then
        raise exception 'close_order: unsupported status %', p_status;
    end if;

    insert into public.stripe_events (event_id, type) values (p_event_id, p_event_type)
    on conflict (event_id) do nothing;
    if not found then
        return jsonb_build_object('result', 'duplicate');
    end if;

    -- Only an unpaid order can be closed; a paid one is never downgraded here.
    update public.orders set status = p_status
    where id = p_order_id
      and status in ('pending', 'processing')
      and (stripe_session_id is null or stripe_session_id = p_session_id);

    get diagnostics v_changed = row_count;

    return jsonb_build_object('result', case when v_changed > 0 then 'closed' else 'unchanged' end);
end;
$$;

-- charge.refunded. A full refund voids every ticket in the order (they turn
-- red at the door) and releases the seats. A partial refund keeps the tickets
-- valid and flags the order: only the admin knows which seat it was for.
create or replace function public.refund_order(
    p_event_id         text,
    p_event_type       text,
    p_payment_intent   text,
    p_order_id         uuid,
    p_amount_refunded  integer,
    p_full             boolean
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    o public.orders%rowtype;
    v_voided integer := 0;
begin
    insert into public.stripe_events (event_id, type) values (p_event_id, p_event_type)
    on conflict (event_id) do nothing;
    if not found then
        return jsonb_build_object('result', 'duplicate');
    end if;

    select * into o from public.orders
    where (p_order_id is not null and id = p_order_id)
       or (p_payment_intent is not null and stripe_payment_intent_id = p_payment_intent)
    order by (id = p_order_id) desc nulls last
    limit 1
    for update;

    if not found then
        return jsonb_build_object('result', 'order_not_found');
    end if;

    if p_full then
        update public.orders set
            status = 'refunded',
            refunded_amount_minor = greatest(refunded_amount_minor, coalesce(p_amount_refunded, amount_minor)),
            flag = null
        where id = o.id;

        update public.tickets set status = 'void' where order_id = o.id and status <> 'void';
        get diagnostics v_voided = row_count;

        return jsonb_build_object('result', 'refunded', 'order_id', o.id, 'voided', v_voided);
    end if;

    update public.orders set
        refunded_amount_minor = greatest(refunded_amount_minor, coalesce(p_amount_refunded, 0)),
        flag = 'partial_refund'
    where id = o.id;

    return jsonb_build_object('result', 'partial_refund', 'order_id', o.id);
end;
$$;

-- ── Door check-in ───────────────────────────────────────────────────────────

-- Accepts the QR token or the 16-character manual code.
--
-- The UPDATE is the only thing that lets someone in, and it only matches a
-- ticket that is still 'valid'. Two phones scanning the same code at once
-- both reach the UPDATE; the second blocks on the row lock, and when the
-- first commits Postgres re-evaluates the WHERE clause against the new row
-- version, sees 'used', and updates nothing. Exactly one scan goes green.
create or replace function public.check_in_ticket(
    p_code          text,
    p_screening_id  uuid,
    p_staff         uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_raw text := btrim(coalesce(p_code, ''));
    v_code text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
    t public.tickets%rowtype;
    o public.orders%rowtype;
    s public.screenings%rowtype;
    v_checked integer;
begin
    if length(v_raw) = 0 or length(v_raw) > 200 then
        return jsonb_build_object('result', 'invalid');
    end if;

    update public.tickets tk set
        status = 'used',
        used_at = now(),
        used_by = p_staff
    from public.orders od
    where (tk.token = v_raw or tk.code = v_code)
      and tk.screening_id = p_screening_id
      and tk.status = 'valid'
      and od.id = tk.order_id
      and od.status = 'paid'
    returning tk.* into t;

    if found then
        select * into o from public.orders where id = t.order_id;
        select count(*) into v_checked from public.tickets where order_id = t.order_id and status = 'used';

        return jsonb_build_object(
            'result', 'valid',
            'seq', t.seq,
            'code', t.code,
            'used_at', t.used_at,
            'reference', o.reference,
            'name', o.name,
            'email', o.email,
            'quantity', o.quantity,
            'checked_in', v_checked
        );
    end if;

    -- Not admitted. Work out why, for the red screen.
    select * into t from public.tickets where token = v_raw or code = v_code limit 1;
    if not found then
        return jsonb_build_object('result', 'invalid');
    end if;

    select * into o from public.orders where id = t.order_id;

    if t.screening_id <> p_screening_id then
        select * into s from public.screenings where id = t.screening_id;

        return jsonb_build_object(
            'result', 'wrong_screening',
            'city', s.city,
            'venue', s.venue,
            'starts_at', s.starts_at,
            'timezone', s.timezone
        );
    end if;

    if t.status = 'void' or o.status = 'refunded' then
        return jsonb_build_object('result', 'refunded', 'reference', o.reference);
    end if;

    if t.status = 'used' then
        return jsonb_build_object(
            'result', 'already_used',
            'used_at', t.used_at,
            'reference', o.reference,
            'seq', t.seq,
            'quantity', o.quantity
        );
    end if;

    return jsonb_build_object('result', 'invalid');
end;
$$;

-- ── Admin / scanner statistics ──────────────────────────────────────────────

create or replace function public.screening_stats(p_screening_id uuid default null)
returns table (
    screening_id    uuid,
    sold            integer,
    held            integer,
    remaining       integer,
    revenue_minor   bigint,
    refunded_minor  bigint,
    checked_in      integer,
    paid_orders     integer
)
language sql
stable
security definer
set search_path = ''
as $$
    select
        s.id,
        coalesce((select sum(o.quantity) from public.orders o
                  where o.screening_id = s.id and o.status = 'paid'), 0)::integer,
        coalesce((select sum(o.quantity) from public.orders o
                  where o.screening_id = s.id
                    and (o.status = 'processing' or (o.status = 'pending' and o.expires_at > now()))), 0)::integer,
        greatest(s.capacity - public.seats_taken(s.id), 0),
        -- Net of refunds, gross of Stripe fees.
        coalesce((select sum(o.amount_minor - o.refunded_amount_minor) from public.orders o
                  where o.screening_id = s.id and o.status in ('paid', 'refunded')), 0)::bigint,
        coalesce((select sum(o.refunded_amount_minor) from public.orders o
                  where o.screening_id = s.id), 0)::bigint,
        (select count(*) from public.tickets t
         join public.orders o on o.id = t.order_id
         where t.screening_id = s.id and t.status = 'used' and o.status = 'paid')::integer,
        (select count(*) from public.orders o
         where o.screening_id = s.id and o.status = 'paid')::integer
    from public.screenings s
    where p_screening_id is null or s.id = p_screening_id;
$$;

-- ── Rate limiting ───────────────────────────────────────────────────────────

-- Returns true while the caller is within `p_limit` hits for the current
-- fixed window. Stored in Postgres so it holds across serverless instances.
create or replace function public.hit_rate_limit(
    p_key             text,
    p_limit           integer,
    p_window_seconds  integer
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
    v_window timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
    v_hits integer;
begin
    insert into public.rate_limits (key, window_start, hits) values (p_key, v_window, 1)
    on conflict (key, window_start) do update set hits = public.rate_limits.hits + 1
    returning hits into v_hits;

    -- Opportunistic cleanup instead of a cron job.
    if random() < 0.01 then
        delete from public.rate_limits where window_start < now() - interval '1 day';
    end if;

    return v_hits <= p_limit;
end;
$$;

-- ── Row level security ──────────────────────────────────────────────────────

alter table public.screenings    enable row level security;
alter table public.orders        enable row level security;
alter table public.tickets       enable row level security;
alter table public.stripe_events enable row level security;
alter table public.staff_roles   enable row level security;
alter table public.rate_limits   enable row level security;

-- The only table the public can read, and only the published rows.
create policy "Public can read published screenings"
    on public.screenings for select
    to anon, authenticated
    using (status in ('published', 'cancelled'));

-- A signed-in staff member can see their own role (nothing else).
create policy "Staff can read their own role"
    on public.staff_roles for select
    to authenticated
    using (user_id = auth.uid());

-- Orders, tickets, stripe_events and rate_limits have no policies at all, so
-- RLS denies every row to anon and authenticated. Grants are stripped too, as
-- a second wall in case a policy is ever added by mistake.
revoke all on public.orders, public.tickets, public.stripe_events, public.rate_limits
    from anon, authenticated;
revoke insert, update, delete, truncate on public.screenings, public.staff_roles
    from anon, authenticated;

grant all on public.screenings, public.orders, public.tickets, public.stripe_events,
    public.staff_roles, public.rate_limits to service_role;

-- ── Function privileges ─────────────────────────────────────────────────────

revoke execute on function
    public.ticketing_touch_updated_at(),
    public.ticketing_token(integer),
    public.ticketing_code(integer),
    public.seats_taken(uuid),
    public.reserve_seats(uuid, integer, text, integer),
    public.complete_order(text, text, uuid, text, text, text, text, boolean),
    public.close_order(text, text, uuid, text, public.order_status),
    public.refund_order(text, text, text, uuid, integer, boolean),
    public.check_in_ticket(text, uuid, uuid),
    public.screening_stats(uuid),
    public.hit_rate_limit(text, integer, integer)
from public, anon, authenticated;

grant execute on function
    public.seats_taken(uuid),
    public.reserve_seats(uuid, integer, text, integer),
    public.complete_order(text, text, uuid, text, text, text, text, boolean),
    public.close_order(text, text, uuid, text, public.order_status),
    public.refund_order(text, text, text, uuid, integer, boolean),
    public.check_in_ticket(text, uuid, uuid),
    public.screening_stats(uuid),
    public.hit_rate_limit(text, integer, integer)
to service_role;

grant execute on function public.public_screenings(uuid), public.few_left_threshold(integer)
    to anon, authenticated, service_role;
