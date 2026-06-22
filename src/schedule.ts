// Timezone-aware schedule computation using only the native Intl API
// (no embedded tzdata, no runtime dependencies).

import { MAX_DAY_IN_MONTH, type ParsedCron } from "./parse.js";

export interface WallTime {
  year: number;
  month: number; // 1-12
  day: number; // 1-31
  hour: number; // 0-23
  minute: number; // 0-59
}

export interface NextRun {
  wall: WallTime;
  /** UTC instant of this run. */
  date: Date;
  /** DST status of the wall time in the target zone. */
  dst: "normal" | "skipped" | "ambiguous";
}

/** Validate an IANA timezone id; throws RangeError if unknown. */
export function assertValidTimezone(tz: string): void {
  // Throws RangeError on invalid identifiers.
  new Intl.DateTimeFormat("en-US", { timeZone: tz });
}

const partsCache = new Map<string, Intl.DateTimeFormat>();
function formatter(tz: string): Intl.DateTimeFormat {
  let f = partsCache.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    partsCache.set(tz, f);
  }
  return f;
}

/** The wall-clock time observed in `tz` at the given UTC instant. */
export function utcToWall(date: Date, tz: string): WallTime & { second: number } {
  const parts = formatter(tz).formatToParts(date);
  const get = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  let hour = get("hour");
  if (hour === 24) hour = 0; // some engines emit 24 for midnight
  return {
    year: get("year"),
    month: get("month"),
    day: get("day"),
    hour,
    minute: get("minute"),
    second: get("second"),
  };
}

/** Offset (ms) such that utc = wall_as_if_utc - offset, at the given instant. */
function offsetMs(date: Date, tz: string): number {
  const w = utcToWall(date, tz);
  const asUtc = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return asUtc - date.getTime();
}

/**
 * Convert a wall-clock time in `tz` to a UTC instant, reporting whether that
 * wall time is skipped (spring-forward gap) or ambiguous (fall-back overlap).
 */
export function wallToUtc(
  wall: WallTime,
  tz: string,
): { date: Date; dst: "normal" | "skipped" | "ambiguous" } {
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, 0);
  // Two candidate offsets bracket DST transitions.
  const guess = new Date(asUtc);
  const offBefore = offsetMs(new Date(asUtc - 86400000), tz);
  const offAfter = offsetMs(new Date(asUtc + 86400000), tz);

  const candBefore = new Date(asUtc - offBefore);
  const candAfter = new Date(asUtc - offAfter);

  const matches = (cand: Date) => {
    const w = utcToWall(cand, tz);
    return (
      w.year === wall.year &&
      w.month === wall.month &&
      w.day === wall.day &&
      w.hour === wall.hour &&
      w.minute === wall.minute
    );
  };

  const okBefore = matches(candBefore);
  const okAfter = matches(candAfter);

  if (okBefore && okAfter) {
    if (candBefore.getTime() === candAfter.getTime()) {
      return { date: candBefore, dst: "normal" };
    }
    // Same wall time maps to two instants → fall-back overlap.
    return { date: candBefore, dst: "ambiguous" };
  }
  if (okBefore) return { date: candBefore, dst: "normal" };
  if (okAfter) return { date: candAfter, dst: "normal" };

  // Wall time exists in no offset → spring-forward gap (skipped).
  // Engines roll forward by the gap; surface the rolled instant.
  const off = offsetMs(guess, tz);
  return { date: new Date(asUtc - off), dst: "skipped" };
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return MAX_DAY_IN_MONTH[month - 1]!;
}

/**
 * Does a given calendar day match the cron's day fields? Vixie semantics:
 * when BOTH dom and dow are restricted, a day matches if EITHER matches.
 */
function dayMatches(cron: ParsedCron, year: number, month: number, day: number): boolean {
  const domR = !cron.dom.wildcard;
  const dowR = !cron.dow.wildcard;
  const domHit = cron.dom.values.includes(day);
  const jsDow = new Date(Date.UTC(year, month - 1, day)).getUTCDay(); // 0=Sun
  const dowHit = cron.dow.values.includes(jsDow);

  if (domR && dowR) return domHit || dowHit;
  if (domR) return domHit;
  if (dowR) return dowHit;
  return true; // both wildcard
}

/**
 * Compute the next `count` wall-clock fire times at or after `from` (a wall
 * time in the target zone). Pure calendar math, no timezone work. Returns
 * fewer than `count` only if the search horizon is exhausted.
 */
export function nextWallRuns(cron: ParsedCron, from: WallTime, count: number): WallTime[] {
  const runs: WallTime[] = [];
  let { year, month, day, hour, minute } = from;
  // Advance to the next whole minute boundary.
  minute += 1;
  if (minute > 59) {
    minute = 0;
    hour += 1;
    if (hour > 23) {
      hour = 0;
      day += 1;
    }
  }

  // Hard horizon: ~5 years of minutes is the worst case for sparse crons.
  const maxYear = from.year + 6;
  while (runs.length < count && year <= maxYear) {
    if (day > daysInMonth(year, month)) {
      day = 1;
      month += 1;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      hour = 0;
      minute = 0;
      continue;
    }
    if (!cron.month.values.includes(month)) {
      month += 1;
      day = 1;
      hour = 0;
      minute = 0;
      if (month > 12) {
        month = 1;
        year += 1;
      }
      continue;
    }
    if (!dayMatches(cron, year, month, day)) {
      day += 1;
      hour = 0;
      minute = 0;
      continue;
    }
    if (!cron.hour.values.includes(hour)) {
      hour += 1;
      minute = 0;
      if (hour > 23) {
        hour = 0;
        day += 1;
      }
      continue;
    }
    if (!cron.minute.values.includes(minute)) {
      minute += 1;
      if (minute > 59) {
        minute = 0;
        hour += 1;
        if (hour > 23) {
          hour = 0;
          day += 1;
        }
      }
      continue;
    }
    runs.push({ year, month, day, hour, minute });
    minute += 1;
    if (minute > 59) {
      minute = 0;
      hour += 1;
      if (hour > 23) {
        hour = 0;
        day += 1;
      }
    }
  }
  return runs;
}

/** Next `count` fire times resolved to UTC instants with DST status. */
export function nextRuns(cron: ParsedCron, tz: string, count: number, now: Date): NextRun[] {
  const fromW = utcToWall(now, tz);
  const walls = nextWallRuns(cron, fromW, count);
  return walls.map((wall) => {
    const { date, dst } = wallToUtc(wall, tz);
    return { wall, date, dst };
  });
}
