import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildSayPayload,
  getStringFlag,
  parseArgs,
  parseSayCommand,
  SAY_USAGE,
} from "../src/cli.ts";
import { main } from "../src/index.ts";

const VALID_SNOWFLAKE_17 = "10000000000000001";
const VALID_SNOWFLAKE_18 = "100000000000000001";
const VALID_SNOWFLAKE_20 = "10000000000000000001";

describe("CLI arg parsing", () => {
  test("parses --reply-to, --no-ping, and -g alongside positional arguments", () => {
    const parsed = parseArgs([
      "say",
      "community/general",
      "hello",
      "world",
      "--reply-to",
      VALID_SNOWFLAKE_18,
      "--no-ping",
      "-g",
      "myserver",
    ]);

    expect(parsed.positional).toEqual([
      "say",
      "community/general",
      "hello",
      "world",
    ]);
    expect(getStringFlag(parsed.flags, "--reply-to")).toBe(VALID_SNOWFLAKE_18);
    expect(parsed.flags.get("--no-ping")).toBe(true);
    expect(getStringFlag(parsed.flags, "--guild")).toBe("myserver");
  });

  test("parses flags placed before positional arguments", () => {
    const parsed = parseArgs([
      "say",
      "-g",
      "alpha",
      "--reply-to",
      VALID_SNOWFLAKE_17,
      "--no-ping",
      "lounge",
      "pingless",
      "reply",
    ]);

    expect(parsed.positional).toEqual(["say", "lounge", "pingless", "reply"]);
    expect(getStringFlag(parsed.flags, "--reply-to")).toBe(VALID_SNOWFLAKE_17);
    expect(parsed.flags.has("--no-ping")).toBe(true);
    expect(getStringFlag(parsed.flags, "--guild")).toBe("alpha");
  });

  test("throws when --reply-to is missing a value", () => {
    expect(() => parseArgs(["say", "general", "hello", "--reply-to"])).toThrow(
      "Flag --reply-to requires a value",
    );
    expect(() =>
      parseArgs(["say", "general", "hello", "--reply-to", "--no-ping"]),
    ).toThrow("Flag --reply-to requires a value");
    expect(() =>
      parseArgs(["say", "general", "hello", "--reply-to", "-g", "myserver"]),
    ).toThrow("Flag --reply-to requires a value");
    expect(() =>
      parseArgs(["say", "general", "hello", "--reply-to", ""]),
    ).toThrow("Flag --reply-to requires a value");
  });

  test("throws when -g is missing a value", () => {
    expect(() => parseArgs(["say", "general", "hello", "-g"])).toThrow(
      "Flag -g requires a value",
    );
  });
});

describe("buildSayPayload & parseSayCommand", () => {
  test("builds exact payload for plain message", () => {
    const payload = buildSayPayload({ content: "  hello world  " });
    expect(payload).toEqual({ content: "hello world" });
    expect(Object.keys(payload)).toEqual(["content"]);
  });

  test("builds exact payload for --reply-to across 17-20 digit Snowflakes", () => {
    for (const id of [
      VALID_SNOWFLAKE_17,
      VALID_SNOWFLAKE_18,
      VALID_SNOWFLAKE_20,
    ]) {
      const payload = buildSayPayload({
        content: "acknowledging",
        replyTo: id,
      });
      expect(payload).toEqual({
        content: "acknowledging",
        message_reference: { message_id: id },
      });
      expect(Object.keys(payload)).toEqual(["content", "message_reference"]);
    }
  });

  test("builds exact payload for --reply-to with --no-ping", () => {
    const payload = buildSayPayload({
      content: "quiet reply",
      replyTo: VALID_SNOWFLAKE_18,
      noPing: true,
    });
    expect(payload).toEqual({
      content: "quiet reply",
      message_reference: { message_id: VALID_SNOWFLAKE_18 },
      allowed_mentions: { replied_user: false },
    });
    expect(Object.keys(payload)).toEqual([
      "content",
      "message_reference",
      "allowed_mentions",
    ]);
  });

  test("rejects non-Snowflake --reply-to values", () => {
    const invalidIds = [
      "",
      "not-a-snowflake",
      "1234567890123456", // 16 digits
      "123456789012345678901", // 21 digits
      "10000000000000000a",
      " 100000000000000001 ",
    ];

    for (const badId of invalidIds) {
      expect(() =>
        buildSayPayload({ content: "hello", replyTo: badId }),
      ).toThrow(/Invalid --reply-to message ID/);
    }
  });

  test("rejects --no-ping when --reply-to is omitted", () => {
    expect(() => buildSayPayload({ content: "hello", noPing: true })).toThrow(
      "--no-ping requires --reply-to <message-id>.",
    );
  });

  test("rejects empty or whitespace-only message content", () => {
    expect(() => buildSayPayload({ content: "" })).toThrow(
      "Message content cannot be empty.",
    );
    expect(() => buildSayPayload({ content: "   \t\n  " })).toThrow(
      "Message content cannot be empty.",
    );
  });

  test("parseSayCommand parses plain, reply, and no-ping invocations end-to-end", () => {
    const plain = parseArgs(["say", "general", "hello", "there"]);
    expect(parseSayCommand(plain.positional, plain.flags)).toEqual({
      channelQuery: "general",
      payload: { content: "hello there" },
    });

    const reply = parseArgs([
      "say",
      "community/general",
      "got",
      "it",
      "--reply-to",
      VALID_SNOWFLAKE_18,
    ]);
    expect(parseSayCommand(reply.positional, reply.flags)).toEqual({
      channelQuery: "community/general",
      payload: {
        content: "got it",
        message_reference: { message_id: VALID_SNOWFLAKE_18 },
      },
    });

    const silentReply = parseArgs([
      "say",
      "community/general",
      "silent",
      "ack",
      "--reply-to",
      VALID_SNOWFLAKE_18,
      "--no-ping",
      "-g",
      "myserver",
    ]);
    expect(parseSayCommand(silentReply.positional, silentReply.flags)).toEqual({
      channelQuery: "community/general",
      payload: {
        content: "silent ack",
        message_reference: { message_id: VALID_SNOWFLAKE_18 },
        allowed_mentions: { replied_user: false },
      },
    });
  });

  test("parseSayCommand rejects missing channel, empty message, bad --reply-to, and lone --no-ping", () => {
    const missingAll = parseArgs(["say"]);
    expect(() =>
      parseSayCommand(missingAll.positional, missingAll.flags),
    ).toThrow(SAY_USAGE);

    const missingMsg = parseArgs(["say", "general"]);
    expect(() =>
      parseSayCommand(missingMsg.positional, missingMsg.flags),
    ).toThrow(SAY_USAGE);

    const whitespaceMsg = parseArgs(["say", "general", "   "]);
    expect(() =>
      parseSayCommand(whitespaceMsg.positional, whitespaceMsg.flags),
    ).toThrow(SAY_USAGE);

    const badReply = parseArgs([
      "say",
      "general",
      "hello",
      "--reply-to",
      "not-a-snowflake",
    ]);
    expect(() => parseSayCommand(badReply.positional, badReply.flags)).toThrow(
      /Invalid --reply-to message ID/,
    );

    const loneNoPing = parseArgs(["say", "general", "hello", "--no-ping"]);
    expect(() =>
      parseSayCommand(loneNoPing.positional, loneNoPing.flags),
    ).toThrow("--no-ping requires --reply-to <message-id>.");
  });
});

describe("elkin say pre-auth validation", () => {
  test("main() rejects invalid --reply-to and lone --no-ping before requiring a Discord token", async () => {
    await expect(
      main(["say", "general", "hello", "--reply-to", "12345"]),
    ).rejects.toThrow(/Invalid --reply-to message ID/);

    await expect(
      main(["say", "general", "hello", "--no-ping"]),
    ).rejects.toThrow("--no-ping requires --reply-to <message-id>.");

    await expect(main(["say", "general"])).rejects.toThrow(SAY_USAGE);
  });

  test("CLI subprocess rejects invalid say flags with no token present in environment or home", () => {
    const emptyHome = mkdtempSync(join(tmpdir(), "elkin-cli-no-token-"));
    const indexPath = join(import.meta.dir, "..", "src", "index.ts");
    try {
      const env: Record<string, string> = {
        PATH: process.env.PATH ?? "",
        HOME: emptyHome,
        USERPROFILE: emptyHome,
        XDG_CONFIG_HOME: join(emptyHome, ".config"),
      };

      const badSnowflake = Bun.spawnSync(
        [
          process.execPath,
          indexPath,
          "say",
          "general",
          "hello",
          "--reply-to",
          "not-an-id",
        ],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(badSnowflake.exitCode).toBe(1);
      expect(new TextDecoder().decode(badSnowflake.stderr)).toContain(
        'Invalid --reply-to message ID "not-an-id"',
      );

      const loneNoPing = Bun.spawnSync(
        [process.execPath, indexPath, "say", "general", "hello", "--no-ping"],
        { env, stdout: "pipe", stderr: "pipe" },
      );
      expect(loneNoPing.exitCode).toBe(1);
      expect(new TextDecoder().decode(loneNoPing.stderr)).toContain(
        "--no-ping requires --reply-to <message-id>.",
      );
    } finally {
      rmSync(emptyHome, { recursive: true, force: true });
    }
  });
});
