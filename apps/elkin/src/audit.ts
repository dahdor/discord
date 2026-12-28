import { elkinEmbed } from "@dahdor/discord-core";
import type { APIEmbed } from "discord-api-types/v10";

const DEFAULT_MAX_TEXT_LENGTH = 1000;

export function truncateText(
  text: string,
  maxLen: number = DEFAULT_MAX_TEXT_LENGTH,
): string {
  if (maxLen <= 0) return "";
  if (text.length <= maxLen) return text;
  if (maxLen <= 3) return text.slice(0, maxLen);
  return `${text.slice(0, maxLen - 3)}...`;
}

export interface DeleteFilterInput {
  isBot: boolean;
  inGuild: boolean;
  content: string;
  attachmentCount: number;
  channelId?: string;
  logChannelId?: string | null;
}

export function shouldLogDelete(input: DeleteFilterInput): boolean {
  if (input.isBot) return false;
  if (!input.inGuild) return false;
  if (input.logChannelId && input.channelId === input.logChannelId) {
    return false;
  }
  if (!input.content.trim() && input.attachmentCount === 0) return false;
  return true;
}

export interface EditFilterInput {
  isBot: boolean;
  inGuild: boolean;
  before: string;
  after: string;
  channelId?: string;
  logChannelId?: string | null;
}

export function shouldLogEdit(input: EditFilterInput): boolean {
  if (input.isBot) return false;
  if (!input.inGuild) return false;
  if (input.logChannelId && input.channelId === input.logChannelId) {
    return false;
  }
  if (input.before.trim() === input.after.trim()) return false;
  return true;
}

export interface MessageDeleteEmbedInput {
  authorTag: string;
  authorId: string;
  channelId: string;
  content: string;
  attachments: string[];
  messageId: string;
  color?: string | number;
}

export function formatMessageDeleteEmbed(
  input: MessageDeleteEmbedInput,
): APIEmbed {
  const lines = [
    `author: <@${input.authorId}> (\`${input.authorTag}\`)`,
    `channel: <#${input.channelId}>`,
  ];

  const trimmedContent = input.content.trim();
  if (trimmedContent) {
    lines.push("", "**content**", truncateText(trimmedContent));
  }

  if (input.attachments.length > 0) {
    const list = input.attachments.map((url) => `- ${url}`).join("\n");
    lines.push("", "**attachments**", truncateText(list));
  }

  if (!trimmedContent && input.attachments.length === 0) {
    lines.push("", "*(no content)*");
  }

  return elkinEmbed({
    title: "message deleted",
    description: lines.join("\n"),
    footer: `message id: ${input.messageId}`,
    color: input.color,
  });
}

export interface MessageEditEmbedInput {
  authorTag: string;
  authorId: string;
  channelId: string;
  before: string;
  after: string;
  messageId: string;
  jumpUrl?: string;
  color?: string | number;
}

export function formatMessageEditEmbed(input: MessageEditEmbedInput): APIEmbed {
  const lines = [
    `author: <@${input.authorId}> (\`${input.authorTag}\`)`,
    `channel: <#${input.channelId}>`,
  ];

  if (input.jumpUrl) {
    lines.push(`link: [jump to message](${input.jumpUrl})`);
  }

  const beforeText = input.before.trim();
  const afterText = input.after.trim();

  lines.push(
    "",
    "**before**",
    beforeText ? truncateText(beforeText) : "*(empty)*",
    "",
    "**after**",
    afterText ? truncateText(afterText) : "*(empty)*",
  );

  return elkinEmbed({
    title: "message edited",
    description: lines.join("\n"),
    footer: `message id: ${input.messageId}`,
    color: input.color,
  });
}
