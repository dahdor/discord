import { describe, expect, test } from "bun:test";
import {
  AutoModerationActionType,
  AutoModerationRuleEventType,
  AutoModerationRuleTriggerType,
  ChannelType,
  GuildDefaultMessageNotifications,
  GuildExplicitContentFilter,
  GuildVerificationLevel,
  Locale,
  OverwriteType,
  PermissionFlagsBits,
  type APIGuild,
  type APIRole,
} from "discord-api-types/v10";
import { planServerChanges } from "../src/diff.ts";
import { snapshotToServerConfig } from "../src/init.ts";
import type { LiveChannel, LiveGuildSnapshot } from "../src/types.ts";

const MEMBER_OVERWRITE_TYPE = 1 as OverwriteType;

function makeRole(
  overrides: Partial<APIRole> & Pick<APIRole, "id" | "name" | "position">,
): APIRole {
  return {
    color: 0,
    colors: {
      primary_color: overrides.color ?? 0,
      secondary_color: null,
      tertiary_color: null,
    },
    hoist: false,
    icon: null,
    unicode_emoji: null,
    permissions: "0",
    managed: false,
    mentionable: false,
    flags: 0,
    ...overrides,
  };
}

function makeSnapshot(): LiveGuildSnapshot {
  const guild = {
    id: "100000000000000001",
    name: "Example Guild",
    description: "Server description",
    owner_id: "800000000000000001",
    afk_channel_id: null,
    afk_timeout: 300,
    system_channel_id: "200000000000000010",
    system_channel_flags: 12,
    verification_level: GuildVerificationLevel.Low,
    default_message_notifications:
      GuildDefaultMessageNotifications.OnlyMentions,
    explicit_content_filter: GuildExplicitContentFilter.AllMembers,
    preferred_locale: Locale.EnglishUS,
    safety_alerts_channel_id: null,
  } as unknown as APIGuild;

  return {
    bot: {
      id: "900000000000000001",
      username: "elkin",
      discriminator: "0",
      global_name: null,
      avatar: null,
    },
    guild,
    roles: [
      makeRole({ id: "100000000000000001", name: "@everyone", position: 0 }),
      makeRole({
        id: "300000000000000002",
        name: "member",
        position: 1,
        color: 0,
        permissions: (
          PermissionFlagsBits.ViewChannel | PermissionFlagsBits.SendMessages
        ).toString(),
      }),
      makeRole({
        id: "300000000000000099",
        name: "elkin",
        position: 4,
        managed: true,
        permissions: PermissionFlagsBits.Administrator.toString(),
        tags: { bot_id: "900000000000000001" },
      }),
      makeRole({
        id: "300000000000000001",
        name: "moderator",
        position: 3,
        color: 0x7e162b,
        hoist: true,
        mentionable: true,
        permissions: PermissionFlagsBits.KickMembers.toString(),
      }),
    ],
    channels: [
      {
        id: "200000000000000001",
        type: ChannelType.GuildCategory,
        name: "general",
        parent_id: null,
        position: 0,
        permission_overwrites: [],
      } as LiveChannel,
      {
        id: "200000000000000010",
        type: ChannelType.GuildText,
        name: "chat",
        parent_id: "200000000000000001",
        position: 0,
        topic: "Welcome",
        nsfw: false,
        rate_limit_per_user: 5,
        permission_overwrites: [
          {
            id: "100000000000000001",
            type: OverwriteType.Role,
            allow: PermissionFlagsBits.ViewChannel.toString(),
            deny: "0",
          },
          {
            id: "300000000000000001",
            type: OverwriteType.Role,
            allow: PermissionFlagsBits.ManageMessages.toString(),
            deny: "0",
          },
          {
            id: "700000000000000001",
            type: MEMBER_OVERWRITE_TYPE,
            allow: PermissionFlagsBits.ViewChannel.toString(),
            deny: "0",
          },
        ],
      } as LiveChannel,
      {
        id: "200000000000000011",
        type: ChannelType.GuildVoice,
        name: "lounge",
        parent_id: "200000000000000001",
        position: 1,
        bitrate: 64_000,
        user_limit: 8,
        nsfw: false,
        permission_overwrites: [],
      } as LiveChannel,
    ],
    automod: [
      {
        id: "400000000000000001",
        guild_id: "100000000000000001",
        creator_id: "800000000000000001",
        name: "Spam Filter",
        event_type: AutoModerationRuleEventType.MessageSend,
        trigger_type: AutoModerationRuleTriggerType.Spam,
        enabled: true,
        exempt_roles: ["300000000000000001"],
        exempt_channels: [],
        trigger_metadata: {},
        actions: [{ type: AutoModerationActionType.BlockMessage }],
      },
    ],
    onboarding: null,
  };
}

describe("snapshotToServerConfig", () => {
  test("converts live snapshot with human-readable permissions, hex colors, role sorting, and skips member overwrites by default", () => {
    const snapshot = makeSnapshot();
    const config = snapshotToServerConfig(snapshot, {
      schemaUrl: "https://example.com/server.schema.json",
      bot: { embedColor: "#7E162B", autoRole: null },
    });

    expect(config.$schema).toBe("https://example.com/server.schema.json");
    expect(config.guildId).toBe("100000000000000001");
    expect(config.bot).toEqual({ embedColor: "#7E162B", autoRole: null });

    // Filters @everyone and managed bot role; sorts descending by position
    expect(config.roles.map((r) => r.name)).toEqual(["moderator", "member"]);
    expect(config.roles[0]).toEqual({
      id: "300000000000000001",
      name: "moderator",
      color: "#7E162B",
      hoist: true,
      mentionable: true,
      permissions: ["KickMembers"],
    });
    expect(config.roles[1]?.color).toBe(0);
    expect(config.roles[1]?.permissions).toEqual([
      "SendMessages",
      "ViewChannel",
    ]);

    expect(config.categories).toEqual([
      {
        id: "200000000000000001",
        name: "general",
        position: 0,
        overwrites: [],
      },
    ]);

    const chat = config.channels.find((c) => c.name === "chat");
    expect(chat).toEqual({
      id: "200000000000000010",
      name: "chat",
      type: ChannelType.GuildText,
      category: "general",
      position: 0,
      topic: "Welcome",
      nsfw: false,
      rateLimitPerUser: 5,
      overwrites: [
        {
          target: "@everyone",
          type: OverwriteType.Role,
          allow: ["ViewChannel"],
        },
        {
          target: "moderator",
          type: OverwriteType.Role,
          allow: ["ManageMessages"],
        },
      ],
    });

    const lounge = config.channels.find((c) => c.name === "lounge");
    expect(lounge).toEqual({
      id: "200000000000000011",
      name: "lounge",
      type: ChannelType.GuildVoice,
      category: "general",
      position: 1,
      nsfw: false,
      bitrate: 64_000,
      userLimit: 8,
      overwrites: [],
    });

    expect(config.automod).toEqual([
      {
        id: "400000000000000001",
        name: "Spam Filter",
        enabled: true,
        exemptRoles: ["300000000000000001"],
        exemptChannels: [],
      },
    ]);
  });

  test("round-trips cleanly through planServerChanges with zero diff when skipMemberOverwrites is false", () => {
    const snapshot = makeSnapshot();
    const config = snapshotToServerConfig(snapshot, {
      skipMemberOverwrites: false,
    });

    const chat = config.channels.find((c) => c.name === "chat");
    expect(chat?.overwrites).toHaveLength(3);

    const plan = planServerChanges(config, snapshot);
    expect(plan.actions).toEqual([]);
    expect(plan.unmanaged).toEqual([]);
    expect(plan.skipped).toEqual([]);
  });

  test("excludes active ephemeral temp VCs when bot.voiceCreators is configured", () => {
    const snapshot = makeSnapshot();
    snapshot.channels.push({
      id: "200000000000000088",
      type: ChannelType.GuildVoice,
      name: "temp-diego",
      parent_id: "200000000000000001",
      position: 2,
      bitrate: 64_000,
      user_limit: 0,
      nsfw: false,
      permission_overwrites: [
        {
          id: "700000000000000001",
          type: MEMBER_OVERWRITE_TYPE,
          allow: PermissionFlagsBits.ManageChannels.toString(),
          deny: "0",
        },
      ],
    } as LiveChannel);

    const config = snapshotToServerConfig(snapshot, {
      bot: {
        voiceCreators: [{ lobbyChannel: "general/lounge" }],
      },
    });

    expect(config.channels.map((c) => c.name)).toEqual(["chat", "lounge"]);
  });
});
