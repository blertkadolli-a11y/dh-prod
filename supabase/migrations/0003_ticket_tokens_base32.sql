-- Ticket QR payloads: 52 upper-case characters (260 bits) instead of 43
-- characters of base64url (256 bits).
--
-- Why: QR codes store [0-9A-Z] in "alphanumeric" mode, which packs the same
-- secret into a smaller code — version 3 (29×29 modules) instead of version 4
-- (33×33). At the same printed or on-screen size every module is ~14% larger,
-- which measurably raises the per-frame decode rate of phone cameras at the
-- door. The alphabet is ticketing_code()'s (no O/0, I/1 look-alikes), drawn
-- from pgcrypto's CSPRNG with no modulo bias (256 is a multiple of 32).
--
-- Only complete_order() changes, and only the token expression. The "My
-- tickets" access token (a URL, not a QR) keeps ticketing_token(32).
-- Tickets issued before this migration keep working: check-in matches the
-- stored token exactly, whatever its format.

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
    select o.id, o.screening_id, g, public.ticketing_code(52), public.ticketing_code(16)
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
