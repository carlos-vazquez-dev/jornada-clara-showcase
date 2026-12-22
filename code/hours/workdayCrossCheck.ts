import type { Db } from "./db.js";
import { loadWorkdays, type WorkerWorkdays } from "./workdayData.js";

// The hours cross-check (CLAUDE.md, definition of done item 2; SPEC §10 F2). The application computes workdays and weeks
// in TypeScript (workday.ts); the SQL functions `workday_totals` and `week_totals` (migration 0013) compute the same
// figures again, written separately from the SPEC text. This compares the two for the given workers and range and says,
// in words, every figure on which they differ. An empty answer means they agree.
//
// It only reads. `compute` is the TypeScript side, a parameter so a test can hand it a deliberately wrong computation and
// see the comparison refuse it.

type SqlDay = {
  day: string;
  entry: number | null;
  exit: number | null;
  span: number | null;
  worked: number | null;
  incomplete: string | null;
  declared: boolean;
  scheduled: number | null;
  overtime: number | null;
  beyond: number | null;
  kind: string;
};

type SqlWeek = {
  weekStart: string;
  weekEnd: string;
  regular: number;
  worked: number;
  cap: number | null;
  excess: number | null;
  status: string;
  overtime: number | null;
  limit: number | null;
  beyondLimit: number | null;
};

const millis = (d: Date | null): number | null => (d ? d.getTime() : null);

async function sqlWorkdays(db: Db, workerId: string, from: string, to: string): Promise<SqlDay[]> {
  const { rows } = await db.query(
    `SELECT day::text AS day, entry_ts, exit_ts, span_seconds, worked_seconds, incomplete, used_declared,
            scheduled_seconds, daily_overtime_seconds, beyond_schedule_seconds, day_kind
     FROM workday_totals($1, $2::date, $3::date) ORDER BY day`,
    [workerId, from, to],
  );
  return rows.map((r) => ({
    day: r.day,
    entry: millis(r.entry_ts),
    exit: millis(r.exit_ts),
    span: r.span_seconds,
    worked: r.worked_seconds,
    incomplete: r.incomplete,
    declared: r.used_declared,
    scheduled: r.scheduled_seconds,
    overtime: r.daily_overtime_seconds,
    beyond: r.beyond_schedule_seconds,
    kind: r.day_kind,
  }));
}

async function sqlWeeks(db: Db, workerId: string, from: string, to: string): Promise<SqlWeek[]> {
  const { rows } = await db.query(
    `SELECT week_start::text AS week_start, week_end::text AS week_end, regular_seconds, cap_seconds, excess_seconds, status,
            overtime_seconds, limit_seconds, beyond_limit_seconds, worked_seconds
     FROM week_totals($1, $2::date, $3::date) ORDER BY week_start`,
    [workerId, from, to],
  );
  return rows.map((r) => ({
    weekStart: r.week_start,
    weekEnd: r.week_end,
    regular: r.regular_seconds,
    worked: r.worked_seconds,
    cap: r.cap_seconds,
    excess: r.excess_seconds,
    status: r.status,
    overtime: r.overtime_seconds,
    limit: r.limit_seconds,
    beyondLimit: r.beyond_limit_seconds,
  }));
}

const show = (v: unknown): string => (v === null ? "none" : String(v));

// The differences between the TypeScript answer for one worker and the SQL answer, as sentences.
export function differences(workerId: string, ts: WorkerWorkdays | undefined, days: SqlDay[], weeks: SqlWeek[], from: string, to: string): string[] {
  const found: string[] = [];
  const tsDays = (ts?.workdays ?? []).filter((d) => d.day >= from && d.day <= to);
  const sqlByDay = new Map(days.map((d) => [d.day, d]));
  const tsByDay = new Map(tsDays.map((d) => [d.day, d]));

  for (const day of new Set([...sqlByDay.keys(), ...tsByDay.keys()])) {
    const a = tsByDay.get(day);
    const b = sqlByDay.get(day);
    if (!a || !b) {
      found.push(`${workerId} ${day}: the workday is in ${a ? "TypeScript" : "SQL"} only`);
      continue;
    }
    const pairs: [string, unknown, unknown][] = [
      ["entry", millis(a.entry), b.entry],
      ["exit", millis(a.exit), b.exit],
      ["time from entry to exit", a.spanSeconds, b.span],
      ["worked time", a.workedSeconds, b.worked],
      ["incomplete", a.incomplete, b.incomplete],
      ["used a declared time", a.usedDeclared, b.declared],
      ["scheduled time", a.scheduledSeconds, b.scheduled],
      ["daily overtime", a.dailyOvertimeSeconds, b.overtime],
      ["time beyond the schedule", a.beyondScheduleSeconds, b.beyond],
      ["kind of day", a.dayKind, b.kind],
    ];
    for (const [what, x, y] of pairs) if (x !== y) found.push(`${workerId} ${day}: ${what} is ${show(x)} in TypeScript and ${show(y)} in SQL`);
  }

  const sqlByWeek = new Map(weeks.map((w) => [w.weekStart, w]));
  const tsByWeek = new Map((ts?.weeks ?? []).map((w) => [w.weekStart, w]));
  for (const start of new Set([...sqlByWeek.keys(), ...tsByWeek.keys()])) {
    const a = tsByWeek.get(start);
    const b = sqlByWeek.get(start);
    if (!a || !b) {
      found.push(`${workerId} week of ${start}: the week is in ${a ? "TypeScript" : "SQL"} only`);
      continue;
    }
    const pairs: [string, unknown, unknown][] = [
      ["week end", a.weekEnd, b.weekEnd],
      ["regular time", a.regularSeconds, b.regular],
      ["week's worked time", a.workedSeconds, b.worked],
      ["weekly cap", a.capSeconds, b.cap],
      ["weekly excess", a.excessSeconds, b.excess],
      ["status", a.status, b.status],
      ["week's overtime", a.overtimeSeconds, b.overtime],
      ["company limit", a.limitSeconds, b.limit],
      ["hours beyond the company limit", a.beyondLimitSeconds, b.beyondLimit],
    ];
    for (const [what, x, y] of pairs) if (x !== y) found.push(`${workerId} week of ${start}: ${what} is ${show(x)} in TypeScript and ${show(y)} in SQL`);
  }
  return found;
}

export async function crossCheck(
  db: Db,
  workerIds: string[],
  from: string,
  to: string,
  compute: (db: Db, workerIds: string[], from: string, to: string) => Promise<WorkerWorkdays[]> = loadWorkdays,
): Promise<string[]> {
  const computed = await compute(db, workerIds, from, to);
  const found: string[] = [];
  for (const workerId of workerIds) {
    found.push(
      ...differences(workerId, computed.find((c) => c.workerId === workerId), await sqlWorkdays(db, workerId, from, to), await sqlWeeks(db, workerId, from, to), from, to),
    );
  }
  return found;
}

// The scheduled time of a week (SPEC §5.2, issue #135): the TypeScript `scheduledWeek` and `normalWeek` against the SQL function `week_scheduled`
// (migration 0034), for the weeks that start on the given days and the schedule in force on `today`. It reads the schedule and the holidays only.
export async function crossCheckScheduledWeeks(
  db: Db,
  workerId: string,
  weekStarts: string[],
  today: string,
  compute: (db: Db, ids: string[], from: string, to: string) => Promise<WorkerWorkdays[]> = loadWorkdays,
): Promise<string[]> {
  const first = [...weekStarts].sort()[0]!;
  const ts = (await compute(db, [workerId], first, first)).find((c) => c.workerId === workerId);
  const found: string[] = [];
  if (!ts) return [`${workerId}: the TypeScript side lost the worker`];
  for (const start of weekStarts) {
    const { rows } = await db.query(
      `SELECT scheduled_seconds, normal_seconds, working_days, holiday_days FROM week_scheduled($1, $2::date, $3::date)`,
      [workerId, start, today],
    );
    const sql = rows[0]!;
    const week = ts.scheduledWeek(start);
    const normal = ts.normalWeek(today, start);
    const pairs: [string, unknown, unknown][] = [
      ["scheduled time of the week", week.scheduledSeconds, sql.scheduled_seconds],
      ["normal week", normal.seconds, sql.normal_seconds],
      ["days with a shift", week.workingDays.length, sql.working_days],
      ["holidays on a day with a shift", week.holidayDays.length, sql.holiday_days],
    ];
    for (const [what, x, y] of pairs) if (x !== y) found.push(`${workerId} week of ${start}: ${what} is ${show(x)} in TypeScript and ${show(y)} in SQL`);
  }
  return found;
}
