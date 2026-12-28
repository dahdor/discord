import { describe, expect, test } from "bun:test";
import { ChannelType } from "discord-api-types/v10";
import {
  formatChannelPath,
  normalizeDiscordName,
  resolveChannel,
} from "../src/channels.ts";
import type { LiveChannel } from "../src/types.ts";

const CHANNELS: LiveChannel[] = [
  {
    id: "100000000000000001",
    name: "┊🌐・general",
    type: ChannelType.GuildCategory,
  },
  {
    id: "100000000000000002",
    name: "chat",
    type: ChannelType.GuildText,
    parent_id: "100000000000000001",
  },
  {
    id: "100000000000000003",
    name: "clips",
    type: ChannelType.GuildText,
    parent_id: "100000000000000001",
  },
  {
    id: "200000000000000001",
    name: "┆🔒・private",
    type: ChannelType.GuildCategory,
  },
  {
    id: "200000000000000002",
    name: "chat",
    type: ChannelType.GuildText,
    parent_id: "200000000000000001",
  },
  {
    id: "200000000000000003",
    name: "staff",
    type: ChannelType.GuildText,
    parent_id: "200000000000000001",
  },
];

describe("channel name resolution", () => {
  test("strips decorative prefixes when normalizing category names", () => {
    expect(normalizeDiscordName("┊🌐・general")).toBe("general");
    expect(normalizeDiscordName("┆🔒・private")).toBe("private");
    expect(normalizeDiscordName("chat")).toBe("chat");
  });

  test("resolves raw Snowflakes, unambiguous names, #prefixed names, and category/channel paths", () => {
    expect(resolveChannel(CHANNELS, "100000000000000003").id).toBe(
      "100000000000000003",
    );
    expect(resolveChannel(CHANNELS, "clips").id).toBe("100000000000000003");
    expect(resolveChannel(CHANNELS, "#staff").id).toBe("200000000000000003");
    expect(resolveChannel(CHANNELS, "general/chat").id).toBe(
      "100000000000000002",
    );
    expect(resolveChannel(CHANNELS, "private/chat").id).toBe(
      "200000000000000002",
    );
  });

  test("rejects ambiguous bare names with actionable category/channel suggestions", () => {
    expect(() => resolveChannel(CHANNELS, "chat")).toThrow(
      /general\/chat, private\/chat/,
    );
  });

  test("formats normalized category/channel paths", () => {
    expect(formatChannelPath(CHANNELS, CHANNELS[1]!)).toBe("general/chat");
    expect(formatChannelPath(CHANNELS, CHANNELS[5]!)).toBe("private/staff");
  });
});
