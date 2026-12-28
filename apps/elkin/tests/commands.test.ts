import { BRAND } from "@dahdor/discord-core";
import { describe, expect, test } from "bun:test";
import {
  ApplicationCommandOptionType,
  MessageFlags,
  PermissionFlagsBits,
} from "discord-api-types/v10";
import type { ChatInputCommandInteraction } from "discord.js";
import {
  formatUptime,
  handleSlashCommand,
  SLASH_COMMANDS,
  type BotRuntimeState,
} from "../src/commands.ts";

interface MockInteractionResult {
  interaction: ChatInputCommandInteraction;
  replies: unknown[];
  deferred: unknown[];
  edits: unknown[];
  sent: unknown[];
}

function makeMockInteraction(opts: {
  commandName: "status" | "say" | "embed";
  guildId?: string;
  isAdmin?: boolean;
  strings?: Record<string, string | null>;
}): MockInteractionResult {
  const replies: unknown[] = [];
  const deferred: unknown[] = [];
  const edits: unknown[] = [];
  const sent: unknown[] = [];

  const interaction = {
    commandName: opts.commandName,
    guildId: opts.guildId ?? "100000000000000001",
    memberPermissions: {
      has: (perm: bigint) =>
        (opts.isAdmin ?? true) && perm === PermissionFlagsBits.Administrator,
    },
    client: { ws: { ping: 24 } },
    guild: { memberCount: 42 },
    channel: {
      id: "200000000000000010",
      isDMBased: () => false,
      send: async (payload: unknown) => {
        sent.push(payload);
        return { id: "900000000000000001" };
      },
    },
    options: {
      getChannel: () => null,
      getString: (name: string) => opts.strings?.[name] ?? null,
    },
    reply: async (payload: unknown) => {
      replies.push(payload);
    },
    deferReply: async (payload: unknown) => {
      deferred.push(payload);
    },
    editReply: async (payload: unknown) => {
      edits.push(payload);
    },
  } as unknown as ChatInputCommandInteraction;

  return { interaction, replies, deferred, edits, sent };
}

describe("slash commands", () => {
  test("locks every admin slash command to Administrator permission and exposes /embed color option", () => {
    const adminBits = PermissionFlagsBits.Administrator.toString();
    expect(SLASH_COMMANDS.map((c) => c.name)).toEqual([
      "say",
      "embed",
      "status",
    ]);
    for (const cmd of SLASH_COMMANDS) {
      expect(cmd.default_member_permissions).toBe(adminBits);
    }

    const embedCmd = SLASH_COMMANDS.find((c) => c.name === "embed");
    const colorOpt = embedCmd?.options?.find((o) => o.name === "color");
    expect(colorOpt).toMatchObject({
      name: "color",
      type: ApplicationCommandOptionType.String,
      required: false,
    });
  });

  test("formats uptime concisely", () => {
    expect(formatUptime(42_000)).toBe("42s");
    expect(formatUptime(3_665_000)).toBe("1h 1m 5s");
    expect(formatUptime(90_061_000)).toBe("1d 1h 1m 1s");
  });

  test("rejects non-administrators with an ephemeral reply", async () => {
    const mock = makeMockInteraction({
      commandName: "status",
      isAdmin: false,
    });
    await handleSlashCommand(mock.interaction, { startedAt: Date.now() });
    expect(mock.replies).toEqual([
      {
        content: "Administrator permission required.",
        flags: MessageFlags.Ephemeral,
      },
    ]);
  });

  test("/status uses per-guild embedColor and reports disabled sweep when autoRole is null", async () => {
    const guildId = "100000000000000001";
    const state: BotRuntimeState = {
      startedAt: Date.now() - 10_000,
      sweepsByGuild: new Map(),
      botConfigsByGuild: new Map([
        [guildId, { embedColor: "#7E162B", autoRole: null }],
      ]),
    };

    const mock = makeMockInteraction({ commandName: "status", guildId });
    await handleSlashCommand(mock.interaction, state);

    expect(mock.replies).toHaveLength(1);
    const reply = mock.replies[0] as {
      embeds: Array<{ color: number; description: string }>;
      flags: number;
    };
    expect(reply.flags).toBe(MessageFlags.Ephemeral);
    expect(reply.embeds[0]?.color).toBe(0x7e162b);
    expect(reply.embeds[0]?.description).toContain("Startup sweep: `disabled`");
  });

  test("/embed applies per-guild embedColor, supports optional color override, and validates hex", async () => {
    const guildId = "100000000000000001";
    const state: BotRuntimeState = {
      startedAt: Date.now(),
      botConfigsByGuild: new Map([[guildId, { embedColor: "#1D4ED8" }]]),
    };

    // Uses per-guild embedColor when color option omitted
    const guildDefault = makeMockInteraction({
      commandName: "embed",
      guildId,
      strings: { title: "Update", description: "Hello" },
    });
    await handleSlashCommand(guildDefault.interaction, state);
    expect(guildDefault.sent).toEqual([
      {
        embeds: [
          {
            title: "Update",
            description: "Hello",
            color: 0x1d4ed8,
            footer: undefined,
          },
        ],
      },
    ]);

    // Explicit color option overrides guild embedColor
    const overridden = makeMockInteraction({
      commandName: "embed",
      guildId,
      strings: {
        title: "Alert",
        description: "Maintenance",
        color: "#00FFAA",
        footer: "ops",
      },
    });
    await handleSlashCommand(overridden.interaction, state);
    expect(overridden.sent).toEqual([
      {
        embeds: [
          {
            title: "Alert",
            description: "Maintenance",
            color: 0x00ffaa,
            footer: { text: "ops" },
          },
        ],
      },
    ]);

    // Falls back to default BRAND.crimson when guild has no configured color
    const fallback = makeMockInteraction({
      commandName: "embed",
      guildId: "100000000000000099",
      strings: { title: "Plain", description: "Body" },
    });
    await handleSlashCommand(fallback.interaction, state);
    expect(
      (fallback.sent[0] as { embeds: Array<{ color: number }> }).embeds[0]
        ?.color,
    ).toBe(BRAND.crimson);

    // Invalid hex color reports error instead of posting
    const badColor = makeMockInteraction({
      commandName: "embed",
      guildId,
      strings: { title: "Bad", description: "Color", color: "not-hex" },
    });
    await handleSlashCommand(badColor.interaction, state);
    expect(badColor.sent).toHaveLength(0);
    expect(String(badColor.edits[0])).toContain("Invalid hex color");
  });
});
