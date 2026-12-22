import { randomUUID } from "node:crypto";
import { DateTime } from "luxon";
import type pg from "pg";
import { beforeAll, describe, expect, it } from "vitest";
import type { Db } from "../../apps/api/src/db";
import { crossCheck, crossCheckScheduledWeeks, differences } from "../../apps/api/src/workdayCrossCheck";
import { loadWorkdays, type WorkerWorkdays } from "../../apps/api/src/workdayData";
import { insertClockEvent, migrateDatabase, refusedWith, withRollback, setRole } from "./helpers";

beforeAll(migrateDatabase);

// The hours cross-check (CLAUDE.md, definition of done item 2; SPEC §10 F2): the TypeScript computation the application
// uses and the independent SQL functions of migration 0013, on the same fixtures. The fixtures are the edge cases the
// gate names (a shift across midnight, a border time zone that changes its clocks, breaks) and the rest of the SPEC's
// rules. The agreement proves the two implementations say the same; what each says is checked against hand-worked numbers
// in apps/api/src/workday.test.ts and tests/db/workday-totals.test.ts.
//
// `npm run check:hours` runs this file alone.

const MEXICO = "America/Mexico_City";
const TIJUANA = "America/Tijuana";

type Scenario = {
  tz?: string;
  shift?: "day" | "night" | "mixed";
  weekdays?: number[];
  start?: string;
  end?: string;
  breaks?: { start: string; end: string; leave: boolean }[];
  holiday?: "workplace" | "other-workplace";
  hiredOn?: string;
};

async function person(db: pg.Client, s: Scenario = {}) {
  const wp = await db.query(`INSERT INTO workplaces (name, timezone) VALUES ($1, $2) RETURNING id`, [`WP ${randomUUID().slice(0, 6)}`, s.tz ?? MEXICO]);
  const schedule = await db.query(`INSERT INTO schedules (name) VALUES ('S') RETURNING id`);
  const version = await db.query(`INSERT INTO schedule_versions (schedule_id, effective_from) VALUES ($1, '2000-01-01') RETURNING id`, [schedule.rows[0].id]);
  for (const weekday of s.weekdays ?? [1, 2, 3, 4, 5, 6, 7]) {
    await db.query(`INSERT INTO schedule_days (schedule_version_id, weekday, start_time, end_time) VALUES ($1, $2, $3, $4)`, [
      version.rows[0].id,
      weekday,
      s.start ?? "08:00",
      s.end ?? "16:00",
    ]);
    for (const b of s.breaks ?? []) {
      await db.query(`INSERT INTO schedule_breaks (schedule_version_id, weekday, start_time, end_time, worker_can_leave) VALUES ($1, $2, $3, $4, $5)`, [
        version.rows[0].id,
        weekday,
        b.start,
        b.end,
        b.leave,
      ]);
    }
  }
  const { rows } = await db.query(
    `INSERT INTO workers (employee_number, name, workplace_id, shift_type, schedule_id, hired_on)
     VALUES ($1, 'Test person', $2, $3, $4, $5) RETURNING id`,
    [`T-${randomUUID().slice(0, 8)}`, wp.rows[0].id, s.shift ?? "day", schedule.rows[0].id, s.hiredOn ?? "2020-01-01"],
  );
  return { id: rows[0].id as string, workplaceId: wp.rows[0].id as string, tz: s.tz ?? MEXICO };
}

// A local time in the person's zone as the UTC instant the server stores.
const local = (tz: string, wall: string): string => DateTime.fromISO(wall, { zone: tz }).toUTC().toISO()!;

type E = [type: string, wall: string, extra?: { declared?: boolean; rejected?: boolean }];

async function events(db: pg.Client, p: { id: string; tz: string }, list: E[]) {
  for (const [type, wall, extra] of list) {
    const at = local(p.tz, wall);
    await insertClockEvent(db, p.id, {
      type,
      ...(extra?.declared
        ? { origin: "offline", device_ts_utc: at, server_ts_utc: DateTime.fromISO(at).plus({ hours: 5 }).toISO() }
        : { server_ts_utc: at }),
      ...(extra?.rejected ? { verification: "rejected" } : {}),
    });
  }
}


// `days` consecutive days from `first`, each from 08:00 for `hours` hours.
const week = async (db: pg.Client, p: { id: string; tz: string }, first: string, days: number, hours = 8) => {
  const list: E[] = [];
  for (let n = 0; n < days; n++) {
    const d = DateTime.fromISO(first).plus({ days: n }).toISODate()!;
    list.push(["clock_in", `${d}T08:00:00`], ["clock_out", `${d}T${String(8 + hours).padStart(2, "0")}:00:00`]);
  }
  await events(db, p, list);
};

// The company's overtime limit (SPEC §4.13): set by an HR person, as the standard model has it, from the week of `at`.
async function hrPerson(db: pg.Client) {
  const hr = await person(db);
  await setRole(db, hr.id, 'hr');
  return hr.id;
}
async function firstLimit(db: pg.Client, p: { id: string }, minutes: number, at: string) {
  const hr = await hrPerson(db);
  await db.query(
    `INSERT INTO overtime_limits (worker_id, weekly_limit_minutes, effective_from, origin, set_by, set_at)
     VALUES ($1, $2, week_start_of(worker_local_date($1, $3::timestamptz)), 'first', $4, $3::timestamptz)`,
    [p.id, minutes, at, hr],
  );
  return hr;
}
// A change: proposed on `proposedAt`, approved on `decidedAt` by another HR person; it counts from the week after.
async function changedLimit(db: pg.Client, p: { id: string }, minutes: number, proposedAt: string, decidedAt: string) {
  const [proposer, decider] = [await hrPerson(db), await hrPerson(db)];
  const { rows } = await db.query(
    `INSERT INTO overtime_limit_proposals (worker_id, status, weekly_limit_minutes, created_by, created_at) VALUES ($1, 'pending', $2, $3, $4::timestamptz) RETURNING proposal_id`,
    [p.id, minutes, proposer, proposedAt],
  );
  await db.query(
    `INSERT INTO overtime_limit_proposals (proposal_id, worker_id, status, weekly_limit_minutes, comment, created_by, created_at) VALUES ($1, $2, 'approved', $3, 'De acuerdo', $4, $5::timestamptz)`,
    [rows[0].proposal_id, p.id, minutes, decider, decidedAt],
  );
}

async function agree(db: pg.Client, ids: string[], from: string, to: string) {
  const computed = await loadWorkdays(db, ids, from, to);
  // Both sides must have something to say, or "agreeing" would prove nothing.
  expect(computed.flatMap((c) => c.workdays.filter((d) => d.day >= from && d.day <= to)).length).toBeGreaterThan(0);
  expect(await crossCheck(db, ids, from, to)).toEqual([]);
}

describe("the TypeScript computation and the SQL one agree (SPEC §5.2, §5.3)", () => {
  it("a plain day, a day over the cap, a split day, and work on a rest day", () =>
    withRollback(async (db) => {
      const p = await person(db, { weekdays: [1, 2, 3, 4, 5], breaks: [{ start: "12:00", end: "13:00", leave: true }] });
      await events(db, p, [
        ["clock_in", "2026-10-12T08:00:00"], ["break_start", "2026-10-12T12:00:00"], ["break_end", "2026-10-12T13:00:00"], ["clock_out", "2026-10-12T16:00:00"],
        ["clock_in", "2026-10-13T08:00:00"], ["clock_out", "2026-10-13T19:30:00"],
        ["clock_in", "2026-10-14T08:00:00"], ["clock_out", "2026-10-14T12:00:00"], ["clock_in", "2026-10-14T14:00:00"], ["clock_out", "2026-10-14T18:00:00"],
        ["clock_in", "2026-10-17T09:00:00"], ["clock_out", "2026-10-17T13:00:00"],
      ]);
      await agree(db, [p.id], "2026-10-12", "2026-10-18");
    }));

  it("art. 64: a break inside a scheduled break the worker cannot leave counts as worked, partly and wholly", () =>
    withRollback(async (db) => {
      const p = await person(db, { breaks: [{ start: "12:00", end: "13:00", leave: false }, { start: "15:00", end: "15:15", leave: true }] });
      await events(db, p, [
        ["clock_in", "2026-10-12T08:00:00"], ["break_start", "2026-10-12T11:45:00"], ["break_end", "2026-10-12T13:15:00"], ["clock_out", "2026-10-12T16:00:00"],
        ["clock_in", "2026-10-13T08:00:00"], ["break_start", "2026-10-13T12:10:00"], ["break_end", "2026-10-13T12:40:00"], ["clock_out", "2026-10-13T16:00:00"],
        ["clock_in", "2026-10-14T08:00:00"], ["break_start", "2026-10-14T15:00:00"], ["break_end", "2026-10-14T15:20:00"], ["clock_out", "2026-10-14T16:00:00"],
      ]);
      await agree(db, [p.id], "2026-10-12", "2026-10-14");
    }));

  it("a shift across midnight, with a scheduled break after midnight", () =>
    withRollback(async (db) => {
      const p = await person(db, { shift: "night", start: "22:00", end: "06:00", breaks: [{ start: "02:00", end: "03:00", leave: true }] });
      await events(db, p, [
        ["clock_in", "2026-10-12T22:00:00"], ["break_start", "2026-10-13T02:00:00"], ["break_end", "2026-10-13T03:00:00"], ["clock_out", "2026-10-13T06:00:00"],
        ["clock_in", "2026-10-13T22:00:00"], ["clock_out", "2026-10-14T07:30:00"],
      ]);
      await agree(db, [p.id], "2026-10-12", "2026-10-14");
    }));

  it("a border workplace that changes its clocks: the night of 2026-11-01 (9 real hours) and of 2027-03-14 (7)", () =>
    withRollback(async (db) => {
      const p = await person(db, { tz: TIJUANA, shift: "night", start: "22:00", end: "06:00" });
      await events(db, p, [
        ["clock_in", "2026-10-31T22:00:00"], ["clock_out", "2026-11-01T06:00:00"],
        ["clock_in", "2027-03-13T22:00:00"], ["clock_out", "2027-03-14T06:00:00"],
      ]);
      await agree(db, [p.id], "2026-10-31", "2026-11-01");
      await agree(db, [p.id], "2027-03-13", "2027-03-14");
    }));

  it("incomplete days: no exit, no entry, a break never ended, a clock-in followed by a clock-in", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await events(db, p, [
        ["clock_in", "2026-10-12T08:00:00"],
        ["clock_out", "2026-10-13T16:00:00"],
        ["clock_in", "2026-10-14T08:00:00"], ["break_start", "2026-10-14T12:00:00"], ["clock_out", "2026-10-14T16:00:00"],
        ["clock_in", "2026-10-15T08:00:00"], ["clock_in", "2026-10-15T09:00:00"], ["clock_out", "2026-10-15T16:00:00"],
        ["break_start", "2026-10-16T07:00:00"], ["break_end", "2026-10-16T07:30:00"], ["clock_in", "2026-10-16T08:00:00"], ["break_end", "2026-10-16T09:00:00"], ["clock_out", "2026-10-16T16:00:00"],
      ]);
      await agree(db, [p.id], "2026-10-12", "2026-10-16");
    }));

  it("an offline event is read at its declared time and flagged, a rejected event counts for nothing", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await events(db, p, [
        ["clock_in", "2026-10-12T08:00:00", { declared: true }], ["clock_out", "2026-10-12T16:00:00"],
        ["clock_in", "2026-10-13T08:00:00"], ["clock_out", "2026-10-13T16:00:00"], ["clock_in", "2026-10-13T17:00:00", { rejected: true }],
      ]);
      await agree(db, [p.id], "2026-10-12", "2026-10-13");
    }));

  it("overtime against the cap of each shift type, and a holiday", () =>
    withRollback(async (db) => {
      const day = await person(db);
      const night = await person(db, { shift: "night" });
      const mixed = await person(db, { shift: "mixed" });
      const holiday = await person(db);
      await db.query(`INSERT INTO holidays (date, name, source, workplace_id) VALUES ('2026-10-13', 'Fiesta de prueba', 'company', $1)`, [holiday.workplaceId]);
      await db.query(`INSERT INTO holidays (date, name, source, workplace_id) VALUES ('2026-10-14', 'Fiesta de otro centro', 'company', $1)`, [
        (await person(db)).workplaceId,
      ]);
      for (const p of [day, night, mixed, holiday]) {
        await events(db, p, [
          ["clock_in", "2026-10-12T08:00:00"], ["clock_out", "2026-10-12T18:00:00"],
          ["clock_in", "2026-10-13T08:00:00"], ["clock_out", "2026-10-13T16:00:00"],
          ["clock_in", "2026-10-14T08:00:00"], ["clock_out", "2026-10-14T15:30:00"],
        ]);
      }
      await agree(db, [day.id, night.id, mixed.id, holiday.id], "2026-10-12", "2026-10-14");
    }));

  it("sub-second fractions are cut before any subtraction", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await insertClockEvent(db, p.id, { type: "clock_in", server_ts_utc: `${local(MEXICO, "2026-10-12T08:00:00").replace(".000Z", "")}.900Z` });
      await insertClockEvent(db, p.id, { type: "clock_out", server_ts_utc: `${local(MEXICO, "2026-10-12T16:00:00").replace(".000Z", "")}.100Z` });
      await agree(db, [p.id], "2026-10-12", "2026-10-12");
    }));
});

describe("the weeks agree (SPEC §5.3)", () => {
  it("an excess over the cap in force, and none under the earlier 48 h cap", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await week(db, p, "2026-11-02", 6);
      await week(db, p, "2027-01-04", 6);
      await agree(db, [p.id], "2026-11-02", "2027-01-10");
    }));

  it("the week in which the cap changes is 'verify' in both", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await week(db, p, "2026-12-28", 6);
      await agree(db, [p.id], "2026-12-28", "2027-01-03");
      const [w] = (await loadWorkdays(db, [p.id], "2026-12-28", "2027-01-03"))[0]!.weeks;
      expect(w).toMatchObject({ status: "verify", excessSeconds: null });
    }));

  it("a week with an incomplete day, a week at the edge of the range, and a week that starts on another weekday", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await week(db, p, "2027-01-04", 5);
      await events(db, p, [["clock_in", "2027-01-09T08:00:00"]]);
      await agree(db, [p.id], "2027-01-08", "2027-01-08");
      await agree(db, [p.id], "2027-01-04", "2027-01-10");
      await db.query(`UPDATE company_settings SET value = 3 WHERE key = 'week_starts_on'`);
      await agree(db, [p.id], "2027-01-04", "2027-01-10");
    }));
});


describe("the week's overtime and the company's limit agree in both (SPEC §4.13, §5.3)", () => {
  it("a week above the limit, a week below it, a week with no limit yet, and a limit that changes from a later week", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await week(db, p, "2027-02-01", 6, 10); // 6 x 10 h: 12 h daily overtime, 48 h regular (2 h over the 46 h cap)
      await week(db, p, "2027-02-08", 4, 10);
      await week(db, p, "2027-02-15", 4, 10);
      await week(db, p, "2027-02-22", 2, 10);
      await firstLimit(db, p, 8 * 60, "2027-02-10T18:00:00Z"); // from Monday 2027-02-08: the week of 02-01 has no limit
      await changedLimit(db, p, 5 * 60, "2027-02-16T15:00:00Z", "2027-02-17T15:00:00Z"); // from Monday 2027-02-22

      await agree(db, [p.id], "2027-02-01", "2027-02-28");
      const weeks = (await loadWorkdays(db, [p.id], "2027-02-01", "2027-02-28"))[0]!.weeks;
      expect(weeks.map((w) => [w.weekStart, w.overtimeSeconds, w.limitSeconds, w.beyondLimitSeconds])).toEqual([
        ["2027-02-01", 14 * 3600, null, null],
        ["2027-02-08", 8 * 3600, 8 * 3600, 0],
        ["2027-02-15", 8 * 3600, 8 * 3600, 0],
        ["2027-02-22", 4 * 3600, 5 * 3600, 0],
      ]);
    }));

  it("the week in which the legal cap changes and a week with an incomplete day, each with a limit", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await week(db, p, "2026-12-28", 6, 10);
      await week(db, p, "2027-01-04", 3, 10);
      await events(db, p, [["clock_in", "2027-01-08T08:00:00"]]);
      await firstLimit(db, p, 3 * 60, "2026-12-30T18:00:00Z");

      await agree(db, [p.id], "2026-12-28", "2027-01-10");
      const [verify, incomplete] = (await loadWorkdays(db, [p.id], "2026-12-28", "2027-01-10"))[0]!.weeks;
      expect(verify).toMatchObject({ status: "verify", overtimeSeconds: null, beyondLimitSeconds: null, limitSeconds: 3 * 3600 });
      expect(incomplete).toMatchObject({ status: "incomplete", overtimeSeconds: 6 * 3600, beyondLimitSeconds: 3 * 3600 });
    }));
});

describe("the week's worked time agrees in both (SPEC §5.3)", () => {
  it("a week with daily overtime, the week in which the cap changes, an incomplete week and a rest day worked", () =>
    withRollback(async (db) => {
      const p = await person(db, { weekdays: [1, 2, 3, 4, 5] });
      await week(db, p, "2026-12-28", 5, 10); // the cap changes in this week: 'verify', 50 h worked
      await week(db, p, "2027-01-04", 3, 10);
      await events(db, p, [["clock_in", "2027-01-07T08:00:00"], ["clock_in", "2027-01-09T08:00:00"], ["clock_out", "2027-01-09T12:00:00"]]); // incomplete; a Saturday
      await agree(db, [p.id], "2026-12-28", "2027-01-10");
      const weeks = (await loadWorkdays(db, [p.id], "2026-12-28", "2027-01-10"))[0]!.weeks;
      expect(weeks.map((w) => [w.weekStart, w.status, w.workedSeconds])).toEqual([
        ["2026-12-28", "verify", 50 * 3600],
        ["2027-01-04", "incomplete", 34 * 3600],
      ]);
    }));
});

// Corrections (SPEC §4.5, §5.2): the two computations read the same effective events (the clock events, less those an approved correction voids, plus
// those it adds). Each case is written through the real rows of `corrections`, so the database's own guard decides who may and in what order.
describe("corrected days: both computations read the effective events (SPEC §4.5, §5.2)", () => {
  // The window of the guard counts from today; these fixtures are in the past, so it is widened for the rolled-back transaction only.
  async function asked(db: pg.Client, p: { id: string; tz: string }, day: string, changes: unknown[], then: "approved" | "rejected" | "cancelled" | null) {
    await db.query(`UPDATE company_settings SET value = 36500 WHERE key = 'correction_window_days'`);
    const decider = await hrPerson(db);
    const id = randomUUID();
    await db.query(
      `INSERT INTO corrections (correction_id, worker_id, day, changes, reason, status, requested_by) VALUES ($1, $2, $3, $4::jsonb, 'Olvidé registrar', 'requested', $2)`,
      [id, p.id, day, JSON.stringify(changes)],
    );
    if (then === null) return id;
    await db.query(
      `INSERT INTO corrections (correction_id, worker_id, day, changes, reason, status, requested_by, resolved_by) VALUES ($1, $2, $3, $4::jsonb, $5, $6, $2, $7)`,
      [id, p.id, day, JSON.stringify(changes), then === "approved" ? "Se comprobó" : then === "rejected" ? "No se pudo comprobar" : "Cancelada", then, then === "cancelled" ? p.id : decider],
    );
    return id;
  }
  const add = (tz: string, type: string, wall: string) => ({ add: { type, at: DateTime.fromISO(wall, { zone: tz }).toUTC().toFormat("yyyy-MM-dd'T'HH:mm:ss'Z'") } });
  const idOf = async (db: pg.Client, p: { id: string }, type: string) => (await db.query(`SELECT id FROM clock_events WHERE worker_id = $1 AND type = $2`, [p.id, type])).rows[0].id as string;
  const workedTs = async (db: pg.Client, p: { id: string }, day: string) => (await loadWorkdays(db, [p.id], day, day))[0]!.workdays.find((d) => d.day === day)!;
  const workedSql = async (db: pg.Client, p: { id: string }, day: string) =>
    (await db.query(`SELECT worked_seconds, incomplete FROM workday_totals($1, $2::date, $2::date)`, [p.id, day])).rows[0] as { worked_seconds: number | null; incomplete: string | null };

  it("a day completed by an approved add: the exit that was never recorded gives the day its total, in both", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await events(db, p, [["clock_in", "2026-10-12T08:00:00"]]);
      expect((await workedTs(db, p, "2026-10-12")).incomplete).toBe("no_exit");
      await asked(db, p, "2026-10-12", [add(p.tz, "clock_out", "2026-10-12T16:00:00")], "approved");

      await agree(db, [p.id], "2026-10-12", "2026-10-12");
      expect(await workedTs(db, p, "2026-10-12")).toMatchObject({ incomplete: null, workedSeconds: 8 * 3600, usedCorrected: true });
      expect(await workedSql(db, p, "2026-10-12")).toEqual({ worked_seconds: 8 * 3600, incomplete: null });
    }));

  it("a late exit voided and replaced: the day is 8 hours and not 12, in both, and the voided clock event is still there (fails with the previous behavior)", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await events(db, p, [["clock_in", "2026-10-13T08:00:00"], ["clock_out", "2026-10-13T20:00:00"]]);
      expect((await workedTs(db, p, "2026-10-13")).workedSeconds).toBe(12 * 3600);
      const late = await idOf(db, p, "clock_out");
      await asked(db, p, "2026-10-13", [{ void: late, ...add(p.tz, "clock_out", "2026-10-13T16:00:00") }], "approved");

      await agree(db, [p.id], "2026-10-13", "2026-10-13");
      // The previous behavior read the clock events as they were: 12 h in the TypeScript and in the SQL computation.
      expect((await workedTs(db, p, "2026-10-13")).workedSeconds).toBe(8 * 3600);
      expect((await workedSql(db, p, "2026-10-13")).worked_seconds).toBe(8 * 3600);
      expect((await db.query(`SELECT count(*)::int AS n FROM clock_events WHERE id = $1`, [late])).rows[0].n).toBe(1);
    }));

  it("a request, a rejection and a cancellation count for nothing, in both (BLOCKS)", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await events(db, p, [["clock_in", "2026-10-12T08:00:00"], ["clock_in", "2026-10-13T08:00:00"], ["clock_in", "2026-10-14T08:00:00"], ["clock_in", "2026-10-15T08:00:00"]]);
      await asked(db, p, "2026-10-12", [add(p.tz, "clock_out", "2026-10-12T16:00:00")], null);
      await asked(db, p, "2026-10-13", [add(p.tz, "clock_out", "2026-10-13T16:00:00")], "rejected");
      await asked(db, p, "2026-10-14", [add(p.tz, "clock_out", "2026-10-14T16:00:00")], "cancelled");

      await agree(db, [p.id], "2026-10-12", "2026-10-15");
      for (const day of ["2026-10-12", "2026-10-13", "2026-10-14", "2026-10-15"]) {
        expect(await workedTs(db, p, day)).toMatchObject({ incomplete: "no_exit", workedSeconds: null, usedCorrected: false });
        expect((await workedSql(db, p, day)).incomplete).toBe("no_exit");
      }
    }));

  it("an added break inside a day, and a whole day added in one request with an entry and an exit (two changes), in both", () =>
    withRollback(async (db) => {
      const p = await person(db, { breaks: [{ start: "12:00", end: "13:00", leave: true }] });
      await events(db, p, [["clock_in", "2026-10-12T08:00:00"], ["clock_out", "2026-10-12T16:00:00"]]);
      await asked(db, p, "2026-10-12", [add(p.tz, "break_start", "2026-10-12T12:00:00"), add(p.tz, "break_end", "2026-10-12T13:00:00")], "approved");
      await asked(db, p, "2026-10-13", [add(p.tz, "clock_in", "2026-10-13T08:00:00"), add(p.tz, "clock_out", "2026-10-13T16:30:00")], "approved");

      await agree(db, [p.id], "2026-10-12", "2026-10-13");
      expect(await workedSql(db, p, "2026-10-12")).toEqual({ worked_seconds: 7 * 3600, incomplete: null });
      expect((await workedTs(db, p, "2026-10-12")).workedSeconds).toBe(7 * 3600);
      expect(await workedSql(db, p, "2026-10-13")).toEqual({ worked_seconds: 8 * 3600 + 1800, incomplete: null });
      expect((await workedTs(db, p, "2026-10-13")).workedSeconds).toBe(8 * 3600 + 1800);
    }));

  it("the cross-check refuses a computation that counts a correction nobody approved, or that ignores an approved void (BLOCKS)", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await events(db, p, [["clock_in", "2026-10-12T08:00:00"], ["clock_in", "2026-10-13T08:00:00"], ["clock_out", "2026-10-13T20:00:00"]]);
      await asked(db, p, "2026-10-12", [add(p.tz, "clock_out", "2026-10-12T16:00:00")], "rejected");
      await asked(db, p, "2026-10-13", [{ void: await idOf(db, p, "clock_out"), ...add(p.tz, "clock_out", "2026-10-13T16:00:00") }], "approved");
      expect(await crossCheck(db, [p.id], "2026-10-12", "2026-10-13")).toEqual([]);

      // The computation as a bug would make it: the rejected exit counted, and the voided late exit still read.
      const wrong = (tamper: (days: Record<string, { incomplete: string | null; workedSeconds: number | null }>) => void) => async (d: Db, ids: string[], from: string, to: string) => {
        const computed = await loadWorkdays(d, ids, from, to);
        for (const w of computed) tamper(Object.fromEntries(w.workdays.map((x) => [x.day, x])));
        return computed;
      };
      const counted = await crossCheck(db, [p.id], "2026-10-12", "2026-10-13", wrong((days) => { days["2026-10-12"]!.incomplete = null; days["2026-10-12"]!.workedSeconds = 8 * 3600; }));
      expect(counted.some((line) => line.includes("2026-10-12"))).toBe(true);
      const ignored = await crossCheck(db, [p.id], "2026-10-12", "2026-10-13", wrong((days) => { days["2026-10-13"]!.workedSeconds = 12 * 3600; }));
      expect(ignored.some((line) => line.includes("2026-10-13"))).toBe(true);
    }));

  it("a correction the day cannot take is refused by the database, at the request and at the approval, and the computation never sees it (BLOCKS)", () =>
    withRollback(async (db) => {
      const p = await person(db);
      await events(db, p, [["clock_in", "2026-10-12T08:00:00"]]);
      // An exit before the entry, and a second entry in a row: the guard refuses both before they can be read.
      await db.query(`UPDATE company_settings SET value = 36500 WHERE key = 'correction_window_days'`);
      for (const change of [add(p.tz, "clock_out", "2026-10-12T07:00:00"), add(p.tz, "clock_in", "2026-10-12T09:00:00")]) {
        const refusal = await refusedWith(
          db,
          `INSERT INTO corrections (correction_id, worker_id, day, changes, reason, status, requested_by) VALUES (gen_random_uuid(), $1, '2026-10-12', $2::jsonb, 'x', 'requested', $1)`,
          [p.id, JSON.stringify([change])],
        );
        expect(refusal.code).toBe("23000");
        expect(refusal.message).toContain("out of order");
      }
      expect((await workedTs(db, p, "2026-10-12")).incomplete).toBe("no_exit");
    }));
});

describe("the cross-check blocks a computation that is wrong (a guard tested only on valid input is untested)", () => {
  // A plain day plus a week with overtime, so every figure the comparison looks at has a value.
  async function fixture(db: pg.Client) {
    const p = await person(db, { breaks: [{ start: "12:00", end: "13:00", leave: true }] });
    await events(db, p, [
      ["clock_in", "2027-01-04T08:00:00"], ["break_start", "2027-01-04T12:00:00"], ["break_end", "2027-01-04T13:00:00"], ["clock_out", "2027-01-04T19:00:00"],
      ["clock_in", "2027-01-05T08:00:00"], ["clock_out", "2027-01-05T16:00:00"],
      ["clock_in", "2027-01-06T08:00:00"], ["clock_out", "2027-01-06T16:00:00"],
      ["clock_in", "2027-01-07T08:00:00"], ["clock_out", "2027-01-07T16:00:00"],
      ["clock_in", "2027-01-08T08:00:00"], ["clock_out", "2027-01-08T16:00:00"],
      ["clock_in", "2027-01-09T08:00:00"], ["clock_out", "2027-01-09T16:00:00"],
    ]);
    return p;
  }

  // The real computation, changed by `tamper` the way a bug would change it.
  const wrong =
    (tamper: (w: WorkerWorkdays) => void) =>
    async (db: Db, ids: string[], from: string, to: string) => {
      const computed = await loadWorkdays(db, ids, from, to);
      computed.forEach(tamper);
      return computed;
    };

  it("the untouched computation agrees (so the cases below fail because of the change, not of the fixture)", () =>
    withRollback(async (db) => {
      const p = await fixture(db);
      expect(await crossCheck(db, [p.id], "2027-01-04", "2027-01-10")).toEqual([]);
    }));

  it("refuses worked time that is one second off", () =>
    withRollback(async (db) => {
      const p = await fixture(db);
      const found = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.workdays[0]!.workedSeconds! += 1)));
      expect(found).toEqual([expect.stringMatching(/2027-01-04: worked time is 36001 in TypeScript and 36000 in SQL/)]);
    }));

  it("refuses a break that was not subtracted, a missed overtime, and a wrong weekly excess", () =>
    withRollback(async (db) => {
      const p = await fixture(db);
      const noBreak = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.workdays[0]!.workedSeconds! += 3600)));
      expect(noBreak.length).toBeGreaterThan(0);
      const noOvertime = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.workdays[0]!.dailyOvertimeSeconds = 0)));
      expect(noOvertime).toEqual([expect.stringMatching(/daily overtime is 0 in TypeScript and 7200 in SQL/)]);
      const weekly = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.excessSeconds = 0)));
      expect(weekly.some((line) => line.includes("weekly excess"))).toBe(true);
    }));

  it("refuses a week's overtime that leaves out the weekly excess, a wrong limit, and a figure beyond the limit that is off", () =>
    withRollback(async (db) => {
      const p = await fixture(db);
      await firstLimit(db, p, 3 * 60, "2027-01-05T18:00:00Z"); // from Monday 2027-01-04; the week's overtime is 4 h
      expect(await crossCheck(db, [p.id], "2027-01-04", "2027-01-10")).toEqual([]);

      const dailyOnly = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.overtimeSeconds = 2 * 3600)));
      expect(dailyOnly).toEqual([expect.stringMatching(/week's overtime is 7200 in TypeScript and 14400 in SQL/)]);
      const limit = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.limitSeconds = 4 * 3600)));
      expect(limit.some((line) => line.includes("company limit is 14400 in TypeScript and 10800 in SQL"))).toBe(true);
      const beyond = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.beyondLimitSeconds = 0)));
      expect(beyond).toEqual([expect.stringMatching(/hours beyond the company limit is 0 in TypeScript and 3600 in SQL/)]);
      const noLimit = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.limitSeconds = null, w.weeks[0]!.beyondLimitSeconds = null)));
      expect(noLimit.length).toBeGreaterThan(0);
    }));

  it("refuses a week's worked time that is the regular time, one that leaves out a day, and one that is one second off", () =>
    withRollback(async (db) => {
      const p = await fixture(db); // Monday has 10 h worked (2 h of daily overtime), and the week is 50 h in all
      expect(await crossCheck(db, [p.id], "2027-01-04", "2027-01-10")).toEqual([]);
      const regular = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.workedSeconds = w.weeks[0]!.regularSeconds)));
      expect(regular).toEqual([expect.stringMatching(/week's worked time is 172800 in TypeScript and 180000 in SQL/)]);
      const missing = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.workedSeconds -= 8 * 3600)));
      expect(missing.some((line) => line.includes("week's worked time"))).toBe(true);
      const second = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.workedSeconds += 1)));
      expect(second).toEqual([expect.stringMatching(/week's worked time is 180001 in TypeScript and 180000 in SQL/)]);
    }));

  it("refuses a workday that is missing, one that is extra, and a week marked as settled that is not", () =>
    withRollback(async (db) => {
      const p = await fixture(db);
      const missing = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => w.workdays.shift()));
      expect(missing).toEqual([expect.stringMatching(/2027-01-04: the workday is in SQL only/)]);
      const extra = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => w.workdays.push({ ...w.workdays[0]!, day: "2027-01-10" })));
      expect(extra).toEqual([expect.stringMatching(/2027-01-10: the workday is in TypeScript only/)]);
      const status = await crossCheck(db, [p.id], "2027-01-04", "2027-01-10", wrong((w) => (w.weeks[0]!.status = "verify")));
      expect(status.some((line) => line.includes("status"))).toBe(true);
    }));

  it("says nothing when both have nothing, and names a worker the TypeScript side lost entirely", () => {
    expect(differences("w", undefined, [], [], "2027-01-04", "2027-01-10")).toEqual([]);
    const sql = [{ day: "2027-01-04", entry: null, exit: null, span: null, worked: null, incomplete: "no_exit", declared: false, scheduled: null, overtime: null, beyond: null, kind: "working" }];
    expect(differences("w", undefined, sql, [], "2027-01-04", "2027-01-10")).toEqual(["w 2027-01-04: the workday is in SQL only"]);
  });
});

// The scheduled time of a week (SPEC §5.2, issue #135): `scheduledWeek` and `normalWeek` in TypeScript against the SQL function `week_scheduled`
// (migration 0034). The numbers in `toEqual` are worked by hand, so an agreement on a wrong figure would still fail.
describe("the scheduled time of a week agrees in both (SPEC §5.2, issue #135)", () => {
  const WEEK = "2026-10-12"; // a Monday
  const hours = (n: number) => n * 3600;
  const read = async (db: pg.Client, p: { id: string }, start: string, today = start) => {
    const { rows } = await db.query(`SELECT scheduled_seconds, normal_seconds, working_days, holiday_days FROM week_scheduled($1, $2::date, $3::date)`, [p.id, start, today]);
    return rows[0] as { scheduled_seconds: number; normal_seconds: number; working_days: number; holiday_days: number };
  };

  it("a plain week: breaks the worker may leave are subtracted, breaks the worker cannot leave are not", () =>
    withRollback(async (db) => {
      const leave = await person(db, { weekdays: [1, 2, 3, 4, 5], breaks: [{ start: "12:00", end: "13:00", leave: true }] });
      const tied = await person(db, { weekdays: [1, 2, 3, 4, 5], breaks: [{ start: "12:00", end: "13:00", leave: false }] });
      for (const p of [leave, tied]) expect(await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK)).toEqual([]);
      expect(await read(db, leave, WEEK)).toEqual({ scheduled_seconds: hours(35), normal_seconds: hours(35), working_days: 5, holiday_days: 0 });
      expect(await read(db, tied, WEEK)).toEqual({ scheduled_seconds: hours(40), normal_seconds: hours(40), working_days: 5, holiday_days: 0 });
    }));

  it("a holiday of the person's workplace has no scheduled time and is counted, one of another workplace and one on a rest day change nothing", () =>
    withRollback(async (db) => {
      const p = await person(db, { weekdays: [1, 2, 3, 4, 5] });
      await db.query(`INSERT INTO holidays (date, name, source, workplace_id) VALUES ('2026-10-13', 'Fiesta de prueba', 'company', $1)`, [p.workplaceId]);
      await db.query(`INSERT INTO holidays (date, name, source, workplace_id) VALUES ('2026-10-14', 'Fiesta de otro centro', 'company', $1)`, [(await person(db)).workplaceId]);
      await db.query(`INSERT INTO holidays (date, name, source, workplace_id) VALUES ('2026-10-17', 'Fiesta en sábado', 'company', NULL)`);
      expect(await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK)).toEqual([]);
      // Monday, Wednesday, Thursday and Friday: 4 x 8 h. The normal week ignores the holiday: 5 x 8 h.
      expect(await read(db, p, WEEK)).toEqual({ scheduled_seconds: hours(32), normal_seconds: hours(40), working_days: 4, holiday_days: 1 });
      const ts = (await loadWorkdays(db, [p.id], WEEK, WEEK))[0]!;
      expect(ts.scheduledWeek(WEEK)).toMatchObject({ scheduledSeconds: hours(32), holidayDays: ["2026-10-13"] });
    }));

  it("a person hired in the middle of the week is scheduled from their hire date on, a holiday before it is not counted, the normal week ignores it (BLOCKS)", () =>
    withRollback(async (db) => {
      const p = await person(db, { weekdays: [1, 2, 3, 4, 5], hiredOn: "2026-10-14" }); // hired on Wednesday
      await db.query(`INSERT INTO holidays (date, name, source, workplace_id) VALUES ('2026-10-13', 'Fiesta antes del alta', 'company', $1)`, [p.workplaceId]);
      await db.query(`INSERT INTO holidays (date, name, source, workplace_id) VALUES ('2026-10-16', 'Fiesta después del alta', 'company', $1)`, [p.workplaceId]);
      expect(await crossCheckScheduledWeeks(db, p.id, [WEEK, "2026-10-05"], WEEK)).toEqual([]);
      // Wednesday and Thursday: 2 x 8 h; Friday is a holiday; Monday and Tuesday come before the hire date. The normal week stays 40 h.
      expect(await read(db, p, WEEK)).toEqual({ scheduled_seconds: hours(16), normal_seconds: hours(40), working_days: 2, holiday_days: 1 });
      // A week wholly before the hire date has none.
      expect(await read(db, p, "2026-10-05")).toEqual({ scheduled_seconds: 0, normal_seconds: hours(40), working_days: 0, holiday_days: 0 });
      const ts = (await loadWorkdays(db, [p.id], WEEK, WEEK))[0]!;
      expect(ts.scheduledWeek(WEEK)).toMatchObject({ scheduledSeconds: hours(16), holidayDays: ["2026-10-16"], workingDays: ["2026-10-14", "2026-10-15"] });
      // The cross-check refuses a computation that ignores the hire date.
      const ignores = await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK, async (d, ids, from, to) => {
        const computed = await loadWorkdays(d, ids, from, to);
        computed.forEach((w) => {
          const real = w.scheduledWeek;
          w.scheduledWeek = (start) => ({ ...real(start), scheduledSeconds: hours(24) }); // what a week that ignored the hire date would give: Monday, Wednesday and Thursday
        });
        return computed;
      });
      expect(ignores).toEqual([expect.stringMatching(/scheduled time of the week is 86400 in TypeScript and 57600 in SQL/)]);
    }));

  it("a shift across midnight, a rest-day-only schedule and a person with no scheduled day", () =>
    withRollback(async (db) => {
      const night = await person(db, { weekdays: [1, 2, 3, 4, 5], start: "22:00", end: "06:00" });
      const weekend = await person(db, { weekdays: [6, 7] });
      const none = await person(db, { weekdays: [] });
      for (const p of [night, weekend, none]) expect(await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK)).toEqual([]);
      expect(await read(db, night, WEEK)).toMatchObject({ scheduled_seconds: hours(40) });
      expect(await read(db, weekend, WEEK)).toMatchObject({ scheduled_seconds: hours(16), working_days: 2 });
      expect(await read(db, none, WEEK)).toEqual({ scheduled_seconds: 0, normal_seconds: 0, working_days: 0, holiday_days: 0 });
    }));

  it("a schedule version that starts in the middle of the week: each day reads the version in force that day, the normal week the one in force today", () =>
    withRollback(async (db) => {
      const p = await person(db, { weekdays: [1, 2, 3, 4, 5] }); // 8 h a day from 2000-01-01
      const { rows } = await db.query(`SELECT schedule_id FROM workers WHERE id = $1`, [p.id]);
      const version = await db.query(`INSERT INTO schedule_versions (schedule_id, effective_from) VALUES ($1, '2026-10-14') RETURNING id`, [rows[0].schedule_id]);
      for (const weekday of [1, 2, 3, 4, 5]) {
        await db.query(`INSERT INTO schedule_days (schedule_version_id, weekday, start_time, end_time) VALUES ($1, $2, '08:00', '14:00')`, [version.rows[0].id, weekday]);
      }
      // Monday and Tuesday 8 h, Wednesday to Friday 6 h.
      expect(await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK)).toEqual([]);
      expect(await read(db, p, WEEK, "2026-10-12")).toMatchObject({ scheduled_seconds: hours(16 + 18), normal_seconds: hours(40) });
      expect(await read(db, p, WEEK, "2026-10-15")).toMatchObject({ scheduled_seconds: hours(16 + 18), normal_seconds: hours(30) });
      expect(await crossCheckScheduledWeeks(db, p.id, [WEEK, "2026-10-19"], "2026-10-15")).toEqual([]);
    }));

  it("the cross-check refuses a computation that counts a holiday, one that subtracts a break the worker cannot leave, and a normal week that is off (BLOCKS)", () =>
    withRollback(async (db) => {
      const p = await person(db, { weekdays: [1, 2, 3, 4, 5], breaks: [{ start: "12:00", end: "13:00", leave: true }] });
      await db.query(`INSERT INTO holidays (date, name, source, workplace_id) VALUES ('2026-10-13', 'Fiesta de prueba', 'company', $1)`, [p.workplaceId]);
      expect(await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK)).toEqual([]);
      const wrong =
        (tamper: (w: WorkerWorkdays) => void) =>
        async (d: Db, ids: string[], from: string, to: string) => {
          const computed = await loadWorkdays(d, ids, from, to);
          computed.forEach(tamper);
          return computed;
        };
      const countsHoliday = await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK, wrong((w) => {
        const real = w.scheduledWeek;
        w.scheduledWeek = (start) => ({ ...real(start), scheduledSeconds: real(start).scheduledSeconds + hours(7) });
      }));
      expect(countsHoliday).toEqual([expect.stringMatching(/scheduled time of the week is 126000 in TypeScript and 100800 in SQL/)]);
      const holidayNotCounted = await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK, wrong((w) => {
        const real = w.scheduledWeek;
        w.scheduledWeek = (start) => ({ ...real(start), holidayDays: [] });
      }));
      expect(holidayNotCounted).toEqual([expect.stringMatching(/holidays on a day with a shift is 0 in TypeScript and 1 in SQL/)]);
      const normalOff = await crossCheckScheduledWeeks(db, p.id, [WEEK], WEEK, wrong((w) => {
        const real = w.normalWeek;
        w.normalWeek = (today, start) => ({ ...real(today, start), seconds: real(today, start).seconds - 1 });
      }));
      expect(normalOff).toEqual([expect.stringMatching(/normal week is 125999 in TypeScript and 126000 in SQL/)]);
    }));
});
