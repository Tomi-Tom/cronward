import { describe, it, expect } from "vitest";
import { auditExpression } from "../src/index.js";
import type { CronOccurrence } from "../src/scan.js";

const NOW = new Date("2026-01-01T00:00:00Z");
const gha: CronOccurrence = {
  expression: "0 0 * * *",
  file: ".github/workflows/ci.yml",
  line: 1,
  kind: "github-actions",
};

describe("auditExpression source-aware rules", () => {
  it("warns about GitHub Actions schedules at the top of the hour", () => {
    const a = auditExpression("0 0 * * *", "UTC", NOW, gha);
    expect(a.findings.map((f) => f.rule)).toContain("gha-on-the-hour");
  });

  it("does not warn when the minute is offset", () => {
    const a = auditExpression("7 0 * * *", "UTC", NOW, gha);
    expect(a.findings.map((f) => f.rule)).not.toContain("gha-on-the-hour");
  });

  it("does not apply the GitHub rule to other sources", () => {
    const k8s: CronOccurrence = { ...gha, kind: "kubernetes" };
    const a = auditExpression("0 0 * * *", "UTC", NOW, k8s);
    expect(a.findings.map((f) => f.rule)).not.toContain("gha-on-the-hour");
  });

  it("returns a parse-error finding for invalid input without throwing", () => {
    const a = auditExpression("99 0 * * *", "UTC", NOW);
    expect(a.parseError).toBeTruthy();
    expect(a.findings[0]!.rule).toBe("parse-error");
  });
});
