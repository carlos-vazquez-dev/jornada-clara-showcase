# AI-assisted delivery with independent review

AI coding agents wrote most of the code in the product. I set the architecture and the hard rules, own the coding
principles the agents follow, and decided every change: nothing was started, re-scoped or merged without my explicit
approval. What makes that safe is the process around the agents, which is written down and enforced.

## Three roles

- The **executor** session implements an issue on its own branch and opens a pull request.
- The **reviewer** session verifies it and never edits the repository.
- The **owner** (me) decides. Starting work, changing scope, approving normative text and merging each need the owner's
  explicit decision, recorded as a comment that quotes their words.

The two sessions never message each other. GitHub is the only channel, so every exchange is visible and stays on
record. The full text is [session-protocol.md](../process/session-protocol.md).

## What the reviewer does

The order matters: **verify first, read the author's report after, then compare.**

1. Check out the pull request in a separate worktree and run the full suite on a fresh database.
2. Reproduce the change through the real path a user takes, in the running app.
3. For a conditional screen element, verify every row of its decision table on the real page.
4. Reintroduce the bug and confirm the new tests fail.
5. Read the diff for changes nobody asked for.
6. Only then read the report, and point out what it left out.

A verdict states the commit it refers to, what was verified independently, each finding with a reproduction, and what
was not verified.

## Guardrails that are code

- A specification the code must match, amended only by a proposal the owner approves, in its own commit.
- Hard rules that are database constraints and tests, not instructions in a prompt.
- A pre-commit credential scan, and the same scan in CI.
- A closed list of approved dependencies; anything else is asked about first.
- A list of things not to build, so an agent's initiative cannot widen the scope.
- [Coding principles](../process/principles.md) the agents follow: exhaustive conditionals, guard clauses, pure
  functions with injected effects, validation at the boundary, authorization on the server.

## What this caught

Examples from the history: an email field the database did not protect although the specification said it must; an
intermittent test failure traced to PostgreSQL's autovacuum blocking a database drop; a screen whose words promised an
action the viewer could not perform; test files of two concurrent runs overwriting each other's data.
