import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import type { ServerConfig } from "@dahdor/discord-core";

const DEFAULT_CONFIG_FILENAMES = [
  "server.ts",
  "elkin.server.ts",
  "server.json",
];

const EVAL_CONFIG_SCRIPT =
  'import { pathToFileURL } from "node:url"; const mod = await import(pathToFileURL(process.argv[1]).href); process.stdout.write(JSON.stringify(mod.default ?? mod.SERVER_CONFIG ?? null));';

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

export function loadModuleViaBunSubprocess(configPath: string): unknown {
  const bunBin = Bun.which("bun");
  if (!bunBin) {
    throw new Error(
      `Cannot load TypeScript config ${configPath} from a compiled binary without bun on PATH; install bun or use a server.json config.`,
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
  explicitPath?: string,
  cwd: string = process.cwd(),
): Promise<{ path: string; config: ServerConfig }> {
  const configPath = findServerConfigPath(explicitPath, cwd);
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
