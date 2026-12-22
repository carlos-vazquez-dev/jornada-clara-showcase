-- Application role and the append-only guard (SPEC §4.4, CLAUDE.md hard rule 1).
--
-- easy_check_app is what the API runs as. It is NOLOGIN on purpose: no
-- credential lives in the repository. A deployment creates a login role with
-- no superuser rights and makes it a member of easy_check_app:
--   CREATE ROLE <login> LOGIN PASSWORD '<secret>'; GRANT easy_check_app TO <login>;
-- Every later migration that adds a table also grants it to easy_check_app.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'easy_check_app') THEN
    CREATE ROLE easy_check_app NOLOGIN;
  END IF;
  -- Lets a non-superuser migration role SET ROLE to it (used by the tests).
  IF NOT pg_has_role(current_user, 'easy_check_app', 'MEMBER') THEN
    EXECUTE format('GRANT easy_check_app TO %I', current_user);
  END IF;
END
$$;

GRANT USAGE ON SCHEMA public TO easy_check_app;

-- Attached to a table as a statement-level trigger on UPDATE, DELETE and
-- TRUNCATE. Statement level, so it refuses even a statement that matches no
-- row. It fires for every role, the table owner included.
CREATE FUNCTION forbid_modification() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: the table is append-only', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation',
          HINT = 'Record the change as a new row (SPEC §6).';
END
$$;
