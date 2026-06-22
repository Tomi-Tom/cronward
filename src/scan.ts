// Discover cron expressions across a repository without a YAML dependency.
// We use targeted, line-oriented extraction per source format so the tool stays
// zero-dependency and reports precise file:line locations.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, basename, relative } from "node:path";

export type SourceKind = "github-actions" | "kubernetes" | "vercel" | "crontab";

export interface CronOccurrence {
  expression: string;
  file: string;
  line: number;
  kind: SourceKind;
  /** Optional label (job name, workflow name) for context. */
  context?: string;
}

const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", "coverage", ".next", "vendor", ".venv",
]);

function walk(dir: string, out: string[], depth = 0): void {
  if (depth > 12) return;
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    // Skip symlinks entirely to avoid cyclic-link traversal blow-ups.
    if (e.isSymbolicLink()) continue;
    if (e.name.startsWith(".") && e.name !== ".github") {
      // Allow .github but skip other dotdirs/dotfiles by default.
      if (e.isDirectory()) continue;
    }
    const full = join(dir, e.name);
    if (e.isDirectory()) {
      if (IGNORE_DIRS.has(e.name)) continue;
      walk(full, out, depth + 1);
    } else if (e.isFile()) {
      out.push(full);
    }
  }
}

/**
 * A cheap sanity gate so we never surface a non-cron value (e.g. `schedule:
 * production`) that merely matched a key name. Accepts @macros and anything
 * with exactly 5 cron-shaped fields.
 */
function isCronish(expr: string): boolean {
  const t = expr.trim();
  if (/^@(yearly|annually|monthly|weekly|daily|midnight|hourly|reboot)$/i.test(t)) {
    return true;
  }
  const fields = t.split(/\s+/);
  if (fields.length !== 5) return false;
  // Each field is made of cron tokens, and the whole expression has at least
  // one digit or wildcard (real crons do; stray YAML values like "a b c d e"
  // do not).
  if (!fields.every((f) => /^[\dA-Za-z*,/-]+$/.test(f))) return false;
  return /[\d*]/.test(t);
}

/** Quote-strip a YAML/JSON scalar value. */
function unquote(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1);
  }
  return t;
}

function detectKind(file: string, content: string): SourceKind | null {
  const name = basename(file).toLowerCase();
  if (name === "vercel.json") return "vercel";
  if (/\.ya?ml$/.test(name)) {
    if (/\.github[/\\]workflows[/\\]/.test(file.replace(/\\/g, "/"))) return "github-actions";
    if (/\bkind:\s*CronJob\b/.test(content)) return "kubernetes";
    if (/\bon:/.test(content) && /\bschedule:/.test(content) && /\bcron:/.test(content)) {
      return "github-actions";
    }
    return null;
  }
  if (name === "crontab" || name.endsWith(".crontab")) return "crontab";
  return null;
}

// GitHub Actions:  - cron: '0 0 * * *'  (always a list item under on.schedule)
function extractGithubActions(content: string): Omit<CronOccurrence, "file" | "kind">[] {
  const out: Omit<CronOccurrence, "file" | "kind">[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, i) => {
    // Require the leading "- " so an arbitrary `cron:` key elsewhere is ignored.
    const m = line.match(/^\s*-\s*cron\s*:\s*(.+?)\s*(#.*)?$/);
    if (m) {
      const expr = unquote(m[1]!);
      if (isCronish(expr)) out.push({ expression: expr, line: i + 1 });
    }
  });
  return out;
}

// Kubernetes CronJob:  schedule: "0 0 * * *". A single file may hold several
// `---`-separated documents; only extract from the ones that are CronJobs.
function extractKubernetes(content: string): Omit<CronOccurrence, "file" | "kind">[] {
  const out: Omit<CronOccurrence, "file" | "kind">[] = [];
  const lines = content.split(/\r?\n/);
  let docIsCronJob = false;
  lines.forEach((line, i) => {
    if (/^---\s*$/.test(line)) {
      docIsCronJob = false;
      return;
    }
    if (/^\s*kind\s*:\s*CronJob\b/.test(line)) docIsCronJob = true;
    if (!docIsCronJob) return;
    const m = line.match(/^\s*schedule\s*:\s*(.+?)\s*(#.*)?$/);
    if (m) {
      const expr = unquote(m[1]!);
      if (isCronish(expr)) out.push({ expression: expr, line: i + 1 });
    }
  });
  return out;
}

// vercel.json:  "schedule": "0 0 * * *"  (within a "crons" array)
function extractVercel(content: string): Omit<CronOccurrence, "file" | "kind">[] {
  const out: Omit<CronOccurrence, "file" | "kind">[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, i) => {
    const m = line.match(/"schedule"\s*:\s*"([^"]+)"/);
    if (m && isCronish(m[1]!)) out.push({ expression: m[1]!, line: i + 1 });
    // Capture the sibling path for context.
    const p = line.match(/"path"\s*:\s*"([^"]+)"/);
    if (p && out.length) {
      const last = out[out.length - 1]!;
      if (last.line === i || last.line === i - 1 || last.line === i + 1) last.context = p[1];
    }
  });
  return out;
}

// crontab:  m h dom mon dow  command   (skip comments and env assignments)
function extractCrontab(content: string): Omit<CronOccurrence, "file" | "kind">[] {
  const out: Omit<CronOccurrence, "file" | "kind">[] = [];
  const lines = content.split(/\r?\n/);
  lines.forEach((line, i) => {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) return;
    if (/^[A-Z_]+\s*=/.test(trimmed)) return; // env assignment
    if (trimmed.startsWith("@")) {
      const macro = trimmed.split(/\s+/)[0]!;
      out.push({ expression: macro, line: i + 1 });
      return;
    }
    const fields = trimmed.split(/\s+/);
    if (fields.length >= 6) {
      const expr = fields.slice(0, 5).join(" ");
      if (isCronish(expr)) {
        out.push({ expression: expr, line: i + 1, context: fields.slice(5).join(" ").slice(0, 40) });
      }
    }
  });
  return out;
}

/** Scan a directory tree (or single file) for cron occurrences. */
export function scan(root: string): CronOccurrence[] {
  const files: string[] = [];
  let isDir = false;
  try {
    isDir = statSync(root).isDirectory();
  } catch {
    return [];
  }
  if (isDir) walk(root, files);
  else files.push(root);

  const results: CronOccurrence[] = [];
  for (const file of files) {
    let content: string;
    try {
      const st = statSync(file);
      if (st.size > 2 * 1024 * 1024) continue; // skip large files
      content = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const kind = detectKind(file, content);
    if (!kind) continue;

    let raw: Omit<CronOccurrence, "file" | "kind">[];
    switch (kind) {
      case "github-actions": raw = extractGithubActions(content); break;
      case "kubernetes": raw = extractKubernetes(content); break;
      case "vercel": raw = extractVercel(content); break;
      case "crontab": raw = extractCrontab(content); break;
    }
    const rel = relative(process.cwd(), file) || file;
    for (const r of raw) results.push({ ...r, file: rel, kind });
  }
  return results;
}
