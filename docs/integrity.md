# Rules enforced by the database

A clock event is legal evidence. The design assumes the application can have a bug, and asks what still holds then.

## Append-only, at two layers

[0001_roles_and_append_only.sql](../code/database/0001_roles_and_append_only.sql) defines the application's database
role and one trigger function, `forbid_modification()`. It is attached to a table as a **statement-level** trigger on
`UPDATE`, `DELETE` and `TRUNCATE`, so it refuses even a statement that matches no row, and it fires for the table owner
too.

[0004_clock_events.sql](../code/database/0004_clock_events.sql) then applies both layers to clock events:

- the trigger refuses any modification;
- privileges grant the application `SELECT`, and `INSERT` on only the columns a client may describe.

Either layer alone still holds if the other is removed.

## The time and the chain belong to the server

The application role cannot write `server_ts_utc`, `chain_seq`, `prev_hash` or `hash`: they are not in its column
grant. The time defaults to `clock_timestamp()`. A `BEFORE INSERT` trigger computes each event's SHA-256 over its fields
and the previous event's hash, one chain per worker. It takes a per-worker advisory lock held to commit, so two
concurrent inserts cannot fork the chain, and anything a caller supplies for those columns is overwritten.

## The same idea elsewhere

- Corrections, incidents, schedule versions, overtime limits and the administration log are append-only tables with the
  same trigger. A status change is a new row.
- A workplace's time zone must exist in PostgreSQL's zone catalog; a trigger refuses an unknown one.
- Sessions and first-key links are stored only as SHA-256 hashes, so a stolen database opens nobody's session.
- The system never receives biometrics. It stores each passkey's public key and the signatures.

## How it is tested

The tests connect as the application role and try the forbidden statement. A guard that is only tested with valid input
is treated as untested: the definition of done requires at least one case that blocks.
