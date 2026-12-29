export interface ParsedArgs {
  positional: string[];
  flags: Map<string, string | true>;
  multiFlags: Map<string, string[]>;
}

export const VALUE_FLAGS = new Set([
  "--guild",
  "-g",
  "--config",
  "--configs",
  "--out",
  "--name",
  "--color",
  "--token",
  "--reply-to",
  "--channel",
  "--events",
  "--after",
  "--timeout",
  "--debounce",
  "--max-wait",
]);

const NUMERIC_VALUE_FLAGS = new Set(["--timeout", "--debounce", "--max-wait"]);

export const SNOWFLAKE_RE = /^\d{17,20}$/;

export const SAY_USAGE =
  "Usage: elkin say <channel> <message...> [--reply-to <message-id>] [--no-ping] [-g <alias|id>]";

export interface SayPayloadOptions {
  content: string;
  replyTo?: string;
  noPing?: boolean;
}

export interface SayMessagePayload {
  content: string;
  message_reference?: { message_id: string };
  allowed_mentions?: { replied_user: false };
}

export interface ParsedSayCommand {
  channelQuery: string;
  payload: SayMessagePayload;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  const flags = new Map<string, string | true>();
  const multiFlags = new Map<string, string[]>();

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg) continue;
    if (VALUE_FLAGS.has(arg)) {
      const next = argv[i + 1];
      const isNegativeNumericValue =
        NUMERIC_VALUE_FLAGS.has(arg) && next !== undefined && /^-\d/.test(next);
      if (!next || (next.startsWith("-") && !isNegativeNumericValue)) {
        throw new Error(`Flag ${arg} requires a value`);
      }
      const key = arg === "-g" ? "--guild" : arg;
      flags.set(key, next);
      const existing = multiFlags.get(key);
      if (existing) {
        existing.push(next);
      } else {
        multiFlags.set(key, [next]);
      }
      i += 1;
      continue;
    }
    if (arg.startsWith("--") || arg === "-h") {
      flags.set(arg, true);
      continue;
    }
    positional.push(arg);
  }

  return { positional, flags, multiFlags };
}

export function getStringFlag(
  flags: Map<string, string | true>,
  name: string,
): string | undefined {
  const val = flags.get(name);
  return typeof val === "string" ? val : undefined;
}

export function getStringListFlag(
  multiFlags: Map<string, string[]>,
  name: string,
): string[] {
  return multiFlags.get(name) ?? [];
}

export function buildSayPayload(options: SayPayloadOptions): SayMessagePayload {
  const content = options.content.trim();
  if (!content) {
    throw new Error("Message content cannot be empty.");
  }

  if (options.replyTo !== undefined) {
    if (!SNOWFLAKE_RE.test(options.replyTo)) {
      throw new Error(
        `Invalid --reply-to message ID "${options.replyTo}": expected a Discord Snowflake ID (17-20 digits).`,
      );
    }
  }

  if (options.noPing && !options.replyTo) {
    throw new Error("--no-ping requires --reply-to <message-id>.");
  }

  const payload: SayMessagePayload = { content };
  if (options.replyTo) {
    payload.message_reference = { message_id: options.replyTo };
    if (options.noPing) {
      payload.allowed_mentions = { replied_user: false };
    }
  }

  return payload;
}

export function parseSayCommand(
  positional: string[],
  flags: Map<string, string | true>,
): ParsedSayCommand {
  const channelQuery = positional[1]?.trim();
  const content = positional.slice(2).join(" ").trim();
  if (!channelQuery || !content) {
    throw new Error(SAY_USAGE);
  }

  const replyTo = getStringFlag(flags, "--reply-to");
  const noPing = flags.has("--no-ping");
  const payload = buildSayPayload({ content, replyTo, noPing });

  return { channelQuery, payload };
}
