# Code principles (every project)

Guides for getting a change right the first time, so nothing has to be asked for again. Apply them with judgment: they exist to make work flow, never to add ceremony or block a small change. A project's own rules can add to them.

## Control flow
1. **Exhaustive conditionals.** Every `if / else if` chain ends in an explicit `else`; every `switch` covers every case or has a `default`. No case is left undecided.
2. **Guard clauses.** Reject invalid cases first with an early `return`, then write the main path, flat, without nested `if` cascades.
3. **One decision, one place.** A business rule lives in one function. When two places decide the same thing, extract it (DRY).

## Functions and data
4. **Pure functions where possible.** Logic takes inputs and returns outputs. It does not touch the database, the network, the clock or randomness; those effects stay at the edges.
5. **Inject dependencies.** Pass the clock (`now()`), randomness and data access in as parameters instead of calling them directly, so the code can be tested.
6. **Make invalid states unrepresentable.** Types model only valid combinations (discriminated unions, enums, explicit `null`), not loose booleans that can contradict each other.
7. **Immutable by default.** Create a new value instead of mutating the existing one.
8. **No magic numbers.** Limits, durations and thresholds are named constants or configuration, never bare literals.

## System edges
9. **Validate at the boundary, trust inside.** Everything from outside (a request, a file, user input) is validated and turned into a safe type once, at the edge.
10. **Fail fast and clearly.** Detect an error as early as possible, with a message that says what failed. Never swallow an exception silently.
11. **Bounded resources.** Every query, list or loop that can grow has a limit or pagination.
12. **Authorize on the server.** The client is never the last line of defense.

## Tests
13. **Deterministic.** No dependence on the time of day, test order or randomness. Each test prepares its own data and asserts exact values.
14. **One test per branch.** Every path of a decision has its test, the `else` included.
15. **The failing test first.** Reproduce a bug with a test before fixing it.

## When changing code
16. **Fix the class of bug, not the instance.** Look for the same pattern across the codebase.
17. **Simple before clever (KISS, YAGNI).** Build what is needed now, without abstractions "just in case".
