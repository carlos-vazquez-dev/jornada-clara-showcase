# Authorization as data

The first version compared three role names (worker, supervisor, HR) in seventeen database functions and in the
application beside them. Companies name and shape their own roles, so that model could not survive production.

## One question, one place

[0051_may.sql](../code/database/0051_may.sql) replaced the seventeen answers with one: `may(actor, permission, subject)`
and `scope_of(actor, permission)`. The file holds:

- a **closed catalog** of permissions, each with what is always true of it: whether a person can ever be the subject of
  their own action, and what state the actor must be in;
- a **scope** per permission: their direct team, people with nobody above them, or everyone;
- the functions every other rule now calls.

Nothing in the catalog edits a clock event.

## Migrating without changing behaviour

The change shipped in steps. In the first, the old role names were still read, but in a single table, and a test kept
the seventeen old functions as an oracle: every combination of actor, permission and subject had to give the same
answer as before. Only then did the next step replace that table with permissions held by company-defined groups.

## Rules that hold whatever the group

- Nobody decides, sets or records their own item.
- A person with a recorded leaving date decides nothing.
- The last person who can manage people, and has a way to sign in, cannot be removed.
- A new group is born with every permission off.

The server filters what it sends by the same functions, so a fact a viewer may not see never reaches the page.
