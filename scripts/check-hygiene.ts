import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, resolve } from "node:path";

export interface HygieneFinding {
  file: string;
  line: number;
  rule: string;
  snippet: string;
}

const SKIP_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".pdf",
  ".svg",
  ".lock",
  ".aot",
]);

const SKIP_FILES = new Set(["scripts/check-hygiene.ts"]);

const IPV4_RE =
  /(?<![.\d])(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})(?![.\d])/g;
const TS_NET_RE =
  /(?<![a-z0-9-])[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.ts\.net(?![a-z0-9-])/gi;
const MEMBER_OVERWRITE_RE = /\bOverwriteType\.Member\b/g;
const DISCORD_TOKEN_RE =
  /(?<![A-Za-z0-9_-])[MNO][A-Za-z0-9_-]{23,28}\.[A-Za-z0-9_-]{6}\.[A-Za-z0-9_-]{27,40}(?![A-Za-z0-9_-])/g;
const GITHUB_PAT_RE =
  /\b(?:(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g;

function isPrivateOrTailnetIpv4(
  a: number,
  b: number,
  c: number,
  d: number,
): boolean {
  if (a > 255 || b > 255 || c > 255 || d > 255) return false;
  if (a === 10) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  return false;
}

export function scanContent(file: string, content: string): HygieneFinding[] {
  const findings: HygieneFinding[] = [];
  const lines = content.split(/\r?\n/);

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i] ?? "";
    const lineNum = i + 1;

    for (const m of lineText.matchAll(IPV4_RE)) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const c = Number(m[3]);
      const d = Number(m[4]);
      if (isPrivateOrTailnetIpv4(a, b, c, d)) {
        findings.push({
          file,
          line: lineNum,
          rule: "private-ipv4",
          snippet: m[0],
        });
      }
    }

    for (const m of lineText.matchAll(TS_NET_RE)) {
      findings.push({
        file,
        line: lineNum,
        rule: "tailnet-domain",
        snippet: m[0],
      });
    }

    for (const m of lineText.matchAll(MEMBER_OVERWRITE_RE)) {
      findings.push({
        file,
        line: lineNum,
        rule: "member-overwrite",
        snippet: m[0],
      });
    }

    for (const _m of lineText.matchAll(DISCORD_TOKEN_RE)) {
      findings.push({
        file,
        line: lineNum,
        rule: "discord-token",
        snippet: "<redacted>",
      });
    }

    for (const _m of lineText.matchAll(GITHUB_PAT_RE)) {
      findings.push({
        file,
        line: lineNum,
        rule: "github-pat",
        snippet: "<redacted>",
      });
    }
  }

  return findings;
}

export function scanTrackedRepo(repoRoot: string): HygieneFinding[] {
  const proc = Bun.spawnSync(
    ["git", "ls-files", "--cached", "--others", "--exclude-standard", "-z"],
    {
      cwd: repoRoot,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  if (proc.exitCode !== 0) {
    const stderr = new TextDecoder().decode(proc.stderr).trim();
    throw new Error(
      `git ls-files failed: ${stderr || `exit ${proc.exitCode}`}`,
    );
  }

  const files = new Set(
    new TextDecoder()
      .decode(proc.stdout)
      .split("\0")
      .filter((f) => f.length > 0),
  );

  const findings: HygieneFinding[] = [];
  for (const relPath of files) {
    const normalized = relPath.replaceAll("\\", "/");
    if (SKIP_FILES.has(normalized)) continue;
    if (SKIP_EXTENSIONS.has(extname(normalized).toLowerCase())) continue;

    const absPath = resolve(repoRoot, relPath);
    if (!existsSync(absPath) || !statSync(absPath).isFile()) continue;
    const buf = readFileSync(absPath);
    if (buf.includes(0)) continue;

    findings.push(...scanContent(normalized, buf.toString("utf8")));
  }

  return findings;
}

if (import.meta.main) {
  const repoRoot = resolve(import.meta.dir, "..");
  const findings = scanTrackedRepo(repoRoot);
  if (findings.length > 0) {
    for (const f of findings) {
      console.error(`${f.file}:${f.line}: [${f.rule}] ${f.snippet}`);
    }
    process.exitCode = 1;
  } else {
    console.log("hygiene check ok");
  }
}
