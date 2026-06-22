// Pure POSIX (Vixie) 5-field cron parser. No runtime dependencies.
//
// Fields: minute hour day-of-month month day-of-week
// Supports: * , - / step, names (JAN-DEC, SUN-SAT), and @macros.

export type FieldName = "minute" | "hour" | "dom" | "month" | "dow";

export interface CronField {
  /** Sorted unique list of matching integer values for this field. */
  values: number[];
  /** True when the field is an unrestricted wildcard (a bare star). */
  wildcard: boolean;
  /** The raw text of the field as written. */
  raw: string;
}

export interface ParsedCron {
  minute: CronField;
  hour: CronField;
  dom: CronField;
  month: CronField;
  dow: CronField;
  /** Macro used, if the source was a @macro (e.g. "@daily"). */
  macro?: string;
  /** Non-fatal notes raised while parsing (e.g. dow 7 normalized to 0). */
  notes: string[];
}

/**
 * Maximum day number that can occur in each month, indexed 0-11 (Jan-Dec).
 * February uses 29 to admit leap years; callers that need the exact February
 * length for a specific year must apply their own leap-year check.
 */
export const MAX_DAY_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

export class CronParseError extends Error {
  field?: FieldName;
  constructor(message: string, field?: FieldName) {
    super(message);
    this.name = "CronParseError";
    this.field = field;
  }
}

const RANGES: Record<FieldName, [number, number]> = {
  minute: [0, 59],
  hour: [0, 23],
  dom: [1, 31],
  month: [1, 12],
  dow: [0, 7], // 0 and 7 both mean Sunday
};

const MONTH_NAMES: Record<string, number> = {
  jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
  jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};

const DOW_NAMES: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
};

const MACROS: Record<string, string> = {
  "@yearly": "0 0 1 1 *",
  "@annually": "0 0 1 1 *",
  "@monthly": "0 0 1 * *",
  "@weekly": "0 0 * * 0",
  "@daily": "0 0 * * *",
  "@midnight": "0 0 * * *",
  "@hourly": "0 * * * *",
};

function resolveName(token: string, field: FieldName): string {
  const lower = token.toLowerCase();
  if (field === "month" && lower in MONTH_NAMES) return String(MONTH_NAMES[lower]);
  if (field === "dow" && lower in DOW_NAMES) return String(DOW_NAMES[lower]);
  return token;
}

function parseAtom(atom: string, field: FieldName): number {
  const resolved = resolveName(atom, field);
  if (!/^\d+$/.test(resolved)) {
    throw new CronParseError(`invalid value "${atom}" in ${field} field`, field);
  }
  return Number(resolved);
}

function parseField(raw: string, field: FieldName, notes: string[]): CronField {
  const [min, max] = RANGES[field];
  const collected: number[] = [];
  let wildcard = false;

  const inRange = (n: number) => {
    if (n < min || n > max) {
      throw new CronParseError(
        `value ${n} out of range for ${field} (${min}-${max})`,
        field,
      );
    }
  };

  for (const part of raw.split(",")) {
    if (part === "") {
      throw new CronParseError(`empty term in ${field} field`, field);
    }
    let stepPart: string | undefined;
    let rangePart = part;
    const slash = part.indexOf("/");
    if (slash !== -1) {
      rangePart = part.slice(0, slash);
      stepPart = part.slice(slash + 1);
      if (!/^\d+$/.test(stepPart) || Number(stepPart) === 0) {
        throw new CronParseError(`invalid step "/${stepPart}" in ${field} field`, field);
      }
    }
    const step = stepPart ? Number(stepPart) : 1;

    let lo: number;
    let hi: number;
    let wrap = false; // wrap-around range, e.g. 55-5 (Vixie cron)
    if (rangePart === "*") {
      lo = min;
      // For day-of-week, 7 is a redundant alias of 0 (Sunday); a wildcard
      // covers 0-6 so it must not spuriously pull in 7.
      hi = field === "dow" ? 6 : max;
      if (slash === -1) wildcard = true;
    } else {
      const dash = rangePart.indexOf("-");
      if (dash !== -1) {
        lo = parseAtom(rangePart.slice(0, dash), field);
        hi = parseAtom(rangePart.slice(dash + 1), field);
        inRange(lo);
        inRange(hi);
        // Wrap-around ranges (e.g. 55-5, NOV-FEB, FRI-MON) are valid in Vixie
        // cron, fcron and BusyBox: they cover [lo..max] ∪ [min..hi].
        if (lo > hi) wrap = true;
      } else {
        lo = parseAtom(rangePart, field);
        inRange(lo);
        // A bare value with a step (e.g. "5/15") means "from value to max".
        hi = stepPart ? max : lo;
      }
    }
    if (wrap) {
      for (let n = lo; n <= max; n += step) collected.push(n);
      for (let n = min; n <= hi; n += step) collected.push(n);
    } else {
      for (let n = lo; n <= hi; n += step) collected.push(n);
    }
  }

  // Normalize Sunday: dow accepts 7, store as 0.
  let values = collected;
  if (field === "dow" && values.includes(7)) {
    values = values.map((n) => (n === 7 ? 0 : n));
    notes.push("day-of-week 7 normalized to 0 (Sunday)");
  }

  const unique = [...new Set(values)].sort((a, b) => a - b);
  return { values: unique, wildcard, raw };
}

/** Parse a cron expression string into normalized fields. Throws CronParseError. */
export function parseCron(expression: string): ParsedCron {
  const trimmed = expression.trim();
  if (trimmed === "") throw new CronParseError("empty cron expression");

  const notes: string[] = [];
  let macro: string | undefined;
  let spec = trimmed;

  if (trimmed.startsWith("@")) {
    const key = trimmed.toLowerCase();
    if (key === "@reboot") {
      throw new CronParseError("@reboot is not time-based; nothing to audit");
    }
    if (!(key in MACROS)) {
      throw new CronParseError(`unknown macro "${trimmed}"`);
    }
    macro = key;
    spec = MACROS[key]!;
  }

  const fields = spec.split(/\s+/);
  if (fields.length === 6 || fields.length === 7) {
    throw new CronParseError(
      `${fields.length}-field cron (Quartz/seconds or year) is not standard POSIX; cronward audits 5-field expressions`,
    );
  }
  if (fields.length !== 5) {
    throw new CronParseError(
      `expected 5 fields, got ${fields.length}`,
    );
  }

  const [m, h, dom, month, dow] = fields as [string, string, string, string, string];
  const minuteF = parseField(m, "minute", notes);
  const hourF = parseField(h, "hour", notes);
  const domF = parseField(dom, "dom", notes);
  const monthF = parseField(month, "month", notes);
  const dowF = parseField(dow, "dow", notes);

  return {
    minute: minuteF,
    hour: hourF,
    dom: domF,
    month: monthF,
    dow: dowF,
    macro,
    notes,
  };
}
