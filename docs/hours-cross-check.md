# A computation with an independent cross-check

Worked time and overtime decide money and legal exposure. A unit test proves the code does what its author thought; it
does not prove the author read the rule correctly. So the figures are computed twice.

## Two implementations

- The application computes workdays and weeks in TypeScript, in pure functions that take events and return figures.
- PostgreSQL computes them again in SQL functions, written separately from the specification's text.

[workdayCrossCheck.ts](../code/hours/workdayCrossCheck.ts) runs both for the same workers and range and reports, in
words, every figure on which they differ. An empty answer means they agree. It only reads.

## The check must be able to fail

The TypeScript side is a parameter. [workday-crosscheck.test.ts](../code/hours/workday-crosscheck.test.ts) hands the
comparison a deliberately wrong computation and asserts that it is refused. The fixtures cover the cases that break
naive implementations:

- a night shift that crosses midnight;
- a workplace in a border zone on the day its clocks change;
- breaks the worker may leave for, and breaks that count as worked;
- an offline event with a declared time;
- an incomplete workday, which gets no total instead of a guessed one;
- a day whose events were corrected.

## Choices that follow from it

- Everything is computed in integer seconds from the two instants, never by subtracting wall-clock times.
- Nothing is rounded before the end of a day's sum.
- Where the law does not say which rule applies (the week in which the weekly cap changes), the figure is reported as
  pending verification instead of being computed by guess.
- The rule is a merge gate: a change to how hours are computed is not merged without the cross-check and a test that
  fails with the previous behaviour.
