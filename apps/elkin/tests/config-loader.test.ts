import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  findServerConfigPath,
  loadModuleViaBunSubprocess,
  loadServerConfig,
} from "../src/config-loader.ts";

describe("server config loader", () => {
  test("discovers and loads root server.ts from nested working directories", async () => {
    const repoRoot = join(import.meta.dir, "..", "..", "..");
    const nested = join(repoRoot, "apps", "elkin");
    const found = findServerConfigPath(undefined, nested);
    expect(found).toBe(join(repoRoot, "server.ts"));

    const loaded = await loadServerConfig(undefined, nested);
    expect(loaded.config.guildId).toBe("1135372963101822976");
  });

  test("evaluates root server.ts via bun subprocess fallback (used by AOT binaries)", () => {
    const repoRoot = join(import.meta.dir, "..", "..", "..");
    const evaluated = loadModuleViaBunSubprocess(
      join(repoRoot, "server.ts"),
    ) as { guildId: string };
    expect(evaluated.guildId).toBe("1135372963101822976");
  });

  test("loads JSON server configs directly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-cfg-test-"));
    try {
      const cfgPath = join(dir, "server.json");
      writeFileSync(
        cfgPath,
        JSON.stringify({
          guildId: "100000000000000001",
          settings: {
            name: "test",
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
        }),
        "utf8",
      );

      const loaded = await loadServerConfig(cfgPath);
      expect(loaded.config.guildId).toBe("100000000000000001");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
