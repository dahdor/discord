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
import { MEMBER_OVERWRITE_TYPE } from "../src/temp-voice.ts";
import {
  bits,
  type LiveChannel,
  type LiveGuildSnapshot,
  type ServerConfig,
} from "../src/types.ts";

const ACCESS = bits(
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect,
);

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

function makeFixture(): { config: ServerConfig; live: LiveGuildSnapshot } {
  const config: ServerConfig = {
    guildId: "100000000000000001",
    settings: {
      name: "dahdor",
      description: null,
      verificationLevel: GuildVerificationLevel.Low,
      explicitContentFilter: GuildExplicitContentFilter.AllMembers,
      defaultMessageNotifications:
        GuildDefaultMessageNotifications.OnlyMentions,
      preferredLocale: Locale.EnglishUS,
      afkChannelId: null,
      afkTimeout: 300,
      systemChannelId: "200000000000000002",
      systemChannelFlags: 12,
      safetyAlertsChannelId: null,
    },
    roles: [
      {
        id: "300000000000000001",
        name: "dahdor",
        color: 0xc8102e,
        hoist: true,
        mentionable: false,
        permissions: "0",
      },
      {
        id: "300000000000000002",
        name: "homie",
        color: 0xd9b282,
        hoist: true,
        mentionable: false,
        permissions: "0",
      },
    ],
    categories: [
      {
        id: "200000000000000001",
        name: "general",
        position: 0,
        overwrites: [],
      },
    ],
    channels: [
      {
        id: "200000000000000002",
        name: "chat",
        type: ChannelType.GuildText,
        category: "general",
        position: 0,
        topic: null,
        nsfw: false,
        rateLimitPerUser: 0,
        overwrites: [],
      },
      {
        id: "200000000000000003",
        name: "vc",
        type: ChannelType.GuildVoice,
        category: "general",
        position: 0,
        bitrate: 64_000,
        userLimit: 0,
        nsfw: false,
        overwrites: [
          { target: "@everyone", type: OverwriteType.Role, allow: ACCESS },
        ],
      },
    ],
    automod: [],
  };

  const guild = {
    id: "100000000000000001",
    name: "dahdor",
    description: null,
    owner_id: "800000000000000001",
    afk_channel_id: null,
    afk_timeout: 300,
    system_channel_id: "200000000000000002",
    system_channel_flags: 12,
    verification_level: GuildVerificationLevel.Low,
    default_message_notifications:
      GuildDefaultMessageNotifications.OnlyMentions,
    explicit_content_filter: GuildExplicitContentFilter.AllMembers,
    preferred_locale: Locale.EnglishUS,
    safety_alerts_channel_id: null,
  } as unknown as APIGuild;

  const live: LiveGuildSnapshot = {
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
        id: "300000000000000001",
        name: "dahdor",
        position: 5,
        color: 0xc8102e,
        hoist: true,
      }),
      makeRole({
        id: "300000000000000099",
        name: "elkin",
        position: 4,
        permissions: "8",
        managed: true,
        tags: { bot_id: "900000000000000001" },
      }),
      makeRole({
        id: "300000000000000002",
        name: "homie",
        position: 2,
        color: 0xd9b282,
        hoist: true,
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
        id: "200000000000000002",
        type: ChannelType.GuildText,
        name: "chat",
        parent_id: "200000000000000001",
        position: 0,
        topic: null,
        nsfw: false,
        rate_limit_per_user: 0,
        permission_overwrites: [],
      } as LiveChannel,
      {
        id: "200000000000000003",
        type: ChannelType.GuildVoice,
        name: "vc",
        parent_id: "200000000000000001",
        position: 0,
        bitrate: 64_000,
        user_limit: 0,
        nsfw: false,
        permission_overwrites: [
          {
            id: "100000000000000001",
            type: OverwriteType.Role,
            allow: ACCESS,
            deny: "0",
          },
        ],
      } as LiveChannel,
    ],
    automod: [],
    onboarding: null,
  };

  return { config, live };
}

describe("planServerChanges", () => {
  test("returns empty plan when live matches desired state", () => {
    const { config, live } = makeFixture();
    const plan = planServerChanges(config, live);
    expect(plan.actions).toHaveLength(0);
    expect(plan.unmanaged).toHaveLength(0);
    expect(plan.skipped).toHaveLength(0);
  });

  test("edits renamed channel and bitrate in place by Snowflake ID", () => {
    const { config, live } = makeFixture();
    config.channels[0]!.name = "lounge";
    config.channels[1]!.bitrate = 96_000;

    const plan = planServerChanges(config, live);
    expect(plan.actions).toHaveLength(2);
    expect(plan.actions[0]).toMatchObject({
      op: "update",
      kind: "channel",
      id: "200000000000000002",
      payload: { name: "lounge" },
    });
    expect(plan.actions[1]).toMatchObject({
      op: "update",
      kind: "channel",
      id: "200000000000000003",
      payload: { bitrate: 96_000 },
    });
  });

  test("enforces no-delete guardrail by flagging extra live channels and roles as unmanaged", () => {
    const { config, live } = makeFixture();
    live.channels.push({
      id: "200000000000000099",
      type: ChannelType.GuildText,
      name: "old-archive",
      parent_id: "200000000000000001",
      position: 9,
      permission_overwrites: [],
    } as LiveChannel);
    live.roles.push(
      makeRole({ id: "300000000000000088", name: "legacy", position: 1 }),
    );

    const plan = planServerChanges(config, live);
    expect(plan.actions).toHaveLength(0);
    expect(plan.unmanaged).toEqual([
      { kind: "role", id: "300000000000000088", name: "legacy" },
      { kind: "channel", id: "200000000000000099", name: "old-archive" },
    ]);
  });

  test("skips updating roles at or above bot hierarchy position", () => {
    const { config, live } = makeFixture();
    config.roles[0]!.name = "dahdor-renamed";

    const plan = planServerChanges(config, live);
    expect(plan.actions).toHaveLength(0);
    expect(plan.skipped).toHaveLength(1);
    expect(plan.skipped[0]?.id).toBe("300000000000000001");
  });

  test("plans creates for new roles, categories, and channels without IDs", () => {
    const { config, live } = makeFixture();
    config.roles.push({
      name: "vip",
      color: 0xc8102e,
      hoist: false,
      mentionable: false,
      permissions: "0",
    });
    config.categories.push({ name: "events", position: 2, overwrites: [] });
    config.channels.push({
      name: "announcements",
      type: ChannelType.GuildText,
      category: "general",
      position: 2,
    });

    const plan = planServerChanges(config, live);
    expect(plan.actions.map((a) => `${a.op}:${a.kind}`)).toEqual([
      "create:role",
      "create:category",
      "create:channel",
    ]);
  });

  test("fails loudly when a channel references an unknown or uncreated category", () => {
    const { config, live } = makeFixture();
    config.channels[0]!.category = "non-existent";

    expect(() => planServerChanges(config, live)).toThrow(
      /unknown or uncreated category/,
    );
  });

  test("plans guild settings, category, and AutoMod updates and skips missing IDs", () => {
    const { config, live } = makeFixture();
    config.settings.description = "friends server";
    config.categories[0]!.name = "lobby";
    live.automod.push({
      id: "400000000000000001",
      guild_id: "100000000000000001",
      creator_id: "800000000000000001",
      name: "Spam Filter",
      event_type: AutoModerationRuleEventType.MessageSend,
      trigger_type: AutoModerationRuleTriggerType.Spam,
      enabled: false,
      exempt_roles: [],
      exempt_channels: [],
      trigger_metadata: {},
      actions: [{ type: AutoModerationActionType.BlockMessage }],
    });
    config.automod.push(
      { id: "400000000000000001", name: "Spam Filter", enabled: true },
      { id: "400000000000000099", name: "Missing Rule", enabled: true },
    );

    const plan = planServerChanges(config, live);
    expect(plan.actions.map((a) => `${a.op}:${a.kind}`)).toEqual([
      "update:category",
      "update:guild",
      "update:automod",
    ]);
    expect(plan.skipped).toEqual([
      {
        kind: "automod",
        id: "400000000000000099",
        label: "Missing Rule",
        reason: "Configured AutoMod rule ID not found in live guild",
      },
    ]);
  });

  test("excludes active ephemeral temp VCs from unmanaged while still reporting manual permanent VCs", () => {
    const { config, live } = makeFixture();
    config.bot = {
      voiceCreators: [{ lobbyChannel: "general/vc" }],
    };

    // Active ephemeral temp VC (voice + in target category + member overwrite) -> ignored
    live.channels.push({
      id: "200000000000000070",
      type: ChannelType.GuildVoice,
      name: "diego",
      parent_id: "200000000000000001",
      position: 5,
      permission_overwrites: [
        {
          id: "700000000000000001",
          type: MEMBER_OVERWRITE_TYPE,
          allow: PermissionFlagsBits.ManageChannels.toString(),
          deny: "0",
        },
      ],
    } as LiveChannel);

    // Manually created permanent VC in the same category (no member overwrite) -> still unmanaged
    live.channels.push({
      id: "200000000000000071",
      type: ChannelType.GuildVoice,
      name: "permanent-extra",
      parent_id: "200000000000000001",
      position: 6,
      permission_overwrites: [],
    } as LiveChannel);

    // Unmanaged text channel with member overwrite -> still unmanaged
    live.channels.push({
      id: "200000000000000072",
      type: ChannelType.GuildText,
      name: "rogue-text",
      parent_id: "200000000000000001",
      position: 7,
      permission_overwrites: [
        {
          id: "700000000000000001",
          type: MEMBER_OVERWRITE_TYPE,
          allow: PermissionFlagsBits.ViewChannel.toString(),
          deny: "0",
        },
      ],
    } as LiveChannel);

    const plan = planServerChanges(config, live);
    expect(plan.actions).toEqual([]);
    expect(plan.unmanaged).toEqual([
      { kind: "channel", id: "200000000000000071", name: "permanent-extra" },
      { kind: "channel", id: "200000000000000072", name: "rogue-text" },
    ]);
  });

  test("ignores a temp VC renamed to match the lobby name and resolves lobby despite same-name text channel", () => {
    const { config, live } = makeFixture();
    // Rename declared text channel #chat -> #vc so both #vc (text) and vc (voice) coexist in general
    config.channels[0]!.name = "vc";
    live.channels[1]!.name = "vc";
    // Rename declared voice lobby to "crear vc" and add a temp VC also named "crear vc"
    config.channels.push({
      id: "200000000000000004",
      name: "crear vc",
      type: ChannelType.GuildVoice,
      category: "general",
      position: 1,
      bitrate: 64_000,
      userLimit: 0,
      nsfw: false,
      overwrites: [],
    });
    live.channels.push({
      id: "200000000000000004",
      type: ChannelType.GuildVoice,
      name: "crear vc",
      parent_id: "200000000000000001",
      position: 1,
      bitrate: 64_000,
      user_limit: 0,
      nsfw: false,
      permission_overwrites: [],
    } as LiveChannel);

    config.bot = {
      voiceCreators: [
        { lobbyChannel: "general/vc" },
        { lobbyChannel: "general/crear vc" },
      ],
    };

    // Active temp VC renamed to match the lobby name ("crear vc") -> must not cause ambiguity or drift
    live.channels.push({
      id: "200000000000000073",
      type: ChannelType.GuildVoice,
      name: "crear vc",
      parent_id: "200000000000000001",
      position: 5,
      permission_overwrites: [
        {
          id: "700000000000000001",
          type: MEMBER_OVERWRITE_TYPE,
          allow: PermissionFlagsBits.ManageChannels.toString(),
          deny: "0",
        },
      ],
    } as LiveChannel);

    const plan = planServerChanges(config, live);
    expect(plan.actions).toEqual([]);
    expect(plan.unmanaged).toEqual([]);
  });
});
