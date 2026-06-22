import { parseArgs } from "node:util";
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { auditExpression, type AuditedExpression } from "./index.js";
import { assertValidTimezone } from "./schedule.js";
import { scan } from "./scan.js";
import { renderTerminal, renderJson, countSeverities } from "./report.js";
import { color as c } from "./color.js";

const VERSION = "0.1.0";

const HELP = `
cronward — audit cron schedules before they break prod.

Catches schedules that never fire (e.g. Feb 30), Daylight-Saving-Time traps
(runs skipped or duplicated), and suspiciously high frequency. Scans GitHub
Actions, Kubernetes CronJobs, vercel.json, and crontab files.

Usage
  cronward [path]                 scan a directory (default: current dir)
  cronward "<cron expression>"    audit a single expression

Options
  --tz <IANA>     timezone for DST analysis & next-run times (default: UTC)
  --next <n>      show the next N run times (default: 3, 0 to hide)
  --json          machine-readable JSON output
  --strict        exit non-zero on warnings too, not just errors
  --no-fail       always exit 0
  --version, --help

Examples
  cronward                                  audit every schedule in the repo
  cronward .github/workflows                audit just the workflows
  cronward "0 0 30 2 *"                     check one expression (never fires!)
  cronward "30 2 * * *" --tz America/New_York   spot the DST trap
  cronward --json > cron-audit.json         export findings for CI

Premium (not unlocked in this build): GitHub Action, SARIF output, and shared
team rule-packs (.cronwardrc). See README.
`;

function looksLikeCronExpression(s: string): boolean {
  if (s.startsWith("@")) return true;
  const fields = s.trim().split(/\s+/);
  return fields.length >= 5 && /[\d*]/.test(fields[0]!);
}

function main(argv: string[]): number {
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        tz: { type: "string" },
        next: { type: "string" },
        json: { type: "boolean", default: false },
        strict: { type: "boolean", default: false },
        "no-fail": { type: "boolean", default: false },
        version: { type: "boolean", default: false },
        help: { type: "boolean", default: false },
      },
    });
  } catch (err) {
    process.stderr.write(c.red(`Error: ${(err as Error).message}\n`));
    return 2;
  }

  const { values, positionals } = parsed;
  if (values.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (values.version) {
    process.stdout.write(`cronward ${VERSION}\n`);
    return 0;
  }

  const tz = values.tz ?? "UTC";
  try {
    assertValidTimezone(tz);
  } catch {
    process.stderr.write(c.red(`Error: unknown timezone "${tz}"\n`));
    return 2;
  }

  const showNext = values.next !== undefined ? Math.max(0, Number(values.next) || 0) : 3;
  const now = new Date();

  // Decide mode: single expression vs scan.
  const arg = positionals[0];
  const audited: AuditedExpression[] = [];
  let scanning = false;

  // Catch an unquoted expression: `cronward 0 0 * * *` arrives as 5 positionals.
  if (
    positionals.length === 5 &&
    positionals.every((p) => /^[\d*,/\-]+$/.test(p) || /^[A-Za-z]{3}/.test(p))
  ) {
    const joined = positionals.join(" ");
    process.stderr.write(
      c.yellow(
        `Note: treating "${joined}" as one expression. Quote it next time: cronward "${joined}"\n`,
      ),
    );
    audited.push(auditExpression(joined, tz, now));
  } else if (arg !== undefined && looksLikeCronExpression(arg) && positionals.length === 1) {
    audited.push(auditExpression(arg, tz, now));
  } else {
    scanning = true;
    const root = arg ?? ".";
    const occurrences = scan(root);
    if (occurrences.length === 0) {
      if (!values.json) {
        process.stdout.write(
          c.gray(
            `No cron schedules found under "${root}".\n` +
              `cronward scans GitHub Actions, Kubernetes CronJobs, vercel.json, and crontab files.\n`,
          ),
        );
      } else {
        process.stdout.write(renderJson([], { tz, showNext, scanning }) + "\n");
      }
      return 0;
    }
    for (const occ of occurrences) {
      audited.push(auditExpression(occ.expression, tz, now, occ));
    }
  }

  const opts = { tz, showNext, scanning };
  if (values.json) {
    process.stdout.write(renderJson(audited, opts) + "\n");
  } else {
    process.stdout.write(renderTerminal(audited, opts) + "\n");
  }

  if (values["no-fail"]) return 0;
  const { errors, warnings } = countSeverities(audited);
  if (errors > 0) return 1;
  if (values.strict && warnings > 0) return 1;
  return 0;
}

// ESM-safe entry guard (handles symlinked bin).
const isMain = (() => {
  try {
    return realpathSync(process.argv[1]!) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
})();

if (isMain) {
  process.exit(main(process.argv.slice(2)));
}

export { main };
