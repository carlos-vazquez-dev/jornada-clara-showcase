# Jornada Clara — engineering showcase

Jornada Clara is a work-time recording product for companies in México. Workers clock in and out from their phone or
computer with a passkey; the system computes workdays and overtime, routes absences, late arrivals and corrections to
whoever may decide them, and keeps every record in a form that can be defended in a labor inspection or a lawsuit.

The product repository is private. This repository is a curated view of how it is built: the design decisions, the
process, and a few real files copied unchanged from the codebase.

| | |
|---|---|
| Stack | TypeScript, React + Vite (installable PWA), Node with Hono, PostgreSQL 17, WebAuthn passkeys |
| Size | About 32,000 lines of application code, 8,000 of operations tooling, 10,000 lines of SQL in 54 migrations, and 44,000 lines of tests |
| Tests | 3,700+ deterministic tests in 219 files, run against a real PostgreSQL |
| History | 385 commits, 148 merged pull requests and 132 issues since October 2026 |
| Status | Built for production. The deployment tooling is written and tested; the first production deployment is in preparation |

## The product

All data in these screens is fictitious: an invented company, invented people and seeded records, served locally.

<table>
<tr>
<td width="33%"><img src="docs/screenshots/01-clock-in-confirm.png" alt="Confirming a clock-in on a phone"></td>
<td width="33%"><img src="docs/screenshots/02-clocked-in.png" alt="The Registro screen after clocking in"></td>
<td width="33%"><img src="docs/screenshots/03-history.png" alt="A worker's own history"></td>
</tr>
<tr>
<td valign="top"><sub><b>Clocking in.</b> The screen shows the device's clock and says the stored time is set by the server when the passkey signs.</sub></td>
<td valign="top"><sub><b>Registro.</b> The worker's state, the next actions and the week. Each record opens its receipt.</sub></td>
<td valign="top"><sub><b>Historial.</b> A worker sees their own records and what the system flagged, read-only.</sub></td>
</tr>
</table>

![The review queue on a laptop](docs/screenshots/04-review-queue.png)

<sub><b>Por revisar.</b> The system flags late arrivals and absences and deducts nothing; a person confirms or justifies each one with a reason, and nobody resolves their own.</sub>

![Roles and their permissions](docs/screenshots/05-access-roles.png)

<sub><b>Accesos › Roles.</b> The company names its own roles and sets what each one sees and decides. The database enforces the result.</sub>

## What is worth looking at

| Topic | What it shows | Read | Code |
|---|---|---|---|
| Rules enforced by the database | Append-only clock events, a per-worker hash chain, server-set time, column-level privileges | [docs/integrity.md](docs/integrity.md) | [code/database](code/database) |
| Authorization as data | One question, "may this person do this about that person?", answered in one place in PostgreSQL | [docs/authorization.md](docs/authorization.md) | [0051_may.sql](code/database/0051_may.sql) |
| A computation with an independent cross-check | Hours computed in TypeScript and again in SQL, compared figure by figure | [docs/hours-cross-check.md](docs/hours-cross-check.md) | [code/hours](code/hours) |
| Conditional screens as one decision function | Every state of a screen element mapped to exactly one output, one test per branch | [docs/decision-functions.md](docs/decision-functions.md) | [code/screens](code/screens) |
| Testing and CI | Real database, no mocks of it, a headless-browser check of the built app, a credential scan | [docs/testing-and-ci.md](docs/testing-and-ci.md) | [ci/checks.yml](ci/checks.yml) |
| AI-assisted delivery with independent review | One agent implements, a second verifies, a person decides every merge | [docs/ai-workflow.md](docs/ai-workflow.md) | [process](process) |
| Deployment and isolation between clients | One database per client on shared infrastructure, proven by a command | [docs/deployment.md](docs/deployment.md) | |

## Architecture

```mermaid
flowchart LR
  subgraph Device["Worker's phone or computer"]
    PWA["React PWA<br/>service worker + IndexedDB"]
    Key["Passkey<br/>(biometrics stay on the device)"]
  end
  subgraph Server["One instance, one service per client"]
    API["Node API (Hono)<br/>validates at the boundary"]
    Jobs["Detection job<br/>absences, late arrivals"]
  end
  subgraph Data["PostgreSQL, one database per client"]
    Rules["Triggers, constraints, functions<br/>append-only, who may decide"]
    Tables[("Clock events, incidents,<br/>corrections, admin log")]
  end
  Key --> PWA
  PWA -- "HTTPS, signed challenge" --> API
  API --> Rules --> Tables
  Jobs --> Rules
```

Five decisions shape everything else:

1. **Clock events are append-only.** A correction is a new row with its author, reason and approval. `UPDATE` and
   `DELETE` are refused by the database engine, for every role.
2. **The server sets the time.** The device's clock is stored apart, as diagnostic data. The one exception is an
   offline clock-in, stored and labeled as a declared time next to the server's receipt time.
3. **Time is UTC plus the workplace's IANA zone.** No fixed offsets: border municipalities in México still change
   their clocks.
4. **Durations are integers and legal limits are dated rows.** The weekly cap drops every January until 2030, so it is
   a table with `effective_from`, never a constant in code.
5. **A guardrail is code, not a convention.** If a rule can be a constraint, a trigger or a test, it is.

## How the work is done

AI agents wrote most of the code. My part was the product and its engineering: I set the architecture and the hard
rules, own the coding principles the agents follow, and decided every change. Nothing was started, re-scoped or merged
without my explicit approval, given after a second agent had verified the work independently.

The product is specified in a normative document (`SPEC.md`), with a decision log that records what changed, why and
who approved it. Work runs under a written two-session protocol over GitHub: one AI agent session implements an issue
on its own branch, a second session reproduces and verifies it independently without reading the author's report first,
and the owner decides. Starting work, changing scope and merging each need an explicit decision from the owner. The
protocol and the coding principles are in [process](process).

## What this repository is not

It does not build or run: the files are excerpts. It contains no client data and no credentials, and its screenshots
show fictitious people only.

## License

All rights reserved. The code and documents in this repository are shared for portfolio review only. They may not be
used, copied, modified or redistributed. See [NOTICE.md](NOTICE.md).
