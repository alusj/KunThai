-- UrRide: fleets load again (2026-12-26).
--
-- The online hours table (20261228093700) used (operator_id, fleet_id) as its
-- primary key, with both columns pointing at other tables. The API reads such
-- a table as a second link between fleets and operators, and refused every
-- request for a fleet with its operator: "more than one relationship was
-- found". Fleet lists were empty and fleet profiles did not open.
--
-- With a key of its own the table is an ordinary one again, so the only link
-- between a fleet and its operator is the fleet's operator. The pair stays
-- unique (saving the hours relies on it). This repairs every installed
-- version of the app at once.

begin;

alter table public.transport_operator_online_hours
  drop constraint transport_operator_online_hours_pkey;

alter table public.transport_operator_online_hours
  add column id uuid not null default gen_random_uuid();

alter table public.transport_operator_online_hours
  add constraint transport_operator_online_hours_pkey primary key (id);

alter table public.transport_operator_online_hours
  add constraint transport_operator_online_hours_operator_fleet_key unique (operator_id, fleet_id);

notify pgrst, 'reload schema';

commit;
