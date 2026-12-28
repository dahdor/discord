import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { GUILD_ID } from "./server.ts";

export interface DiscordEnv {
  token: string;
  guildId: string;
}

export function resolveDiscordToken(
  env: Record<string, string | undefined> = process.env,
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

  return undefined;
}

export function requireDiscordToken(
  env: Record<string, string | undefined> = process.env,
): string {
  const token = resolveDiscordToken(env);
  if (!token) {
    throw new Error(
      "Missing Discord token: set DISCORD_TOKEN, DISCORD_TOKEN_FILE, or systemd CREDENTIALS_DIRECTORY/discord_token",
    );
  }
  return token;
}

export function loadEnv(
  env: Record<string, string | undefined> = process.env,
): DiscordEnv {
  return {
    token: requireDiscordToken(env),
    guildId: env.DISCORD_GUILD_ID?.trim() || GUILD_ID,
  };
}
