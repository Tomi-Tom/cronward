import { describe, it, expect } from "vitest";
import { parseCron } from "../src/parse.js";
import { audit } from "../src/lint.js";

const NOW = new Date("2026-01-01T00:00:00Z");
const ruleSet = (cron: string, tz = "UTC") =>
  audit(parseCron(cron), tz, NOW).findings.map((f) => f.rule);

describe("never-fires rule", () => {
  it("flags Feb 30", () => {
    expect(ruleSet("0 0 30 2 *")).toContain("never-fires");
  });

  it("flags day 31 in a 30-day month", () => {
    expect(ruleSet("0 0 31 4 *")).toContain("never-fires");
  });

  it("does NOT flag a valid day/month", () => {
    expect(ruleSet("0 0 28 2 *")).not.toContain("never-fires");
    expect(ruleSet("0 0 29 2 *")).not.toContain("never-fires"); // leap years exist
  });

  it("does NOT flag Feb 30 when day-of-week is also set (OR semantics)", () => {
    // With a restricted dow, the job can still fire on the matching weekday.
    expect(ruleSet("0 0 30 2 1")).not.toContain("never-fires");
  });

  it("does NOT flag a plain daily schedule", () => {
    expect(ruleSet("0 0 * * *")).not.toContain("never-fires");
  });
});

describe("frequency rule", () => {
  it("flags every-minute schedules", () => {
    expect(ruleSet("* * * * *")).toContain("high-frequency");
  });

  it("does not flag a daily schedule", () => {
    expect(ruleSet("0 0 * * *")).not.toContain("high-frequency");
  });
});

describe("DST rule (America/New_York)", () => {
  it("flags a 02:30 daily run as a spring-forward trap", () => {
    // 2026 US spring-forward: 2026-03-08, 02:00 -> 03:00 (02:30 does not exist).
    const rules = ruleSet("30 2 * * *", "America/New_York");
    expect(rules).toContain("dst-skipped");
  });

  it("does NOT flag a noon daily run", () => {
    const rules = ruleSet("0 12 * * *", "America/New_York");
    expect(rules).not.toContain("dst-skipped");
    expect(rules).not.toContain("dst-ambiguous");
  });

  it("does NOT flag DST traps when timezone is UTC", () => {
    const rules = ruleSet("30 2 * * *", "UTC");
    expect(rules).not.toContain("dst-skipped");
    expect(rules).not.toContain("dst-ambiguous");
  });
});
