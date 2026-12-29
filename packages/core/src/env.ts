import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { GuildBotConfig, VoiceCreatorConfig } from "./types.ts";

export interface ResolveEnvOptions {
  homeDir?: string;
}

export interface GuildProfile extends GuildBotConfig {
  guildId: string;
  config?: string;
}

export interface UserConfig {
  /** Legacy single-guild ID (supported for backward compatibility). */
  guildId?: string;
  /** Default guild alias key inside `guilds`. */
  default?: string;
  /** Named guild aliases, e.g. { dahdor: { guildId, config, embedColor } }. */
  guilds?: Record<string, GuildProfile>;
}

export interface ResolvedGuildTarget {
  guildId?: string;
  alias?: string;
  profile?: GuildProfile;
}

const SNOWFLAKE_RE = /^\d{17,20}$/;

export function getConfigDir(
  env: Record<string, string | undefined> = process.env,
  options: ResolveEnvOptions = {},
): string {
  const xdg = env.XDG_CONFIG_HOME?.trim();
  if (xdg) return join(xdg, "elkin");
  const home = options.homeDir ?? homedir();
  return join(home, ".config", "elkin");
}

function parseVoiceCreators(raw: unknown): VoiceCreatorConfig[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: VoiceCreatorConfig[] = [];
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const r = item as Record<string, unknown>;
    if (typeof r.lobbyChannel !== "string" || !r.lobbyChannel.trim()) continue;
    const rule: VoiceCreatorConfig = { lobbyChannel: r.lobbyChannel.trim() };
    if (typeof r.category === "string" || r.category === null) {
      rule.category =
        typeof r.category === "string" ? r.category.trim() || null : null;
    }
    if (typeof r.nameTemplate === "string" && r.nameTemplate.trim()) {
      rule.nameTemplate = r.nameTemplate;
    }
    if (
      typeof r.userLimit === "number" &&
      Number.isInteger(r.userLimit) &&
      r.userLimit >= 0 &&
      r.userLimit <= 99
    ) {
      rule.userLimit = r.userLimit;
    }
    if (
      typeof r.bitrate === "number" &&
      Number.isInteger(r.bitrate) &&
      r.bitrate >= 8_000 &&
      r.bitrate <= 384_000
    ) {
      rule.bitrate = r.bitrate;
    }
    out.push(rule);
  }
  return out;
}

function parseGuildProfile(raw: unknown): GuildProfile | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.guildId !== "string" || !r.guildId.trim()) return undefined;
  const profile: GuildProfile = { guildId: r.guildId.trim() };
  if (typeof r.config === "string" && r.config.trim()) {
    profile.config = r.config.trim();
  }
  if (
    (typeof r.embedColor === "string" && r.embedColor.trim()) ||
    typeof r.embedColor === "number"
  ) {
    profile.embedColor =
      typeof r.embedColor === "string" ? r.embedColor.trim() : r.embedColor;
  }
  if (typeof r.autoRole === "string" || r.autoRole === null) {
    profile.autoRole =
      typeof r.autoRole === "string" ? r.autoRole.trim() || null : null;
  }
  if (typeof r.logChannel === "string" || r.logChannel === null) {
    profile.logChannel =
      typeof r.logChannel === "string" ? r.logChannel.trim() || null : null;
  }
  if (typeof r.inviteLogChannel === "string" || r.inviteLogChannel === null) {
    profile.inviteLogChannel =
      typeof r.inviteLogChannel === "string"
        ? r.inviteLogChannel.trim() || null
        : null;
  }
  const voiceCreators = parseVoiceCreators(r.voiceCreators);
  if (voiceCreators !== undefined) {
    profile.voiceCreators = voiceCreators;
  }
  return profile;
}

export function loadUserConfig(
  env: Record<string, string | undefined> = process.env,
  options: ResolveEnvOptions = {},
): UserConfig {
  const configPath = join(getConfigDir(env, options), "config.json");
  if (!existsSync(configPath)) return {};
  try {
    const parsed = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
    if (parsed && typeof parsed === "object") {
      const record = parsed as Record<string, unknown>;
      const config: UserConfig = {};
      if (typeof record.guildId === "string" && record.guildId.trim()) {
        config.guildId = record.guildId.trim();
      }
      if (typeof record.default === "string" && record.default.trim()) {
        config.default = record.default.trim();
      }
      if (record.guilds && typeof record.guilds === "object") {
        const guilds: Record<string, GuildProfile> = {};
        for (const [alias, rawProfile] of Object.entries(
          record.guilds as Record<string, unknown>,
        )) {
          const parsedProfile = parseGuildProfile(rawProfile);
          if (parsedProfile) guilds[alias] = parsedProfile;
        }
        if (Object.keys(guilds).length > 0) config.guilds = guilds;
      }
      return config;
    }
  } catch {
    throw new Error(`Invalid JSON in ${configPath}`);
  }
  return {};
}

export function saveUserConfig(
  config: UserConfig,
  env: Record<string, string | undefined> = process.env,
  options: ResolveEnvOptions = {},
): string {
  const dir = getConfigDir(env, options);
  mkdirSync(dir, { recursive: true });
  const configPath = join(dir, "config.json");
  writeFileSync(configPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
  return configPath;
}

export function registerGuildProfile(
  alias: string,
  profile: GuildProfile,
  opts: {
    setDefault?: boolean;
    env?: Record<string, string | undefined>;
    homeDir?: string;
  } = {},
): string {
  const env = opts.env ?? process.env;
  const resolveOpts = { homeDir: opts.homeDir };
  const current = loadUserConfig(env, resolveOpts);
  const guilds = { ...(current.guilds ?? {}), [alias]: profile };
  const next: UserConfig = {
    ...current,
    guilds,
    default:
      opts.setDefault || (!current.default && Object.keys(guilds).length === 1)
        ? alias
        : current.default,
  };
  return saveUserConfig(next, env, resolveOpts);
}

export function saveDiscordToken(
  token: string,
  env: Record<string, string | undefined> = process.env,
  options: ResolveEnvOptions = {},
): string {
  const cleaned = token.trim();
  if (!cleaned) {
    throw new Error("Discord token cannot be empty");
  }
  const dir = getConfigDir(env, options);
  mkdirSync(dir, { recursive: true });
  const tokenPath = join(dir, "token");
  writeFileSync(tokenPath, `${cleaned}\n`, { encoding: "utf8", mode: 0o600 });
  try {
    chmodSync(tokenPath, 0o600);
  } catch {
    // chmod is best-effort on Windows
  }
  return tokenPath;
}

export function resolveDiscordToken(
  env: Record<string, string | undefined> = process.env,
  options: ResolveEnvOptions = {},
): string | undefined {
  const direct = env.DISCORD_TOKEN?.trim();
  if (direct) return direct;

  const tokenFile = env.DISCORD_TOKEN_FILE?.trim();
  if (tokenFile && existsSync(tokenFile)) {
    const val = readFileSync(tokenFile, "utf8").trim();
    if (val) return val;
  }

  const credsDir = env.CREDENTIALS_DIRECTORY?.trim();
  if (credsDir) {
    const systemdCred = join(credsDir, "discord_token");
    if (existsSync(systemdCred)) {
      const val = readFileSync(systemdCred, "utf8").trim();
      if (val) return val;
    }
  }

  const userTokenFile = join(getConfigDir(env, options), "token");
  if (existsSync(userTokenFile)) {
    const val = readFileSync(userTokenFile, "utf8").trim();
    if (val) return val;
  }

  return undefined;
}

export function requireDiscordToken(
  env: Record<string, string | undefined> = process.env,
  options: ResolveEnvOptions = {},
): string {
  const token = resolveDiscordToken(env, options);
  if (!token) {
    const userTokenFile = join(getConfigDir(env, options), "token");
    throw new Error(
      `Missing Discord token: run "elkin auth login", set DISCORD_TOKEN / DISCORD_TOKEN_FILE, or save it in ${userTokenFile}`,
    );
  }
  return token;
}

export function resolveGuildTarget(
  env: Record<string, string | undefined> = process.env,
  explicitGuildOrAlias?: string,
  options: ResolveEnvOptions = {},
): ResolvedGuildTarget {
  const userConfig = loadUserConfig(env, options);
  const guilds = userConfig.guilds ?? {};

  const lookup = (value: string): ResolvedGuildTarget => {
    const byAlias = guilds[value];
    if (byAlias) {
      return { guildId: byAlias.guildId, alias: value, profile: byAlias };
    }
    if (SNOWFLAKE_RE.test(value)) {
      const matchedEntry = Object.entries(guilds).find(
        ([, p]) => p.guildId === value,
      );
      if (matchedEntry) {
        return {
          guildId: value,
          alias: matchedEntry[0],
          profile: matchedEntry[1],
        };
      }
      return { guildId: value };
    }
    const known = Object.keys(guilds);
    const hint =
      known.length > 0
        ? ` Known aliases: ${known.join(", ")}.`
        : " No guild aliases registered in ~/.config/elkin/config.json.";
    throw new Error(
      `Unknown guild "${value}" (expected a Snowflake ID or registered alias).${hint}`,
    );
  };

  const explicit = explicitGuildOrAlias?.trim();
  if (explicit) return lookup(explicit);

  const fromEnv = env.DISCORD_GUILD_ID?.trim();
  if (fromEnv) return lookup(fromEnv);

  if (userConfig.default && guilds[userConfig.default]) {
    const profile = guilds[userConfig.default];
    return { guildId: profile?.guildId, alias: userConfig.default, profile };
  }

  if (userConfig.guildId) {
    return lookup(userConfig.guildId);
  }

  return {};
}

export function resolveConfiguredGuildId(
  env: Record<string, string | undefined> = process.env,
  explicitGuildOrAlias?: string,
  options: ResolveEnvOptions = {},
): string | undefined {
  return resolveGuildTarget(env, explicitGuildOrAlias, options).guildId;
}
