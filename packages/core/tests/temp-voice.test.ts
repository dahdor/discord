import { describe, expect, test } from "bun:test";
import { ChannelType, OverwriteType } from "discord-api-types/v10";
import {
  formatTempVoiceName,
  isEphemeralTempVoiceChannel,
  MEMBER_OVERWRITE_TYPE,
  resolveVoiceCreatorTargets,
} from "../src/temp-voice.ts";
import type { LiveChannel } from "../src/types.ts";

function makeChannels(): LiveChannel[] {
  return [
    {
      id: "200000000000000001",
      type: ChannelType.GuildCategory,
      name: "🎮 Gaming",
      parent_id: null,
      position: 0,
      permission_overwrites: [],
    } as LiveChannel,
    {
      id: "200000000000000002",
      type: ChannelType.GuildCategory,
      name: "🔊 Temp Rooms",
      parent_id: null,
      position: 1,
      permission_overwrites: [],
    } as LiveChannel,
    {
      id: "200000000000000010",
      type: ChannelType.GuildVoice,
      name: "➕ crear-vc",
      parent_id: "200000000000000001",
      position: 0,
      permission_overwrites: [],
    } as LiveChannel,
    {
      id: "200000000000000011",
      type: ChannelType.GuildText,
      name: "chat",
      parent_id: "200000000000000001",
      position: 1,
      permission_overwrites: [],
    } as LiveChannel,
  ];
}

describe("formatTempVoiceName", () => {
  test("renders default and custom templates, trims whitespace, and falls back to vc", () => {
    expect(formatTempVoiceName(undefined, "Diego")).toBe("Diego");
    expect(formatTempVoiceName("{user}", "  Diego  ")).toBe("Diego");
    expect(formatTempVoiceName("🔊 {user}", "Diego")).toBe("🔊 Diego");
    expect(formatTempVoiceName("{user} / {user}", "Ana")).toBe("Ana / Ana");
    expect(formatTempVoiceName(undefined, "   ")).toBe("vc");
    expect(formatTempVoiceName("   ", "Diego")).toBe("Diego");
    expect(formatTempVoiceName("   ", "   ")).toBe("vc");
    expect(formatTempVoiceName("squad", "Diego")).toBe("squad");
  });

  test("clamps names at 100 characters without trailing whitespace", () => {
    const longName = "a".repeat(120);
    expect(formatTempVoiceName("{user}", longName)).toBe("a".repeat(100));

    const paddedBoundary = `${"x".repeat(98)}   tail`;
    expect(formatTempVoiceName("{user}", paddedBoundary)).toBe("x".repeat(98));
  });
});

describe("resolveVoiceCreatorTargets", () => {
  test("resolves lobbyChannel by path or ID and defaults category to lobby parent", () => {
    const channels = makeChannels();
    const warnings: string[] = [];

    const resolved = resolveVoiceCreatorTargets(
      channels,
      [
        { lobbyChannel: "gaming/crear-vc" },
        { lobbyChannel: "200000000000000010", category: "temp rooms" },
        { lobbyChannel: "200000000000000010", category: "200000000000000002" },
      ],
      (w) => warnings.push(w),
    );

    expect(warnings).toEqual([]);
    expect(resolved).toHaveLength(3);
    expect(resolved[0]).toMatchObject({
      lobbyChannelId: "200000000000000010",
      targetCategoryId: "200000000000000001",
    });
    expect(resolved[1]).toMatchObject({
      lobbyChannelId: "200000000000000010",
      targetCategoryId: "200000000000000002",
    });
    expect(resolved[2]).toMatchObject({
      lobbyChannelId: "200000000000000010",
      targetCategoryId: "200000000000000002",
    });
  });

  test("warns and skips missing lobbies, non-voice lobbies, and unknown categories", () => {
    const channels = makeChannels();
    const warnings: string[] = [];

    const resolved = resolveVoiceCreatorTargets(
      channels,
      [
        { lobbyChannel: "gaming/missing" },
        { lobbyChannel: "200000000000000011" },
        { lobbyChannel: "gaming/chat" },
        { lobbyChannel: "gaming/crear-vc", category: "nonexistent" },
      ],
      (w) => warnings.push(w),
    );

    expect(resolved).toEqual([]);
    expect(warnings).toHaveLength(4);
    expect(warnings[0]).toContain("missing");
    expect(warnings[1]).toContain("not a voice channel");
    expect(warnings[2]).toContain("chat");
    expect(warnings[3]).toContain("nonexistent");
  });

  test("ignores ephemeral temp VCs renamed to match the lobby name", () => {
    const channels: LiveChannel[] = [
      ...makeChannels(),
      {
        id: "200000000000000012",
        type: ChannelType.GuildVoice,
        name: "➕ crear vc",
        parent_id: "200000000000000001",
        position: 2,
        permission_overwrites: [],
      } as LiveChannel,
      {
        id: "200000000000000090",
        type: ChannelType.GuildVoice,
        name: "crear-vc",
        parent_id: "200000000000000001",
        position: 3,
        permission_overwrites: [
          {
            id: "700000000000000001",
            type: MEMBER_OVERWRITE_TYPE,
            allow: "16",
            deny: "0",
          },
        ],
      } as LiveChannel,
      {
        id: "200000000000000091",
        type: ChannelType.GuildVoice,
        name: "crear vc",
        parent_id: "200000000000000001",
        position: 4,
        permission_overwrites: [
          {
            id: "700000000000000002",
            type: MEMBER_OVERWRITE_TYPE,
            allow: "16",
            deny: "0",
          },
        ],
      } as LiveChannel,
    ];
    const warnings: string[] = [];

    const resolved = resolveVoiceCreatorTargets(
      channels,
      [
        { lobbyChannel: "gaming/crear-vc" },
        { lobbyChannel: "gaming/crear vc" },
      ],
      (w) => warnings.push(w),
    );

    expect(warnings).toEqual([]);
    expect(resolved).toHaveLength(2);
    expect(resolved[0]?.lobbyChannelId).toBe("200000000000000010");
    expect(resolved[1]?.lobbyChannelId).toBe("200000000000000012");
  });

  test("resolves voice lobby cleanly when a same-name text channel exists in the same category", () => {
    const channels: LiveChannel[] = [
      {
        id: "200000000000000001",
        type: ChannelType.GuildCategory,
        name: "🎮 Gaming",
        parent_id: null,
        position: 0,
        permission_overwrites: [],
      } as LiveChannel,
      {
        id: "200000000000000020",
        type: ChannelType.GuildText,
        name: "vc",
        parent_id: "200000000000000001",
        position: 0,
        permission_overwrites: [],
      } as LiveChannel,
      {
        id: "200000000000000021",
        type: ChannelType.GuildVoice,
        name: "🔊 vc",
        parent_id: "200000000000000001",
        position: 1,
        permission_overwrites: [],
      } as LiveChannel,
    ];
    const warnings: string[] = [];

    const resolved = resolveVoiceCreatorTargets(
      channels,
      [{ lobbyChannel: "gaming/vc" }, { lobbyChannel: "vc" }],
      (w) => warnings.push(w),
    );

    expect(warnings).toEqual([]);
    expect(resolved).toHaveLength(2);
    expect(resolved[0]?.lobbyChannelId).toBe("200000000000000021");
    expect(resolved[1]?.lobbyChannelId).toBe("200000000000000021");
  });
});

describe("isEphemeralTempVoiceChannel", () => {
  const targetCategories = new Set(["200000000000000001"]);
  const managedChannels = new Set(["200000000000000010", "200000000000000012"]);

  test("returns true only for unmanaged voice channels in target category with a member overwrite", () => {
    const tempVc = {
      id: "200000000000000099",
      type: ChannelType.GuildVoice,
      parent_id: "200000000000000001",
      permission_overwrites: [
        {
          id: "100000000000000001",
          type: OverwriteType.Role,
          allow: "0",
          deny: "0",
        },
        {
          id: "700000000000000001",
          type: MEMBER_OVERWRITE_TYPE,
          allow: "16",
          deny: "0",
        },
      ],
    };

    expect(
      isEphemeralTempVoiceChannel(tempVc, targetCategories, managedChannels),
    ).toBe(true);
  });

  test("returns false for manual permanent VCs, managed VCs, text channels, or other categories", () => {
    // Manual permanent VC (no member overwrite)
    expect(
      isEphemeralTempVoiceChannel(
        {
          id: "200000000000000098",
          type: ChannelType.GuildVoice,
          parent_id: "200000000000000001",
          permission_overwrites: [
            {
              id: "100000000000000001",
              type: OverwriteType.Role,
              allow: "0",
              deny: "0",
            },
          ],
        },
        targetCategories,
        managedChannels,
      ),
    ).toBe(false);

    // Managed channel (e.g. lobby or declared VC) even if member overwrite present
    expect(
      isEphemeralTempVoiceChannel(
        {
          id: "200000000000000010",
          type: ChannelType.GuildVoice,
          parent_id: "200000000000000001",
          permission_overwrites: [
            {
              id: "700000000000000001",
              type: MEMBER_OVERWRITE_TYPE,
              allow: "16",
              deny: "0",
            },
          ],
        },
        targetCategories,
        managedChannels,
      ),
    ).toBe(false);

    // Text channel in target category
    expect(
      isEphemeralTempVoiceChannel(
        {
          id: "200000000000000097",
          type: ChannelType.GuildText,
          parent_id: "200000000000000001",
          permission_overwrites: [
            {
              id: "700000000000000001",
              type: MEMBER_OVERWRITE_TYPE,
              allow: "16",
              deny: "0",
            },
          ],
        },
        targetCategories,
        managedChannels,
      ),
    ).toBe(false);

    // Voice channel in a different category or top-level
    expect(
      isEphemeralTempVoiceChannel(
        {
          id: "200000000000000096",
          type: ChannelType.GuildVoice,
          parent_id: "200000000000000002",
          permission_overwrites: [
            {
              id: "700000000000000001",
              type: MEMBER_OVERWRITE_TYPE,
              allow: "16",
              deny: "0",
            },
          ],
        },
        targetCategories,
        managedChannels,
      ),
    ).toBe(false);

    expect(
      isEphemeralTempVoiceChannel(
        {
          id: "200000000000000095",
          type: ChannelType.GuildVoice,
          parent_id: null,
          permission_overwrites: [
            {
              id: "700000000000000001",
              type: MEMBER_OVERWRITE_TYPE,
              allow: "16",
              deny: "0",
            },
          ],
        },
        targetCategories,
        managedChannels,
      ),
    ).toBe(false);
  });
});
