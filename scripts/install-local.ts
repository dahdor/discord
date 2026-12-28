import {
  chmodSync,
  existsSync,
  mkdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

const repoRoot = resolve(import.meta.dir, "..");
const entrypoint = join(repoRoot, "apps", "elkin", "src", "index.ts");

const home = homedir();
const binDir = join(home, ".local", "bin");
const shareDir = join(home, ".local", "share", "elkin");
const aotPath = join(shareDir, "elkin.aot");

mkdirSync(binDir, { recursive: true });
mkdirSync(shareDir, { recursive: true });

console.log(`Compiling native AOT program (no bundled runtime) -> ${aotPath}`);
const build = Bun.spawnSync(
  [
    process.execPath,
    "build",
    entrypoint,
    "--compile",
    "--aot",
    "--no-compile-runtime",
    "--aot-allow-code-from-disk",
    "--outfile",
    aotPath,
  ],
  {
    cwd: repoRoot,
    stdout: "inherit",
    stderr: "inherit",
  },
);

if (build.exitCode !== 0) {
  process.exit(build.exitCode);
}

if (!existsSync(aotPath)) {
  throw new Error(`Expected AOT program at ${aotPath}, but it was not created`);
}

const sizeMb = (statSync(aotPath).size / (1024 * 1024)).toFixed(1);

const shWrapperPath = join(binDir, "elkin");
writeFileSync(
  shWrapperPath,
  `#!/usr/bin/env sh\nexec bun --aot-program-file="$HOME/.local/share/elkin/elkin.aot" "$@"\n`,
  "utf8",
);

if (process.platform === "win32") {
  const cmdWrapperPath = join(binDir, "elkin.cmd");
  writeFileSync(
    cmdWrapperPath,
    `@echo off\r\nbun --aot-program-file="%~dp0..\\share\\elkin\\elkin.aot" %*\r\n`,
    "utf8",
  );
  console.log(
    `Installed ${cmdWrapperPath} + ${shWrapperPath} (${sizeMb} MiB AOT)`,
  );
} else {
  chmodSync(shWrapperPath, 0o755);
  console.log(`Installed ${shWrapperPath} (${sizeMb} MiB AOT)`);
}

const check = Bun.spawnSync(
  [process.execPath, `--aot-program-file=${aotPath}`, "--check"],
  {
    stdout: "inherit",
    stderr: "inherit",
  },
);

if (check.exitCode !== 0) {
  process.exit(check.exitCode);
}

const bunLinkBin = join(
  home,
  ".bun",
  "bin",
  process.platform === "win32" ? "elkin.exe" : "elkin",
);
if (existsSync(bunLinkBin)) {
  console.warn(
    `Note: old bun link shim still exists at ${bunLinkBin}; remove it with "cd apps/elkin && bun unlink" to avoid PATH shadowing.`,
  );
}
