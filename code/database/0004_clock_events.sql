-- Clock events (SPEC §4.4). Append-only, enforced by the engine: privileges AND
-- a trigger, so either layer alone still holds (hard rules 1 and 2).

CREATE TABLE clock_events (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  worker_id      uuid NOT NULL REFERENCES workers (id),
  type           text NOT NULL CHECK (type IN ('clock_in', 'clock_out', 'break_start', 'break_end')),
  origin         text NOT NULL CHECK (origin IN ('online', 'offline')),
  -- The moment the server received the event. Set by the database, never by a client (rule 2).
  server_ts_utc  timestamptz NOT NULL DEFAULT clock_timestamp(),
  -- The device's clock: diagnostic when online, the declared time when offline (SPEC §4.8).
  device_ts_utc  timestamptz,
  clock_skew_s   integer,
  device_id      text NOT NULL,
  device_kind    text NOT NULL CHECK (device_kind IN ('phone', 'computer')),
  method         text NOT NULL CHECK (method = 'passkey'),
  authenticator  text NOT NULL CHECK (authenticator IN ('platform', 'hybrid')),
  credential_id  text NOT NULL,
  -- authenticatorData, clientDataJSON and signature: the passkey evidence (SPEC §4.4).
  signature      jsonb NOT NULL,
  challenge_id   text NOT NULL,
  -- Position in this worker's hash chain, from 1. Set by the trigger below.
  chain_seq      bigint NOT NULL,
  prev_hash      text,
  hash           text NOT NULL,
  -- Two events at the same position would fork the chain.
  UNIQUE (worker_id, chain_seq)
);

-- One hash chain per worker. The previous hash is read after taking a
-- per-worker lock held to commit, so concurrent inserts cannot fork the
-- chain. Anything a caller supplies for chain_seq, prev_hash or hash is
-- overwritten. Verification (SPEC §6.3) is postponed by the Demo phase.
CREATE FUNCTION clock_events_chain() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  last_seq   bigint;
  last_hash  text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('clock_events:' || NEW.worker_id::text, 0));

  SELECT chain_seq, hash INTO last_seq, last_hash
  FROM clock_events
  WHERE worker_id = NEW.worker_id
  ORDER BY chain_seq DESC
  LIMIT 1;

  NEW.chain_seq := COALESCE(last_seq, 0) + 1;
  NEW.prev_hash := last_hash;
  NEW.hash := encode(sha256(convert_to(concat_ws('|',
    NEW.id,
    NEW.worker_id,
    NEW.chain_seq,
    NEW.type,
    NEW.origin,
    to_char(NEW.server_ts_utc AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
    COALESCE(to_char(NEW.device_ts_utc AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'), ''),
    COALESCE(NEW.clock_skew_s::text, ''),
    NEW.device_id,
    NEW.device_kind,
    NEW.method,
    NEW.authenticator,
    NEW.credential_id,
    NEW.signature::text,
    NEW.challenge_id,
    COALESCE(NEW.prev_hash, '')
  ), 'UTF8')), 'hex');
  RETURN NEW;
END
$$;

CREATE TRIGGER clock_events_chain
  BEFORE INSERT ON clock_events
  FOR EACH ROW EXECUTE FUNCTION clock_events_chain();

CREATE TRIGGER clock_events_append_only
  BEFORE UPDATE OR DELETE OR TRUNCATE ON clock_events
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_modification();

-- Privileges: read, and insert only the columns a client may describe. The
-- time, the chain position and the hashes are the server's (rules 1 and 2).
REVOKE ALL ON clock_events FROM PUBLIC;
GRANT SELECT ON clock_events TO easy_check_app;
GRANT INSERT (worker_id, type, origin, device_ts_utc, clock_skew_s, device_id, device_kind,
              method, authenticator, credential_id, signature, challenge_id)
  ON clock_events TO easy_check_app;
