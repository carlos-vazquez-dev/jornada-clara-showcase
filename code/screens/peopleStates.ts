import type { WorkerSummary } from "@easy-check/shared";
import { personasLabel, shownLine, summaryParts, type SummaryPart } from "./listText";
export { shownLine };

// The states of "Personal" and "Mi equipo" (SPEC §1 "The people's states in Personal and Mi equipo", DOCS/SCREENS.md §1, issue #182). This file is the decisions: a person's state, the
// two buttons and their counts, the search, and what the table says. The screen only draws what they return; nothing here reads the clock, the network or storage.

export type PersonState = "pending" | "active";

// One fact decides it (SPEC §1, issue #229): whether the person accepted the current document. A person with no key yet has not accepted, so reads "Acuerdo pendiente"; whether they have a key is
// the Administrador's (SPEC §1 "The screen Accesos") and is not sent here.
export function personState(person: Pick<WorkerSummary, "mechanismAccepted">): PersonState {
  if (!person.mechanismAccepted) return "pending";
  else return "active";
}

export const STATE_LABEL: Record<PersonState, string> = { pending: "Acuerdo pendiente", active: "Activo" };

// The summary's parts (DOCS/SCREENS.md §1 "Lists and their filters", issue #245): "Personas", then the one state a person can need something for. "Activo" has no button of its own: it is the state of the rows that are not pending.
export type StateFilter = "all" | "pending";
export const FILTERS: readonly StateFilter[] = ["all", "pending"];
export const FILTER_LABEL: Record<StateFilter, string> = { all: "Personas", pending: "Acuerdo pendiente" };

const inFilter = (person: WorkerSummary, filter: StateFilter): boolean => filter === "all" || personState(person) === filter;

// "Personas" counts everyone; "Acuerdo pendiente" the people in that state.
export function countsOf(people: readonly WorkerSummary[]): Record<StateFilter, number> {
  return { all: people.length, pending: people.filter((p) => inFilter(p, "pending")).length };
}

// The two equal parts of the summary that filters, in this order; `counts` is null while the list is read (the parts then read "–").
export function peopleSummary(counts: Record<StateFilter, number> | null, chosen: StateFilter): SummaryPart<StateFilter>[] {
  return summaryParts<StateFilter>(
    [
      { id: "all", label: personasLabel(counts === null ? null : counts.all), number: counts === null ? null : counts.all, mark: null },
      { id: "pending", label: FILTER_LABEL.pending, number: counts === null ? null : counts.pending, mark: "amber" },
    ],
    chosen,
  );
}

// Case and accents ignored, as a person types ("munoz" finds "Muñoz").
export const normalizeSearch = (text: string): string => text.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLocaleLowerCase("es-MX").trim();

// A part of the name or of the employee number; an empty search matches everyone.
export function matchesSearch(person: Pick<WorkerSummary, "name" | "employeeNumber">, search: string): boolean {
  const wanted = normalizeSearch(search);
  if (wanted === "") return true;
  else return normalizeSearch(person.name).includes(wanted) || normalizeSearch(person.employeeNumber).includes(wanted);
}


export type PeopleRead = { read: "loading" } | { read: "failed" } | { read: "loaded"; people: WorkerSummary[] };
export type PersonRow = { person: WorkerSummary; state: PersonState };
export type PeopleBody =
  | { kind: "loading" }
  | { kind: "failed" }
  | { kind: "nobodyInState" }
  | { kind: "noMatch" }
  | { kind: "rows"; rows: PersonRow[] };

// In the order checked; the first row that holds is the answer. `counts` is null while the parts read "–" (nothing to count yet), and it never follows the search. `line` is the line "N personas" under the
// search: none while the list is loading or failed; else the people the table shows, "0 personas" included, above the empty sentence.
export function peopleView(input: { read: PeopleRead; chosen: StateFilter; search: string }): { counts: Record<StateFilter, number> | null; line: string | null; body: PeopleBody } {
  const { read, chosen, search } = input;
  if (read.read === "loading") return { counts: null, line: null, body: { kind: "loading" } };
  if (read.read === "failed") return { counts: null, line: null, body: { kind: "failed" } };
  const counts = countsOf(read.people);
  const inState = read.people.filter((p) => inFilter(p, chosen));
  if (inState.length === 0) return { counts, line: shownLine(0), body: { kind: "nobodyInState" } };
  const matching = inState.filter((p) => matchesSearch(p, search));
  if (matching.length === 0) return { counts, line: shownLine(0), body: { kind: "noMatch" } };
  else return { counts, line: shownLine(matching.length), body: { kind: "rows", rows: matching.map((person) => ({ person, state: personState(person) })) } };
}
