import { BRAND } from "@dahdor/discord-core";
import { describe, expect, test } from "bun:test";
import {
  formatMemberJoinEmbed,
  formatMemberLeaveEmbed,
  InviteTracker,
} from "../src/invites.ts";

const GUILD_A = "100000000000000001";
const GUILD_B = "100000000000000002";

describe("InviteTracker", () => {
  test("attributes join when exactly one seeded invite increments and updates cache", () => {
    const tracker = new InviteTracker();
    tracker.seed(GUILD_A, [
      {
        code: "alpha",
        uses: 2,
        inviterTag: "alice",
        inviterId: "500000000000000001",
      },
      {
        code: "beta",
        uses: 5,
        inviterTag: "bob",
        inviterId: "500000000000000002",
      },
    ]);

    const first = tracker.reconcileJoin(GUILD_A, [
      {
        code: "alpha",
        uses: 3,
        inviterTag: "alice",
        inviterId: "500000000000000001",
      },
      {
        code: "beta",
        uses: 5,
        inviterTag: "bob",
        inviterId: "500000000000000002",
      },
    ]);

    expect(first).toEqual({
      code: "alpha",
      uses: 3,
      inviterTag: "alice",
      inviterId: "500000000000000001",
    });
    expect(tracker.get(GUILD_A, "alpha")?.uses).toBe(3);

    // Next join with no count change returns null (e.g. vanity URL)
    const second = tracker.reconcileJoin(GUILD_A, [
      {
        code: "alpha",
        uses: 3,
        inviterTag: "alice",
        inviterId: "500000000000000001",
      },
      {
        code: "beta",
        uses: 5,
        inviterTag: "bob",
        inviterId: "500000000000000002",
      },
    ]);
    expect(second).toBeNull();
  });

  test("returns null on ambiguous multi-invite increment and on unseeded guilds", () => {
    const tracker = new InviteTracker();

    // Unseeded guild returns null and establishes baseline
    const unseeded = tracker.reconcileJoin(GUILD_A, [
      { code: "alpha", uses: 4, inviterTag: "alice" },
    ]);
    expect(unseeded).toBeNull();

    tracker.upsert(GUILD_A, { code: "beta", uses: 0, inviterTag: "bob" });

    // Both alpha and beta incremented -> ambiguous -> null
    const ambiguous = tracker.reconcileJoin(GUILD_A, [
      { code: "alpha", uses: 5, inviterTag: "alice" },
      { code: "beta", uses: 1, inviterTag: "bob" },
    ]);
    expect(ambiguous).toBeNull();
    expect(tracker.get(GUILD_A, "alpha")?.uses).toBe(5);
    expect(tracker.get(GUILD_A, "beta")?.uses).toBe(1);
  });

  test("tracks upsert and remove per guild without cross-guild leakage", () => {
    const tracker = new InviteTracker();
    tracker.seed(GUILD_A, []);
    tracker.seed(GUILD_B, [{ code: "shared", uses: 1, inviterTag: "carol" }]);

    tracker.upsert(GUILD_A, {
      code: "fresh",
      uses: 0,
      inviterTag: "dave",
      inviterId: "500000000000000004",
    });
    expect(tracker.get(GUILD_A, "fresh")?.uses).toBe(0);

    const matched = tracker.reconcileJoin(GUILD_A, [
      {
        code: "fresh",
        uses: 1,
        inviterTag: "dave",
        inviterId: "500000000000000004",
      },
    ]);
    expect(matched?.code).toBe("fresh");
    expect(matched?.uses).toBe(1);

    tracker.remove(GUILD_A, "fresh");
    expect(tracker.get(GUILD_A, "fresh")).toBeUndefined();
    expect(tracker.get(GUILD_B, "shared")?.uses).toBe(1);
  });
});

describe("member join/leave embeds", () => {
  test("formatMemberJoinEmbed formats attributed invite details", () => {
    const embed = formatMemberJoinEmbed({
      memberTag: "newcomer",
      memberId: "500000000000000010",
      invite: {
        code: "welcome99",
        uses: 1,
        inviterTag: "alice",
        inviterId: "500000000000000001",
      },
      color: "#7E162B",
    });

    expect(embed.title).toBe("member joined");
    expect(embed.color).toBe(0x7e162b);
    expect(embed.footer).toEqual({ text: "member id: 500000000000000010" });
    expect(embed.description).toContain("<@500000000000000010> (`newcomer`)");
    expect(embed.description).toContain("invite: `welcome99` (1 use)");
    expect(embed.description).toContain(
      "inviter: <@500000000000000001> (`alice`)",
    );
  });

  test("formatMemberJoinEmbed shows invite unknown when invite is null", () => {
    const embed = formatMemberJoinEmbed({
      memberTag: "vanityuser",
      memberId: "500000000000000011",
      invite: null,
    });

    expect(embed.title).toBe("member joined");
    expect(embed.color).toBe(BRAND.crimson);
    expect(embed.description).toContain("invite unknown");
  });

  test("formatMemberLeaveEmbed renders lowercase sober leave embed", () => {
    const embed = formatMemberLeaveEmbed({
      memberTag: "departed",
      memberId: "500000000000000012",
      color: "#3B82F6",
    });

    expect(embed.title).toBe("member left");
    expect(embed.color).toBe(0x3b82f6);
    expect(embed.description).toBe(
      "member: <@500000000000000012> (`departed`)",
    );
    expect(embed.footer).toEqual({ text: "member id: 500000000000000012" });
  });
});
