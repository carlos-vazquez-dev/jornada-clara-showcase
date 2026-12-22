# Testing and CI

## Tests

- **3,700+ tests in 219 files**, deterministic: no dependence on the time of day, on order or on randomness. The clock,
  randomness and data access are injected.
- **A real PostgreSQL**, not a mock. The rules live in the database, so that is where they are tested, connected as the
  application's own role.
- **One test per branch** of a decision, the `else` included.
- **The failing test first.** A bug is reproduced by a test before it is fixed, and the review reintroduces the bug to
  see the test fail.
- The suite **fails if no test ran**.

## Checks beyond unit tests

| Check | What it does |
|---|---|
| Hours cross-check | Compares the TypeScript and SQL computations ([details](hours-cross-check.md)) |
| Browser check | Drives the built app in headless Chrome at phone and laptop widths |
| Deploy check | Against a public address: security headers on every file, cache rules, health, demo sign-in refused |
| Isolation check | On the server: proves one client's service and role cannot reach another client's database |
| Instruction size | Keeps the agents' instruction files within a budget, as a test |

## CI

[checks.yml](../ci/checks.yml) runs on every pull request and on the main branch:

- type check, then the full suite against a PostgreSQL 17 service container;
- a credential scan (gitleaks) over the commits of the change, with the binary pinned by version and SHA-256;
- on pull requests, the browser check at 390 px and 1280 px;
- actions pinned by commit hash, read-only token, no persisted credentials.

A green run is necessary and not sufficient: merging is a separate, explicit decision.

## Definition of done

A task is complete only when the tests pass, the cross-check passes with at least one case that blocks, the diff holds
no real data, nothing out of scope or outside the approved dependency list was added, every consumer of a changed
contract was updated, and a change to a computation has a test that fails with the old behaviour. The report names
which of these were run.
