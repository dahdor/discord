import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  requireDiscordToken,
  resolveConfiguredGuildId,
  resolveDiscordToken,
} from "../src/env.ts";

describe("env & user config resolution", () => {
  test("prefers DISCORD_TOKEN over file sources", () => {
    expect(resolveDiscordToken({ DISCORD_TOKEN: "  direct-tok  " })).toBe(
      "direct-tok",
    );
  });

  test("reads DISCORD_TOKEN_FILE and systemd CREDENTIALS_DIRECTORY/discord_token", () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-env-test-"));
    try {
      const tokenPath = join(dir, "discord_token");
      writeFileSync(tokenPath, "file-tok\n", "utf8");

      expect(resolveDiscordToken({ DISCORD_TOKEN_FILE: tokenPath })).toBe(
        "file-tok",
      );
      expect(requireDiscordToken({ CREDENTIALS_DIRECTORY: dir })).toBe(
        "file-tok",
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("falls back to ~/.config/elkin/token and ~/.config/elkin/config.json", () => {
    const home = mkdtempSync(join(tmpdir(), "elkin-home-test-"));
    try {
      const configDir = join(home, ".config", "elkin");
      mkdirSync(configDir, { recursive: true });
      writeFileSync(join(configDir, "token"), "user-tok\n", "utf8");
      writeFileSync(
        join(configDir, "config.json"),
        JSON.stringify({ guildId: "1135372963101822976" }),
        "utf8",
      );

      expect(resolveDiscordToken({}, { homeDir: home })).toBe("user-tok");
      expect(resolveConfiguredGuildId({}, undefined, { homeDir: home })).toBe(
        "1135372963101822976",
      );
      expect(
        resolveConfiguredGuildId({}, "999999999999999999", { homeDir: home }),
      ).toBe("999999999999999999");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("throws cleanly when token is absent", () => {
    const home = mkdtempSync(join(tmpdir(), "elkin-empty-test-"));
    try {
      expect(() => requireDiscordToken({}, { homeDir: home })).toThrow(
        /Missing Discord token/,
      );
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });
});
