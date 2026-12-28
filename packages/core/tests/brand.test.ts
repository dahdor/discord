import { describe, expect, test } from "bun:test";
import { BRAND, elkinEmbed, formatHexColor, parseColor } from "../src/brand.ts";

describe("brand color & embed helpers", () => {
  test("parseColor accepts hex strings, numeric integers, zero, and fallbacks", () => {
    expect(parseColor(undefined)).toBe(BRAND.crimson);
    expect(parseColor(undefined, 0)).toBe(0);
    expect(parseColor("   ", 0x123456)).toBe(0x123456);
    expect(parseColor("0")).toBe(0);
    expect(parseColor(0)).toBe(0);
    expect(parseColor(0xffffff)).toBe(0xffffff);
    expect(parseColor("#7E162B")).toBe(0x7e162b);
    expect(parseColor("0x7e162b")).toBe(0x7e162b);
    expect(parseColor("c8102e")).toBe(0xc8102e);
  });

  test("parseColor rejects invalid hex strings and out-of-range numbers", () => {
    expect(() => parseColor("#fff")).toThrow(/Invalid hex color/);
    expect(() => parseColor("crimson")).toThrow(/Invalid hex color/);
    expect(() => parseColor(-1)).toThrow(/Invalid numeric color/);
    expect(() => parseColor(0x1000000)).toThrow(/Invalid numeric color/);
    expect(() => parseColor(12.5)).toThrow(/Invalid numeric color/);
  });

  test("formatHexColor formats 6-digit uppercase hex with leading zeros", () => {
    expect(formatHexColor(0)).toBe("#000000");
    expect(formatHexColor(0x00ab0f)).toBe("#00AB0F");
    expect(formatHexColor(BRAND.crimson)).toBe("#C8102E");
  });

  test("elkinEmbed builds embeds with default or overridden color and optional footer", () => {
    expect(elkinEmbed({ title: "Status", description: "Nominal" })).toEqual({
      title: "Status",
      description: "Nominal",
      color: BRAND.crimson,
      footer: undefined,
    });

    expect(
      elkinEmbed({
        title: "Notice",
        description: "Body",
        color: "#7E162B",
        footer: "elkin",
      }),
    ).toEqual({
      title: "Notice",
      description: "Body",
      color: 0x7e162b,
      footer: { text: "elkin" },
    });
  });
});
