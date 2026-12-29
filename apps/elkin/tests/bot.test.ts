import type { GuildBotConfig } from "@dahdor/discord-core";
import { describe, expect, test } from "bun:test";
import { ChannelType } from "discord-api-types/v10";
import {
  GatewayIntentBits,
  type Guild,
  type GuildBasedChannel,
} from "discord.js";
import { computeGatewayIntents, resolveGuildLogChannel } from "../src/bot.ts";

describe("computeGatewayIntents", () => {
  test("returns minimal intents when no guild configures logging", () => {
    expect(computeGatewayIntents(new Map())).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
    ]);

    const disabled = new Map<string, GuildBotConfig>([
      [
        "100000000000000001",
        {
          embedColor: "#C8102E",
          autoRole: "member",
          logChannel: null,
          inviteLogChannel: "   ",
        },
      ],
    ]);
    expect(computeGatewayIntents(disabled)).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
    ]);
  });

  test("adds GuildMessages and MessageContent when any guild sets logChannel", () => {
    const configs = new Map<string, GuildBotConfig>([
      ["100000000000000001", { logChannel: "staff/logs" }],
      ["100000000000000002", { logChannel: null }],
    ]);

    expect(computeGatewayIntents(configs)).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ]);
  });

  test("adds GuildInvites when any guild sets inviteLogChannel", () => {
    const configs = new Map<string, GuildBotConfig>([
      ["100000000000000001", { inviteLogChannel: "staff/invites" }],
    ]);

    expect(computeGatewayIntents(configs)).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildInvites,
    ]);
  });

  test("adds GuildVoiceStates when any guild configures non-empty voiceCreators", () => {
    const emptyRules = new Map<string, GuildBotConfig>([
      ["100000000000000001", { voiceCreators: [] }],
    ]);
    expect(computeGatewayIntents(emptyRules)).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
    ]);

    const active = new Map<string, GuildBotConfig>([
      [
        "100000000000000001",
        { voiceCreators: [{ lobbyChannel: "gaming/create-vc" }] },
      ],
    ]);
    expect(computeGatewayIntents(active)).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildVoiceStates,
    ]);
  });

  test("combines intents without duplicates across multiple guilds", () => {
    const configs = new Map<string, GuildBotConfig>([
      ["100000000000000001", { logChannel: "staff/logs" }],
      [
        "100000000000000002",
        {
          logChannel: "200000000000000021",
          inviteLogChannel: "invites",
          voiceCreators: [{ lobbyChannel: "gaming/create-vc" }],
        },
      ],
    ]);

    expect(computeGatewayIntents(configs)).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildInvites,
      GatewayIntentBits.GuildVoiceStates,
    ]);
  });
});

describe("resolveGuildLogChannel", () => {
  function makeMockGuild(): Pick<Guild, "id" | "channels"> {
    const staffCat = {
      id: "200000000000000003",
      name: "staff",
      type: ChannelType.GuildCategory,
      parentId: null,
    };
    const logsText = {
      id: "200000000000000021",
      name: "logs",
      type: ChannelType.GuildText,
      parentId: staffCat.id,
      send: async () => ({ id: "900000000000000001" }),
    };
    const forumChannel = {
      id: "200000000000000022",
      name: "forum",
      type: ChannelType.GuildForum,
      parentId: staffCat.id,
    };

    const map = new Map<string, GuildBasedChannel>([
      [staffCat.id, staffCat as unknown as GuildBasedChannel],
      [logsText.id, logsText as unknown as GuildBasedChannel],
      [forumChannel.id, forumChannel as unknown as GuildBasedChannel],
    ]);

    return {
      id: "100000000000000001",
      channels: { cache: map },
    } as unknown as Pick<Guild, "id" | "channels">;
  }

  test("resolves category/channel path and Snowflake ID to sendable channel", () => {
    const guild = makeMockGuild();
    const warnings: string[] = [];

    expect(
      resolveGuildLogChannel(guild, "staff/logs", (m) => warnings.push(m))?.id,
    ).toBe("200000000000000021");
    expect(
      resolveGuildLogChannel(guild, "200000000000000021", (m) =>
        warnings.push(m),
      )?.id,
    ).toBe("200000000000000021");
    expect(warnings).toEqual([]);
  });

  test("returns null and warns cleanly for missing or non-sendable channels", () => {
    const guild = makeMockGuild();
    const warnings: string[] = [];

    expect(
      resolveGuildLogChannel(guild, "staff/missing", (m) => warnings.push(m)),
    ).toBeNull();
    expect(
      resolveGuildLogChannel(guild, "staff/forum", (m) => warnings.push(m)),
    ).toBeNull();
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toContain("100000000000000001");
    expect(warnings[1]).toContain("not sendable");
  });
});
