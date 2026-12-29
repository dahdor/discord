import { registerGuildProfile, type ServerConfig } from "@dahdor/discord-core";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findServerConfigPath,
  loadGuildConfigsFromDir,
  loadModuleViaBunSubprocess,
  loadRuntimeGuildBotConfigs,
  loadRuntimeGuildConfigs,
  loadServerConfig,
} from "../src/config-loader.ts";

const REPO_ROOT = join(import.meta.dir, "..", "..", "..");
const EXAMPLE_CONFIG_PATH = join(REPO_ROOT, "examples", "community.json");

function makeMinimalConfig(
  guildId: string,
  bot?: ServerConfig["bot"],
): ServerConfig {
  return {
    guildId,
    ...(bot ? { bot } : {}),
    settings: {
      name: `guild-${guildId.slice(-4)}`,
      description: null,
      verificationLevel: 1,
      explicitContentFilter: 2,
      defaultMessageNotifications: 1,
      preferredLocale: "en-US",
      afkChannelId: null,
      afkTimeout: 300,
      systemChannelId: null,
      systemChannelFlags: 0,
      safetyAlertsChannelId: null,
    },
    roles: [],
    categories: [],
    channels: [],
    automod: [],
  };
}

describe("server config loader", () => {
  test("loads examples/community.json directly", async () => {
    const loaded = await loadServerConfig(EXAMPLE_CONFIG_PATH);
    expect(loaded.path).toBe(EXAMPLE_CONFIG_PATH);
    expect(loaded.config.guildId).toBe("100000000000000001");
    expect(loaded.config.bot?.embedColor).toBe("#C8102E");
    expect(loaded.config.bot?.autoRole).toBe("member");
  });

  test("discovers server.json upward from nested working directories", async () => {
    const root = mkdtempSync(join(tmpdir(), "elkin-walk-test-"));
    try {
      const nested = join(root, "a", "b");
      mkdirSync(nested, { recursive: true });
      const cfgPath = join(root, "server.json");
      writeFileSync(
        cfgPath,
        JSON.stringify(makeMinimalConfig("100000000000000010")),
        "utf8",
      );

      expect(findServerConfigPath(undefined, nested, {}, root)).toBe(cfgPath);
      const loaded = await loadServerConfig(undefined, nested, {}, root);
      expect(loaded.config.guildId).toBe("100000000000000010");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("resolves registered guild aliases and default profile from ~/.config/elkin/config.json", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-alias-test-"));
    try {
      const home = join(dir, "home");
      const emptyCwd = join(dir, "empty-cwd");
      const serverJson = join(dir, "alpha.json");
      mkdirSync(emptyCwd, { recursive: true });
      writeFileSync(
        serverJson,
        JSON.stringify(makeMinimalConfig("100000000000000020")),
        "utf8",
      );

      registerGuildProfile(
        "alpha",
        { guildId: "100000000000000020", config: serverJson },
        { homeDir: home, env: {} },
      );

      const byAlias = await loadServerConfig("alpha", emptyCwd, {}, home);
      expect(byAlias.path).toBe(serverJson);
      expect(byAlias.config.guildId).toBe("100000000000000020");

      const byDefault = await loadServerConfig(undefined, emptyCwd, {}, home);
      expect(byDefault.path).toBe(serverJson);
      expect(byDefault.config.guildId).toBe("100000000000000020");

      expect(() =>
        findServerConfigPath("missing-alias", emptyCwd, {}, home),
      ).toThrow(/Server config file or alias not found/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("evaluates a temp .ts server config via bun subprocess fallback", () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-ts-fallback-"));
    try {
      const tsPath = join(dir, "server.ts");
      const cfg = makeMinimalConfig("100000000000000030", {
        embedColor: "#112233",
        autoRole: null,
      });
      writeFileSync(
        tsPath,
        `export const SERVER_CONFIG = ${JSON.stringify(cfg)};\nexport default SERVER_CONFIG;\n`,
        "utf8",
      );

      const evaluated = loadModuleViaBunSubprocess(tsPath) as ServerConfig;
      expect(evaluated.guildId).toBe("100000000000000030");
      expect(evaluated.bot?.embedColor).toBe("#112233");
      expect(evaluated.bot?.autoRole).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("loadGuildConfigsFromDir loads all .json and .ts configs sorted by filename", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-dir-test-"));
    try {
      writeFileSync(
        join(dir, "b-server.json"),
        JSON.stringify(makeMinimalConfig("100000000000000042")),
        "utf8",
      );
      writeFileSync(
        join(dir, "a-server.ts"),
        `export default ${JSON.stringify(makeMinimalConfig("100000000000000041"))};\n`,
        "utf8",
      );
      writeFileSync(join(dir, "README.md"), "# ignored\n", "utf8");

      const configs = await loadGuildConfigsFromDir(dir);
      expect(configs.map((c) => c.config.guildId)).toEqual([
        "100000000000000041",
        "100000000000000042",
      ]);

      await expect(
        loadGuildConfigsFromDir(join(dir, "missing")),
      ).rejects.toThrow(/Configs directory not found/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("loadRuntimeGuildBotConfigs merges user profiles, referenced files, and --configs dir overrides", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-runtime-cfg-"));
    try {
      const home = join(dir, "home");
      const configsDir = join(dir, "configs");
      const profileFile = join(dir, "profile-a.json");
      mkdirSync(configsDir, { recursive: true });

      writeFileSync(
        profileFile,
        JSON.stringify(
          makeMinimalConfig("100000000000000051", {
            embedColor: "#111111",
            autoRole: "member",
            logChannel: "staff/logs",
          }),
        ),
        "utf8",
      );

      registerGuildProfile(
        "alpha",
        {
          guildId: "100000000000000051",
          config: profileFile,
          embedColor: "#222222",
        },
        { homeDir: home, env: {} },
      );

      // Dir override disables autoRole explicitly on guild 51 and adds guild 52
      writeFileSync(
        join(configsDir, "alpha.json"),
        JSON.stringify(
          makeMinimalConfig("100000000000000051", {
            autoRole: null,
          }),
        ),
        "utf8",
      );
      writeFileSync(
        join(configsDir, "beta.json"),
        JSON.stringify(
          makeMinimalConfig("100000000000000052", {
            embedColor: "#7E162B",
            autoRole: "verified",
            inviteLogChannel: "staff/invites",
          }),
        ),
        "utf8",
      );

      const map = await loadRuntimeGuildBotConfigs(configsDir, {}, home);
      expect(map.get("100000000000000051")).toEqual({
        embedColor: "#222222",
        autoRole: null,
        logChannel: "staff/logs",
        inviteLogChannel: undefined,
      });
      expect(map.get("100000000000000052")).toEqual({
        embedColor: "#7E162B",
        autoRole: "verified",
        logChannel: undefined,
        inviteLogChannel: "staff/invites",
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("loadRuntimeGuildConfigs preserves voiceCreators and collects managed channel IDs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-vc-cfg-"));
    try {
      const home = join(dir, "home");
      const configsDir = join(dir, "configs");
      mkdirSync(configsDir, { recursive: true });

      const cfg = makeMinimalConfig("100000000000000060", {
        embedColor: "#C8102E",
        voiceCreators: [
          {
            lobbyChannel: "gaming/create-vc",
            nameTemplate: "vc · {user}",
            userLimit: 6,
            bitrate: 64000,
          },
        ],
      });
      cfg.categories = [
        { id: "200000000000000001", name: "gaming", position: 0 },
      ];
      cfg.channels = [
        {
          id: "200000000000000010",
          name: "create-vc",
          type: 2,
          category: "gaming",
          position: 0,
        },
      ];

      writeFileSync(
        join(configsDir, "gaming.json"),
        JSON.stringify(cfg),
        "utf8",
      );

      const { botConfigsByGuild, managedChannelIdsByGuild } =
        await loadRuntimeGuildConfigs(configsDir, {}, home);

      expect(
        botConfigsByGuild.get("100000000000000060")?.voiceCreators,
      ).toEqual([
        {
          lobbyChannel: "gaming/create-vc",
          nameTemplate: "vc · {user}",
          userLimit: 6,
          bitrate: 64000,
        },
      ]);
      expect(managedChannelIdsByGuild.get("100000000000000060")).toEqual(
        new Set(["200000000000000001", "200000000000000010"]),
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
