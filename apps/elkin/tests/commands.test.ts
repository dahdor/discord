import { describe, expect, test } from "bun:test";
import { PermissionFlagsBits } from "discord-api-types/v10";
import { formatUptime, SLASH_COMMANDS } from "../src/commands.ts";

describe("slash commands", () => {
  test("locks every admin slash command to Administrator permission", () => {
    const adminBits = PermissionFlagsBits.Administrator.toString();
    expect(SLASH_COMMANDS.map((c) => c.name)).toEqual([
      "say",
      "embed",
      "status",
    ]);
    for (const cmd of SLASH_COMMANDS) {
      expect(cmd.default_member_permissions).toBe(adminBits);
    }
  });

  test("formats uptime concisely", () => {
    expect(formatUptime(42_000)).toBe("42s");
    expect(formatUptime(3_665_000)).toBe("1h 1m 5s");
    expect(formatUptime(90_061_000)).toBe("1d 1h 1m 1s");
  });
});
