import type {
  APIAutoModerationRule,
  APIGuild,
  APIGuildChannel,
  APIGuildOnboarding,
  APIRole,
  APIUser,
  ChannelType,
  GuildChannelType,
  OverwriteType,
  Snowflake,
} from "discord-api-types/v10";
import type { PermissionSpec } from "./permissions.ts";

export type ManagedChannelType =
  | ChannelType.GuildText
  | ChannelType.GuildVoice
  | ChannelType.GuildAnnouncement
  | ChannelType.GuildStageVoice
  | ChannelType.GuildForum
  | ChannelType.GuildMedia;

export type LiveChannel = APIGuildChannel<GuildChannelType>;

export interface LiveGuildSnapshot {
  bot: APIUser;
  guild: APIGuild;
  roles: APIRole[];
  channels: LiveChannel[];
  automod: APIAutoModerationRule[];
  onboarding: APIGuildOnboarding | null;
}

export interface OverwriteConfig {
  /** Role name from config.roles, "@everyone", or a Snowflake ID. */
  target: string;
  type: OverwriteType;
  allow?: PermissionSpec;
  deny?: PermissionSpec;
}

export interface RoleConfig {
  id?: Snowflake;
  name: string;
  /** Numeric RGB (0xRRGGBB) or "#RRGGBB" hex string (0 for default/no color). */
  color: number | string;
  hoist: boolean;
  mentionable: boolean;
  permissions: PermissionSpec;
}

export interface CategoryConfig {
  id?: Snowflake;
  name: string;
  position: number;
  overwrites?: OverwriteConfig[];
}

export interface ChannelConfig {
  id?: Snowflake;
  name: string;
  type: ManagedChannelType;
  category?: string | null;
  position: number;
  topic?: string | null;
  nsfw?: boolean;
  rateLimitPerUser?: number;
  bitrate?: number;
  userLimit?: number;
  overwrites?: OverwriteConfig[];
}

export interface AutoModRuleConfig {
  id: Snowflake;
  name: string;
  enabled: boolean;
  exemptRoles?: Snowflake[];
  exemptChannels?: Snowflake[];
}

export interface GuildSettingsConfig {
  name: string;
  description: string | null;
  verificationLevel: number;
  explicitContentFilter: number;
  defaultMessageNotifications: number;
  preferredLocale: string;
  afkChannelId: Snowflake | null;
  afkTimeout: number;
  systemChannelId: Snowflake | null;
  systemChannelFlags: number;
  safetyAlertsChannelId: Snowflake | null;
}

export interface VoiceCreatorConfig {
  /** Voice channel query (e.g. "gaming/create-vc" or Snowflake ID) that spawns temp VCs on join. */
  lobbyChannel: string;
  /** Target category name or Snowflake ID for created temp VCs; defaults to lobbyChannel's parent category. */
  category?: string | null;
  /** Channel name template supporting `{user}` (member display name). Defaults to `"{user}"`. */
  nameTemplate?: string;
  /** Maximum concurrent users (0..99, 0 = unlimited). Defaults to 0. */
  userLimit?: number;
  /** Audio bitrate in bps (8000..384000); omitted inherits guild/lobby default. */
  bitrate?: number;
}

export interface GuildBotConfig {
  /** Default embed accent color (e.g. "#7E162B" or 0x7e162b). */
  embedColor?: string | number;
  /** Auto-role name or Snowflake ID assigned on join; null/omitted disables auto-role. */
  autoRole?: string | null;
  /** Channel query (e.g. "staff/logs" or ID) for message edit/delete audit logs. */
  logChannel?: string | null;
  /** Channel query (e.g. "invitaciones" or ID) for join/leave + invite attribution logs. */
  inviteLogChannel?: string | null;
  /** Join-to-create temporary voice channel rules. */
  voiceCreators?: VoiceCreatorConfig[];
}

export interface ServerConfig {
  $schema?: string;
  guildId: Snowflake;
  bot?: GuildBotConfig;
  settings: GuildSettingsConfig;
  roles: RoleConfig[];
  categories: CategoryConfig[];
  channels: ChannelConfig[];
  automod: AutoModRuleConfig[];
}

export type ResourceKind =
  "guild" | "role" | "category" | "channel" | "automod";

export interface FieldChange {
  field: string;
  from: unknown;
  to: unknown;
}

export interface PlanAction {
  op: "create" | "update";
  kind: ResourceKind;
  id?: Snowflake;
  label: string;
  changes: FieldChange[];
  payload: Record<string, unknown>;
}

export interface UnmanagedResource {
  kind: "role" | "category" | "channel" | "automod";
  id: Snowflake;
  name: string;
}

export interface SkippedResource {
  kind: ResourceKind;
  id?: Snowflake;
  label: string;
  reason: string;
}

export interface PlanResult {
  actions: PlanAction[];
  unmanaged: UnmanagedResource[];
  skipped: SkippedResource[];
}

export function bits(...flags: bigint[]): string {
  return flags.reduce((acc, flag) => acc | flag, 0n).toString();
}
