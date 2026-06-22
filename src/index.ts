// Public library API for cronward.

import { parseCron, CronParseError } from "./parse.js";
import { explain } from "./explain.js";
import { audit, type Finding } from "./lint.js";
import type { NextRun } from "./schedule.js";
import type { CronOccurrence } from "./scan.js";

export { parseCron, CronParseError } from "./parse.js";
export { explain } from "./explain.js";
export { audit } from "./lint.js";
export { scan } from "./scan.js";
export { nextRuns, assertValidTimezone } from "./schedule.js";
export type { ParsedCron, CronField } from "./parse.js";
export type { Finding, Severity, AuditResult } from "./lint.js";
export type { NextRun, WallTime } from "./schedule.js";
export type { CronOccurrence, SourceKind } from "./scan.js";

export interface AuditedExpression {
  expression: string;
  source?: CronOccurrence;
  parseError?: string;
  explanation?: string;
  findings: Finding[];
  nextRuns: NextRun[];
}

/** Parse, explain and audit a single cron expression. Never throws. */
export function auditExpression(
  expression: string,
  tz: string,
  now: Date,
  source?: CronOccurrence,
): AuditedExpression {
  try {
    const parsed = parseCron(expression);
    const explanation = explain(parsed);
    const result = audit(parsed, tz, now);
    const findings = [...result.findings];

    // Source-aware lint: GitHub Actions delays or drops schedules that fire at
    // the top of the hour (documented high-load window). Recommend offsetting.
    if (
      source?.kind === "github-actions" &&
      !parsed.minute.wildcard &&
      parsed.minute.values.length === 1 &&
      parsed.minute.values[0] === 0
    ) {
      findings.push({
        rule: "gha-on-the-hour",
        severity: "warning",
        message:
          "GitHub Actions delays or drops schedules at the top of the hour (minute 0) under load. Use an off-peak minute (e.g. 7 or 23) for more reliable runs.",
      });
    }

    for (const note of parsed.notes) {
      findings.push({ rule: "note", severity: "info", message: note });
    }
    return { expression, source, explanation, findings, nextRuns: result.nextRuns };
  } catch (err) {
    const message = err instanceof CronParseError ? err.message : String(err);
    return {
      expression,
      source,
      parseError: message,
      findings: [{ rule: "parse-error", severity: "error", message }],
      nextRuns: [],
    };
  }
}
