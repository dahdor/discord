import { describe, expect, test } from "bun:test";
import {
  reconcileMembers,
  resolveAutoRoleId,
  shouldAssignAutoRole,
  type MemberRoleSnapshot,
} from "../src/reconcile.ts";

const GUILD_ID = "100000000000000001";
const MEMBER_ROLE_ID = "200000000000000001";
const STAFF_ROLE_ID = "200000000000000002";

describe("resolveAutoRoleId", () => {
  test("defaults to matching a role named member case-insensitively", () => {
    const guild = {
      id: GUILD_ID,
      roles: [
        { id: GUILD_ID, name: "@everyone" },
        { id: MEMBER_ROLE_ID, name: "Member" },
      ],
    };

    expect(resolveAutoRoleId(guild, {})).toBe(MEMBER_ROLE_ID);
  });

  test("honors ELKIN_AUTO_ROLE_NAME and ELKIN_AUTO_ROLE_ID overrides", () => {
    const guild = {
      id: GUILD_ID,
      roles: [
        { id: GUILD_ID, name: "@everyone" },
        { id: MEMBER_ROLE_ID, name: "verified" },
        { id: STAFF_ROLE_ID, name: "member" },
      ],
    };

    expect(resolveAutoRoleId(guild, { ELKIN_AUTO_ROLE_NAME: "verified" })).toBe(
      MEMBER_ROLE_ID,
    );
    expect(
      resolveAutoRoleId(guild, { ELKIN_AUTO_ROLE_ID: MEMBER_ROLE_ID }),
    ).toBe(MEMBER_ROLE_ID);
    expect(resolveAutoRoleId(guild, { ELKIN_AUTO_ROLE_ID: GUILD_ID })).toBe(
      undefined,
    );
  });

  test("disables auto-role when configuredAutoRole is explicitly null", () => {
    const guild = {
      id: GUILD_ID,
      roles: [
        { id: GUILD_ID, name: "@everyone" },
        { id: MEMBER_ROLE_ID, name: "member" },
      ],
    };

    expect(
      resolveAutoRoleId(
        guild,
        {
          ELKIN_AUTO_ROLE_ID: MEMBER_ROLE_ID,
          ELKIN_AUTO_ROLE_NAME: "member",
        },
        console.warn,
        null,
      ),
    ).toBe(undefined);
  });

  test("prefers per-guild configuredAutoRole (name or Snowflake ID) over env vars", () => {
    const guild = {
      id: GUILD_ID,
      roles: [
        { id: GUILD_ID, name: "@everyone" },
        { id: MEMBER_ROLE_ID, name: "verified" },
        { id: STAFF_ROLE_ID, name: "member" },
      ],
    };

    expect(
      resolveAutoRoleId(
        guild,
        { ELKIN_AUTO_ROLE_NAME: "member" },
        console.warn,
        "verified",
      ),
    ).toBe(MEMBER_ROLE_ID);

    expect(
      resolveAutoRoleId(
        guild,
        { ELKIN_AUTO_ROLE_NAME: "member" },
        console.warn,
        MEMBER_ROLE_ID,
      ),
    ).toBe(MEMBER_ROLE_ID);
  });

  test("warns and skips when multiple roles share the target name", () => {
    const warnings: string[] = [];
    const guild = {
      id: GUILD_ID,
      roles: [
        { id: GUILD_ID, name: "@everyone" },
        { id: MEMBER_ROLE_ID, name: "member" },
        { id: STAFF_ROLE_ID, name: "Member" },
      ],
    };

    expect(
      resolveAutoRoleId(guild, {}, (msg) => {
        warnings.push(msg);
      }),
    ).toBe(undefined);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Snowflake ID");
  });
});

describe("shouldAssignAutoRole", () => {
  test("assigns to non-bot human with no roles", () => {
    expect(
      shouldAssignAutoRole({
        id: "1",
        username: "newcomer",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      }),
    ).toBe(true);

    expect(
      shouldAssignAutoRole({
        id: "6",
        username: "empty_roles",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [],
      }),
    ).toBe(true);
  });

  test("skips bots, pending members, and anyone with any role", () => {
    expect(
      shouldAssignAutoRole({
        id: "2",
        username: "elkin",
        isBot: true,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      }),
    ).toBe(false);

    expect(
      shouldAssignAutoRole({
        id: "3",
        username: "already",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID, MEMBER_ROLE_ID],
      }),
    ).toBe(false);

    expect(
      shouldAssignAutoRole({
        id: "4",
        username: "staff_member",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID, STAFF_ROLE_ID],
      }),
    ).toBe(false);

    expect(
      shouldAssignAutoRole({
        id: "5",
        username: "pending_member",
        isBot: false,
        pending: true,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      }),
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
      MEMBER_ROLE_ID,
      async (memberId, roleId) => {
        calls.push(`${memberId}:${roleId}`);
        if (memberId === "12") throw new Error("Missing Permissions");
      },
    );

    expect(calls).toEqual([`10:${MEMBER_ROLE_ID}`, `12:${MEMBER_ROLE_ID}`]);
    expect(summary).toEqual({
      checked: 3,
      assigned: ["10"],
      failed: [{ id: "12", error: "Missing Permissions" }],
    });
  });
});
