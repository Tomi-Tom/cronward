# cronward

**Audit your cron schedules before they break prod.**

`cronward` is a zero-config, zero-dependency CLI that scans your repo for cron
schedules — in **GitHub Actions**, **Kubernetes CronJobs**, **vercel.json**, and
**crontab** files — and flags the traps that cause silent production incidents:

- 🚫 **Schedules that never fire** — `0 0 30 2 *` (Feb 30), `0 0 31 4 *` (Apr 31), …
- 🕑 **Daylight-Saving-Time traps** — runs that get **skipped** (spring-forward gap)
  or **duplicated** (fall-back overlap) in a given timezone
- ⚡ **Suspicious frequency** — `* * * * *` firing 1440×/day when you meant daily
- 🐙 **Source-specific gotchas** — e.g. GitHub Actions delays/drops schedules at the
  top of the hour under load

…plus a plain-English explanation and the next run times in any IANA timezone.

```sh
npx @tomi_tom/cronward                       # audit every schedule in the repo
npx @tomi_tom/cronward "0 0 30 2 *"          # check a single expression
npx @tomi_tom/cronward "30 2 * * *" --tz America/New_York
```

![cronward scanning a repo](../media/01-scan.png)

## Why cronward?

`crontab.guru` explains an expression in your browser. `cron-parser` / `croner`
parse one in your code. **None of them audit a whole repo for the mistakes that
actually take schedules down** — a day-of-month that never occurs, a 2:30 a.m. run
that silently vanishes twice a year on the DST change, an every-minute typo. cron
failures are invisible: a job that doesn't run produces no error, no log, no event.
cronward is the safety net that catches them in CI, before you merge.

## Install

Run it ad-hoc with `npx @tomi_tom/cronward`, or install it:

```sh
npm i -D @tomi_tom/cronward
```

Requires Node ≥ 18 (uses the native `Intl` API for timezone math — no embedded
tzdata, no runtime dependencies).

## Usage

```
cronward [path]                 scan a directory (default: current dir)
cronward "<cron expression>"    audit a single expression

Options
  --tz <IANA>     timezone for DST analysis & next-run times (default: UTC)
  --next <n>      show the next N run times (default: 3, 0 to hide)
  --json          machine-readable JSON output
  --strict        exit non-zero on warnings too, not just errors
  --no-fail       always exit 0
  --version, --help
```

### Exit codes

`0` clean (or warnings only) · `1` at least one error (or any warning with
`--strict`) · `2` bad usage. Drop it straight into CI:

```yaml
# .github/workflows/cron-audit.yml
- run: npx @tomi_tom/cronward --strict
```

### JSON output

```sh
cronward --json > cron-audit.json
```

Emits `{ timezone, schedules: [{ expression, file, line, kind, explanation,
findings, nextRuns }], summary }` for dashboards and custom gates.

## What it scans

| Source | Detected by | Field read |
|--------|-------------|------------|
| GitHub Actions | `.github/workflows/*.yml` | `on.schedule[].cron` (list items) |
| Kubernetes | `kind: CronJob` in any `*.yaml` | `spec.schedule` (per document) |
| Vercel | `vercel.json` | `crons[].schedule` |
| crontab | `crontab` / `*.crontab` | 5-field lines and `@macros` |

Cron syntax: standard 5-field POSIX (Vixie) with ranges, lists, steps,
**wrap-around ranges** (`55-5`, `NOV-FEB`, `FRI-MON`), month/day names, and
`@daily`/`@hourly`/… macros. Day-of-month/day-of-week use correct OR semantics.

## Free vs. Premium

**Free (this build):** the full audit — multi-source scan, never-fires, DST traps,
frequency, GitHub-on-the-hour, English explanations, next runs, terminal + JSON
output, CI exit codes. No account, no telemetry, 100% local.

**Premium (planned, not unlocked):** a ready-made **GitHub Action**, **SARIF**
output for code-scanning, and shared **team rule-packs** (`.cronwardrc`) to enforce
org-wide scheduling policy. See the report for pricing.

## License

MIT
