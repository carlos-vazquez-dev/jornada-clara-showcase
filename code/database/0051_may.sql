-- One question, "may this person do this about that person?" (issue #267, step 1 of #236). Until now seventeen functions of the database, and the application beside them, answered it by
-- comparing the words worker, supervisor and hr (SPEC §1, §4.12, §4.13, §13). From here every one of them asks `may` / `scope_of`, and the words are read in ONE place, `role_permissions()`:
-- a table of what each of today's three roles may do, under each approval model. The behaviour is the same as before, and a test keeps the old functions as an oracle (tests/db/may.test.ts).
-- The next step replaces that table with the permissions of a person's group; nothing that asks the question changes then.

-- The closed list of permissions, with what is true of each whoever holds it:
--   never_self        the person is never the subject of their own (nobody decides, sets or records their own, SPEC §6.1, §4.12);
--   actor_must        'any', or 'not_left' (no leaving date recorded: a person who leaves decides nothing, SPEC §13), or 'in_service' (person_in_service, SPEC §4.2);
--   subject_must_exist  a subject that is not a person is refused.
-- Nothing in the list edits a clock event (CLAUDE.md hard rule 1).
CREATE FUNCTION permission_catalog() RETURNS TABLE (permission text, never_self boolean, actor_must text, subject_must_exist boolean)
LANGUAGE sql IMMUTABLE AS $$
  SELECT * FROM (VALUES
    ('see_people',                false, 'any',        false),
    ('see_org_chart',             false, 'any',        false),
    ('see_attendance',            false, 'any',        false),
    ('see_queue',                 false, 'any',        false),
    ('see_approvals',             false, 'any',        false),
    ('see_statistics',            false, 'any',        false),
    ('see_reports',               false, 'any',        false),
    ('see_shared_devices',        false, 'any',        false),
    ('see_access',                false, 'any',        false),
    ('decide_vacation',           true,  'not_left',   true),
    ('decide_leave_of_absence',   true,  'not_left',   true),
    ('decide_paternity_leave',    true,  'not_left',   true),
    ('decide_absence',            true,  'not_left',   true),
    ('decide_late_arrival',       true,  'not_left',   true),
    ('decide_correction',         true,  'not_left',   true),
    ('decide_incomplete_workday', true,  'not_left',   true),
    ('decide_late_exit',          true,  'not_left',   true),
    ('set_schedule',              true,  'not_left',   true),
    ('decide_limit_change',       true,  'not_left',   false),
    ('cancel_time_off',           false, 'any',        false),
    ('register_disability',       true,  'in_service', false),
    ('see_disability_detail',     false, 'any',        false),
    ('manage_people',             false, 'in_service', false),
    ('set_email',                 true,  'in_service', false),
    ('see_email',                 false, 'any',        false),
    ('see_leaving_date',          false, 'any',        false),
    ('be_supervisor',             false, 'not_left',   false),
    ('own_time_off',              false, 'any',        false),
    ('calendar',                  false, 'any',        false)
  ) AS c(permission, never_self, actor_must, subject_must_exist)
$$;

CREATE FUNCTION permission_names() RETURNS text[]
LANGUAGE sql IMMUTABLE AS $$ SELECT ARRAY['see_people', 'see_org_chart', 'see_attendance', 'see_queue', 'see_approvals', 'see_statistics', 'see_reports', 'see_shared_devices', 'see_access', 'decide_vacation', 'decide_leave_of_absence', 'decide_paternity_leave', 'decide_absence', 'decide_late_arrival', 'decide_correction', 'decide_incomplete_workday', 'decide_late_exit', 'set_schedule', 'decide_limit_change', 'cancel_time_off', 'register_disability', 'see_disability_detail', 'manage_people', 'set_email', 'see_email', 'see_leaving_date', 'be_supervisor', 'own_time_off', 'calendar'] $$;

-- What each of today's roles may do, as a scope: 'none' (no row), 'yes' (a permission that is not about another person), 'circle' (the people who share the person's supervisor, and that
-- supervisor), 'team' (the people who report to them directly), 'no_supervisor' (people with nobody above them) or 'everyone'. The decisions of SPEC §1 "Two approval models" are here and nowhere
-- else: in the standard model HR decides everything for everyone and a supervisor six kinds for their team; in the supervisor model the direct supervisor decides all eight and HR only for a person
-- with nobody above them. Setting a schedule is what deciding an absence is (§4.3, §4.13); cancelling a request is HR's in the standard model, and in the supervisor model whoever decides it. It is
-- plain rows of a table, so a new case is a row and not a condition beside the others, and nothing writes them but a migration (a test keeps what they say equal to what the functions said before).
CREATE TABLE role_permission_rows (
  approval_model text NOT NULL CHECK (approval_model IN ('standard', 'supervisor')),
  role           text NOT NULL CHECK (role IN ('worker', 'supervisor', 'hr')),
  permission     text NOT NULL CHECK (permission = ANY (permission_names())),
  scope          text NOT NULL CHECK (scope IN ('yes', 'circle', 'team', 'no_supervisor', 'everyone')),
  PRIMARY KEY (approval_model, role, permission)
);
CREATE TRIGGER role_permission_rows_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON role_permission_rows
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();
GRANT SELECT ON role_permission_rows TO easy_check_app;
INSERT INTO role_permission_rows (approval_model, role, permission, scope) VALUES
  ('standard', 'supervisor', 'see_people', 'team'),
  ('standard', 'hr', 'see_people', 'everyone'),
  ('standard', 'supervisor', 'see_org_chart', 'team'),
  ('standard', 'hr', 'see_org_chart', 'everyone'),
  ('standard', 'supervisor', 'see_attendance', 'team'),
  ('standard', 'hr', 'see_attendance', 'everyone'),
  ('standard', 'supervisor', 'see_queue', 'team'),
  ('standard', 'hr', 'see_queue', 'everyone'),
  ('standard', 'supervisor', 'see_approvals', 'team'),
  ('standard', 'hr', 'see_approvals', 'everyone'),
  ('standard', 'supervisor', 'see_statistics', 'team'),
  ('standard', 'hr', 'see_statistics', 'everyone'),
  ('standard', 'supervisor', 'see_reports', 'team'),
  ('standard', 'hr', 'see_reports', 'everyone'),
  ('standard', 'hr', 'see_shared_devices', 'yes'),
  ('standard', 'hr', 'see_access', 'yes'),
  ('standard', 'supervisor', 'decide_vacation', 'team'),
  ('standard', 'hr', 'decide_vacation', 'everyone'),
  ('standard', 'supervisor', 'decide_leave_of_absence', 'team'),
  ('standard', 'hr', 'decide_leave_of_absence', 'everyone'),
  ('standard', 'hr', 'decide_paternity_leave', 'everyone'),
  ('standard', 'hr', 'decide_absence', 'everyone'),
  ('standard', 'supervisor', 'decide_late_arrival', 'team'),
  ('standard', 'hr', 'decide_late_arrival', 'everyone'),
  ('standard', 'supervisor', 'decide_correction', 'team'),
  ('standard', 'hr', 'decide_correction', 'everyone'),
  ('standard', 'supervisor', 'decide_incomplete_workday', 'team'),
  ('standard', 'hr', 'decide_incomplete_workday', 'everyone'),
  ('standard', 'supervisor', 'decide_late_exit', 'team'),
  ('standard', 'hr', 'decide_late_exit', 'everyone'),
  ('standard', 'hr', 'set_schedule', 'everyone'),
  ('standard', 'hr', 'decide_limit_change', 'everyone'),
  ('standard', 'hr', 'cancel_time_off', 'everyone'),
  ('standard', 'hr', 'register_disability', 'everyone'),
  ('standard', 'hr', 'see_disability_detail', 'everyone'),
  ('standard', 'hr', 'manage_people', 'yes'),
  ('standard', 'hr', 'set_email', 'everyone'),
  ('standard', 'hr', 'see_email', 'everyone'),
  ('standard', 'hr', 'see_leaving_date', 'everyone'),
  ('standard', 'supervisor', 'be_supervisor', 'yes'),
  ('standard', 'worker', 'own_time_off', 'yes'),
  ('standard', 'supervisor', 'own_time_off', 'yes'),
  ('standard', 'hr', 'own_time_off', 'yes'),
  ('standard', 'worker', 'calendar', 'circle'),
  ('standard', 'supervisor', 'calendar', 'team'),
  ('standard', 'hr', 'calendar', 'everyone'),
  ('supervisor', 'supervisor', 'see_people', 'team'),
  ('supervisor', 'hr', 'see_people', 'everyone'),
  ('supervisor', 'supervisor', 'see_org_chart', 'team'),
  ('supervisor', 'hr', 'see_org_chart', 'everyone'),
  ('supervisor', 'supervisor', 'see_attendance', 'team'),
  ('supervisor', 'hr', 'see_attendance', 'everyone'),
  ('supervisor', 'supervisor', 'see_queue', 'team'),
  ('supervisor', 'hr', 'see_queue', 'everyone'),
  ('supervisor', 'supervisor', 'see_approvals', 'team'),
  ('supervisor', 'hr', 'see_approvals', 'everyone'),
  ('supervisor', 'supervisor', 'see_statistics', 'team'),
  ('supervisor', 'hr', 'see_statistics', 'everyone'),
  ('supervisor', 'supervisor', 'see_reports', 'team'),
  ('supervisor', 'hr', 'see_reports', 'everyone'),
  ('supervisor', 'hr', 'see_shared_devices', 'yes'),
  ('supervisor', 'hr', 'see_access', 'yes'),
  ('supervisor', 'supervisor', 'decide_vacation', 'team'),
  ('supervisor', 'hr', 'decide_vacation', 'no_supervisor'),
  ('supervisor', 'supervisor', 'decide_leave_of_absence', 'team'),
  ('supervisor', 'hr', 'decide_leave_of_absence', 'no_supervisor'),
  ('supervisor', 'supervisor', 'decide_paternity_leave', 'team'),
  ('supervisor', 'hr', 'decide_paternity_leave', 'no_supervisor'),
  ('supervisor', 'supervisor', 'decide_absence', 'team'),
  ('supervisor', 'hr', 'decide_absence', 'no_supervisor'),
  ('supervisor', 'supervisor', 'decide_late_arrival', 'team'),
  ('supervisor', 'hr', 'decide_late_arrival', 'no_supervisor'),
  ('supervisor', 'supervisor', 'decide_correction', 'team'),
  ('supervisor', 'hr', 'decide_correction', 'no_supervisor'),
  ('supervisor', 'supervisor', 'decide_incomplete_workday', 'team'),
  ('supervisor', 'hr', 'decide_incomplete_workday', 'no_supervisor'),
  ('supervisor', 'supervisor', 'decide_late_exit', 'team'),
  ('supervisor', 'hr', 'decide_late_exit', 'no_supervisor'),
  ('supervisor', 'supervisor', 'set_schedule', 'team'),
  ('supervisor', 'hr', 'set_schedule', 'no_supervisor'),
  ('supervisor', 'hr', 'decide_limit_change', 'everyone'),
  ('supervisor', 'hr', 'register_disability', 'everyone'),
  ('supervisor', 'hr', 'see_disability_detail', 'everyone'),
  ('supervisor', 'hr', 'manage_people', 'yes'),
  ('supervisor', 'hr', 'set_email', 'everyone'),
  ('supervisor', 'hr', 'see_email', 'everyone'),
  ('supervisor', 'hr', 'see_leaving_date', 'everyone'),
  ('supervisor', 'supervisor', 'be_supervisor', 'yes'),
  ('supervisor', 'worker', 'own_time_off', 'yes'),
  ('supervisor', 'supervisor', 'own_time_off', 'yes'),
  ('supervisor', 'hr', 'own_time_off', 'yes'),
  ('supervisor', 'worker', 'calendar', 'circle'),
  ('supervisor', 'supervisor', 'calendar', 'team'),
  ('supervisor', 'hr', 'calendar', 'everyone');

CREATE FUNCTION role_permissions() RETURNS TABLE (permission text, role text, scope text)
LANGUAGE sql STABLE AS $$
  SELECT r.permission, r.role, r.scope FROM role_permission_rows r WHERE r.approval_model = approval_model()
$$;

-- The modules a permission is gated by (SPEC §1 "Modules by role"): a role with the module off has none of it.
CREATE FUNCTION permission_module(p_permission text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE p_permission WHEN 'own_time_off' THEN 'time_off' WHEN 'calendar' THEN 'calendar' END
$$;

-- A name that is not on the list is an error, never a "no": a typo must not turn into a refusal that nobody notices. It is a function so that the SQL functions below can raise it from a CASE.
CREATE FUNCTION refuse_unknown(p_what text, p_value text) RETURNS text
LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  RAISE EXCEPTION 'unknown %: %', p_what, p_value USING ERRCODE = 'invalid_parameter_value';
END
$$;

-- The scope a role has for a permission: 'none' when it has none, and when the permission belongs to a module that is off for the role (SPEC §1 "Modules by role"). It is the one place a
-- scope is read, for a person (`scope_of`), for a role about to be given to somebody (SPEC §13) and for the table of "Accesos".
-- These are SQL functions of one statement each, because the decision is asked for every row of a list (the queues, the download's warning, the statistics).
CREATE FUNCTION role_scope(p_role text, p_permission text) RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE
  found  text;
  module text;
BEGIN
  IF NOT (p_permission = ANY (permission_names())) THEN
    PERFORM refuse_unknown('permission', p_permission);
  END IF;
  module := permission_module(p_permission);
  IF module IS NOT NULL AND NOT module_on(module, p_role) THEN
    RETURN 'none';
  END IF;
  SELECT r.scope INTO found FROM role_permission_rows r WHERE r.approval_model = approval_model() AND r.role = p_role AND r.permission = p_permission;
  RETURN COALESCE(found, 'none');
END
$$;

-- The scope a person has for a permission: 'none' when they have none.
CREATE FUNCTION scope_of(p_actor uuid, p_permission text) RETURNS text
LANGUAGE plpgsql STABLE AS $$
DECLARE
  found text;
BEGIN
  IF NOT (p_permission = ANY (permission_names())) THEN
    PERFORM refuse_unknown('permission', p_permission);
  END IF;
  SELECT role_scope(w.role, p_permission) INTO found FROM workers w WHERE w.id = p_actor;
  RETURN COALESCE(found, 'none');
END
$$;

-- Every scope of a person, as one object by permission: what the application asks at each request.
CREATE FUNCTION scopes_of(p_actor uuid) RETURNS jsonb
LANGUAGE sql STABLE AS $$
  SELECT COALESCE(jsonb_object_agg(c.permission, role_scope(w.role, c.permission)), '{}'::jsonb) FROM workers w, permission_catalog() c WHERE w.id = p_actor
$$;

-- Everyone who has a permission, with its scope.
CREATE FUNCTION holders_of(p_permission text) RETURNS TABLE (person uuid, scope text)
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT (p_permission = ANY (permission_names())) THEN
    PERFORM refuse_unknown('permission', p_permission);
  END IF;
  IF permission_module(p_permission) IS NOT NULL THEN
    RAISE EXCEPTION 'holders_of does not read a module permission: %', p_permission USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN QUERY SELECT w.id, rp.scope FROM role_permissions() rp JOIN workers w ON w.role = rp.role WHERE rp.permission = p_permission;
END
$$;

-- Whether a scope covers a subject, for an actor.
CREATE FUNCTION scope_covers(p_scope text, p_actor uuid, p_subject uuid) RETURNS boolean
LANGUAGE plpgsql STABLE AS $$
DECLARE
  subject_supervisor uuid;
  actor_supervisor   uuid;
BEGIN
  IF p_scope = 'none' THEN RETURN false; END IF;
  IF p_scope IN ('everyone', 'yes') THEN RETURN true; END IF;
  IF p_scope = 'team' THEN RETURN p_actor IS NOT NULL AND EXISTS (SELECT 1 FROM workers s WHERE s.id = p_subject AND s.supervisor_id = p_actor); END IF;
  IF p_scope = 'no_supervisor' THEN RETURN EXISTS (SELECT 1 FROM workers s WHERE s.id = p_subject AND s.supervisor_id IS NULL); END IF;
  IF p_scope = 'circle' THEN
    SELECT supervisor_id INTO actor_supervisor FROM workers WHERE id = p_actor;
    SELECT supervisor_id INTO subject_supervisor FROM workers WHERE id = p_subject;
    RETURN actor_supervisor IS NOT NULL AND (subject_supervisor IS NOT DISTINCT FROM actor_supervisor OR p_subject = actor_supervisor);
  END IF;
  PERFORM refuse_unknown('scope', COALESCE(p_scope, 'null'));
  RETURN false;
END
$$;

-- May this person do this about that person (a subject, where the permission is about one)? The decision, in the order checked:
--   1 the permission is not on the list → an error, never false;  2 no actor, or no such person → false;
--   3 never about oneself, and the actor is the subject → false;  4 the actor does not meet the permission's own condition (a recorded leaving date, or not in service) → false;
--   5 the permission needs a subject that is a person and there is none → false;  6 the scope is none → false;  else the scope says whether it covers the subject.
CREATE FUNCTION may(p_actor uuid, p_permission text, p_subject uuid DEFAULT NULL) RETURNS boolean
LANGUAGE plpgsql STABLE AS $$
DECLARE
  rule   record;
  actor  record;
  scope  text;
BEGIN
  SELECT * INTO rule FROM permission_catalog() c WHERE c.permission = p_permission;
  IF NOT FOUND THEN
    PERFORM refuse_unknown('permission', p_permission);
  END IF;
  SELECT a.id, a.role, a.terminated_on INTO actor FROM workers a WHERE a.id = p_actor;
  IF NOT FOUND THEN
    RETURN false;
  END IF;
  IF rule.never_self AND p_subject IS NOT NULL AND actor.id = p_subject THEN
    RETURN false;
  END IF;
  IF rule.actor_must = 'not_left' AND actor.terminated_on IS NOT NULL THEN
    RETURN false;
  END IF;
  IF rule.actor_must = 'in_service' AND NOT person_in_service(actor.id) THEN
    RETURN false;
  END IF;
  scope := role_scope(actor.role, p_permission);
  IF scope = 'none' THEN
    RETURN false;
  END IF;
  IF p_subject IS NULL THEN
    RETURN NOT rule.subject_must_exist AND scope IN ('yes', 'everyone');
  END IF;
  IF rule.subject_must_exist AND NOT EXISTS (SELECT 1 FROM workers s WHERE s.id = p_subject) THEN
    RETURN false;
  END IF;
  RETURN scope_covers(scope, actor.id, p_subject);
END
$$;

-- ---- The old functions, now asking `may`. Their names, arguments, messages and results are the ones they had.

CREATE OR REPLACE FUNCTION may_decide(p_decider uuid, p_worker uuid, p_kind text) RETURNS boolean
LANGUAGE plpgsql STABLE AS $$
BEGIN
  PERFORM approval_model();
  IF p_kind NOT IN ('vacation', 'leave_of_absence', 'paternity_leave', 'absence', 'late_arrival', 'correction', 'incomplete_workday', 'late_exit') THEN
    RAISE EXCEPTION 'unknown kind of item: %', p_kind USING ERRCODE = 'invalid_parameter_value';
  END IF;
  RETURN may(p_decider, 'decide_' || p_kind, p_worker);
END
$$;

CREATE OR REPLACE FUNCTION has_decider(p_worker uuid, p_kind text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM holders_of('decide_' || p_kind) h
    WHERE (h.scope IN ('everyone', 'no_supervisor') OR h.person = (SELECT supervisor_id FROM workers WHERE id = p_worker))
      AND may_decide(h.person, p_worker, p_kind)
  )
$$;

CREATE OR REPLACE FUNCTION may_set(p_actor uuid, p_worker uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$ SELECT may(p_actor, 'set_schedule', p_worker) $$;

CREATE OR REPLACE FUNCTION has_setter(p_worker uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (
    SELECT 1 FROM holders_of('set_schedule') h
    WHERE (h.scope IN ('everyone', 'no_supervisor') OR h.person = (SELECT supervisor_id FROM workers WHERE id = p_worker))
      AND may_set(h.person, p_worker)
  )
$$;

CREATE OR REPLACE FUNCTION may_decide_limit(p_decider uuid, p_worker uuid, p_proposer uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT p_decider IS DISTINCT FROM p_proposer AND may(p_decider, 'decide_limit_change', p_worker)
$$;

CREATE OR REPLACE FUNCTION has_limit_decider(p_worker uuid, p_proposer uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM holders_of('decide_limit_change') h WHERE may_decide_limit(h.person, p_worker, p_proposer))
$$;

CREATE OR REPLACE FUNCTION people_actor_check(p_actor uuid) RETURNS void
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF NOT may(p_actor, 'manage_people') THEN
    RAISE EXCEPTION 'only an HR person in service changes people' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
END
$$;

-- The last person who may add and change people (today an HR person) stays, besides this one.
CREATE OR REPLACE FUNCTION hr_staying_besides(p_worker uuid) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT EXISTS (SELECT 1 FROM holders_of('manage_people') h WHERE h.person <> p_worker AND person_has_way_in(h.person))
$$;

CREATE OR REPLACE FUNCTION people_supervisor_check(p_worker uuid, p_supervisor uuid) RETURNS void
LANGUAGE plpgsql STABLE AS $$
BEGIN
  IF p_supervisor IS NULL THEN
    RETURN;
  END IF;
  IF p_supervisor = p_worker THEN
    RAISE EXCEPTION 'nobody is their own supervisor' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF NOT may(p_supervisor, 'be_supervisor') THEN
    RAISE EXCEPTION 'a supervisor is a person in service with the supervisor role and no leaving date' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF p_worker IS NOT NULL AND EXISTS (
    WITH RECURSIVE chain(id) AS (SELECT p_supervisor UNION SELECT w.supervisor_id FROM workers w JOIN chain c ON w.id = c.id WHERE w.supervisor_id IS NOT NULL)
    SELECT 1 FROM chain WHERE id = p_worker
  ) THEN
    RAISE EXCEPTION 'the supervisor would report to the person' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
END
$$;

-- ---- The functions that wrote the words into their own text, now asking `may` and `scope_of` (everything else in each is as it was).

CREATE OR REPLACE FUNCTION public.add_first_person(p jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
BEGIN
  -- Two of these at once would each see no HR person.
  PERFORM pg_advisory_xact_lock(hashtext('add_first_person'));
  IF EXISTS (SELECT 1 FROM holders_of('manage_people') h WHERE person_in_service(h.person)) THEN
    RAISE EXCEPTION 'the database already has an HR person in service: people are added by the people who may add them' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF role_scope(p ->> 'role', 'manage_people') = 'none' THEN
    RAISE EXCEPTION 'the first person is an HR person' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  -- No email either: the column records who set it, and nobody has yet (another HR person or an Administrador sets it in the app, never the person's own).
  IF nullif(p ->> 'supervisorId', '') IS NOT NULL OR nullif(p ->> 'vacationTaken', '') IS NOT NULL OR nullif(p ->> 'email', '') IS NOT NULL THEN
    RAISE EXCEPTION 'the first person has no supervisor, no vacation figure and no email here' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  RETURN add_person_row(NULL, p, 'first_person_added');
END
$function$;

CREATE OR REPLACE FUNCTION public.cancel_person_hire(p_actor uuid, p_worker uuid, p_reason text, p_new_supervisor uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  old   workers%ROWTYPE;
  today date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('people', 0));
  PERFORM people_actor_check(p_actor);
  PERFORM people_target_check(p_worker);
  IF p_actor = p_worker THEN
    RAISE EXCEPTION 'nobody cancels their own alta: another HR person does' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF p_reason IS NULL OR p_reason NOT IN ('No se presentó', 'Se capturó por error', 'Otro') THEN
    RAISE EXCEPTION 'the reason is one of the list' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT * INTO old FROM workers WHERE id = p_worker FOR UPDATE;
  today := worker_local_date(p_worker, now());
  IF old.terminated_on IS NOT NULL OR old.hired_on <= today THEN
    RAISE EXCEPTION 'an alta is cancelled only before its hire date arrives' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF person_has_clock_record(p_worker, NULL) THEN
    RAISE EXCEPTION 'a person with clock records gets a leaving, not a cancelled alta' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF scope_of(p_worker, 'manage_people') <> 'none' AND NOT hr_staying_besides(p_worker) THEN
    RAISE EXCEPTION 'the last HR person in service does not leave' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF administrator_role(p_worker) = 'owner' AND NOT administrator_staying_besides(p_worker) THEN
    RAISE EXCEPTION 'the last Administrador in service does not leave' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  PERFORM move_reports(p_actor, p_worker, p_new_supervisor);
  UPDATE workers SET terminated_on = today - 1, hire_cancelled_at = clock_timestamp() WHERE id = p_worker;
  DELETE FROM sessions WHERE worker_id = p_worker;
  PERFORM people_log_write(p_actor, p_worker, 'hire_cancelled', jsonb_build_object('reason', jsonb_build_object('to', p_reason), 'hired_on', jsonb_build_object('to', old.hired_on)));
END
$function$;

CREATE OR REPLACE FUNCTION public.set_person_leaving(p_actor uuid, p_worker uuid, p_date date, p_new_supervisor uuid DEFAULT NULL::uuid)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  old    workers%ROWTYPE;
  latest date;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('people', 0));
  PERFORM people_actor_check(p_actor);
  PERFORM people_target_check(p_worker);
  IF p_actor = p_worker THEN
    RAISE EXCEPTION 'nobody records their own leaving: another HR person does' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT * INTO old FROM workers WHERE id = p_worker FOR UPDATE;
  IF old.terminated_on IS NOT NULL THEN
    RAISE EXCEPTION 'a recorded leaving date is fixed' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF p_date IS NULL OR p_date > worker_local_date(p_worker, now()) THEN
    RAISE EXCEPTION 'the leaving date is today or earlier' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF person_access_off_since(p_worker) IS NULL AND person_has_active_key(p_worker) THEN
    RAISE EXCEPTION 'the person can still enter: an Administrador turns their access off first' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  latest := person_latest_record_day(p_worker);
  IF latest IS NOT NULL AND p_date < latest THEN
    RAISE EXCEPTION 'the leaving date is not before the latest clock record of the person' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF p_date < old.hired_on AND NOT person_has_clock_record(p_worker, p_date) THEN
    RAISE EXCEPTION 'the leaving date is not before the hire date' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF scope_of(p_worker, 'manage_people') <> 'none' AND NOT hr_staying_besides(p_worker) THEN
    RAISE EXCEPTION 'the last HR person in service does not leave' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF administrator_role(p_worker) = 'owner' AND NOT administrator_staying_besides(p_worker) THEN
    RAISE EXCEPTION 'the last Administrador in service does not leave' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  PERFORM move_reports(p_actor, p_worker, p_new_supervisor);
  UPDATE workers SET terminated_on = p_date WHERE id = p_worker;
  DELETE FROM sessions WHERE worker_id = p_worker;
  PERFORM close_absences_after_leaving(p_worker);
  PERFORM people_log_write(p_actor, p_worker, 'leaving_set', jsonb_build_object('terminated_on', jsonb_build_object('from', NULL, 'to', p_date)));
END
$function$;

CREATE OR REPLACE FUNCTION public.set_person_role(p_actor uuid, p_worker uuid, p_role text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  old workers%ROWTYPE;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('people', 0));
  PERFORM people_actor_check(p_actor);
  PERFORM people_target_check(p_worker);
  IF p_actor = p_worker THEN
    RAISE EXCEPTION 'nobody changes their own role: another HR person does' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF p_role IS NULL OR p_role NOT IN ('worker', 'supervisor', 'hr') THEN
    RAISE EXCEPTION 'the role is worker, supervisor or hr' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT * INTO old FROM workers WHERE id = p_worker FOR UPDATE;
  IF old.role = p_role THEN
    RETURN;
  END IF;
  IF scope_of(p_worker, 'manage_people') <> 'none' AND NOT hr_staying_besides(p_worker) THEN
    RAISE EXCEPTION 'the last HR person in service keeps the role' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  UPDATE workers SET role = p_role WHERE id = p_worker;
  PERFORM people_log_write(p_actor, p_worker, 'role_changed', jsonb_build_object('role', jsonb_build_object('from', old.role, 'to', p_role)));
END
$function$;

CREATE OR REPLACE FUNCTION public.check_time_away_record()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
  kind      text;
  tz        text;
  prior     record;
BEGIN
  -- A row whose status does not belong to its type is left to the table's own check, which refuses it.
  IF (NEW.origin <> 'scheduled' AND NEW.type <> 'imss_disability') OR (NEW.type = 'imss_disability' AND NEW.status NOT IN ('registered', 'cancelled')) THEN
    RETURN NEW;
  END IF;

  IF NEW.created_by IS NULL THEN
    RAISE EXCEPTION 'a scheduled period or a disability needs the person who recorded it' USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  IF NEW.type = 'imss_disability' THEN
    IF NOT may(NEW.created_by, 'register_disability') THEN
      RAISE EXCEPTION 'only HR records or cancels an IMSS disability' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF NEW.created_by = NEW.worker_id THEN
      RAISE EXCEPTION 'nobody records their own IMSS disability' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    RETURN NEW;
  END IF;

  kind := CASE WHEN NEW.type = 'scheduled_vacation' THEN 'vacation' ELSE NEW.type END;
  IF NOT may_decide(NEW.created_by, NEW.worker_id, kind) THEN
    RAISE EXCEPTION 'this person may not schedule or cancel time away of this kind for this worker (%)', kind
      USING ERRCODE = 'integrity_constraint_violation';
  END IF;

  -- One schedule or cancellation at a time per worker, so two at once cannot both pass the checks below.
  PERFORM pg_advisory_xact_lock(hashtextextended('time_away:' || NEW.worker_id::text, 0));

  IF NEW.status = 'scheduled' THEN
    IF EXISTS (
      SELECT 1 FROM current_incidents c
      WHERE c.worker_id = NEW.worker_id AND c.origin = 'scheduled' AND c.status = 'scheduled'
        AND c.incident_id <> NEW.incident_id AND c.start_date <= NEW.end_date AND c.end_date >= NEW.start_date
    ) THEN
      RAISE EXCEPTION 'this worker already has time away scheduled on some of these days' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    SELECT k.timezone INTO tz FROM workers w JOIN workplaces k ON k.id = w.workplace_id WHERE w.id = NEW.worker_id;
    IF NEW.start_date < (NEW.created_at AT TIME ZONE tz)::date AND (NEW.reason IS NULL OR btrim(NEW.reason) = '') THEN
      RAISE EXCEPTION 'a period recorded after its start needs a note' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  ELSE
    SELECT * INTO prior FROM current_incidents WHERE incident_id = NEW.incident_id;
    IF NOT FOUND OR prior.origin <> 'scheduled' OR prior.status <> 'scheduled' THEN
      RAISE EXCEPTION 'only a scheduled period can be cancelled' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
    IF prior.worker_id <> NEW.worker_id OR prior.type <> NEW.type OR prior.start_date <> NEW.start_date
       OR prior.end_date <> NEW.end_date OR prior.paid <> NEW.paid THEN
      RAISE EXCEPTION 'a cancellation says the same as the period it cancels' USING ERRCODE = 'integrity_constraint_violation';
    END IF;
  END IF;
  RETURN NEW;
END
$function$;

CREATE OR REPLACE FUNCTION public.set_worker_email(p_actor uuid, p_worker uuid, p_email text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  before text;
BEGIN
  IF p_actor IS NULL OR NOT person_in_service(p_actor)
     OR NOT (may(p_actor, 'set_email') OR administrator_role(p_actor) IS NOT DISTINCT FROM 'owner') THEN
    RAISE EXCEPTION 'only an HR person or an Administrador in service sets a person''s email' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF p_actor = p_worker THEN
    RAISE EXCEPTION 'nobody sets their own email: another person does' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  IF p_worker IS NULL OR NOT person_in_service(p_worker) THEN
    RAISE EXCEPTION 'the person is not in service' USING ERRCODE = 'integrity_constraint_violation';
  END IF;
  SELECT email INTO before FROM workers WHERE id = p_worker;
  IF before IS NOT DISTINCT FROM p_email THEN
    RETURN;
  END IF;
  UPDATE workers SET email = p_email, email_set_by = p_actor, email_set_at = clock_timestamp() WHERE id = p_worker;
  PERFORM people_log_write(p_actor, p_worker, 'data_edited', jsonb_build_object('email', jsonb_build_object('changed', true)));
END;
$function$;
