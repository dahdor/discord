import {
  fetchLiveSnapshot,
  formatChannelPath,
  normalizeDiscordName,
  resolveChannel,
  type LiveChannel,
  type LiveGuildSnapshot,
} from "@dahdor/discord-core";
import type { REST } from "@discordjs/rest";
import {
  ChannelType,
  Routes,
  type APIMessage,
  type Snowflake,
} from "discord-api-types/v10";
import { Client, Events, GatewayIntentBits } from "discord.js";
import {
  getStringFlag,
  getStringListFlag,
  SNOWFLAKE_RE,
  type ParsedArgs,
} from "./cli.ts";
import { createShutdownController } from "./shutdown.ts";

export type WatchEventCategory = "messages" | "members";

export const VALID_WATCH_EVENTS: readonly WatchEventCategory[] = [
  "messages",
  "members",
];

export const WATCH_USAGE =
  "Usage: elkin watch [-g <alias|id>] [--channel <ch>...] [--events <list>] [--after <message-id>] [--once] [--debounce <seconds>] [--max-wait <seconds>] [--include-bots] [--timeout <seconds>]";

export const WATCH_HELP = [
  WATCH_USAGE,
  "",
  "Stream live Discord guild events as NDJSON on stdout (diagnostics on stderr).",
  "",
  "Options:",
  "  -g, --guild <alias|id>    Target guild alias or Snowflake ID",
  "  --channel <ch>            Filter messages to channel(s) (repeatable or comma-separated)",
  "  --events <list>           Comma-separated subset of messages,members (default: messages)",
  "  --after <message-id>      Lossless REST catch-up after Snowflake ID (requires --channel and messages)",
  "  --once                    Exit 0 after the first matching event (or after burst settles with --debounce)",
  "  --debounce <seconds>      Quiet window after each matching event before exiting 0 (requires --once)",
  "  --max-wait <seconds>      Hard ceiling from the first matching event before exiting 0 (requires --debounce)",
  "  --include-bots            Include bot and self messages/member events",
  "  --timeout <seconds>       Exit 124 if still running after N seconds",
].join("\n");

const ALLOWED_WATCH_FLAGS = new Set([
  "--guild",
  "--channel",
  "--events",
  "--after",
  "--once",
  "--debounce",
  "--max-wait",
  "--include-bots",
  "--timeout",
  "--help",
  "-h",
]);

const MAX_TIMEOUT_MS = 2_147_483_647;
const CATCHUP_PAGE_LIMIT = 100;
const MAX_CATCHUP_PAGES = 10;
const MAX_SEEN_MESSAGE_IDS = 10_000;

export interface ParsedWatchCommand {
  guild?: string;
  channels: string[];
  events: WatchEventCategory[];
  after?: string;
  once: boolean;
  debounceMs?: number;
  maxWaitMs?: number;
  includeBots: boolean;
  timeoutMs?: number;
}

export interface WatchTimerScheduler {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

const DEFAULT_TIMER_SCHEDULER: WatchTimerScheduler = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => {
    globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

export interface WatchUser {
  id: string;
  username: string;
  globalName: string | null;
  bot: boolean;
}

export interface WatchAttachment {
  name: string | null;
  url: string;
  contentType: string | null;
}

export interface WatchRole {
  id: string;
  name: string;
}

export interface WatchMessageEvent {
  type: "message";
  guildId: string;
  channelId: string;
  channelPath: string;
  messageId: string;
  author: WatchUser;
  content: string;
  attachments: WatchAttachment[];
  timestamp: string;
  referenceMessageId: string | null;
}

export interface WatchMemberJoinEvent {
  type: "member_join";
  guildId: string;
  user: WatchUser;
  roles: WatchRole[];
  joinedAt: string | null;
}

export interface WatchMemberRolesAddedEvent {
  type: "member_roles_added";
  guildId: string;
  user: WatchUser;
  addedRoles: WatchRole[];
  roles: WatchRole[];
}

export type WatchEvent =
  WatchMessageEvent | WatchMemberJoinEvent | WatchMemberRolesAddedEvent;

export interface GatewayChannelLike {
  name?: string | null;
  parentId?: string | null;
  parent?: { name?: string | null } | null;
}

export interface GatewayMessageLike {
  id: string;
  guildId: string | null;
  channelId: string;
  content: string;
  createdTimestamp: number;
  channel?: GatewayChannelLike | null;
  author: {
    id: string;
    username: string;
    globalName?: string | null;
    bot?: boolean;
  };
  attachments: {
    values(): Iterable<{
      name?: string | null;
      url: string;
      contentType?: string | null;
    }>;
  };
  reference?: {
    messageId?: string | null;
  } | null;
}

export interface GatewayRoleLike {
  id: string;
  name: string;
  position?: number;
}

export interface GatewayMemberLike {
  id: string;
  partial?: boolean;
  guild: { id: string };
  user: {
    id: string;
    username: string;
    globalName?: string | null;
    bot?: boolean;
  };
  roles: {
    cache: {
      values(): Iterable<GatewayRoleLike>;
    };
  };
  joinedAt?: Date | null;
}

export interface WatchClientLike {
  on(
    event: typeof Events.MessageCreate,
    listener: (message: GatewayMessageLike) => void,
  ): unknown;
  on(
    event: typeof Events.GuildMemberAdd,
    listener: (member: GatewayMemberLike) => void,
  ): unknown;
  on(
    event: typeof Events.GuildMemberUpdate,
    listener: (
      oldMember: GatewayMemberLike,
      newMember: GatewayMemberLike,
    ) => void,
  ): unknown;
  on(event: typeof Events.Error, listener: (err: Error) => void): unknown;
  on(
    event: typeof Events.ShardError,
    listener: (err: Error, shardId: number) => void,
  ): unknown;
  on(
    event: typeof Events.ShardDisconnect,
    listener: (
      closeEvent: { code: number; reason?: string },
      shardId: number,
    ) => void,
  ): unknown;
  once(
    event: typeof Events.ClientReady,
    listener: (readyClient: { user: { id: string } }) => void,
  ): unknown;
  login(token: string): Promise<string>;
  destroy(): Promise<void>;
}

function parsePositiveDurationMs(
  flagName: string,
  raw: string | undefined,
): number | undefined {
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  const seconds = trimmed.length > 0 ? Number(trimmed) : Number.NaN;
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(
      `Invalid ${flagName} "${raw}": expected a positive finite number of seconds.`,
    );
  }
  const ms = Math.round(seconds * 1000);
  if (ms <= 0 || ms > MAX_TIMEOUT_MS) {
    throw new Error(
      `Invalid ${flagName} "${raw}": duration out of supported range.`,
    );
  }
  return ms;
}

export function parseWatchCommand(parsed: ParsedArgs): ParsedWatchCommand {
  if (parsed.positional.length > 1) {
    throw new Error(
      `Unexpected argument "${parsed.positional[1]}". ${WATCH_USAGE}`,
    );
  }

  for (const key of parsed.flags.keys()) {
    if (!ALLOWED_WATCH_FLAGS.has(key)) {
      throw new Error(`Unknown flag "${key}". ${WATCH_USAGE}`);
    }
  }

  const rawChannels = getStringListFlag(parsed.multiFlags, "--channel");
  const channelSet = new Set<string>();
  for (const raw of rawChannels) {
    for (const part of raw.split(",")) {
      const trimmed = part.trim();
      if (!trimmed) {
        throw new Error(
          `Invalid --channel "${raw}": channel entries cannot be empty.`,
        );
      }
      channelSet.add(trimmed);
    }
  }
  const channels = [...channelSet];

  const rawEvents = getStringListFlag(parsed.multiFlags, "--events");
  let events: WatchEventCategory[];
  if (rawEvents.length === 0) {
    events = ["messages"];
  } else {
    const eventSet = new Set<WatchEventCategory>();
    for (const raw of rawEvents) {
      for (const part of raw.split(",")) {
        const token = part.trim().toLowerCase();
        if (!token) {
          throw new Error(
            `Invalid --events "${raw}": event list cannot contain empty values (expected subset of ${VALID_WATCH_EVENTS.join(", ")}).`,
          );
        }
        if (token !== "messages" && token !== "members") {
          throw new Error(
            `Invalid --events value "${token}": expected a comma-separated subset of ${VALID_WATCH_EVENTS.join(", ")}.`,
          );
        }
        eventSet.add(token);
      }
    }
    events = [...eventSet];
  }

  const after = getStringFlag(parsed.flags, "--after");
  if (after !== undefined) {
    if (!SNOWFLAKE_RE.test(after)) {
      throw new Error(
        `Invalid --after message ID "${after}": expected a Discord Snowflake ID (17-20 digits).`,
      );
    }
    if (!events.includes("messages")) {
      throw new Error('--after requires "messages" in --events.');
    }
    if (channels.length === 0) {
      throw new Error("--after requires at least one --channel.");
    }
  }

  const once = parsed.flags.has("--once");
  const debounceMs = parsePositiveDurationMs(
    "--debounce",
    getStringFlag(parsed.flags, "--debounce"),
  );
  if (debounceMs !== undefined && !once) {
    throw new Error("--debounce requires --once.");
  }

  const maxWaitMs = parsePositiveDurationMs(
    "--max-wait",
    getStringFlag(parsed.flags, "--max-wait"),
  );
  if (maxWaitMs !== undefined && debounceMs === undefined) {
    throw new Error("--max-wait requires --debounce.");
  }

  const timeoutMs = parsePositiveDurationMs(
    "--timeout",
    getStringFlag(parsed.flags, "--timeout"),
  );

  return {
    guild: getStringFlag(parsed.flags, "--guild"),
    channels,
    events,
    after,
    once,
    debounceMs,
    maxWaitMs,
    includeBots: parsed.flags.has("--include-bots"),
    timeoutMs,
  };
}

export function computeWatchIntents(
  events: readonly WatchEventCategory[],
): GatewayIntentBits[] {
  const intents: GatewayIntentBits[] = [GatewayIntentBits.Guilds];
  const enabled = new Set(events);

  if (enabled.has("messages")) {
    intents.push(
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.MessageContent,
    );
  }
  if (enabled.has("members")) {
    intents.push(GatewayIntentBits.GuildMembers);
  }

  return intents;
}

export function compareSnowflakes(a: string, b: string): number {
  const bi = BigInt(a);
  const bj = BigInt(b);
  if (bi < bj) return -1;
  if (bi > bj) return 1;
  return 0;
}

export function shouldEmitForUser(
  user: Pick<WatchUser, "id" | "bot">,
  options: { includeBots: boolean; selfUserId?: string },
): boolean {
  if (options.includeBots) return true;
  if (user.bot) return false;
  if (options.selfUserId && user.id === options.selfUserId) return false;
  return true;
}

export function diffAddedRoles(
  oldRoles: readonly WatchRole[],
  newRoles: readonly WatchRole[],
  guildId?: string,
): WatchRole[] {
  const previousIds = new Set(oldRoles.map((r) => r.id));
  return newRoles.filter((r) => r.id !== guildId && !previousIds.has(r.id));
}

export function extractMemberRoles(member: GatewayMemberLike): WatchRole[] {
  return [...member.roles.cache.values()]
    .filter((r) => r.id !== member.guild.id)
    .sort(
      (a, b) =>
        (b.position ?? 0) - (a.position ?? 0) || a.id.localeCompare(b.id),
    )
    .map((r) => ({ id: r.id, name: r.name }));
}

function normalizeIsoTimestamp(raw: string): string {
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? raw : new Date(ms).toISOString();
}

export function formatApiMessageEvent(
  message: APIMessage,
  guildId: string,
  channelPath: string,
): WatchMessageEvent {
  return {
    type: "message",
    guildId,
    channelId: message.channel_id,
    channelPath,
    messageId: message.id,
    author: {
      id: message.author.id,
      username: message.author.username,
      globalName: message.author.global_name ?? null,
      bot: Boolean(message.author.bot),
    },
    content: message.content ?? "",
    attachments: (message.attachments ?? []).map((att) => ({
      name: att.filename ?? null,
      url: att.url,
      contentType: att.content_type ?? null,
    })),
    timestamp: normalizeIsoTimestamp(message.timestamp),
    referenceMessageId: message.message_reference?.message_id ?? null,
  };
}

export function formatGatewayMessageEvent(
  message: GatewayMessageLike,
  guildId: string,
  channelPath: string,
): WatchMessageEvent {
  return {
    type: "message",
    guildId,
    channelId: message.channelId,
    channelPath,
    messageId: message.id,
    author: {
      id: message.author.id,
      username: message.author.username,
      globalName: message.author.globalName ?? null,
      bot: Boolean(message.author.bot),
    },
    content: message.content ?? "",
    attachments: [...message.attachments.values()].map((att) => ({
      name: att.name ?? null,
      url: att.url,
      contentType: att.contentType ?? null,
    })),
    timestamp: new Date(message.createdTimestamp).toISOString(),
    referenceMessageId: message.reference?.messageId ?? null,
  };
}

export function formatMemberJoinEvent(
  member: GatewayMemberLike,
): WatchMemberJoinEvent {
  return {
    type: "member_join",
    guildId: member.guild.id,
    user: {
      id: member.user.id,
      username: member.user.username,
      globalName: member.user.globalName ?? null,
      bot: Boolean(member.user.bot),
    },
    roles: extractMemberRoles(member),
    joinedAt: member.joinedAt ? member.joinedAt.toISOString() : null,
  };
}

export function formatMemberRolesAddedEvent(
  oldMember: GatewayMemberLike,
  newMember: GatewayMemberLike,
): WatchMemberRolesAddedEvent | null {
  if (oldMember.partial) return null;

  const oldRoles = extractMemberRoles(oldMember);
  const newRoles = extractMemberRoles(newMember);
  const addedRoles = diffAddedRoles(oldRoles, newRoles, newMember.guild.id);
  if (addedRoles.length === 0) return null;

  return {
    type: "member_roles_added",
    guildId: newMember.guild.id,
    user: {
      id: newMember.user.id,
      username: newMember.user.username,
      globalName: newMember.user.globalName ?? null,
      bot: Boolean(newMember.user.bot),
    },
    addedRoles,
    roles: newRoles,
  };
}

export interface ResolvedWatchChannels {
  watchedChannels: Array<{ id: string; path: string }>;
  watchedChannelIds: Set<string>;
  channelPathById: Map<string, string>;
}

export function resolveWatchedChannels(
  liveChannels: LiveChannel[],
  channelQueries: readonly string[],
): ResolvedWatchChannels {
  const channelPathById = new Map<string, string>();
  for (const ch of liveChannels) {
    if (ch.type !== ChannelType.GuildCategory) {
      channelPathById.set(ch.id, formatChannelPath(liveChannels, ch));
    }
  }

  const watchedChannels: Array<{ id: string; path: string }> = [];
  const watchedChannelIds = new Set<string>();
  for (const query of channelQueries) {
    const resolved = resolveChannel(liveChannels, query);
    if (!watchedChannelIds.has(resolved.id)) {
      watchedChannelIds.add(resolved.id);
      watchedChannels.push({
        id: resolved.id,
        path:
          channelPathById.get(resolved.id) ??
          formatChannelPath(liveChannels, resolved),
      });
    }
  }

  return { watchedChannels, watchedChannelIds, channelPathById };
}

function resolveGatewayChannelPath(
  channelPathById: ReadonlyMap<string, string>,
  message: Pick<GatewayMessageLike, "channelId" | "channel">,
): string {
  const known = channelPathById.get(message.channelId);
  if (known) return known;

  const chName = message.channel?.name;
  if (chName) {
    const parentId = message.channel?.parentId;
    if (parentId) {
      const parentKnown = channelPathById.get(parentId);
      if (parentKnown) {
        return `${parentKnown}/${normalizeDiscordName(chName)}`;
      }
    }
    const parentName = message.channel?.parent?.name;
    if (parentName) {
      return `${normalizeDiscordName(parentName)}/${normalizeDiscordName(chName)}`;
    }
    return normalizeDiscordName(chName);
  }

  return message.channelId;
}

export async function fetchChannelCatchupMessages(
  rest: Pick<REST, "get">,
  channelId: string,
  afterMessageId: string,
  options: { stopAfterFirstMatch?: (msg: APIMessage) => boolean } = {},
): Promise<APIMessage[]> {
  const collected: APIMessage[] = [];
  let cursor = afterMessageId;

  for (let page = 0; page < MAX_CATCHUP_PAGES; page += 1) {
    const batch = (await rest.get(Routes.channelMessages(channelId), {
      query: new URLSearchParams({
        after: cursor,
        limit: String(CATCHUP_PAGE_LIMIT),
      }),
    })) as APIMessage[];

    if (batch.length === 0) break;
    collected.push(...batch);

    if (
      options.stopAfterFirstMatch &&
      batch.some((m) => options.stopAfterFirstMatch?.(m))
    ) {
      break;
    }

    if (batch.length < CATCHUP_PAGE_LIMIT) break;

    let maxId = cursor;
    for (const msg of batch) {
      if (compareSnowflakes(msg.id, maxId) > 0) {
        maxId = msg.id;
      }
    }
    if (maxId === cursor) break;
    cursor = maxId;
  }

  return collected;
}

export interface WatchSessionOptions {
  guildId: string;
  selfUserId?: string;
  events: readonly WatchEventCategory[];
  watchedChannelIds?: ReadonlySet<string>;
  includeBots: boolean;
  once: boolean;
  debounceMs?: number;
  maxWaitMs?: number;
  timers?: WatchTimerScheduler;
  bufferUntilCatchup: boolean;
  onEmit: (event: WatchEvent) => void;
  onComplete?: () => void;
}

export interface WatchSession {
  isBuffering: () => boolean;
  isDone: () => boolean;
  handleLiveMessage: (event: WatchMessageEvent) => void;
  handleMemberEvent: (
    event: WatchMemberJoinEvent | WatchMemberRolesAddedEvent,
  ) => void;
  finishCatchup: (catchupMessages: readonly WatchMessageEvent[]) => void;
  dispose: () => void;
}

export function createWatchSession(options: WatchSessionOptions): WatchSession {
  let buffering = options.bufferUntilCatchup;
  let completed = false;
  let debounceHandle: unknown;
  let maxWaitHandle: unknown;
  const timers = options.timers ?? DEFAULT_TIMER_SCHEDULER;
  const seenMessageIds = new Set<string>();
  const bufferedEvents: WatchEvent[] = [];
  const enabledEvents = new Set(options.events);

  const clearBurstTimers = (): void => {
    if (debounceHandle !== undefined) {
      timers.clearTimeout(debounceHandle);
      debounceHandle = undefined;
    }
    if (maxWaitHandle !== undefined) {
      timers.clearTimeout(maxWaitHandle);
      maxWaitHandle = undefined;
    }
  };

  const completeSession = (): void => {
    if (completed) return;
    completed = true;
    clearBurstTimers();
    options.onComplete?.();
  };

  const rememberMessageId = (id: string): boolean => {
    if (seenMessageIds.has(id)) return false;
    seenMessageIds.add(id);
    if (seenMessageIds.size > MAX_SEEN_MESSAGE_IDS) {
      const oldest = seenMessageIds.values().next().value;
      if (oldest !== undefined) seenMessageIds.delete(oldest);
    }
    return true;
  };

  const matchesMessageFilter = (event: WatchMessageEvent): boolean => {
    if (!enabledEvents.has("messages")) return false;
    if (event.guildId !== options.guildId) return false;
    if (
      options.watchedChannelIds &&
      options.watchedChannelIds.size > 0 &&
      !options.watchedChannelIds.has(event.channelId)
    ) {
      return false;
    }
    return shouldEmitForUser(event.author, {
      includeBots: options.includeBots,
      selfUserId: options.selfUserId,
    });
  };

  const matchesMemberFilter = (
    event: WatchMemberJoinEvent | WatchMemberRolesAddedEvent,
  ): boolean => {
    if (!enabledEvents.has("members")) return false;
    if (event.guildId !== options.guildId) return false;
    return shouldEmitForUser(event.user, {
      includeBots: options.includeBots,
      selfUserId: options.selfUserId,
    });
  };

  const armBurstTimers = (): void => {
    if (options.debounceMs === undefined) return;
    if (debounceHandle !== undefined) {
      timers.clearTimeout(debounceHandle);
    }
    debounceHandle = timers.setTimeout(() => {
      debounceHandle = undefined;
      completeSession();
    }, options.debounceMs);

    if (options.maxWaitMs !== undefined && maxWaitHandle === undefined) {
      maxWaitHandle = timers.setTimeout(() => {
        maxWaitHandle = undefined;
        completeSession();
      }, options.maxWaitMs);
    }
  };

  const emitNow = (event: WatchEvent): boolean => {
    if (completed) return true;
    if (event.type === "message" && !rememberMessageId(event.messageId)) {
      return false;
    }
    options.onEmit(event);
    if (options.once) {
      if (options.debounceMs !== undefined) {
        armBurstTimers();
        return false;
      }
      completeSession();
      return true;
    }
    return false;
  };

  return {
    isBuffering: () => buffering,
    isDone: () => completed,

    handleLiveMessage: (event: WatchMessageEvent): void => {
      if (completed) return;
      if (!matchesMessageFilter(event)) return;
      if (buffering) {
        bufferedEvents.push(event);
        return;
      }
      emitNow(event);
    },

    handleMemberEvent: (
      event: WatchMemberJoinEvent | WatchMemberRolesAddedEvent,
    ): void => {
      if (completed) return;
      if (!matchesMemberFilter(event)) return;
      if (buffering) {
        bufferedEvents.push(event);
        return;
      }
      emitNow(event);
    },

    finishCatchup: (catchupMessages: readonly WatchMessageEvent[]): void => {
      if (completed) {
        buffering = false;
        bufferedEvents.length = 0;
        return;
      }

      const sortedCatchup = catchupMessages
        .filter(matchesMessageFilter)
        .sort((a, b) => compareSnowflakes(a.messageId, b.messageId));

      for (const msg of sortedCatchup) {
        if (emitNow(msg)) {
          buffering = false;
          bufferedEvents.length = 0;
          return;
        }
      }

      const pending = bufferedEvents.splice(0, bufferedEvents.length);
      for (const buffered of pending) {
        if (emitNow(buffered)) {
          buffering = false;
          return;
        }
      }

      buffering = false;
    },

    dispose: (): void => {
      completed = true;
      buffering = false;
      bufferedEvents.length = 0;
      clearBurstTimers();
    },
  };
}

export interface RunWatchOptions extends ParsedWatchCommand {
  token: string;
  rest: Pick<REST, "get">;
  guildId: Snowflake;
  liveSnapshot?: LiveGuildSnapshot;
  createClient?: (intents: GatewayIntentBits[]) => WatchClientLike;
  timers?: WatchTimerScheduler;
  writeStdout?: (chunk: string) => void;
  writeStderr?: (chunk: string) => void;
  exit?: (code: number) => void;
  registerSignals?: boolean;
}

export async function runWatch(options: RunWatchOptions): Promise<void> {
  const writeStdout =
    options.writeStdout ?? ((chunk: string) => process.stdout.write(chunk));
  const writeStderr =
    options.writeStderr ?? ((chunk: string) => process.stderr.write(chunk));
  const exitFn = options.exit ?? ((code: number) => process.exit(code));
  const timers = options.timers ?? DEFAULT_TIMER_SCHEDULER;
  const registerSignals = options.registerSignals ?? true;

  // Fail fast via REST before opening a Gateway connection.
  const live =
    options.liveSnapshot ??
    (await fetchLiveSnapshot(options.rest as REST, options.guildId));
  const { watchedChannels, watchedChannelIds, channelPathById } =
    resolveWatchedChannels(live.channels, options.channels);

  const intents = computeWatchIntents(options.events);
  const client: WatchClientLike = options.createClient
    ? options.createClient(intents)
    : new Client({ intents });

  let timeoutHandle: unknown;
  let resolveDone!: () => void;
  const donePromise = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const onSigInt = () => shutdown.trigger("SIGINT", 0);
  const onSigTerm = () => shutdown.trigger("SIGTERM", 0);

  const cleanupHandles = (): void => {
    session.dispose();
    if (timeoutHandle !== undefined) {
      timers.clearTimeout(timeoutHandle);
      timeoutHandle = undefined;
    }
    if (registerSignals) {
      process.off("SIGINT", onSigInt);
      process.off("SIGTERM", onSigTerm);
    }
  };

  const shutdown = createShutdownController({
    destroy: async () => {
      cleanupHandles();
      await client.destroy();
    },
    exit: (code) => {
      resolveDone();
      exitFn(code);
    },
    log: (message) => {
      if (!message.includes("(once)")) {
        writeStderr(`${message}\n`);
      }
    },
    logError: (message) => {
      writeStderr(`${message}\n`);
    },
  });

  const session = createWatchSession({
    guildId: options.guildId,
    selfUserId: live.bot.id,
    events: options.events,
    watchedChannelIds:
      watchedChannelIds.size > 0 ? watchedChannelIds : undefined,
    includeBots: options.includeBots,
    once: options.once,
    debounceMs: options.debounceMs,
    maxWaitMs: options.maxWaitMs,
    timers,
    bufferUntilCatchup: Boolean(options.after),
    onEmit: (event) => {
      writeStdout(`${JSON.stringify(event)}\n`);
    },
    onComplete: () => {
      shutdown.trigger("once", 0);
    },
  });

  const enabledEvents = new Set(options.events);

  if (enabledEvents.has("messages")) {
    client.on(Events.MessageCreate, (message) => {
      if (shutdown.isShuttingDown() || session.isDone()) return;
      if (message.guildId !== options.guildId) return;
      const channelPath = resolveGatewayChannelPath(channelPathById, message);
      session.handleLiveMessage(
        formatGatewayMessageEvent(message, options.guildId, channelPath),
      );
    });
  }

  if (enabledEvents.has("members")) {
    client.on(Events.GuildMemberAdd, (member) => {
      if (shutdown.isShuttingDown() || session.isDone()) return;
      if (member.guild.id !== options.guildId) return;
      session.handleMemberEvent(formatMemberJoinEvent(member));
    });

    client.on(Events.GuildMemberUpdate, (oldMember, newMember) => {
      if (shutdown.isShuttingDown() || session.isDone()) return;
      if (newMember.guild.id !== options.guildId) return;
      const event = formatMemberRolesAddedEvent(oldMember, newMember);
      if (event) {
        session.handleMemberEvent(event);
      }
    });
  }

  client.on(Events.Error, (err) => {
    writeStderr(`discord client error: ${err.message}\n`);
  });

  client.on(Events.ShardError, (err, shardId) => {
    writeStderr(`discord shard ${shardId} error: ${err.message}\n`);
  });

  client.on(Events.ShardDisconnect, (closeEvent, shardId) => {
    if (shutdown.isShuttingDown()) return;
    writeStderr(
      `discord shard ${shardId} disconnected (code=${closeEvent.code}, reason=${closeEvent.reason || "none"})\n`,
    );
    shutdown.trigger(`shard_disconnect:${closeEvent.code}`, 1);
  });

  client.once(Events.ClientReady, () => {
    if (shutdown.isShuttingDown() || !options.after) return;
    const afterId = options.after;

    void (async () => {
      try {
        const batches = await Promise.all(
          watchedChannels.map(async (ch) => {
            const rawMessages = await fetchChannelCatchupMessages(
              options.rest,
              ch.id,
              afterId,
              options.once && options.debounceMs === undefined
                ? {
                    stopAfterFirstMatch: (msg) =>
                      shouldEmitForUser(
                        { id: msg.author.id, bot: Boolean(msg.author.bot) },
                        {
                          includeBots: options.includeBots,
                          selfUserId: live.bot.id,
                        },
                      ),
                  }
                : undefined,
            );
            return rawMessages.map((msg) =>
              formatApiMessageEvent(msg, options.guildId, ch.path),
            );
          }),
        );
        if (shutdown.isShuttingDown()) return;
        session.finishCatchup(batches.flat());
      } catch (err: unknown) {
        if (shutdown.isShuttingDown()) return;
        const message = err instanceof Error ? err.message : String(err);
        writeStderr(`watch catch-up error: ${message}\n`);
        shutdown.trigger("catchup_error", 1);
      }
    })();
  });

  if (registerSignals) {
    process.once("SIGINT", onSigInt);
    process.once("SIGTERM", onSigTerm);
  }

  if (options.timeoutMs !== undefined) {
    timeoutHandle = timers.setTimeout(() => {
      timeoutHandle = undefined;
      shutdown.trigger("timeout", 124);
    }, options.timeoutMs);
  }

  try {
    await client.login(options.token);
  } catch (err: unknown) {
    if (shutdown.isShuttingDown()) {
      await donePromise;
      return;
    }
    cleanupHandles();
    await client.destroy().catch(() => {});
    throw err;
  }

  if (shutdown.isShuttingDown()) {
    await donePromise;
    return;
  }

  await donePromise;
}
