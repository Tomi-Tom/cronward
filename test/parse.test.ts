import { describe, it, expect } from "vitest";
import { parseCron, CronParseError, MAX_DAY_IN_MONTH } from "../src/parse.js";

describe("parseCron", () => {
  it("parses a simple expression", () => {
    const p = parseCron("30 2 * * *");
    expect(p.minute.values).toEqual([30]);
    expect(p.hour.values).toEqual([2]);
    expect(p.dom.wildcard).toBe(true);
    expect(p.month.wildcard).toBe(true);
    expect(p.dow.wildcard).toBe(true);
  });

  it("expands ranges and steps", () => {
    expect(parseCron("0-4 * * * *").minute.values).toEqual([0, 1, 2, 3, 4]);
    expect(parseCron("*/15 * * * *").minute.values).toEqual([0, 15, 30, 45]);
    expect(parseCron("0 9-17/4 * * *").hour.values).toEqual([9, 13, 17]);
  });

  it("expands lists", () => {
    expect(parseCron("0 0 1,15 * *").dom.values).toEqual([1, 15]);
  });

  it("resolves month and day names", () => {
    expect(parseCron("0 0 1 JAN *").month.values).toEqual([1]);
    expect(parseCron("0 0 * * MON-FRI").dow.values).toEqual([1, 2, 3, 4, 5]);
  });

  it("normalizes day-of-week 7 to 0 (Sunday)", () => {
    const p = parseCron("0 0 * * 7");
    expect(p.dow.values).toEqual([0]);
    expect(p.notes.some((n) => /normalized/.test(n))).toBe(true);
  });

  it("expands @macros", () => {
    const p = parseCron("@daily");
    expect(p.macro).toBe("@daily");
    expect(p.minute.values).toEqual([0]);
    expect(p.hour.values).toEqual([0]);
  });

  it("rejects out-of-range values", () => {
    expect(() => parseCron("60 * * * *")).toThrow(CronParseError);
    expect(() => parseCron("* 24 * * *")).toThrow(CronParseError);
    expect(() => parseCron("* * * 13 *")).toThrow(CronParseError);
    expect(() => parseCron("* * * * 8")).toThrow(CronParseError);
  });

  it("rejects bad steps", () => {
    expect(() => parseCron("*/0 * * * *")).toThrow(CronParseError);
  });

  it("supports wrap-around ranges (Vixie cron)", () => {
    // 55-5 covers 55..59 and 0..5.
    expect(parseCron("55-5 * * * *").minute.values).toEqual([0, 1, 2, 3, 4, 5, 55, 56, 57, 58, 59]);
    // FRI-MON covers Fri, Sat, Sun, Mon (5,6,0,1).
    expect(parseCron("0 0 * * FRI-MON").dow.values).toEqual([0, 1, 5, 6]);
    // NOV-FEB covers Nov, Dec, Jan, Feb.
    expect(parseCron("0 0 1 NOV-FEB *").month.values).toEqual([1, 2, 11, 12]);
  });

  it("rejects wrong field counts and 6-field cron", () => {
    expect(() => parseCron("* * * *")).toThrow(/5 fields/);
    expect(() => parseCron("* * * * * *")).toThrow(/not standard POSIX/);
  });

  it("rejects @reboot as non-time-based", () => {
    expect(() => parseCron("@reboot")).toThrow(/reboot/);
  });

  it("accepts a bare value with step as from-value-to-max", () => {
    expect(parseCron("5/20 * * * *").minute.values).toEqual([5, 25, 45]);
  });

  it("expands a wildcard day-of-week to 0-6 without a spurious 7-normalization note", () => {
    const p = parseCron("0 0 * * *");
    expect(p.dow.values).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(p.notes).toEqual([]);
  });
});

describe("MAX_DAY_IN_MONTH", () => {
  it("holds the maximum possible day for each month (Feb = 29 for leap years)", () => {
    expect(MAX_DAY_IN_MONTH).toEqual([31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]);
  });
});
