import { ChannelType } from "discord-api-types/v10";
import type { LiveChannel } from "./types.ts";

const SNOWFLAKE_RE = /^\d{17,20}$/;

/**
 * Strips leading decorative symbols/emoji/box-drawing characters and trims
 * so decorated Discord names like `┊🌐・general` normalize to `general`.
 */
export function normalizeDiscordName(name: string): string {
  const stripped = name.replace(/^[^\p{L}\p{N}]+/gu, "").trim();
  return (stripped || name.trim()).toLowerCase();
}

export function formatChannelPath(
  channels: LiveChannel[],
  channel: LiveChannel,
): string {
  const parent = channel.parent_id
    ? channels.find(
        (c) =>
          c.id === channel.parent_id && c.type === ChannelType.GuildCategory,
      )
    : undefined;
  const chName = normalizeDiscordName(channel.name ?? channel.id);
  if (!parent?.name) return chName;
  return `${normalizeDiscordName(parent.name)}/${chName}`;
}

export function resolveChannel(
  channels: LiveChannel[],
  rawQuery: string,
): LiveChannel {
  const query = rawQuery.trim().replace(/^#/, "");
  if (!query) {
    throw new Error("Channel reference cannot be empty");
  }

  const nonCategories = channels.filter(
    (c) => c.type !== ChannelType.GuildCategory,
  );

  if (SNOWFLAKE_RE.test(query)) {
    const byId = nonCategories.find((c) => c.id === query);
    if (!byId) {
      throw new Error(`Channel ID ${query} not found in this guild`);
    }
    return byId;
  }

  const categoriesById = new Map<string, LiveChannel>();
  for (const ch of channels) {
    if (ch.type === ChannelType.GuildCategory) {
      categoriesById.set(ch.id, ch);
    }
  }

  const slashIdx = query.indexOf("/");
  let matches: LiveChannel[];

  if (slashIdx !== -1) {
    const catQuery = normalizeDiscordName(query.slice(0, slashIdx));
    const chQuery = normalizeDiscordName(query.slice(slashIdx + 1));
    matches = nonCategories.filter((ch) => {
      const parent = ch.parent_id
        ? categoriesById.get(ch.parent_id)
        : undefined;
      if (!parent?.name || !ch.name) return false;
      const parentMatches =
        parent.name.toLowerCase() === query.slice(0, slashIdx).toLowerCase() ||
        normalizeDiscordName(parent.name) === catQuery;
      const chMatches =
        ch.name.toLowerCase() === query.slice(slashIdx + 1).toLowerCase() ||
        normalizeDiscordName(ch.name) === chQuery;
      return parentMatches && chMatches;
    });
  } else {
    const target = normalizeDiscordName(query);
    matches = nonCategories.filter((ch) => {
      if (!ch.name) return false;
      return (
        ch.name.toLowerCase() === query.toLowerCase() ||
        normalizeDiscordName(ch.name) === target
      );
    });
  }

  if (matches.length === 1 && matches[0]) {
    return matches[0];
  }

  if (matches.length > 1) {
    const options = matches.map((m) => formatChannelPath(channels, m));
    throw new Error(
      `Ambiguous channel "${rawQuery}" — specify category/channel: ${options.join(", ")}`,
    );
  }

  const available = nonCategories.map((c) => formatChannelPath(channels, c));
  throw new Error(
    `Channel "${rawQuery}" not found. Available: ${available.join(", ")}`,
  );
}
