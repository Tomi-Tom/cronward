// Render a parsed cron expression as a plain-English sentence.

import type { CronField, ParsedCron } from "./parse.js";

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const DOW = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

function ordinal(n: number): string {
  const v = n % 100;
  if (v >= 11 && v <= 13) return `${n}th`;
  switch (n % 10) {
    case 1: return `${n}st`;
    case 2: return `${n}nd`;
    case 3: return `${n}rd`;
    default: return `${n}th`;
  }
}

function list(values: string[]): string {
  if (values.length === 1) return values[0]!;
  if (values.length === 2) return `${values[0]} and ${values[1]}`;
  return `${values.slice(0, -1).join(", ")}, and ${values[values.length - 1]}`;
}

/** Detect an arithmetic step (e.g. every 15) in a sorted value list. */
function detectStep(values: number[], min: number, max: number): number | null {
  if (values.length < 3) return null;
  const step = values[1]! - values[0]!;
  if (step <= 1) return null;
  for (let i = 1; i < values.length; i++) {
    if (values[i]! - values[i - 1]! !== step) return null;
  }
  // Must start at the field minimum to read as "every N".
  if (values[0] !== min) return null;
  if (values[values.length - 1]! + step <= max) return null;
  return step;
}

function describeMinute(f: CronField): string {
  if (f.wildcard) return "every minute";
  const step = detectStep(f.values, 0, 59);
  if (step) return `every ${step} minutes`;
  if (f.values.length === 1) return `at minute ${f.values[0]}`;
  return `at minutes ${list(f.values.map(String))}`;
}

export function explain(cron: ParsedCron): string {
  const { minute, hour, dom, month, dow } = cron;

  // Time-of-day clause.
  let time: string;
  const everyMinute = minute.wildcard;
  const everyHour = hour.wildcard;

  if (everyMinute && everyHour) {
    time = "every minute";
  } else if (!everyMinute && !everyHour && minute.values.length === 1 && hour.values.length === 1) {
    const hh = String(hour.values[0]).padStart(2, "0");
    const mm = String(minute.values[0]).padStart(2, "0");
    time = `at ${hh}:${mm}`;
  } else if (everyHour) {
    time = `${describeMinute(minute)}, every hour`;
  } else {
    const minStep = detectStep(minute.values, 0, 59);
    const hourStep = detectStep(hour.values, 0, 23);
    const minClause =
      minute.values.length === 1
        ? `at minute ${minute.values[0]}`
        : minStep
          ? `every ${minStep} minutes`
          : `at minutes ${list(minute.values.map(String))}`;
    const hourClause = hourStep
      ? `every ${hourStep} hours`
      : `past hour ${list(hour.values.map(String))}`;
    time = `${minClause} ${hourClause}`;
  }

  // Day clause.
  const parts: string[] = [];
  if (!dom.wildcard) {
    parts.push(`on the ${list(dom.values.map(ordinal))} of the month`);
  }
  if (!dow.wildcard) {
    parts.push(`on ${list(dow.values.map((d) => DOW[d]!))}`);
  }
  const dayClause =
    !dom.wildcard && !dow.wildcard
      ? `on the ${list(dom.values.map(ordinal))} of the month, or on ${list(dow.values.map((d) => DOW[d]!))}`
      : parts.join(" ");

  // Month clause.
  const monthClause = month.wildcard
    ? ""
    : `in ${list(month.values.map((m) => MONTHS[m - 1]!))}`;

  return [time, dayClause, monthClause].filter(Boolean).join(", ");
}
