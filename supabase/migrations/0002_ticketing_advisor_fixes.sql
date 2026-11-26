-- Follow-ups from the Supabase performance advisor after 0001.

-- Evaluate auth.uid() once per query instead of once per row.
drop policy "Staff can read their own role" on public.staff_roles;

create policy "Staff can read their own role"
    on public.staff_roles for select
    to authenticated
    using (user_id = (select auth.uid()));

-- Covering index for the tickets.used_by foreign key (deleting a staff
-- account sets used_by to null on the tickets they scanned).
create index tickets_used_by_idx on public.tickets (used_by);
