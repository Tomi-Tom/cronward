import { describe, it, expect } from "vitest";
import { parseCron } from "../src/parse.js";
import { explain } from "../src/explain.js";

const e = (cron: string) => explain(parseCron(cron));

describe("explain", () => {
  it("describes a fixed time", () => {
    expect(e("30 2 * * *")).toBe("at 02:30");
  });

  it("describes every minute", () => {
    expect(e("* * * * *")).toBe("every minute");
  });

  it("describes a minute step", () => {
    expect(e("*/15 * * * *")).toBe("every 15 minutes, every hour");
  });

  it("uses correct ordinals including 11th-13th and 21st-31st", () => {
    expect(e("0 0 1 * *")).toContain("1st");
    expect(e("0 0 2 * *")).toContain("2nd");
    expect(e("0 0 3 * *")).toContain("3rd");
    expect(e("0 0 11 * *")).toContain("11th");
    expect(e("0 0 12 * *")).toContain("12th");
    expect(e("0 0 13 * *")).toContain("13th");
    expect(e("0 0 21 * *")).toContain("21st");
    expect(e("0 0 23 * *")).toContain("23rd");
    expect(e("0 0 31 * *")).toContain("31st");
  });

  it("describes weekday ranges", () => {
    expect(e("0 9 * * 1-5")).toBe(
      "at 09:00, on Monday, Tuesday, Wednesday, Thursday, and Friday",
    );
  });

  it("describes dom+dow with OR semantics", () => {
    expect(e("0 0 15 * 1")).toContain("or on Monday");
  });
});
