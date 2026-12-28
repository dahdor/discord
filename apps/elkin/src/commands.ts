import {
  elkinEmbed,
  parseColor,
  type GuildBotConfig,
} from "@dahdor/discord-core";
import type { REST } from "@discordjs/rest";
import {
  ApplicationCommandOptionType,
  ChannelType,
  MessageFlags,
  PermissionFlagsBits,
  Routes,
  type ApplicationCommandOptionAllowedChannelType,
  type RESTPostAPIChatInputApplicationCommandsJSONBody,
  type Snowflake,
} from "discord-api-types/v10";
import type {
  ChatInputCommandInteraction,
  GuildBasedChannel,
} from "discord.js";

export interface SweepStats {
  checked: number;
  assigned: number;
  failed: number;
  at: number;
}

export interface BotRuntimeState {
  startedAt: number;
  lastSweep?: SweepStats;
  sweepsByGuild?: Map<string, SweepStats>;
  botConfigsByGuild?: Map<string, GuildBotConfig>;
}

const ADMIN_ONLY = PermissionFlagsBits.Administrator.toString();
const SENDABLE_CHANNEL_TYPES: ApplicationCommandOptionAllowedChannelType[] = [
  ChannelType.GuildText,
  ChannelType.GuildAnnouncement,
];

export const SLASH_COMMANDS: RESTPostAPIChatInputApplicationCommandsJSONBody[] =
  [
    {
      name: "say",
      description: "Send a plain message as elkin",
      default_member_permissions: ADMIN_ONLY,
      options: [
        {
          name: "message",
          description: "Message content to send",
          type: ApplicationCommandOptionType.String,
          required: true,
        },
        {
          name: "channel",
          description: "Target channel (defaults to current channel)",
          type: ApplicationCommandOptionType.Channel,
          channel_types: SENDABLE_CHANNEL_TYPES,
          required: false,
        },
      ],
    },
    {
      name: "embed",
      description: "Send a branded embed as elkin",
      default_member_permissions: ADMIN_ONLY,
      options: [
        {
          name: "title",
          description: "Embed title",
          type: ApplicationCommandOptionType.String,
          required: true,
        },
        {
          name: "description",
          description: "Embed body text",
          type: ApplicationCommandOptionType.String,
          required: true,
        },
        {
          name: "channel",
          description: "Target channel (defaults to current channel)",
          type: ApplicationCommandOptionType.Channel,
          channel_types: SENDABLE_CHANNEL_TYPES,
          required: false,
        },
        {
          name: "footer",
          description: "Optional footer text",
          type: ApplicationCommandOptionType.String,
          required: false,
        },
        {
          name: "color",
          description: "Optional hex color override (e.g. #7E162B)",
          type: ApplicationCommandOptionType.String,
          required: false,
        },
      ],
    },
    {
      name: "status",
      description:
        "Show elkin runtime status, memory, and auto-role sweep stats",
      default_member_permissions: ADMIN_ONLY,
    },
  ];

export async function syncGuildSlashCommands(
  rest: REST,
  applicationId: Snowflake,
  guildId: Snowflake,
): Promise<number> {
  const registered = (await rest.put(
    Routes.applicationGuildCommands(applicationId, guildId),
    { body: SLASH_COMMANDS },
  )) as unknown[];
  return registered.length;
}

export function formatUptime(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(`${days}d`);
  if (hours > 0 || parts.length > 0) parts.push(`${hours}h`);
  if (minutes > 0 || parts.length > 0) parts.push(`${minutes}m`);
  parts.push(`${seconds}s`);
  return parts.join(" ");
}

function isSendableGuildChannel(
  channel: GuildBasedChannel | null | undefined,
): channel is GuildBasedChannel & {
  send: (payload: unknown) => Promise<{ id: string }>;
} {
  return Boolean(
    channel && "send" in channel && typeof channel.send === "function",
  );
}

function resolveGuildColor(
  state: BotRuntimeState,
  guildId: string | null,
): string | number | undefined {
  if (!guildId) return undefined;
  return state.botConfigsByGuild?.get(guildId)?.embedColor;
}

export async function handleSlashCommand(
  interaction: ChatInputCommandInteraction,
  state: BotRuntimeState,
): Promise<void> {
  if (!interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) {
    await interaction.reply({
      content: "Administrator permission required.",
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  const guildColor = resolveGuildColor(state, interaction.guildId);

  if (interaction.commandName === "status") {
    const rssMb = (process.memoryUsage().rss / (1024 * 1024)).toFixed(1);
    const ping = Math.round(interaction.client.ws.ping);
    const uptime = formatUptime(Date.now() - state.startedAt);
    const memberCount = interaction.guild?.memberCount ?? 0;
    const sweep =
      (interaction.guildId
        ? state.sweepsByGuild?.get(interaction.guildId)
        : undefined) ?? state.lastSweep;
    const autoRoleConfigured = interaction.guildId
      ? state.botConfigsByGuild?.get(interaction.guildId)?.autoRole
      : undefined;
    const sweepLine = sweep
      ? `checked=${sweep.checked}, assigned=${sweep.assigned}, failed=${sweep.failed}`
      : autoRoleConfigured === null
        ? "disabled"
        : "pending";

    await interaction.reply({
      embeds: [
        elkinEmbed({
          title: "elkin status",
          color: guildColor,
          description: [
            `Uptime: **${uptime}**`,
            `Memory (RSS): **${rssMb} MiB**`,
            `Gateway ping: **${ping} ms**`,
            `Guild members: **${memberCount}**`,
            `Startup sweep: \`${sweepLine}\``,
          ].join("\n"),
        }),
      ],
      flags: MessageFlags.Ephemeral,
    });
    return;
  }

  if (
    interaction.commandName === "say" ||
    interaction.commandName === "embed"
  ) {
    await interaction.deferReply({ flags: MessageFlags.Ephemeral });

    const chosen = interaction.options.getChannel("channel");
    const target = chosen
      ? await interaction.guild?.channels.fetch(chosen.id)
      : interaction.channel && !interaction.channel.isDMBased()
        ? interaction.channel
        : null;

    if (!isSendableGuildChannel(target)) {
      await interaction.editReply("Selected channel cannot receive messages.");
      return;
    }

    if (interaction.commandName === "say") {
      const content = interaction.options.getString("message", true);
      await target.send({ content });
      await interaction.editReply(`Sent message to <#${target.id}>.`);
      return;
    }

    const title = interaction.options.getString("title", true);
    const description = interaction.options.getString("description", true);
    const footer = interaction.options.getString("footer") ?? undefined;
    const colorInput = interaction.options.getString("color") ?? undefined;
    let color: number;
    try {
      color = parseColor(colorInput ?? guildColor);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await interaction.editReply(msg);
      return;
    }

    await target.send({
      embeds: [elkinEmbed({ title, description, footer, color })],
    });
    await interaction.editReply(`Sent embed to <#${target.id}>.`);
  }
}
