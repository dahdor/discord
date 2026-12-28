import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { scanContent, scanTrackedRepo } from "../scripts/check-hygiene.ts";

describe("public-repo hygiene scanner", () => {
  test("passes on clean public content and public IPs", () => {
    const clean = [
      "https://github.com/example/repo",
      "DNS 1.1.1.1 and 8.8.8.8",
      "Semver 10.2.3 and 172.15.0.1 and 100.63.0.1",
      "OverwriteType.Role",
    ].join("\n");
    expect(scanContent("README.md", clean)).toEqual([]);
  });

  test("flags RFC1918 and Tailscale CGNAT IPv4 literals", () => {
    const sample = [
      ["192", "168", "10", "5"].join("."),
      ["10", "0", "0", "42"].join("."),
      ["172", "20", "1", "9"].join("."),
      ["100", "64", "1", "2"].join("."),
      ["100", "127", "255", "254"].join("."),
    ].join("\n");
    const findings = scanContent("doc.md", sample);
    expect(findings.map((f) => f.rule)).toEqual([
      "private-ipv4",
      "private-ipv4",
      "private-ipv4",
      "private-ipv4",
      "private-ipv4",
    ]);
  });

  test("flags tailnet domains, member overwrites, and token shapes", () => {
    const tsDomain = ["host", "example", "ts", "net"].join(".");
    const memberOw = ["OverwriteType", "Member"].join(".");
    const fakeDiscord = [
      `M${"a".repeat(24)}`,
      "b".repeat(6),
      "c".repeat(30),
    ].join(".");
    const fakeDiscordO = [
      `O${"d".repeat(24)}`,
      "e".repeat(6),
      `${"f".repeat(26)}-`,
    ].join(".");
    const fakePat = ["ghp", "x".repeat(36)].join("_");

    const sample = [
      tsDomain,
      `${tsDomain}-docs`,
      memberOw,
      fakeDiscord,
      fakeDiscordO,
      fakePat,
    ].join("\n");
    const findings = scanContent("leak.ts", sample);
    expect(findings.map((f) => f.rule)).toEqual([
      "tailnet-domain",
      "member-overwrite",
      "discord-token",
      "discord-token",
      "github-pat",
    ]);
    expect(findings[2]?.snippet).toBe("<redacted>");
    expect(findings[3]?.snippet).toBe("<redacted>");
    expect(findings[4]?.snippet).toBe("<redacted>");
  });

  test("scanTrackedRepo scans untracked non-ignored files while respecting .gitignore", () => {
    const dir = mkdtempSync(join(tmpdir(), "elkin-hygiene-"));
    try {
      const init = Bun.spawnSync(["git", "init", "-q"], { cwd: dir });
      expect(init.exitCode).toBe(0);

      writeFileSync(join(dir, ".gitignore"), ".env\n");
      writeFileSync(
        join(dir, ".env"),
        `HOST=${["192", "168", "1", "10"].join(".")}\n`,
      );
      writeFileSync(
        join(dir, "untracked.md"),
        `leak: ${["100", "64", "0", "9"].join(".")}\n`,
      );

      const findings = scanTrackedRepo(dir);
      expect(findings).toEqual([
        {
          file: "untracked.md",
          line: 1,
          rule: "private-ipv4",
          snippet: ["100", "64", "0", "9"].join("."),
        },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
