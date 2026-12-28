import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadEnv,
  requireDiscordToken,
  resolveDiscordToken,
} from "../src/env.ts";
import { GUILD_ID } from "../src/server.ts";

describe("resolveDiscordToken / loadEnv", () => {
  test("reads direct DISCORD_TOKEN env var first", () => {
    expect(resolveDiscordToken({ DISCORD_TOKEN: "  direct-tok  " })).toBe(
      "direct-tok",
    );
  });

  test("boots with only systemd CREDENTIALS_DIRECTORY/discord_token and defaults guildId", () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-env-"));
    try {
      const tokenPath = join(dir, "discord_token");
      writeFileSync(tokenPath, "file-tok\n", "utf8");

      expect(resolveDiscordToken({ DISCORD_TOKEN_FILE: tokenPath })).toBe(
        "file-tok",
      );
      expect(requireDiscordToken({ CREDENTIALS_DIRECTORY: dir })).toBe(
        "file-tok",
      );

      const loaded = loadEnv({ CREDENTIALS_DIRECTORY: dir });
      expect(loaded).toEqual({ token: "file-tok", guildId: GUILD_ID });

      const overridden = loadEnv({
        CREDENTIALS_DIRECTORY: dir,
        DISCORD_GUILD_ID: "999999999999999999",
      });
      expect(overridden.guildId).toBe("999999999999999999");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("throws cleanly when token is absent", () => {
    expect(() => loadEnv({})).toThrow(/Missing Discord token/);
  });
});
