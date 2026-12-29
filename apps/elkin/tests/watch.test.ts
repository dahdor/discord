import type { LiveChannel, LiveGuildSnapshot } from "@dahdor/discord-core";
import { describe, expect, test } from "bun:test";
import { ChannelType, Routes, type APIMessage } from "discord-api-types/v10";
import { Events, GatewayIntentBits } from "discord.js";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getStringListFlag, parseArgs } from "../src/cli.ts";
import { main } from "../src/index.ts";
import {
  compareSnowflakes,
  computeWatchIntents,
  createWatchSession,
  diffAddedRoles,
  formatApiMessageEvent,
  formatGatewayMessageEvent,
  formatMemberJoinEvent,
  formatMemberRolesAddedEvent,
  parseWatchCommand,
  resolveWatchedChannels,
  runWatch,
  WATCH_USAGE,
  type GatewayMemberLike,
  type GatewayMessageLike,
  type WatchClientLike,
  type WatchEvent,
  type WatchMessageEvent,
  type WatchTimerScheduler,
} from "../src/watch.ts";

const GUILD_ID = "100000000000000001";
const BOT_ID = "900000000000000001";
const USER_ID = "800000000000000001";
const OTHER_BOT_ID = "800000000000000002";
const CAT_ID = "200000000000000001";
const GENERAL_ID = "200000000000000010";
const LOGS_ID = "200000000000000011";
const AFTER_ID = "1345678901234567890";

function makeLiveSnapshot(): LiveGuildSnapshot {
  const channels = [
    {
      id: CAT_ID,
      name: "community",
      type: ChannelType.GuildCategory,
      parent_id: null,
    },
    {
      id: GENERAL_ID,
      name: "general",
      type: ChannelType.GuildText,
      parent_id: CAT_ID,
    },
    {
      id: LOGS_ID,
      name: "logs",
      type: ChannelType.GuildText,
      parent_id: CAT_ID,
    },
  ] as unknown as LiveChannel[];

  return {
    bot: {
      id: BOT_ID,
      username: "elkin",
      discriminator: "0",
      avatar: null,
      bot: true,
    },
    guild: {
      id: GUILD_ID,
      name: "Test Guild",
    },
    roles: [],
    channels,
    automod: [],
    onboarding: null,
  } as unknown as LiveGuildSnapshot;
}

function makeMessageEvent(
  overrides: Partial<WatchMessageEvent> = {},
): WatchMessageEvent {
  return {
    type: "message",
    guildId: GUILD_ID,
    channelId: GENERAL_ID,
    channelPath: "community/general",
    messageId: "1345678901234567891",
    author: {
      id: USER_ID,
      username: "alice",
      globalName: "Alice",
      bot: false,
    },
    content: "hello",
    attachments: [],
    timestamp: "2026-01-01T00:00:00.000Z",
    referenceMessageId: null,
    ...overrides,
  };
}

class FakeClock implements WatchTimerScheduler {
  now = 0;
  private nextId = 1;
  private tasks = new Map<
    number,
    { id: number; fireAt: number; fn: () => void; cleared: boolean }
  >();

  setTimeout(fn: () => void, ms: number): number {
    const id = this.nextId;
    this.nextId += 1;
    this.tasks.set(id, { id, fireAt: this.now + ms, fn, cleared: false });
    return id;
  }

  clearTimeout(handle: unknown): void {
    const task = this.tasks.get(handle as number);
    if (task) {
      task.cleared = true;
      this.tasks.delete(task.id);
    }
  }

  advanceBy(ms: number): void {
    const target = this.now + ms;
    while (true) {
      let nextTask:
        | { id: number; fireAt: number; fn: () => void; cleared: boolean }
        | undefined;
      for (const task of this.tasks.values()) {
        if (task.cleared || task.fireAt > target) continue;
        if (!nextTask || task.fireAt < nextTask.fireAt) {
          nextTask = task;
        }
      }
      if (!nextTask) break;
      this.now = nextTask.fireAt;
      this.tasks.delete(nextTask.id);
      nextTask.fn();
    }
    this.now = target;
  }

  pendingCount(): number {
    return this.tasks.size;
  }
}

class FakeWatchClient extends EventEmitter implements WatchClientLike {
  loginCalls = 0;
  destroyCalls = 0;
  loginImpl?: (token: string) => Promise<string>;

  async login(token: string): Promise<string> {
    this.loginCalls += 1;
    if (this.loginImpl) return this.loginImpl(token);
    return token;
  }

  async destroy(): Promise<void> {
    this.destroyCalls += 1;
  }
}

describe("watch CLI arg parsing", () => {
  test("parses defaults with no optional flags", () => {
    const parsed = parseArgs(["watch"]);
    expect(parseWatchCommand(parsed)).toEqual({
      guild: undefined,
      channels: [],
      events: ["messages"],
      after: undefined,
      once: false,
      debounceMs: undefined,
      maxWaitMs: undefined,
      includeBots: false,
      timeoutMs: undefined,
    });
  });

  test("supports repeatable and comma-separated --channel, trimmed & deduplicated", () => {
    const parsed = parseArgs([
      "watch",
      "--channel",
      "community/general",
      "--channel",
      " staff/logs , community/general , lounge ",
      "--channel",
      "lounge",
    ]);

    expect(getStringListFlag(parsed.multiFlags, "--channel")).toEqual([
      "community/general",
      " staff/logs , community/general , lounge ",
      "lounge",
    ]);

    expect(parseWatchCommand(parsed).channels).toEqual([
      "community/general",
      "staff/logs",
      "lounge",
    ]);
  });

  test("parses all watch flags together including fractional --timeout, --debounce, and --max-wait", () => {
    const parsed = parseArgs([
      "watch",
      "-g",
      "myserver",
      "--channel",
      "general,logs",
      "--events",
      "Members, messages, members",
      "--after",
      AFTER_ID,
      "--once",
      "--debounce",
      "2.5",
      "--max-wait",
      "15",
      "--include-bots",
      "--timeout",
      "12.5",
    ]);

    expect(parseWatchCommand(parsed)).toEqual({
      guild: "myserver",
      channels: ["general", "logs"],
      events: ["members", "messages"],
      after: AFTER_ID,
      once: true,
      debounceMs: 2_500,
      maxWaitMs: 15_000,
      includeBots: true,
      timeoutMs: 12_500,
    });
  });
});

describe("watch pre-token / pre-API validation", () => {
  test("rejects invalid or empty --events values", () => {
    for (const bad of [
      "unknown",
      "messages,reactions",
      ",",
      "messages,",
      " ",
    ]) {
      const parsed = parseArgs(["watch", "--events", bad]);
      expect(() => parseWatchCommand(parsed)).toThrow(/Invalid --events/);
    }
  });

  test("rejects invalid --after Snowflakes", () => {
    for (const bad of [
      "not-a-snowflake",
      "1234567890123456", // 16 digits
      "123456789012345678901", // 21 digits
      " 1345678901234567890 ",
    ]) {
      const parsed = parseArgs([
        "watch",
        "--channel",
        "general",
        "--after",
        bad,
      ]);
      expect(() => parseWatchCommand(parsed)).toThrow(
        /Invalid --after message ID/,
      );
    }
  });

  test("rejects --after when no --channel is specified", () => {
    const parsed = parseArgs(["watch", "--after", AFTER_ID]);
    expect(() => parseWatchCommand(parsed)).toThrow(
      "--after requires at least one --channel.",
    );
  });

  test("rejects --after when messages is not in --events", () => {
    const parsed = parseArgs([
      "watch",
      "--channel",
      "general",
      "--events",
      "members",
      "--after",
      AFTER_ID,
    ]);
    expect(() => parseWatchCommand(parsed)).toThrow(
      '--after requires "messages" in --events.',
    );
  });

  test("rejects invalid --timeout, --debounce, and --max-wait values", () => {
    for (const bad of ["0", "-5", "-0.1", "NaN", "Infinity", "abc", "   "]) {
      expect(() =>
        parseWatchCommand(parseArgs(["watch", "--timeout", bad])),
      ).toThrow(/Invalid --timeout/);
      expect(() =>
        parseWatchCommand(parseArgs(["watch", "--once", "--debounce", bad])),
      ).toThrow(/Invalid --debounce/);
      expect(() =>
        parseWatchCommand(
          parseArgs(["watch", "--once", "--debounce", "2", "--max-wait", bad]),
        ),
      ).toThrow(/Invalid --max-wait/);
    }

    expect(() =>
      parseWatchCommand(parseArgs(["watch", "--timeout", "99999999"])),
    ).toThrow(/Invalid --timeout/);
    expect(() =>
      parseWatchCommand(
        parseArgs(["watch", "--once", "--debounce", "99999999"]),
      ),
    ).toThrow(/Invalid --debounce/);
    expect(() =>
      parseWatchCommand(
        parseArgs([
          "watch",
          "--once",
          "--debounce",
          "2",
          "--max-wait",
          "99999999",
        ]),
      ),
    ).toThrow(/Invalid --max-wait/);
  });

  test("rejects --debounce without --once and --max-wait without --debounce", () => {
    expect(() =>
      parseWatchCommand(parseArgs(["watch", "--debounce", "2"])),
    ).toThrow("--debounce requires --once.");

    expect(() =>
      parseWatchCommand(parseArgs(["watch", "--max-wait", "10"])),
    ).toThrow("--max-wait requires --debounce.");

    expect(() =>
      parseWatchCommand(parseArgs(["watch", "--once", "--max-wait", "10"])),
    ).toThrow("--max-wait requires --debounce.");
  });

  test("rejects missing values, empty --channel parts, extra positionals, and unknown flags", () => {
    expect(() => parseArgs(["watch", "--channel"])).toThrow(
      "Flag --channel requires a value",
    );
    expect(() => parseArgs(["watch", "--timeout", "--once"])).toThrow(
      "Flag --timeout requires a value",
    );
    expect(() =>
      parseWatchCommand(parseArgs(["watch", "--channel", "a,,b"])),
    ).toThrow(/Invalid --channel/);
    expect(() =>
      parseWatchCommand(parseArgs(["watch", "--channel", "   "])),
    ).toThrow(/Invalid --channel/);
    expect(() => parseWatchCommand(parseArgs(["watch", "general"]))).toThrow(
      /Unexpected argument "general"/,
    );
    expect(() =>
      parseWatchCommand(parseArgs(["watch", "--include-bot"])),
    ).toThrow(/Unknown flag "--include-bot"/);
  });

  test("main() rejects invalid watch flags before requiring a Discord token", async () => {
    await expect(main(["watch", "--events", "invalid"])).rejects.toThrow(
      /Invalid --events/,
    );
    await expect(main(["watch", "--after", "12345"])).rejects.toThrow(
      /Invalid --after message ID/,
    );
    await expect(main(["watch", "--after", AFTER_ID])).rejects.toThrow(
      "--after requires at least one --channel.",
    );
    await expect(
      main([
        "watch",
        "--channel",
        "general",
        "--events",
        "members",
        "--after",
        AFTER_ID,
      ]),
    ).rejects.toThrow('--after requires "messages" in --events.');
    await expect(main(["watch", "--timeout", "0"])).rejects.toThrow(
      /Invalid --timeout/,
    );
    await expect(main(["watch", "--debounce", "3"])).rejects.toThrow(
      "--debounce requires --once.",
    );
    await expect(main(["watch", "--once", "--max-wait", "10"])).rejects.toThrow(
      "--max-wait requires --debounce.",
    );
    await expect(main(["watch", "--once", "--debounce", "-1"])).rejects.toThrow(
      /Invalid --debounce/,
    );
  });

  test("CLI subprocess validates watch flags and serves --help with no token present", () => {
    const emptyHome = mkdtempSync(join(tmpdir(), "elkin-watch-no-token-"));
    const indexPath = join(import.meta.dir, "..", "src", "index.ts");
    try {
      const env: Record<string, string> = {
        PATH: process.env.PATH ?? "",
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: join(emptyHome, ".config"),
      };

      const helpProc = Bun.spawnSync(
        [process.execPath, indexPath, "watch", "--help"],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(helpProc.exitCode).toBe(0);
      expect(new TextDecoder().decode(helpProc.stdout)).toContain(WATCH_USAGE);
      expect(new TextDecoder().decode(helpProc.stderr)).toBe("");

      const badAfter = Bun.spawnSync(
        [process.execPath, indexPath, "watch", "--after", AFTER_ID],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(badAfter.exitCode).toBe(1);
      expect(new TextDecoder().decode(badAfter.stdout)).toBe("");
      expect(new TextDecoder().decode(badAfter.stderr)).toContain(
        "--after requires at least one --channel.",
      );

      const badTimeout = Bun.spawnSync(
        [process.execPath, indexPath, "watch", "--timeout", "-3"],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(badTimeout.exitCode).toBe(1);
      expect(new TextDecoder().decode(badTimeout.stdout)).toBe("");
      expect(new TextDecoder().decode(badTimeout.stderr)).toContain(
        'Invalid --timeout "-3"',
      );

      const loneDebounce = Bun.spawnSync(
        [process.execPath, indexPath, "watch", "--debounce", "2"],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(loneDebounce.exitCode).toBe(1);
      expect(new TextDecoder().decode(loneDebounce.stdout)).toBe("");
      expect(new TextDecoder().decode(loneDebounce.stderr)).toContain(
        "--debounce requires --once.",
      );

      const loneMaxWait = Bun.spawnSync(
        [process.execPath, indexPath, "watch", "--once", "--max-wait", "10"],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(loneMaxWait.exitCode).toBe(1);
      expect(new TextDecoder().decode(loneMaxWait.stdout)).toBe("");
      expect(new TextDecoder().decode(loneMaxWait.stderr)).toContain(
        "--max-wait requires --debounce.",
      );
    } finally {
      rmSync(emptyHome, { recursive: true, force: true });
    }
  });
});

describe("computeWatchIntents", () => {
  test("requests minimal intents for messages only", () => {
    expect(computeWatchIntents(["messages"])).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ]);
  });

  test("requests minimal intents for members only", () => {
    expect(computeWatchIntents(["members"])).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMembers,
    ]);
  });

  test("combines intents without duplicates for messages and members", () => {
    expect(computeWatchIntents(["members", "messages", "members"])).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
      GatewayIntentBits.GuildMembers,
    ]);
  });
});

describe("event formatting and role diffing", () => {
  test("formatApiMessageEvent formats REST messages with attachments and reply reference", () => {
    const apiMsg = {
      id: "1345678901234567895",
      channel_id: GENERAL_ID,
      author: {
        id: USER_ID,
        username: "alice",
        global_name: "Alice",
        bot: false,
      },
      content: "see attached",
      attachments: [
        {
          id: "1",
          filename: "report.pdf",
          url: "https://cdn.example/report.pdf",
          content_type: "application/pdf",
        },
      ],
      timestamp: "2026-01-02T03:04:05+00:00",
      message_reference: { message_id: AFTER_ID },
    } as unknown as APIMessage;

    expect(
      formatApiMessageEvent(apiMsg, GUILD_ID, "community/general"),
    ).toEqual({
      type: "message",
      guildId: GUILD_ID,
      channelId: GENERAL_ID,
      channelPath: "community/general",
      messageId: "1345678901234567895",
      author: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      content: "see attached",
      attachments: [
        {
          name: "report.pdf",
          url: "https://cdn.example/report.pdf",
          contentType: "application/pdf",
        },
      ],
      timestamp: "2026-01-02T03:04:05.000Z",
      referenceMessageId: AFTER_ID,
    });
  });

  test("formatGatewayMessageEvent formats live Gateway messages cleanly", () => {
    const gwMsg: GatewayMessageLike = {
      id: "1345678901234567896",
      guildId: GUILD_ID,
      channelId: GENERAL_ID,
      content: "ping",
      createdTimestamp: Date.parse("2026-01-02T03:05:00.000Z"),
      author: {
        id: USER_ID,
        username: "alice",
        globalName: null,
        bot: false,
      },
      attachments: new Map([
        [
          "1",
          {
            name: "photo.png",
            url: "https://cdn.example/photo.png",
            contentType: "image/png",
          },
        ],
      ]),
      reference: null,
    };

    expect(
      formatGatewayMessageEvent(gwMsg, GUILD_ID, "community/general"),
    ).toEqual({
      type: "message",
      guildId: GUILD_ID,
      channelId: GENERAL_ID,
      channelPath: "community/general",
      messageId: "1345678901234567896",
      author: {
        id: USER_ID,
        username: "alice",
        globalName: null,
        bot: false,
      },
      content: "ping",
      attachments: [
        {
          name: "photo.png",
          url: "https://cdn.example/photo.png",
          contentType: "image/png",
        },
      ],
      timestamp: "2026-01-02T03:05:00.000Z",
      referenceMessageId: null,
    });
  });

  test("diffAddedRoles detects newly added roles and ignores removals or @everyone", () => {
    const r1 = { id: "300000000000000001", name: "member" };
    const r2 = { id: "300000000000000002", name: "verified" };
    const r3 = { id: "300000000000000003", name: "mod" };
    const everyone = { id: GUILD_ID, name: "@everyone" };

    expect(diffAddedRoles([r1], [r1, r2, r3], GUILD_ID)).toEqual([r2, r3]);
    expect(diffAddedRoles([r1, r2], [r1], GUILD_ID)).toEqual([]);
    expect(diffAddedRoles([r1], [r1], GUILD_ID)).toEqual([]);
    expect(diffAddedRoles([r1], [r2], GUILD_ID)).toEqual([r2]);
    expect(diffAddedRoles([], [everyone, r1], GUILD_ID)).toEqual([r1]);
  });

  test("formatMemberJoinEvent and formatMemberRolesAddedEvent format member events accurately", () => {
    const makeMember = (
      roles: Array<{ id: string; name: string; position: number }>,
      partial = false,
    ): GatewayMemberLike => ({
      id: USER_ID,
      partial,
      guild: { id: GUILD_ID },
      user: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      roles: { cache: new Map(roles.map((r) => [r.id, r])) },
      joinedAt: new Date("2026-01-02T04:00:00.000Z"),
    });

    const everyone = { id: GUILD_ID, name: "@everyone", position: 0 };
    const memberRole = {
      id: "300000000000000001",
      name: "member",
      position: 1,
    };
    const staffRole = {
      id: "300000000000000002",
      name: "staff",
      position: 5,
    };

    const before = makeMember([everyone, memberRole]);
    const afterAdd = makeMember([everyone, memberRole, staffRole]);
    const afterRemove = makeMember([everyone]);
    const partialOld = makeMember([everyone], true);

    expect(formatMemberJoinEvent(before)).toEqual({
      type: "member_join",
      guildId: GUILD_ID,
      user: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      roles: [{ id: memberRole.id, name: "member" }],
      joinedAt: "2026-01-02T04:00:00.000Z",
    });

    expect(formatMemberRolesAddedEvent(before, afterAdd)).toEqual({
      type: "member_roles_added",
      guildId: GUILD_ID,
      user: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      addedRoles: [{ id: staffRole.id, name: "staff" }],
      roles: [
        { id: staffRole.id, name: "staff" },
        { id: memberRole.id, name: "member" },
      ],
    });

    expect(formatMemberRolesAddedEvent(before, afterRemove)).toBeNull();
    expect(formatMemberRolesAddedEvent(before, before)).toBeNull();
    expect(formatMemberRolesAddedEvent(partialOld, afterAdd)).toBeNull();
  });
});

describe("WatchSession catch-up, deduplication, ordering, and --once", () => {
  test("compareSnowflakes orders 64-bit Snowflakes beyond MAX_SAFE_INTEGER accurately", () => {
    const ids = [
      "1345678901234567899",
      "1345678901234567891",
      "1345678901234567892",
    ];
    expect([...ids].sort(compareSnowflakes)).toEqual([
      "1345678901234567891",
      "1345678901234567892",
      "1345678901234567899",
    ]);
  });

  test("buffers live Gateway messages during catch-up, sorts oldest->newest, deduplicates overlap, and switches to live mode", () => {
    const emitted: WatchEvent[] = [];
    const session = createWatchSession({
      guildId: GUILD_ID,
      selfUserId: BOT_ID,
      events: ["messages"],
      watchedChannelIds: new Set([GENERAL_ID]),
      includeBots: false,
      once: false,
      bufferUntilCatchup: true,
      onEmit: (e) => emitted.push(e),
    });

    expect(session.isBuffering()).toBe(true);

    // Live Gateway events arrive while REST catch-up is in flight:
    // - m3 overlaps with catch-up
    // - m4 is brand-new live-only
    // - bot message should be ignored
    // - other channel should be ignored
    const m3 = makeMessageEvent({
      messageId: "1345678901234567893",
      content: "overlap",
    });
    const m4 = makeMessageEvent({
      messageId: "1345678901234567894",
      content: "live-during-catchup",
    });
    const botMsg = makeMessageEvent({
      messageId: "1345678901234567895",
      author: {
        id: OTHER_BOT_ID,
        username: "helper",
        globalName: null,
        bot: true,
      },
      content: "bot noise",
    });
    const wrongChannel = makeMessageEvent({
      messageId: "1345678901234567896",
      channelId: LOGS_ID,
      channelPath: "community/logs",
      content: "wrong channel",
    });

    session.handleLiveMessage(m3);
    session.handleLiveMessage(m4);
    session.handleLiveMessage(botMsg);
    session.handleLiveMessage(wrongChannel);
    expect(emitted).toHaveLength(0);

    // REST catch-up returns newest-first (m3, m2, m1) plus a self/bot message
    const m1 = makeMessageEvent({
      messageId: "1345678901234567891",
      content: "oldest",
    });
    const m2 = makeMessageEvent({
      messageId: "1345678901234567892",
      content: "middle",
    });
    const selfMsg = makeMessageEvent({
      messageId: "1345678901234567890",
      author: { id: BOT_ID, username: "elkin", globalName: null, bot: false },
      content: "self",
    });

    session.finishCatchup([m3, m2, m1, selfMsg]);
    expect(session.isBuffering()).toBe(false);

    // Emitted oldest -> newest with zero duplicates and m4 flushed right after
    expect(
      emitted.map((e) => (e.type === "message" ? e.messageId : "")),
    ).toEqual([
      "1345678901234567891",
      "1345678901234567892",
      "1345678901234567893",
      "1345678901234567894",
    ]);

    // Subsequent live messages emit directly (and duplicate m4 is ignored)
    const m5 = makeMessageEvent({
      messageId: "1345678901234567897",
      content: "direct-live",
    });
    session.handleLiveMessage(m4);
    session.handleLiveMessage(m5);
    expect(
      emitted.map((e) => (e.type === "message" ? e.messageId : "")),
    ).toEqual([
      "1345678901234567891",
      "1345678901234567892",
      "1345678901234567893",
      "1345678901234567894",
      "1345678901234567897",
    ]);
  });

  test("--once emits ONLY the oldest matching catch-up event and stops immediately", () => {
    const emitted: WatchEvent[] = [];
    let completedCount = 0;

    const session = createWatchSession({
      guildId: GUILD_ID,
      selfUserId: BOT_ID,
      events: ["messages"],
      watchedChannelIds: new Set([GENERAL_ID]),
      includeBots: false,
      once: true,
      bufferUntilCatchup: true,
      onEmit: (e) => emitted.push(e),
      onComplete: () => {
        completedCount += 1;
      },
    });

    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567899", content: "live" }),
    );

    session.finishCatchup([
      makeMessageEvent({ messageId: "1345678901234567895", content: "newer" }),
      makeMessageEvent({ messageId: "1345678901234567892", content: "oldest" }),
    ]);

    expect(emitted).toHaveLength(1);
    expect(
      emitted[0]?.type === "message" ? emitted[0].messageId : undefined,
    ).toBe("1345678901234567892");
    expect(completedCount).toBe(1);
    expect(session.isDone()).toBe(true);

    // Further events after completion are ignored
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567900", content: "extra" }),
    );
    expect(emitted).toHaveLength(1);
    expect(completedCount).toBe(1);
  });

  test("--include-bots emits bot and self messages", () => {
    const emitted: WatchEvent[] = [];
    const session = createWatchSession({
      guildId: GUILD_ID,
      selfUserId: BOT_ID,
      events: ["messages"],
      includeBots: true,
      once: false,
      bufferUntilCatchup: false,
      onEmit: (e) => emitted.push(e),
    });

    session.handleLiveMessage(
      makeMessageEvent({
        messageId: "1345678901234567891",
        author: {
          id: OTHER_BOT_ID,
          username: "helper",
          globalName: null,
          bot: true,
        },
      }),
    );

    expect(emitted).toHaveLength(1);
  });

  test("--once --debounce coalesces bursts and exits only after quiet window elapses", () => {
    const clock = new FakeClock();
    const emitted: WatchEvent[] = [];
    let completedCount = 0;

    const session = createWatchSession({
      guildId: GUILD_ID,
      selfUserId: BOT_ID,
      events: ["messages"],
      includeBots: false,
      once: true,
      debounceMs: 5_000,
      timers: clock,
      bufferUntilCatchup: false,
      onEmit: (e) => emitted.push(e),
      onComplete: () => {
        completedCount += 1;
      },
    });

    // Ignored bot message does NOT arm the debounce timer
    session.handleLiveMessage(
      makeMessageEvent({
        messageId: "1345678901234567890",
        author: {
          id: OTHER_BOT_ID,
          username: "bot",
          globalName: null,
          bot: true,
        },
      }),
    );
    clock.advanceBy(60_000);
    expect(emitted).toHaveLength(0);
    expect(completedCount).toBe(0);
    expect(clock.pendingCount()).toBe(0);

    // 1st matching message emits immediately and arms 5s quiet timer
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567891", content: "part 1" }),
    );
    expect(emitted).toHaveLength(1);
    expect(completedCount).toBe(0);

    // 2nd matching message at +3s resets quiet timer to +8s
    clock.advanceBy(3_000);
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567892", content: "part 2" }),
    );
    expect(emitted).toHaveLength(2);
    expect(completedCount).toBe(0);

    // At +7.9s (4.9s since last event), still waiting
    clock.advanceBy(4_900);
    expect(completedCount).toBe(0);

    // At +8s (5s of quiet), completes cleanly with zero pending timers
    clock.advanceBy(100);
    expect(completedCount).toBe(1);
    expect(session.isDone()).toBe(true);
    expect(clock.pendingCount()).toBe(0);

    // Late message after settle is ignored
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567893", content: "late" }),
    );
    expect(emitted).toHaveLength(2);
  });

  test("--once --debounce --max-wait enforces hard ceiling from 1st matching event under continuous chatter", () => {
    const clock = new FakeClock();
    const emitted: WatchEvent[] = [];
    let completedCount = 0;

    const session = createWatchSession({
      guildId: GUILD_ID,
      selfUserId: BOT_ID,
      events: ["messages"],
      includeBots: false,
      once: true,
      debounceMs: 5_000,
      maxWaitMs: 10_000,
      timers: clock,
      bufferUntilCatchup: false,
      onEmit: (e) => emitted.push(e),
      onComplete: () => {
        completedCount += 1;
      },
    });

    // Continuous chatter every 3s (would keep resetting 5s debounce forever without max-wait)
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567891", content: "msg 1" }),
    );
    clock.advanceBy(3_000);
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567892", content: "msg 2" }),
    );
    clock.advanceBy(3_000);
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567893", content: "msg 3" }),
    );
    clock.advanceBy(3_000);
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567894", content: "msg 4" }),
    );
    expect(emitted).toHaveLength(4);
    expect(completedCount).toBe(0);

    // 1s later hits the 10s hard ceiling from msg 1; cancels pending debounce timer
    clock.advanceBy(1_000);
    expect(completedCount).toBe(1);
    expect(session.isDone()).toBe(true);
    expect(clock.pendingCount()).toBe(0);

    // Subsequent chatter is ignored
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567895", content: "msg 5" }),
    );
    expect(emitted).toHaveLength(4);
  });

  test("--after with --once --debounce emits full catch-up burst and collects follow-up live messages before settling", () => {
    const clock = new FakeClock();
    const emitted: WatchEvent[] = [];
    let completedCount = 0;

    const session = createWatchSession({
      guildId: GUILD_ID,
      selfUserId: BOT_ID,
      events: ["messages"],
      watchedChannelIds: new Set([GENERAL_ID]),
      includeBots: false,
      once: true,
      debounceMs: 4_000,
      maxWaitMs: 12_000,
      timers: clock,
      bufferUntilCatchup: true,
      onEmit: (e) => emitted.push(e),
      onComplete: () => {
        completedCount += 1;
      },
    });

    session.finishCatchup([
      makeMessageEvent({ messageId: "1345678901234567892", content: "c2" }),
      makeMessageEvent({ messageId: "1345678901234567891", content: "c1" }),
    ]);

    expect(emitted).toHaveLength(2);
    expect(completedCount).toBe(0);

    clock.advanceBy(2_000);
    session.handleLiveMessage(
      makeMessageEvent({ messageId: "1345678901234567893", content: "live" }),
    );
    expect(emitted).toHaveLength(3);
    expect(completedCount).toBe(0);

    clock.advanceBy(4_000);
    expect(completedCount).toBe(1);
    expect(clock.pendingCount()).toBe(0);
  });
});

describe("runWatch end-to-end runtime", () => {
  test("fails fast on unresolvable --channel via REST before creating or logging in Gateway client", async () => {
    let clientCreated = false;
    await expect(
      runWatch({
        token: "fake-token",
        rest: { get: async () => [] },
        guildId: GUILD_ID,
        liveSnapshot: makeLiveSnapshot(),
        channels: ["community/nonexistent"],
        events: ["messages"],
        once: false,
        includeBots: false,
        registerSignals: false,
        createClient: () => {
          clientCreated = true;
          return new FakeWatchClient();
        },
      }),
    ).rejects.toThrow(/Channel "community\/nonexistent" not found/);

    expect(clientCreated).toBe(false);
  });

  test("deduplicates aliased channel queries resolving to the same channel ID", () => {
    const live = makeLiveSnapshot();
    const resolved = resolveWatchedChannels(live.channels, [
      "general",
      "community/general",
      GENERAL_ID,
    ]);
    expect(resolved.watchedChannels).toEqual([
      { id: GENERAL_ID, path: "community/general" },
    ]);
    expect([...resolved.watchedChannelIds]).toEqual([GENERAL_ID]);
  });

  test("streams pure NDJSON catch-up + live dedup and exits 0 cleanly on --once", async () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const exitCodes: number[] = [];
    let capturedIntents: GatewayIntentBits[] = [];
    const client = new FakeWatchClient();

    let resolveRest!: (msgs: APIMessage[]) => void;
    const restPromise = new Promise<APIMessage[]>((resolve) => {
      resolveRest = resolve;
    });
    const restCalls: Array<{ route: string; query?: string }> = [];

    const runPromise = runWatch({
      token: "fake-token",
      rest: {
        get: async (route, opts) => {
          restCalls.push({
            route: String(route),
            query: opts?.query?.toString(),
          });
          return restPromise;
        },
      },
      guildId: GUILD_ID,
      liveSnapshot: makeLiveSnapshot(),
      channels: ["community/general"],
      events: ["messages"],
      after: AFTER_ID,
      once: true,
      includeBots: false,
      registerSignals: false,
      createClient: (intents) => {
        capturedIntents = intents;
        return client;
      },
      writeStdout: (chunk) => stdoutLines.push(chunk),
      writeStderr: (chunk) => stderrLines.push(chunk),
      exit: (code) => exitCodes.push(code),
    });

    await Bun.sleep(5);
    expect(capturedIntents).toEqual([
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    ]);
    expect(client.loginCalls).toBe(1);

    // Emit ClientReady to kick off REST catch-up
    client.emit(Events.ClientReady, { user: { id: BOT_ID } });

    // While REST catch-up is pending, a live Gateway message arrives
    client.emit(Events.MessageCreate, {
      id: "1345678901234567893",
      guildId: GUILD_ID,
      channelId: GENERAL_ID,
      content: "live message",
      createdTimestamp: Date.parse("2026-01-02T00:00:03.000Z"),
      author: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      attachments: new Map(),
      reference: null,
    } satisfies GatewayMessageLike);

    // Catch-up returns only a bot message (filtered out), so buffered live message wins
    resolveRest([
      {
        id: "1345678901234567891",
        channel_id: GENERAL_ID,
        author: {
          id: OTHER_BOT_ID,
          username: "otherbot",
          global_name: null,
          bot: true,
        },
        content: "bot msg",
        attachments: [],
        timestamp: "2026-01-02T00:00:01.000Z",
      } as unknown as APIMessage,
    ]);

    await runPromise;

    expect(restCalls).toEqual([
      {
        route: Routes.channelMessages(GENERAL_ID),
        query: `after=${AFTER_ID}&limit=100`,
      },
    ]);
    expect(stdoutLines).toHaveLength(1);
    expect(JSON.parse(stdoutLines[0] ?? "")).toEqual({
      type: "message",
      guildId: GUILD_ID,
      channelId: GENERAL_ID,
      channelPath: "community/general",
      messageId: "1345678901234567893",
      author: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      content: "live message",
      attachments: [],
      timestamp: "2026-01-02T00:00:03.000Z",
      referenceMessageId: null,
    });
    expect(stderrLines).toEqual([]);
    expect(client.destroyCalls).toBe(1);
    expect(exitCodes).toEqual([0]);
  });

  test("exits with code 124 and destroys client on --timeout expiry (canceling active debounce timers)", async () => {
    const clock = new FakeClock();
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const exitCodes: number[] = [];
    const client = new FakeWatchClient();

    const runPromise = runWatch({
      token: "fake-token",
      rest: { get: async () => [] },
      guildId: GUILD_ID,
      liveSnapshot: makeLiveSnapshot(),
      channels: [],
      events: ["messages"],
      once: true,
      debounceMs: 10_000,
      maxWaitMs: 30_000,
      includeBots: false,
      timeoutMs: 5_000,
      timers: clock,
      registerSignals: false,
      createClient: () => client,
      writeStdout: (chunk) => stdoutLines.push(chunk),
      writeStderr: (chunk) => stderrLines.push(chunk),
      exit: (code) => exitCodes.push(code),
    });

    await Promise.resolve();
    // Emit one message at t=2s to arm debounce + maxWait, then let 5s overall timeout expire
    clock.advanceBy(2_000);
    client.emit(Events.MessageCreate, {
      id: "1345678901234567891",
      guildId: GUILD_ID,
      channelId: GENERAL_ID,
      content: "partial burst",
      createdTimestamp: Date.parse("2026-01-02T00:00:02.000Z"),
      author: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      attachments: new Map(),
      reference: null,
    } satisfies GatewayMessageLike);

    clock.advanceBy(3_000);
    await runPromise;

    expect(stdoutLines).toHaveLength(1);
    expect(stderrLines.join("")).toContain("timeout");
    expect(client.destroyCalls).toBe(1);
    expect(exitCodes).toEqual([124]);
    expect(clock.pendingCount()).toBe(0);
  });

  test("runWatch --once --debounce coalesces live burst and exits 0 cleanly with silent stderr", async () => {
    const clock = new FakeClock();
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const exitCodes: number[] = [];
    const client = new FakeWatchClient();

    const runPromise = runWatch({
      token: "fake-token",
      rest: { get: async () => [] },
      guildId: GUILD_ID,
      liveSnapshot: makeLiveSnapshot(),
      channels: ["community/general"],
      events: ["messages"],
      once: true,
      debounceMs: 3_000,
      maxWaitMs: 10_000,
      includeBots: false,
      timers: clock,
      registerSignals: false,
      createClient: () => client,
      writeStdout: (chunk) => stdoutLines.push(chunk),
      writeStderr: (chunk) => stderrLines.push(chunk),
      exit: (code) => exitCodes.push(code),
    });

    await Promise.resolve();

    const sendLive = (id: string, content: string) => {
      client.emit(Events.MessageCreate, {
        id,
        guildId: GUILD_ID,
        channelId: GENERAL_ID,
        content,
        createdTimestamp: Date.parse("2026-01-02T00:00:00.000Z"),
        author: {
          id: USER_ID,
          username: "alice",
          globalName: "Alice",
          bot: false,
        },
        attachments: new Map(),
        reference: null,
      } satisfies GatewayMessageLike);
    };

    sendLive("1345678901234567891", "first");
    clock.advanceBy(2_000);
    sendLive("1345678901234567892", "second");
    clock.advanceBy(2_999);
    expect(exitCodes).toEqual([]);

    clock.advanceBy(1);
    await runPromise;

    expect(
      stdoutLines.map(
        (line) => (JSON.parse(line) as WatchMessageEvent).content,
      ),
    ).toEqual(["first", "second"]);
    expect(stderrLines).toEqual([]);
    expect(client.destroyCalls).toBe(1);
    expect(exitCodes).toEqual([0]);
    expect(clock.pendingCount()).toBe(0);
  });

  test("runWatch --once --debounce --max-wait exits 0 at hard ceiling during nonstop chatter", async () => {
    const clock = new FakeClock();
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const exitCodes: number[] = [];
    const client = new FakeWatchClient();

    const runPromise = runWatch({
      token: "fake-token",
      rest: { get: async () => [] },
      guildId: GUILD_ID,
      liveSnapshot: makeLiveSnapshot(),
      channels: ["community/general"],
      events: ["messages"],
      once: true,
      debounceMs: 4_000,
      maxWaitMs: 7_000,
      includeBots: false,
      timers: clock,
      registerSignals: false,
      createClient: () => client,
      writeStdout: (chunk) => stdoutLines.push(chunk),
      writeStderr: (chunk) => stderrLines.push(chunk),
      exit: (code) => exitCodes.push(code),
    });

    await Promise.resolve();

    const sendLive = (id: string, content: string) => {
      client.emit(Events.MessageCreate, {
        id,
        guildId: GUILD_ID,
        channelId: GENERAL_ID,
        content,
        createdTimestamp: Date.parse("2026-01-02T00:00:00.000Z"),
        author: {
          id: USER_ID,
          username: "alice",
          globalName: "Alice",
          bot: false,
        },
        attachments: new Map(),
        reference: null,
      } satisfies GatewayMessageLike);
    };

    sendLive("1345678901234567891", "m1");
    clock.advanceBy(3_000);
    sendLive("1345678901234567892", "m2");
    clock.advanceBy(3_000);
    sendLive("1345678901234567893", "m3");
    expect(exitCodes).toEqual([]);

    // +1s reaches 7s max-wait ceiling despite 4s debounce having 3s left
    clock.advanceBy(1_000);
    await runPromise;

    expect(
      stdoutLines.map(
        (line) => (JSON.parse(line) as WatchMessageEvent).content,
      ),
    ).toEqual(["m1", "m2", "m3"]);
    expect(stderrLines).toEqual([]);
    expect(client.destroyCalls).toBe(1);
    expect(exitCodes).toEqual([0]);
    expect(clock.pendingCount()).toBe(0);
  });

  test("emits member_roles_added only when roles are added and exits cleanly on --once", async () => {
    const stdoutLines: string[] = [];
    const exitCodes: number[] = [];
    const client = new FakeWatchClient();

    const runPromise = runWatch({
      token: "fake-token",
      rest: { get: async () => [] },
      guildId: GUILD_ID,
      liveSnapshot: makeLiveSnapshot(),
      channels: [],
      events: ["members"],
      once: true,
      includeBots: false,
      registerSignals: false,
      createClient: () => client,
      writeStdout: (chunk) => stdoutLines.push(chunk),
      writeStderr: () => {},
      exit: (code) => exitCodes.push(code),
    });

    await Bun.sleep(5);

    const everyone = { id: GUILD_ID, name: "@everyone", position: 0 };
    const roleA = { id: "300000000000000001", name: "member", position: 1 };
    const roleB = { id: "300000000000000002", name: "verified", position: 2 };

    const makeMember = (
      roles: Array<{ id: string; name: string; position: number }>,
    ): GatewayMemberLike => ({
      id: USER_ID,
      guild: { id: GUILD_ID },
      user: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      roles: { cache: new Map(roles.map((r) => [r.id, r])) },
      joinedAt: new Date("2026-01-02T00:00:00.000Z"),
    });

    // Role removal should NOT emit
    client.emit(
      Events.GuildMemberUpdate,
      makeMember([everyone, roleA]),
      makeMember([everyone]),
    );
    expect(stdoutLines).toHaveLength(0);

    // Role addition SHOULD emit and trigger --once shutdown
    client.emit(
      Events.GuildMemberUpdate,
      makeMember([everyone, roleA]),
      makeMember([everyone, roleA, roleB]),
    );

    await runPromise;

    expect(stdoutLines).toHaveLength(1);
    expect(JSON.parse(stdoutLines[0] ?? "")).toEqual({
      type: "member_roles_added",
      guildId: GUILD_ID,
      user: {
        id: USER_ID,
        username: "alice",
        globalName: "Alice",
        bot: false,
      },
      addedRoles: [{ id: roleB.id, name: "verified" }],
      roles: [
        { id: roleB.id, name: "verified" },
        { id: roleA.id, name: "member" },
      ],
    });
    expect(client.destroyCalls).toBe(1);
    expect(exitCodes).toEqual([0]);
  });

  test("logs catch-up REST failures to stderr and exits 1 without corrupting stdout", async () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const exitCodes: number[] = [];
    const client = new FakeWatchClient();

    const runPromise = runWatch({
      token: "fake-token",
      rest: {
        get: async () => {
          throw new Error("Missing Access");
        },
      },
      guildId: GUILD_ID,
      liveSnapshot: makeLiveSnapshot(),
      channels: ["community/general"],
      events: ["messages"],
      after: AFTER_ID,
      once: false,
      includeBots: false,
      registerSignals: false,
      createClient: () => client,
      writeStdout: (chunk) => stdoutLines.push(chunk),
      writeStderr: (chunk) => stderrLines.push(chunk),
      exit: (code) => exitCodes.push(code),
    });

    await Bun.sleep(5);
    client.emit(Events.ClientReady, { user: { id: BOT_ID } });
    await runPromise;

    expect(stdoutLines).toEqual([]);
    expect(stderrLines.join("")).toContain("Missing Access");
    expect(client.destroyCalls).toBe(1);
    expect(exitCodes).toEqual([1]);
  });
});
