import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface ResolveEnvOptions {
  homeDir?: string;
}

export interface UserConfig {
  guildId?: string;
}

export function getConfigDir(
  env: Record<string, string | undefined> = process.env,
  options: ResolveEnvOptions = {},
): string {
  const xdg = env.XDG_CONFIG_HOME?.trim();
  if (xdg) return join(xdg, "elkin");
  const home = options.homeDir ?? homedir();
  return join(home, ".config", "elkin");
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
      return {
        guildId:
          typeof record.guildId === "string" && record.guildId.trim()
            ? record.guildId.trim()
            : undefined,
      };
    }
  } catch {
    throw new Error(`Invalid JSON in ${configPath}`);
  }
  return {};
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
      `Missing Discord token: set DISCORD_TOKEN, DISCORD_TOKEN_FILE, systemd CREDENTIALS_DIRECTORY/discord_token, or save it in ${userTokenFile}`,
    );
  }
  return token;
}

export function resolveConfiguredGuildId(
  env: Record<string, string | undefined> = process.env,
  explicitGuildId?: string,
  options: ResolveEnvOptions = {},
): string | undefined {
  const explicit = explicitGuildId?.trim();
  if (explicit) return explicit;

  const fromEnv = env.DISCORD_GUILD_ID?.trim();
  if (fromEnv) return fromEnv;

  return loadUserConfig(env, options).guildId;
}
