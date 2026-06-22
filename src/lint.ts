// Semantic audit rules for cron expressions. This is cronward's core value:
// catching schedules that never fire, hit DST traps, or run unexpectedly often.

import { MAX_DAY_IN_MONTH, type ParsedCron } from "./parse.js";
import { nextRuns, type NextRun } from "./schedule.js";

export type Severity = "error" | "warning" | "info";

export interface Finding {
  rule: string;
  severity: Severity;
  message: string;
}

/** A schedule that can never match a real calendar date (e.g. Feb 30). */
function checkNeverFires(cron: ParsedCron): Finding | null {
  // Day-of-month only constrains firing when day-of-week is unrestricted
  // (Vixie OR-semantics: a restricted dow can still trigger the job).
  if (cron.dom.wildcard || !cron.dow.wildcard) return null;

  const months = cron.month.wildcard
    ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]
    : cron.month.values;

  const canFire = months.some((m) =>
    cron.dom.values.some((d) => d <= MAX_DAY_IN_MONTH[m - 1]!),
  );

  if (!canFire) {
    const days = cron.dom.values.join(", ");
    const monthNames = cron.month.wildcard ? "the selected month(s)" : `month(s) ${cron.month.values.join(", ")}`;
    return {
      rule: "never-fires",
      severity: "error",
      message: `Day-of-month ${days} never occurs in ${monthNames} — this schedule will never run.`,
    };
  }
  return null;
}

/** Runs that land on a DST transition (skipped or duplicated). */
function checkDstTraps(runs: NextRun[], tz: string): Finding | null {
  const skipped = runs.find((r) => r.dst === "skipped");
  const ambiguous = runs.find((r) => r.dst === "ambiguous");
  if (skipped) {
    const w = skipped.wall;
    return {
      rule: "dst-skipped",
      severity: "warning",
      message: `On ${w.year}-${pad(w.month)}-${pad(w.day)} ${pad(w.hour)}:${pad(w.minute)} (${tz}), the local clock jumps forward and this time does not exist — the run is skipped. Schedule outside 1:00–3:59 local, or use UTC.`,
    };
  }
  if (ambiguous) {
    const w = ambiguous.wall;
    return {
      rule: "dst-ambiguous",
      severity: "warning",
      message: `On ${w.year}-${pad(w.month)}-${pad(w.day)} ${pad(w.hour)}:${pad(w.minute)} (${tz}), the local clock falls back and this time occurs twice — the run may fire twice or shift. Schedule outside 1:00–2:59 local, or use UTC.`,
    };
  }
  return null;
}

/** Very high firing frequency that is often a mistake. */
function checkFrequency(cron: ParsedCron): Finding | null {
  const perActiveHour = cron.minute.wildcard ? 60 : cron.minute.values.length;
  const activeHours = cron.hour.wildcard ? 24 : cron.hour.values.length;
  const perDay = perActiveHour * activeHours;

  if (cron.minute.wildcard && cron.hour.wildcard) {
    return {
      rule: "high-frequency",
      severity: "warning",
      message: "Fires every minute (1440×/day). If this is intentional, ignore — otherwise add a minute/hour restriction.",
    };
  }
  if (perDay >= 96) {
    return {
      rule: "high-frequency",
      severity: "info",
      message: `Fires about ${perDay}×/day. Confirm this frequency is intended.`,
    };
  }
  return null;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export interface AuditResult {
  findings: Finding[];
  nextRuns: NextRun[];
}

/** Run all semantic rules against a parsed cron in a given timezone. */
export function audit(cron: ParsedCron, tz: string, now: Date): AuditResult {
  const findings: Finding[] = [];

  const never = checkNeverFires(cron);
  if (never) {
    findings.push(never);
    // No point computing runs for a schedule that never fires.
    return { findings, nextRuns: [] };
  }

  // Look ~25 months ahead so both DST transitions are covered at least once
  // even for an annual schedule (which fires only ~twice in that window).
  const runs = nextRuns(cron, tz, 800, now).filter((r) => {
    return r.date.getTime() <= now.getTime() + 760 * 86400000;
  });

  const dst = checkDstTraps(runs, tz);
  if (dst) findings.push(dst);

  const freq = checkFrequency(cron);
  if (freq) findings.push(freq);

  return { findings, nextRuns: runs.slice(0, 5) };
}
