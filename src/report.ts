// Terminal and JSON rendering. Pure formatting — no IO.

import { color as c } from "./color.js";
import type { AuditedExpression } from "./index.js";
import type { Severity } from "./lint.js";

const SEV_LABEL: Record<Severity, (s: string) => string> = {
  error: (s) => c.red(s),
  warning: (s) => c.yellow(s),
  info: (s) => c.cyan(s),
};
const SEV_ICON: Record<Severity, string> = {
  error: "✗",
  warning: "▲",
  info: "•",
};

function fmtRun(date: Date, tz: string): string {
  const f = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    weekday: "short",
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  return f.format(date);
}

export interface RenderOptions {
  tz: string;
  showNext: number;
  scanning: boolean;
}

export function renderTerminal(audited: AuditedExpression[], opts: RenderOptions): string {
  const out: string[] = [];
  let lastFile = "";

  for (const a of audited) {
    if (opts.scanning && a.source) {
      if (a.source.file !== lastFile) {
        out.push("");
        out.push(c.bold(c.magenta(a.source.file)) + c.gray(`  (${a.source.kind})`));
        lastFile = a.source.file;
      }
    }

    const loc = a.source ? c.gray(`:${a.source.line}`) : "";
    const ctx = a.source?.context ? c.gray(`  # ${a.source.context}`) : "";
    out.push(`  ${c.bold(a.expression)}${loc}${ctx}`);

    if (a.explanation) {
      out.push(`    ${c.gray("→")} ${a.explanation}`);
    }

    for (const f of a.findings) {
      const icon = SEV_LABEL[f.severity](SEV_ICON[f.severity]);
      out.push(`    ${icon} ${SEV_LABEL[f.severity](f.rule)}: ${f.message}`);
    }

    if (opts.showNext > 0 && a.nextRuns.length > 0 && !a.parseError) {
      const runs = a.nextRuns.slice(0, opts.showNext);
      out.push(`    ${c.gray("next:")} ${c.gray(fmtRun(runs[0]!.date, opts.tz))}`);
      for (let i = 1; i < runs.length; i++) {
        out.push(`          ${c.gray(fmtRun(runs[i]!.date, opts.tz))}`);
      }
    }
  }

  // Summary.
  const { errors, warnings } = countSeverities(audited);
  out.push("");
  const parts: string[] = [];
  parts.push(c.bold(`${audited.length} schedule${audited.length === 1 ? "" : "s"}`));
  parts.push(errors ? c.red(`${errors} error${errors === 1 ? "" : "s"}`) : c.green("0 errors"));
  parts.push(warnings ? c.yellow(`${warnings} warning${warnings === 1 ? "" : "s"}`) : c.gray("0 warnings"));
  out.push(parts.join(c.gray(" · ")));

  return out.join("\n");
}

export function renderJson(audited: AuditedExpression[], opts: RenderOptions): string {
  const { errors, warnings } = countSeverities(audited);
  const data = {
    timezone: opts.tz,
    schedules: audited.map((a) => ({
      expression: a.expression,
      file: a.source?.file,
      line: a.source?.line,
      kind: a.source?.kind,
      context: a.source?.context,
      explanation: a.explanation,
      parseError: a.parseError,
      findings: a.findings,
      nextRuns: a.nextRuns.map((r) => ({ at: r.date.toISOString(), dst: r.dst })),
    })),
    summary: {
      schedules: audited.length,
      errors,
      warnings,
    },
  };
  return JSON.stringify(data, null, 2);
}

/** Single source of truth for error/warning tallies across all renderers. */
export function countSeverities(audited: AuditedExpression[]): { errors: number; warnings: number } {
  let errors = 0;
  let warnings = 0;
  for (const a of audited) {
    for (const f of a.findings) {
      if (f.severity === "error") errors++;
      else if (f.severity === "warning") warnings++;
    }
  }
  return { errors, warnings };
}
