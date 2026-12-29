import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  loadUserConfig,
  registerGuildProfile,
  requireDiscordToken,
  resolveConfiguredGuildId,
  resolveDiscordToken,
  resolveGuildTarget,
  saveDiscordToken,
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

  test("saveDiscordToken stores trimmed token and rejects empty input", () => {
    const home = mkdtempSync(join(tmpdir(), "elkin-save-tok-"));
    try {
      expect(() => saveDiscordToken("   ", {}, { homeDir: home })).toThrow(
        /cannot be empty/,
      );

      const tokenPath = saveDiscordToken(
        "  saved-tok  ",
        {},
        { homeDir: home },
      );
      expect(tokenPath).toBe(join(home, ".config", "elkin", "token"));
      expect(resolveDiscordToken({}, { homeDir: home })).toBe("saved-tok");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("falls back to ~/.config/elkin/token and legacy single-guild config.json", () => {
    const home = mkdtempSync(join(tmpdir(), "elkin-home-test-"));
    try {
      const configDir = join(home, ".config", "elkin");
      mkdirSync(configDir, { recursive: true });
      writeFileSync(join(configDir, "token"), "user-tok\n", "utf8");
      writeFileSync(
        join(configDir, "config.json"),
        JSON.stringify({ guildId: "100000000000000001" }),
        "utf8",
      );

      expect(resolveDiscordToken({}, { homeDir: home })).toBe("user-tok");
      expect(resolveConfiguredGuildId({}, undefined, { homeDir: home })).toBe(
        "100000000000000001",
      );
      expect(
        resolveConfiguredGuildId({}, "999999999999999999", { homeDir: home }),
      ).toBe("999999999999999999");
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("registerGuildProfile manages multi-guild profiles and default alias selection", () => {
    const home = mkdtempSync(join(tmpdir(), "elkin-profiles-test-"));
    try {
      registerGuildProfile(
        "alpha",
        {
          guildId: "100000000000000001",
          config: "/tmp/alpha.json",
          embedColor: "#7E162B",
          autoRole: "member",
        },
        { homeDir: home, env: {} },
      );

      // First registered profile automatically becomes default
      let cfg = loadUserConfig({}, { homeDir: home });
      expect(cfg.default).toBe("alpha");
      expect(cfg.guilds?.alpha).toEqual({
        guildId: "100000000000000001",
        config: "/tmp/alpha.json",
        embedColor: "#7E162B",
        autoRole: "member",
      });

      // Second profile does not overwrite default unless setDefault is true
      registerGuildProfile(
        "beta",
        {
          guildId: "100000000000000002",
          autoRole: null,
        },
        { homeDir: home, env: {} },
      );
      cfg = loadUserConfig({}, { homeDir: home });
      expect(cfg.default).toBe("alpha");
      expect(cfg.guilds?.beta?.autoRole).toBeNull();

      registerGuildProfile(
        "beta",
        {
          guildId: "100000000000000002",
          autoRole: null,
          embedColor: "#1D4ED8",
          voiceCreators: [
            {
              lobbyChannel: "gaming/create-vc",
              nameTemplate: "{user}",
              userLimit: 6,
            },
          ],
        },
        { homeDir: home, env: {}, setDefault: true },
      );
      cfg = loadUserConfig({}, { homeDir: home });
      expect(cfg.default).toBe("beta");
      expect(cfg.guilds?.beta?.embedColor).toBe("#1D4ED8");
      expect(cfg.guilds?.beta?.voiceCreators).toEqual([
        {
          lobbyChannel: "gaming/create-vc",
          nameTemplate: "{user}",
          userLimit: 6,
        },
      ]);
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("resolveGuildTarget resolves aliases, Snowflakes, env overrides, defaults, and rejects unknown aliases", () => {
    const home = mkdtempSync(join(tmpdir(), "elkin-target-test-"));
    try {
      registerGuildProfile(
        "alpha",
        { guildId: "100000000000000001", embedColor: "#C8102E" },
        { homeDir: home, env: {} },
      );
      registerGuildProfile(
        "beta",
        { guildId: "100000000000000002", embedColor: "#3B82F6" },
        { homeDir: home, env: {} },
      );

      // Default alias
      expect(resolveGuildTarget({}, undefined, { homeDir: home })).toEqual({
        guildId: "100000000000000001",
        alias: "alpha",
        profile: { guildId: "100000000000000001", embedColor: "#C8102E" },
      });

      // Explicit alias
      expect(resolveGuildTarget({}, "beta", { homeDir: home })).toEqual({
        guildId: "100000000000000002",
        alias: "beta",
        profile: { guildId: "100000000000000002", embedColor: "#3B82F6" },
      });

      // Reverse lookup by Snowflake matching a registered profile
      expect(
        resolveGuildTarget({}, "100000000000000002", { homeDir: home }),
      ).toEqual({
        guildId: "100000000000000002",
        alias: "beta",
        profile: { guildId: "100000000000000002", embedColor: "#3B82F6" },
      });

      // Unregistered valid Snowflake
      expect(
        resolveGuildTarget({}, "999999999999999999", { homeDir: home }),
      ).toEqual({
        guildId: "999999999999999999",
      });

      // Env var supports alias lookup
      expect(
        resolveGuildTarget({ DISCORD_GUILD_ID: "beta" }, undefined, {
          homeDir: home,
        }),
      ).toEqual({
        guildId: "100000000000000002",
        alias: "beta",
        profile: { guildId: "100000000000000002", embedColor: "#3B82F6" },
      });

      // Unknown alias throws helpful error listing known aliases
      expect(() => resolveGuildTarget({}, "gamma", { homeDir: home })).toThrow(
        /Known aliases: alpha, beta/,
      );
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  test("rejects out-of-range userLimit and bitrate in user config voiceCreators while accepting schema bounds", () => {
    const home = mkdtempSync(join(tmpdir(), "elkin-vc-bounds-test-"));
    try {
      const configDir = join(home, ".config", "elkin");
      mkdirSync(configDir, { recursive: true });
      writeFileSync(
        join(configDir, "config.json"),
        JSON.stringify({
          guilds: {
            test: {
              guildId: "100000000000000001",
              voiceCreators: [
                {
                  lobbyChannel: "gaming/min-valid",
                  userLimit: 0,
                  bitrate: 8_000,
                },
                {
                  lobbyChannel: "gaming/max-valid",
                  userLimit: 99,
                  bitrate: 384_000,
                },
                {
                  lobbyChannel: "gaming/too-low",
                  userLimit: -1,
                  bitrate: 7_999,
                },
                {
                  lobbyChannel: "gaming/too-high",
                  userLimit: 100,
                  bitrate: 384_001,
                },
                {
                  lobbyChannel: "gaming/non-int",
                  userLimit: 4.5,
                  bitrate: 64_000.5,
                },
              ],
            },
          },
        }),
        "utf8",
      );

      const cfg = loadUserConfig({}, { homeDir: home });
      expect(cfg.guilds?.test?.voiceCreators).toEqual([
        { lobbyChannel: "gaming/min-valid", userLimit: 0, bitrate: 8_000 },
        { lobbyChannel: "gaming/max-valid", userLimit: 99, bitrate: 384_000 },
        { lobbyChannel: "gaming/too-low" },
        { lobbyChannel: "gaming/too-high" },
        { lobbyChannel: "gaming/non-int" },
      ]);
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
