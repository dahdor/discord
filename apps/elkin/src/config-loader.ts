import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ServerConfig } from "@dahdor/discord-core";

const DEFAULT_CONFIG_FILENAMES = [
  "server.ts",
  "elkin.server.ts",
  "server.json",
];

export function findServerConfigPath(
  explicitPath?: string,
  cwd: string = process.cwd(),
): string {
  if (explicitPath) {
    const resolved = resolve(cwd, explicitPath);
    if (!existsSync(resolved)) {
      throw new Error(`Server config file not found: ${resolved}`);
    }
    return resolved;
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

  throw new Error(
    `No server config found (looked for ${DEFAULT_CONFIG_FILENAMES.join(", ")} from ${cwd}). Pass --config <path>.`,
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

export async function loadServerConfig(
  explicitPath?: string,
  cwd: string = process.cwd(),
): Promise<{ path: string; config: ServerConfig }> {
  const configPath = findServerConfigPath(explicitPath, cwd);
  const ext = extname(configPath).toLowerCase();

  let loaded: unknown;
  if (ext === ".json") {
    loaded = JSON.parse(readFileSync(configPath, "utf8")) as unknown;
  } else {
    const mod = (await import(pathToFileURL(configPath).href)) as Record<
      string,
      unknown
    >;
    loaded = mod.default ?? mod.SERVER_CONFIG;
  }

  if (!isServerConfig(loaded)) {
    throw new Error(
      `${configPath} must export a valid ServerConfig as default or SERVER_CONFIG`,
    );
  }

  return { path: configPath, config: loaded };
}
