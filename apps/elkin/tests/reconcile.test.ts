import { describe, expect, test } from "bun:test";
import {
  reconcileMembers,
  shouldAssignMiembro,
  type MemberRoleSnapshot,
} from "../src/reconcile.ts";

const GUILD_ID = "100000000000000001";
const MIEMBRO_ID = "200000000000000001";
const HOMIE_ID = "200000000000000002";

describe("shouldAssignMiembro", () => {
  test("assigns to non-bot human with only @everyone", () => {
    expect(
      shouldAssignMiembro(
        {
          id: "1",
          username: "newcomer",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID],
        },
        MIEMBRO_ID,
      ),
    ).toBe(true);
  });

  test("skips bots, existing miembro holders, and higher-role members", () => {
    expect(
      shouldAssignMiembro(
        {
          id: "2",
          username: "elkin",
          isBot: true,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID],
        },
        MIEMBRO_ID,
      ),
    ).toBe(false);

    expect(
      shouldAssignMiembro(
        {
          id: "3",
          username: "already",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, MIEMBRO_ID],
        },
        MIEMBRO_ID,
      ),
    ).toBe(false);

    expect(
      shouldAssignMiembro(
        {
          id: "4",
          username: "dahdor",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, HOMIE_ID],
        },
        MIEMBRO_ID,
      ),
    ).toBe(false);

    expect(
      shouldAssignMiembro(
        {
          id: "5",
          username: "pending_member",
          isBot: false,
          pending: true,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID],
        },
        MIEMBRO_ID,
      ),
    ).toBe(false);
  });
});

describe("reconcileMembers", () => {
  test("assigns eligible members and isolates per-member failures", async () => {
    const members: MemberRoleSnapshot[] = [
      {
        id: "10",
        username: "joined_offline_1",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      },
      {
        id: "11",
        username: "elkin",
        isBot: true,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      },
      {
        id: "12",
        username: "joined_offline_2",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      },
    ];

    const calls: string[] = [];
    const summary = await reconcileMembers(
      members,
      MIEMBRO_ID,
      async (memberId, roleId) => {
        calls.push(`${memberId}:${roleId}`);
        if (memberId === "12") throw new Error("Missing Permissions");
      },
    );

    expect(calls).toEqual([`10:${MIEMBRO_ID}`, `12:${MIEMBRO_ID}`]);
    expect(summary).toEqual({
      checked: 3,
      assigned: ["10"],
      failed: [{ id: "12", error: "Missing Permissions" }],
    });
  });
});
