import { describe, it, expect } from "vitest";
import { parseCron } from "../src/parse.js";
import { nextRuns, wallToUtc } from "../src/schedule.js";

const NOW = new Date("2026-01-01T00:00:00Z");

describe("nextRuns", () => {
  it("computes a daily UTC run", () => {
    const runs = nextRuns(parseCron("30 2 * * *"), "UTC", 3, NOW);
    expect(runs).toHaveLength(3);
    expect(runs[0]!.date.toISOString()).toBe("2026-01-01T02:30:00.000Z");
    expect(runs[1]!.date.toISOString()).toBe("2026-01-02T02:30:00.000Z");
  });

  it("honors a timezone offset", () => {
    // 09:00 in New York (EST, UTC-5) on Jan 2 = 14:00 UTC.
    const runs = nextRuns(parseCron("0 9 * * *"), "America/New_York", 1, NOW);
    expect(runs[0]!.date.toISOString()).toBe("2026-01-01T14:00:00.000Z");
  });

  it("matches weekday schedules", () => {
    // 2026-01-01 is a Thursday; first Monday at 00:00 is Jan 5.
    const runs = nextRuns(parseCron("0 0 * * 1"), "UTC", 1, NOW);
    expect(runs[0]!.date.toISOString()).toBe("2026-01-05T00:00:00.000Z");
  });
});

describe("wallToUtc DST detection", () => {
  it("marks a spring-forward gap as skipped", () => {
    const r = wallToUtc(
      { year: 2026, month: 3, day: 8, hour: 2, minute: 30 },
      "America/New_York",
    );
    expect(r.dst).toBe("skipped");
  });

  it("marks a fall-back overlap as ambiguous", () => {
    // 2026-11-01 fall-back: 02:00 -> 01:00, so 01:30 occurs twice.
    const r = wallToUtc(
      { year: 2026, month: 11, day: 1, hour: 1, minute: 30 },
      "America/New_York",
    );
    expect(r.dst).toBe("ambiguous");
  });

  it("marks a normal time as normal", () => {
    const r = wallToUtc(
      { year: 2026, month: 6, day: 15, hour: 12, minute: 0 },
      "America/New_York",
    );
    expect(r.dst).toBe("normal");
  });
});
