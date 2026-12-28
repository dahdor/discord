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
  /** Role name from config.roles, "@everyone", or a Snowflake ID (when type is Member or raw ID). */
  target: string;
  type: OverwriteType;
  allow?: string;
  deny?: string;
}

export interface RoleConfig {
  id?: Snowflake;
  name: string;
  color: number;
  hoist: boolean;
  mentionable: boolean;
  permissions: string;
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

export interface ServerConfig {
  guildId: Snowflake;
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
