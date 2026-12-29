import {
  loadUserConfig,
  type GuildBotConfig,
  type ServerConfig,
} from "@dahdor/discord-core";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const DEFAULT_CONFIG_FILENAMES = [
  "server.json",
  "server.ts",
  "elkin.server.ts",
];

const EVAL_CONFIG_SCRIPT =
  'import { pathToFileURL } from "node:url"; const mod = await import(pathToFileURL(process.argv[1]).href); process.stdout.write(JSON.stringify(mod.default ?? mod.SERVER_CONFIG ?? null));';

export function findServerConfigPath(
  explicitPathOrAlias?: string,
  cwd: string = process.cwd(),
  env: Record<string, string | undefined> = process.env,
  homeDir?: string,
): string {
  if (explicitPathOrAlias) {
    // 1. Check registered guild alias first if it doesn't look like an explicit path on disk
    const asPath = resolve(cwd, explicitPathOrAlias);
    if (existsSync(asPath)) return asPath;

    const userConfig = loadUserConfig(env, { homeDir });
    const profile = userConfig.guilds?.[explicitPathOrAlias];
    if (profile?.config) {
      const profilePath = resolve(profile.config);
      if (!existsSync(profilePath)) {
        throw new Error(
          `Config file for guild alias "${explicitPathOrAlias}" not found: ${profilePath}`,
        );
      }
      return profilePath;
    }

    throw new Error(
      `Server config file or alias not found: ${explicitPathOrAlias}`,
    );
  }

  let dir = resolve(cwd);
  while (true) {
    for (const filename of DEFAULT_CONFIG_FILENAMES) {
      const candidate = join(dir, filename);
      if (existsSync(candidate)) return candidate;
    }
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  // Fallback to default guild profile's config path in ~/.config/elkin/config.json
  const userConfig = loadUserConfig(env, { homeDir });
  if (userConfig.default) {
    const defProfile = userConfig.guilds?.[userConfig.default];
    if (defProfile?.config && existsSync(resolve(defProfile.config))) {
      return resolve(defProfile.config);
    }
  }

  throw new Error(
    `No server config found (looked for ${DEFAULT_CONFIG_FILENAMES.join(", ")} from ${cwd}). Pass --config <path> or a registered guild alias.`,
  );
}

function isServerConfig(value: unknown): value is ServerConfig {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.guildId === "string" &&
    typeof record.settings === "object" &&
    record.settings !== null &&
    Array.isArray(record.roles) &&
    Array.isArray(record.categories) &&
    Array.isArray(record.channels) &&
    Array.isArray(record.automod)
  );
}

export function loadModuleViaBunSubprocess(configPath: string): unknown {
  const bunBin = Bun.which("bun");
  if (!bunBin) {
    throw new Error(
      `Cannot load TypeScript config ${configPath} from a compiled binary without bun on PATH; install bun or use a .json config.`,
    );
  }
  const proc = Bun.spawnSync([bunBin, "-e", EVAL_CONFIG_SCRIPT, configPath], {
    cwd: dirname(configPath),
    stdout: "pipe",
    stderr: "pipe",
  });
  if (proc.exitCode !== 0) {
    const stderr = new TextDecoder().decode(proc.stderr).trim();
    throw new Error(
      `Failed to evaluate ${configPath}: ${stderr || `exit ${proc.exitCode}`}`,
    );
  }
  const stdout = new TextDecoder().decode(proc.stdout).trim();
  return JSON.parse(stdout) as unknown;
}

function isCompiledImportBoundaryError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return (
    message.includes("compiled into this executable") ||
    message.includes("~BUN")
  );
}

export async function loadServerConfig(
  explicitPathOrAlias?: string,
  cwd: string = process.cwd(),
  env: Record<string, string | undefined> = process.env,
  homeDir?: string,
): Promise<{ path: string; config: ServerConfig }> {
  const configPath = findServerConfigPath(
    explicitPathOrAlias,
    cwd,
    env,
    homeDir,
  );
  const ext = extname(configPath).toLowerCase();

  let loaded: unknown;
  if (ext === ".json") {
    loaded = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
  } else {
    try {
      const mod = (await import(pathToFileURL(configPath).href)) as Record<
        string,
        unknown
      >;
      loaded = mod.default ?? mod.SERVER_CONFIG;
    } catch (err: unknown) {
      if (!isCompiledImportBoundaryError(err)) {
        throw err;
      }
      loaded = loadModuleViaBunSubprocess(configPath);
    }
  }

  if (!isServerConfig(loaded)) {
    throw new Error(
      `${configPath} must export a valid ServerConfig as default or SERVER_CONFIG`,
    );
  }

  return { path: configPath, config: loaded };
}

export async function loadGuildConfigsFromDir(
  dirPath: string,
): Promise<Array<{ path: string; config: ServerConfig }>> {
  const resolved = resolve(dirPath);
  if (!existsSync(resolved) || !statSync(resolved).isDirectory()) {
    throw new Error(`Configs directory not found: ${resolved}`);
  }
  const entries = readdirSync(resolved)
    .filter((f) => f.endsWith(".json") || f.endsWith(".ts"))
    .sort();

  const configs: Array<{ path: string; config: ServerConfig }> = [];
  for (const name of entries) {
    const full = join(resolved, name);
    if (!statSync(full).isFile()) continue;
    configs.push(await loadServerConfig(full));
  }
  return configs;
}

function mergeBotConfig(
  base: GuildBotConfig | undefined,
  override: GuildBotConfig | undefined,
): GuildBotConfig {
  const voiceCreators =
    override?.voiceCreators !== undefined
      ? override.voiceCreators
      : base?.voiceCreators;
  return {
    embedColor: override?.embedColor ?? base?.embedColor,
    autoRole:
      override?.autoRole !== undefined ? override.autoRole : base?.autoRole,
    logChannel:
      override?.logChannel !== undefined
        ? override.logChannel
        : base?.logChannel,
    inviteLogChannel:
      override?.inviteLogChannel !== undefined
        ? override.inviteLogChannel
        : base?.inviteLogChannel,
    ...(voiceCreators !== undefined ? { voiceCreators } : {}),
  };
}

export interface RuntimeGuildConfigs {
  botConfigsByGuild: Map<string, GuildBotConfig>;
  managedChannelIdsByGuild: Map<string, Set<string>>;
}

function addManagedChannelIds(
  managedChannelIdsByGuild: Map<string, Set<string>>,
  config: ServerConfig,
): void {
  let ids = managedChannelIdsByGuild.get(config.guildId);
  if (!ids) {
    ids = new Set<string>();
    managedChannelIdsByGuild.set(config.guildId, ids);
  }
  for (const cat of config.categories) {
    if (cat.id) ids.add(cat.id);
  }
  for (const ch of config.channels) {
    if (ch.id) ids.add(ch.id);
  }
}

/**
 * Resolves per-guild runtime bot settings and managed channel IDs from:
 * 1. Explicit `--configs <dir>` directory (or `ELKIN_CONFIGS_DIR` env var)
 * 2. Registered guild profiles in `~/.config/elkin/config.json` (and their referenced config files)
 */
export async function loadRuntimeGuildConfigs(
  configsDir?: string,
  env: Record<string, string | undefined> = process.env,
  homeDir?: string,
): Promise<RuntimeGuildConfigs> {
  const botConfigsByGuild = new Map<string, GuildBotConfig>();
  const managedChannelIdsByGuild = new Map<string, Set<string>>();

  // First load registered user config profiles + any config files they point to
  const userConfig = loadUserConfig(env, { homeDir });
  for (const profile of Object.values(userConfig.guilds ?? {})) {
    let fileBot: GuildBotConfig | undefined;
    if (profile.config && existsSync(resolve(profile.config))) {
      try {
        const loaded = await loadServerConfig(profile.config);
        fileBot = loaded.config.bot;
        addManagedChannelIds(managedChannelIdsByGuild, loaded.config);
      } catch {
        // Non-fatal if a referenced file isn't readable on this host
      }
    }
    botConfigsByGuild.set(profile.guildId, mergeBotConfig(fileBot, profile));
  }

  // Then overlay configs from --configs <dir> or ELKIN_CONFIGS_DIR
  const dir = configsDir?.trim() || env.ELKIN_CONFIGS_DIR?.trim();
  if (dir) {
    const loadedConfigs = await loadGuildConfigsFromDir(dir);
    for (const { config } of loadedConfigs) {
      const existing = botConfigsByGuild.get(config.guildId);
      botConfigsByGuild.set(
        config.guildId,
        mergeBotConfig(existing, config.bot),
      );
      addManagedChannelIds(managedChannelIdsByGuild, config);
    }
  }

  return { botConfigsByGuild, managedChannelIdsByGuild };
}

/**
 * Resolves per-guild runtime bot settings from:
 * 1. Explicit `--configs <dir>` directory (or `ELKIN_CONFIGS_DIR` env var)
 * 2. Registered guild profiles in `~/.config/elkin/config.json` (and their referenced config files)
 */
export async function loadRuntimeGuildBotConfigs(
  configsDir?: string,
  env: Record<string, string | undefined> = process.env,
  homeDir?: string,
): Promise<Map<string, GuildBotConfig>> {
  const { botConfigsByGuild } = await loadRuntimeGuildConfigs(
    configsDir,
    env,
    homeDir,
  );
  return botConfigsByGuild;
}
