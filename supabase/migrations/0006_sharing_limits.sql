-- Ticket sharing and hoarding.
--
-- A QR code is a bearer token: whoever shows it first is admitted, and
-- check_in_ticket() already guarantees a ticket admits exactly one person.
-- This migration makes misuse easier to spot and harder to scale:
--
--   1. The red "already used" screen also carries the buyer's name, so door
--      staff can see whose ticket someone else has just used.
--   2. Free screenings: one email can hold only `max_per_email` tickets per
--      screening, enforced inside complete_order() under an advisory lock so
--      parallel requests cannot slip past it. Paid orders are never refused
--      after payment, so the cap applies to free orders only.
--   3. An admin can undo a mistaken check-in (the wrong person got in first).

-- ── 1 + 3 prerequisites ─────────────────────────────────────────────────────

alter table public.screenings
    add column max_per_email integer not null default 4
        check (max_per_email between 1 and 50);

-- The part of an address that identifies the mailbox: lower-cased, with a
-- "+tag" removed, so a+1@gmail.com and a+2@gmail.com count as one buyer.
create or replace function public.email_key(p_email text)
returns text
language sql
immutable
set search_path = ''
as $$
    select lower(regexp_replace(btrim(coalesce(p_email, '')), '\+[^@]*@', '@'));
$$;

-- ── check_in_ticket: already_used now names the buyer ───────────────────────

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
            'name', o.name,
            'seq', t.seq,
            'quantity', o.quantity
        );
    end if;

    return jsonb_build_object('result', 'invalid');
end;
$$;

-- ── complete_order: per-email cap on free orders ────────────────────────────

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
    v_email text;
    v_max integer;
    v_have integer;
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

    if o.stripe_session_id is not null and o.stripe_session_id <> p_session_id then
        return jsonb_build_object('result', 'session_mismatch', 'order_id', o.id);
    end if;

    if o.status in ('paid', 'refunded') then
        return jsonb_build_object('result', 'already_' || o.status::text, 'order_id', o.id);
    end if;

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

    -- Free orders only: a paid order has already been paid for, so it is never
    -- refused here. The advisory lock serialises orders for the same mailbox
    -- and screening, so two parallel requests cannot both pass the count.
    v_email := coalesce(p_email, o.email);

    if o.amount_minor = 0 and v_email is not null then
        select max_per_email into v_max from public.screenings where id = o.screening_id;

        perform pg_advisory_xact_lock(
            hashtextextended(o.screening_id::text || ':' || public.email_key(v_email), 0)
        );

        select coalesce(sum(quantity), 0) into v_have
        from public.orders
        where screening_id = o.screening_id
          and status = 'paid'
          and id <> o.id
          and public.email_key(email) = public.email_key(v_email);

        if v_have + o.quantity > v_max then
            return jsonb_build_object('result', 'email_limit', 'order_id', o.id, 'max', v_max, 'have', v_have);
        end if;
    end if;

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

    insert into public.tickets (order_id, screening_id, seq, token, code)
    select o.id, o.screening_id, g, public.ticketing_code(26), public.ticketing_code(16)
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

-- ── undo_check_in: admin fixes a mistaken scan ──────────────────────────────

-- Puts one used ticket back to valid. Conditional on status = 'used', so it
-- cannot resurrect a void (refunded) ticket.
create or replace function public.undo_check_in(p_order_id uuid, p_seq integer)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    t public.tickets%rowtype;
begin
    update public.tickets set
        status = 'valid',
        used_at = null,
        used_by = null
    where order_id = p_order_id
      and seq = p_seq
      and status = 'used'
    returning * into t;

    if found then
        return jsonb_build_object('result', 'undone', 'seq', t.seq);
    end if;

    perform 1 from public.tickets where order_id = p_order_id and seq = p_seq;
    if found then
        return jsonb_build_object('result', 'not_used');
    end if;

    return jsonb_build_object('result', 'not_found');
end;
$$;

revoke execute on function
    public.undo_check_in(uuid, integer),
    public.email_key(text)
from public, anon, authenticated;

grant execute on function
    public.undo_check_in(uuid, integer),
    public.email_key(text)
to service_role;
