import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { mkdtempSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scan } from "../src/scan.js";

let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "cronward-scan-"));
  mkdirSync(join(dir, ".github", "workflows"), { recursive: true });
  writeFileSync(
    join(dir, ".github", "workflows", "ci.yml"),
    `name: CI
on:
  schedule:
    - cron: '0 0 * * *'
    - cron: "30 2 * * 1"
`,
  );
  writeFileSync(
    join(dir, "cronjob.yaml"),
    `apiVersion: batch/v1
kind: CronJob
metadata:
  name: backup
spec:
  schedule: "0 3 * * *"
`,
  );
  writeFileSync(
    join(dir, "vercel.json"),
    `{
  "crons": [
    { "path": "/api/cron", "schedule": "0 5 * * *" }
  ]
}`,
  );
  writeFileSync(
    join(dir, "my.crontab"),
    `# a comment
PATH=/usr/bin
0 4 * * * /usr/bin/backup.sh
@daily /usr/bin/cleanup.sh
`,
  );
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("scan", () => {
  it("finds GitHub Actions cron schedules", () => {
    const occ = scan(dir).filter((o) => o.kind === "github-actions");
    expect(occ.map((o) => o.expression).sort()).toEqual(["0 0 * * *", "30 2 * * 1"]);
  });

  it("finds Kubernetes CronJob schedules", () => {
    const occ = scan(dir).filter((o) => o.kind === "kubernetes");
    expect(occ.map((o) => o.expression)).toEqual(["0 3 * * *"]);
  });

  it("finds vercel.json crons with context", () => {
    const occ = scan(dir).filter((o) => o.kind === "vercel");
    expect(occ[0]!.expression).toBe("0 5 * * *");
    expect(occ[0]!.context).toBe("/api/cron");
  });

  it("finds crontab lines and macros, skipping comments and env", () => {
    const occ = scan(dir).filter((o) => o.kind === "crontab");
    expect(occ.map((o) => o.expression)).toEqual(["0 4 * * *", "@daily"]);
  });

  it("records file and line for each occurrence", () => {
    const occ = scan(dir);
    for (const o of occ) {
      expect(o.line).toBeGreaterThan(0);
      expect(o.file.length).toBeGreaterThan(0);
    }
  });

  it("ignores non-cron schedule:/cron: values and non-CronJob documents", () => {
    const d = mkdtempSync(join(tmpdir(), "cronward-fp-"));
    // A multi-doc YAML: a Deployment with a stray `schedule:` then a CronJob.
    writeFileSync(
      join(d, "multi.yaml"),
      `apiVersion: apps/v1
kind: Deployment
metadata:
  name: web
spec:
  schedule: production
---
apiVersion: batch/v1
kind: CronJob
metadata:
  name: real
spec:
  schedule: "0 2 * * *"
`,
    );
    // A workflow with a non-schedule cron: key elsewhere.
    mkdirSync(join(d, ".github", "workflows"), { recursive: true });
    writeFileSync(
      join(d, ".github", "workflows", "w.yml"),
      `on:
  schedule:
    - cron: '0 0 * * *'
jobs:
  x:
    steps:
      - name: cron: not a schedule
        run: echo hi
`,
    );
    const occ = scan(d);
    const exprs = occ.map((o) => o.expression).sort();
    expect(exprs).toEqual(["0 0 * * *", "0 2 * * *"]);
    rmSync(d, { recursive: true, force: true });
  });
});
