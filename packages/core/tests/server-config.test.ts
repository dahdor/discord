import { describe, expect, test } from "bun:test";
import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
} from "discord-api-types/v10";
import { ROLE_IDS, SERVER_CONFIG } from "../src/server.ts";

const SNOWFLAKE_RE = /^\d{17,20}$/;

describe("SERVER_CONFIG invariants", () => {
  test("all configured Snowflake IDs are valid and unique", () => {
    expect(SERVER_CONFIG.guildId).toMatch(SNOWFLAKE_RE);

    const roleIds = SERVER_CONFIG.roles
      .map((r) => r.id)
      .filter(Boolean) as string[];
    expect(new Set(roleIds).size).toBe(roleIds.length);
    for (const id of roleIds) expect(id).toMatch(SNOWFLAKE_RE);
    for (const id of Object.values(ROLE_IDS)) {
      expect(roleIds).toContain(id);
    }

    const channelIds = [
      ...SERVER_CONFIG.categories.map((c) => c.id),
      ...SERVER_CONFIG.channels.map((c) => c.id),
    ].filter(Boolean) as string[];
    expect(new Set(channelIds).size).toBe(channelIds.length);
    for (const id of channelIds) expect(id).toMatch(SNOWFLAKE_RE);

    const automodIds = SERVER_CONFIG.automod.map((r) => r.id);
    expect(new Set(automodIds).size).toBe(automodIds.length);
    for (const id of automodIds) expect(id).toMatch(SNOWFLAKE_RE);
  });

  test("referential integrity: categories, overwrite targets, and settings channel IDs resolve", () => {
    const categoryNames = new Set(SERVER_CONFIG.categories.map((c) => c.name));
    const roleNames = new Set([
      "@everyone",
      ...SERVER_CONFIG.roles.map((r) => r.name),
    ]);
    const channelIds = new Set(
      SERVER_CONFIG.channels.map((c) => c.id).filter(Boolean),
    );

    for (const ch of SERVER_CONFIG.channels) {
      if (ch.category) {
        expect(categoryNames.has(ch.category)).toBe(true);
      }
      for (const ow of ch.overwrites ?? []) {
        expect(ow.type).toBe(OverwriteType.Role);
        expect(roleNames.has(ow.target) || SNOWFLAKE_RE.test(ow.target)).toBe(
          true,
        );
      }
    }

    if (SERVER_CONFIG.settings.systemChannelId) {
      expect(channelIds.has(SERVER_CONFIG.settings.systemChannelId)).toBe(true);
    }
    if (SERVER_CONFIG.settings.safetyAlertsChannelId) {
      expect(channelIds.has(SERVER_CONFIG.settings.safetyAlertsChannelId)).toBe(
        true,
      );
    }
  });

  test("every voice channel uses 64 kbps bitrate", () => {
    const voiceChannels = SERVER_CONFIG.channels.filter(
      (c) => c.type === ChannelType.GuildVoice,
    );
    expect(voiceChannels.length).toBeGreaterThan(0);
    for (const vc of voiceChannels) {
      expect(vc.bitrate).toBe(64_000);
    }
  });

  test("private categories and their channels deny @everyone ViewChannel", () => {
    const privateCategoryNames = new Set(["┆🔒・privado", "┆🧊・chafoland"]);

    for (const cat of SERVER_CONFIG.categories.filter((c) =>
      privateCategoryNames.has(c.name),
    )) {
      const everyone = cat.overwrites?.find((ow) => ow.target === "@everyone");
      expect(everyone).toBeDefined();
      expect(
        (BigInt(everyone!.deny ?? "0") & PermissionFlagsBits.ViewChannel) !==
          0n,
      ).toBe(true);
    }

    for (const ch of SERVER_CONFIG.channels.filter(
      (c) => c.category && privateCategoryNames.has(c.category),
    )) {
      const everyone = ch.overwrites?.find((ow) => ow.target === "@everyone");
      expect(everyone).toBeDefined();
      expect(
        (BigInt(everyone!.deny ?? "0") & PermissionFlagsBits.ViewChannel) !==
          0n,
      ).toBe(true);
    }
  });
});
