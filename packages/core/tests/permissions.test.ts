import { describe, expect, test } from "bun:test";
import { PermissionFlagsBits } from "discord-api-types/v10";
import {
  bitfieldToPermissionNames,
  normalizePermissions,
  type PermissionName,
} from "../src/permissions.ts";

describe("permissions helpers", () => {
  test("normalizePermissions handles undefined, empty, numeric, single name, and name arrays", () => {
    expect(normalizePermissions(undefined)).toBe("0");
    expect(normalizePermissions("")).toBe("0");
    expect(normalizePermissions("   ")).toBe("0");
    expect(normalizePermissions("0")).toBe("0");
    expect(normalizePermissions("0008")).toBe("8");
    expect(normalizePermissions("Administrator")).toBe(
      PermissionFlagsBits.Administrator.toString(),
    );
    expect(
      normalizePermissions([
        "ViewChannel",
        "SendMessages",
        "ReadMessageHistory",
      ]),
    ).toBe(
      (
        PermissionFlagsBits.ViewChannel |
        PermissionFlagsBits.SendMessages |
        PermissionFlagsBits.ReadMessageHistory
      ).toString(),
    );
  });

  test("normalizePermissions throws on invalid strings or unknown permission names", () => {
    expect(() => normalizePermissions("NotAPermission")).toThrow(
      /Invalid permission value/,
    );
    expect(() =>
      normalizePermissions(["ViewChannel", "MadeUpFlag" as PermissionName]),
    ).toThrow(/Unknown Discord permission name/);
  });

  test("bitfieldToPermissionNames decodes strings and bigints sorted alphabetically and round-trips", () => {
    expect(bitfieldToPermissionNames(undefined)).toEqual([]);
    expect(bitfieldToPermissionNames("0")).toEqual([]);
    expect(bitfieldToPermissionNames(0n)).toEqual([]);

    const combined =
      PermissionFlagsBits.ViewChannel |
      PermissionFlagsBits.SendMessages |
      PermissionFlagsBits.AddReactions;

    const names = bitfieldToPermissionNames(combined);
    expect(names).toEqual(["AddReactions", "SendMessages", "ViewChannel"]);
    expect(bitfieldToPermissionNames(combined.toString())).toEqual(names);
    expect(normalizePermissions(names)).toBe(combined.toString());
  });
});
