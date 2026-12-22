# Conditional screens as one decision function

Most interface bugs in this product had the same shape: an element that shows, hides or changes its words by condition,
built one case at a time, until two cases contradicted each other.

## The rule

Any such element is specified and built as one pure function:

- **Inputs are named**, each with where it comes from. A fact that can be unknown (loading, offline, storage blocked)
  is an input too.
- **Every combination the data allows maps to exactly one output**, including the exact words and the zero, singular
  and plural cases.
- It is written `if / else if / … / else` in the order checked, with an **explicit final `else`**, "nothing" included.
- **One test per branch**, and one that fails if a branch is removed or reordered.
- A new case changes the table, never the code around it.

## An example

[peopleStates.ts](../code/screens/peopleStates.ts) decides the state shown beside each person in the list of people,
and [peopleStates.test.ts](../code/screens/peopleStates.test.ts) has its branches. Every screen that shows the state
calls this function, and the server applies the same rule to what it sends.

## Where it happens in the process

The issue carries the decision table with a drawing, and the owner approves it. The implementer checks it against the
code and names any combination it missed before building. The reviewer verifies every row on the real page, not only
the new case.
