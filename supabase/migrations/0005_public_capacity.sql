-- Show buyers the hall's capacity next to the seats left ("45 of 50 seats
-- left"). public_screenings() gains a `capacity` column. A function's return
-- columns cannot be changed in place, so it is dropped and recreated, then
-- granted again exactly as before (anon may call it; it still returns no
-- order or ticket data).

drop function public.public_screenings(uuid);

create function public.public_screenings(p_id uuid default null)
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
    capacity        integer,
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
        s.capacity,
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

grant execute on function public.public_screenings(uuid) to anon, authenticated, service_role;
