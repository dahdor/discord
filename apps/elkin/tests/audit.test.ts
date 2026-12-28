import { BRAND } from "@dahdor/discord-core";
import { describe, expect, test } from "bun:test";
import {
  formatMessageDeleteEmbed,
  formatMessageEditEmbed,
  shouldLogDelete,
  shouldLogEdit,
  truncateText,
} from "../src/audit.ts";

describe("audit helpers", () => {
  test("truncateText preserves short strings and caps long strings with ellipsis", () => {
    expect(truncateText("hello", 10)).toBe("hello");
    expect(truncateText("1234567890", 10)).toBe("1234567890");
    expect(truncateText("12345678901", 10)).toBe("1234567...");
    expect(truncateText("abcdef", 3)).toBe("abc");
    expect(truncateText("abcdef", 0)).toBe("");

    const long = "a".repeat(1500);
    const truncated = truncateText(long);
    expect(truncated.length).toBe(1000);
    expect(truncated.endsWith("...")).toBe(true);
  });

  test("shouldLogDelete filters bots, DMs, empty messages, and self-noise in logChannel", () => {
    expect(
      shouldLogDelete({
        isBot: false,
        inGuild: true,
        content: "hello",
        attachmentCount: 0,
        channelId: "200000000000000011",
        logChannelId: "200000000000000021",
      }),
    ).toBe(true);

    expect(
      shouldLogDelete({
        isBot: false,
        inGuild: true,
        content: "   ",
        attachmentCount: 1,
      }),
    ).toBe(true);

    expect(
      shouldLogDelete({
        isBot: true,
        inGuild: true,
        content: "bot msg",
        attachmentCount: 0,
      }),
    ).toBe(false);

    expect(
      shouldLogDelete({
        isBot: false,
        inGuild: false,
        content: "dm msg",
        attachmentCount: 0,
      }),
    ).toBe(false);

    expect(
      shouldLogDelete({
        isBot: false,
        inGuild: true,
        content: "   ",
        attachmentCount: 0,
      }),
    ).toBe(false);

    expect(
      shouldLogDelete({
        isBot: false,
        inGuild: true,
        content: "deleted in log channel",
        attachmentCount: 0,
        channelId: "200000000000000021",
        logChannelId: "200000000000000021",
      }),
    ).toBe(false);
  });

  test("shouldLogEdit filters bots, DMs, no-op trimmed edits, and self-noise in logChannel", () => {
    expect(
      shouldLogEdit({
        isBot: false,
        inGuild: true,
        before: "old text",
        after: "new text",
        channelId: "200000000000000011",
        logChannelId: "200000000000000021",
      }),
    ).toBe(true);

    expect(
      shouldLogEdit({
        isBot: true,
        inGuild: true,
        before: "a",
        after: "b",
      }),
    ).toBe(false);

    expect(
      shouldLogEdit({
        isBot: false,
        inGuild: false,
        before: "a",
        after: "b",
      }),
    ).toBe(false);

    expect(
      shouldLogEdit({
        isBot: false,
        inGuild: true,
        before: "  same  ",
        after: "same",
      }),
    ).toBe(false);

    expect(
      shouldLogEdit({
        isBot: false,
        inGuild: true,
        before: "a",
        after: "b",
        channelId: "200000000000000021",
        logChannelId: "200000000000000021",
      }),
    ).toBe(false);
  });

  test("formatMessageDeleteEmbed renders content, attachments, footer, and color", () => {
    const embed = formatMessageDeleteEmbed({
      authorTag: "alice",
      authorId: "500000000000000001",
      channelId: "200000000000000011",
      content: "deleted note",
      attachments: [
        "https://cdn.example.test/one.png",
        "https://cdn.example.test/two.txt",
      ],
      messageId: "900000000000000001",
      color: "#7E162B",
    });

    expect(embed.title).toBe("message deleted");
    expect(embed.color).toBe(0x7e162b);
    expect(embed.footer).toEqual({ text: "message id: 900000000000000001" });
    expect(embed.description).toContain("<@500000000000000001> (`alice`)");
    expect(embed.description).toContain("<#200000000000000011>");
    expect(embed.description).toContain("**content**\ndeleted note");
    expect(embed.description).toContain(
      "**attachments**\n- https://cdn.example.test/one.png\n- https://cdn.example.test/two.txt",
    );
  });

  test("formatMessageDeleteEmbed truncates long content and defaults color", () => {
    const embed = formatMessageDeleteEmbed({
      authorTag: "bob",
      authorId: "500000000000000002",
      channelId: "200000000000000011",
      content: "x".repeat(1200),
      attachments: [],
      messageId: "900000000000000002",
    });

    expect(embed.color).toBe(BRAND.crimson);
    expect(embed.description).toContain(`${"x".repeat(997)}...`);
    expect(embed.description).not.toContain("**attachments**");
  });

  test("formatMessageEditEmbed renders before/after sections, optional jump link, and truncation", () => {
    const embed = formatMessageEditEmbed({
      authorTag: "alice",
      authorId: "500000000000000001",
      channelId: "200000000000000011",
      before: "draft message",
      after: "y".repeat(1100),
      messageId: "900000000000000003",
      jumpUrl:
        "https://discord.com/channels/100000000000000001/200000000000000011/900000000000000003",
      color: "#1D4ED8",
    });

    expect(embed.title).toBe("message edited");
    expect(embed.color).toBe(0x1d4ed8);
    expect(embed.footer).toEqual({ text: "message id: 900000000000000003" });
    expect(embed.description).toContain(
      "link: [jump to message](https://discord.com/channels/100000000000000001/200000000000000011/900000000000000003)",
    );
    expect(embed.description).toContain("**before**\ndraft message");
    expect(embed.description).toContain(`**after**\n${"y".repeat(997)}...`);
  });
});
