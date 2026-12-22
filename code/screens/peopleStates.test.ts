import { describe, expect, it } from "vitest";
import type { WorkerSummary } from "@easy-check/shared";
import { FILTERS, FILTER_LABEL, STATE_LABEL, countsOf, matchesSearch, normalizeSearch, peopleSummary, peopleView, personState, shownLine, type PeopleRead } from "./peopleStates";

// The states of "Personal" and "Mi equipo" (SPEC §1 "The people's states in Personal and Mi equipo", issue #182): one state per person, the two parts and their counts, the search, and
// what the table says. One test per row of each decision, the `else` included.

let n = 0;
const person = (over: Partial<WorkerSummary> = {}): WorkerSummary => ({
  id: `w${++n}`,
  leaving: null,
  employeeNumber: `DEMO-${String(n).padStart(3, "0")}`,
  name: `Persona Ficticia ${n}`,
  group: "Trabajador",
  workplaceName: "Centro de trabajo Demo",
  workplaceTimezone: "America/Mexico_City",
  mechanismAccepted: true,
  ...over,
});
const pending = (over: Partial<WorkerSummary> = {}) => person({ mechanismAccepted: false, ...over });
const loaded = (people: WorkerSummary[]): PeopleRead => ({ read: "loaded", people });

describe("a person's state, in the order checked", () => {
  it("the current document not accepted → 'Acuerdo pendiente' (a person with no key yet cannot have accepted, so reads it too; the server sends no fact about keys)", () => {
    expect(personState({ mechanismAccepted: false })).toBe("pending");
  });
  it("else → 'Activo'", () => {
    expect(personState({ mechanismAccepted: true })).toBe("active");
  });
  it("says each state in words, and there is no 'Sin llave de acceso' state any more", () => {
    expect(STATE_LABEL).toEqual({ pending: "Acuerdo pendiente", active: "Activo" });
  });
});

describe("the two parts of the summary", () => {
  it("are Personas and Acuerdo pendiente, in this order", () => {
    expect(FILTERS).toEqual(["all", "pending"]);
    expect(FILTERS.map((f) => FILTER_LABEL[f])).toEqual(["Personas", "Acuerdo pendiente"]);
  });
  it("count everyone in 'Personas' and each person in one state only", () => {
    const people = [person(), person(), pending(), pending(), pending()];
    expect(countsOf(people)).toEqual({ all: 5, pending: 3 });
  });
  it("show a 0 when nobody is in the state", () => {
    expect(countsOf([person()])).toEqual({ all: 1, pending: 0 });
    expect(countsOf([])).toEqual({ all: 0, pending: 0 });
  });
});

describe("the search", () => {
  const ana = person({ name: "Ana Demo Uno", employeeNumber: "DEMO-001" });
  const munoz = person({ name: "Raúl Muñoz Pérez", employeeNumber: "DEMO-017" });
  it("an empty search matches everyone, and so does one of spaces", () => {
    expect(matchesSearch(ana, "")).toBe(true);
    expect(matchesSearch(ana, "   ")).toBe(true);
  });
  it("matches a part of the name, ignoring case", () => {
    expect(matchesSearch(ana, "demo")).toBe(true);
    expect(matchesSearch(ana, "ANA")).toBe(true);
  });
  it("matches a part of the employee number", () => {
    expect(matchesSearch(munoz, "017")).toBe(true);
    expect(matchesSearch(munoz, "demo-01")).toBe(true);
  });
  it("ignores accents on both sides", () => {
    expect(matchesSearch(munoz, "munoz")).toBe(true);
    expect(matchesSearch(munoz, "raul")).toBe(true);
    expect(matchesSearch(munoz, "Muñoz")).toBe(true);
    expect(matchesSearch(munoz, "perez")).toBe(true);
  });
  it("does not match what is in neither the name nor the number", () => {
    expect(matchesSearch(ana, "xyz")).toBe(false);
    expect(matchesSearch(ana, "Centro")).toBe(false);
  });
  it("normalizes by trimming, lowering and dropping accents", () => {
    expect(normalizeSearch("  ÁÉÍóú Ñ ")).toBe("aeiou n");
  });
});

describe("how many are shown", () => {
  it("says personas, and persona for one", () => {
    expect(shownLine(20)).toBe("20 personas");
    expect(shownLine(1)).toBe("1 persona");
    expect(shownLine(0)).toBe("0 personas");
  });
});

describe("what the table says, in the order checked", () => {
  const people = [person({ name: "Ana" }), pending({ name: "Beto" }), pending({ name: "Dora" })];

  it("the read has not arrived → Cargando, and the parts read –", () => {
    expect(peopleView({ read: { read: "loading" }, chosen: "all", search: "" })).toEqual({ counts: null, line: null, body: { kind: "loading" } });
  });
  it("the read failed → the error, and the parts read –", () => {
    expect(peopleView({ read: { read: "failed" }, chosen: "all", search: "" })).toEqual({ counts: null, line: null, body: { kind: "failed" } });
  });
  it("nobody in the chosen state → 'Nadie está en este estado.'", () => {
    const view = peopleView({ read: loaded([person(), person()]), chosen: "pending", search: "" });
    expect(view.counts).toEqual({ all: 2, pending: 0 });
    expect(view.body).toEqual({ kind: "nobodyInState" });
    expect(view.line).toBe("0 personas");
  });
  it("nobody in the chosen state wins over the search: the search has nothing to narrow", () => {
    expect(peopleView({ read: loaded([person()]), chosen: "pending", search: "zzz" }).body).toEqual({ kind: "nobodyInState" });
  });
  it("people in the state but nobody matches the search → 'Nadie coincide con la búsqueda.'", () => {
    const view = peopleView({ read: loaded(people), chosen: "all", search: "zzz" });
    expect(view.body).toEqual({ kind: "noMatch" });
    expect(view.line).toBe("0 personas");
  });
  it("else → the rows of the chosen state, each with its state, in the order they came, and how many", () => {
    const view = peopleView({ read: loaded(people), chosen: "pending", search: "" });
    expect(view.body.kind).toBe("rows");
    if (view.body.kind !== "rows") return;
    expect(view.body.rows.map((r) => [r.person.name, r.state])).toEqual([["Beto", "pending"], ["Dora", "pending"]]);
    expect(view.line).toBe("2 personas");
  });
  it("'Personas' lists everyone, each in their own state", () => {
    const view = peopleView({ read: loaded(people), chosen: "all", search: "" });
    if (view.body.kind !== "rows") throw new Error("rows expected");
    expect(view.body.rows.map((r) => r.state)).toEqual(["active", "pending", "pending"]);
    expect(view.line).toBe("3 personas");
  });
  it("the search narrows the chosen state and the line, and the counts of the parts do not follow it", () => {
    const view = peopleView({ read: loaded(people), chosen: "pending", search: "dor" });
    if (view.body.kind !== "rows") throw new Error("rows expected");
    expect(view.body.rows.map((r) => r.person.name)).toEqual(["Dora"]);
    expect(view.line).toBe("1 persona");
    expect(view.counts).toEqual({ all: 3, pending: 2 });
  });
});

describe("peopleSummary: the two parts (issue #245)", () => {
  const shape = (counts: { all: number; pending: number } | null, chosen: "all" | "pending") =>
    peopleSummary(counts, chosen).map((p) => [p.id, p.label, p.number, p.mark, p.chosen, p.numberTone, p.markTone]);
  it("are Personas (no dot) and Acuerdo pendiente (amber dot), in this order, with the counts of the whole list", () => {
    expect(shape({ all: 20, pending: 3 }, "all")).toEqual([
      ["all", "Personas", 20, null, true, "ink", null],
      ["pending", "Acuerdo pendiente", 3, "amber", false, "ink", "amber"],
    ]);
  });
  it("a 0 shows, grey, and can be chosen", () => {
    expect(shape({ all: 20, pending: 0 }, "pending")[1]).toEqual(["pending", "Acuerdo pendiente", 0, "amber", true, "grey", "grey"]);
  });
  it("read –: no numbers yet, grey, the chosen part still marked", () => {
    expect(shape(null, "pending")).toEqual([
      ["all", "Personas", null, null, false, "grey", null],
      ["pending", "Acuerdo pendiente", null, "amber", true, "grey", "grey"],
    ]);
  });
  it("the first part reads Persona for one person (a team of one) and Personas for any other number", () => {
    expect(peopleSummary({ all: 1, pending: 0 }, "all")[0]!.label).toBe("Persona");
    expect(peopleSummary({ all: 2, pending: 0 }, "all")[0]!.label).toBe("Personas");
    expect(peopleSummary({ all: 0, pending: 0 }, "all")[0]!.label).toBe("Personas");
  });
});
