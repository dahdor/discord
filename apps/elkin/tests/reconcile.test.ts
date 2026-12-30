import { describe, expect, test } from "bun:test";
import {
  reconcileMembers,
  resolveAutoRole,
  resolveAutoRoleId,
  shouldAssignAutoRole,
  type MemberRoleSnapshot,
  type ResolvedAutoRole,
} from "../src/reconcile.ts";

const GUILD_ID = "100000000000000001";
const MEMBER_ROLE_ID = "200000000000000001";
const STAFF_ROLE_ID = "200000000000000002";
const TAG_ROLE_ID = "200000000000000003";
const OVERLAY_MOD_ROLE_ID = "200000000000000004";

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

describe("resolveAutoRole", () => {
  test("returns id, hoist flag, and hoistedRoleIds excluding @everyone", () => {
    const guild = {
      id: GUILD_ID,
      roles: [
        { id: GUILD_ID, name: "@everyone", hoist: true },
        { id: MEMBER_ROLE_ID, name: "member", hoist: true },
        { id: STAFF_ROLE_ID, name: "staff", hoist: true },
        { id: TAG_ROLE_ID, name: "tag", hoist: false },
        { id: OVERLAY_MOD_ROLE_ID, name: "mod" },
      ],
    };

    const resolved = resolveAutoRole(guild, {}, console.warn, "member");
    expect(resolved).toEqual({
      id: MEMBER_ROLE_ID,
      hoist: true,
      hoistedRoleIds: new Set([MEMBER_ROLE_ID, STAFF_ROLE_ID]),
    });
  });

  test("returns hoist: false for unhoisted or unspecified-hoist target roles", () => {
    const guild = {
      id: GUILD_ID,
      roles: [
        { id: GUILD_ID, name: "@everyone" },
        { id: MEMBER_ROLE_ID, name: "member", hoist: false },
        { id: STAFF_ROLE_ID, name: "staff", hoist: true },
        { id: OVERLAY_MOD_ROLE_ID, name: "mod" },
      ],
    };

    expect(resolveAutoRole(guild, {}, console.warn, "member")).toEqual({
      id: MEMBER_ROLE_ID,
      hoist: false,
      hoistedRoleIds: new Set([STAFF_ROLE_ID]),
    });

    expect(resolveAutoRole(guild, {}, console.warn, "mod")).toEqual({
      id: OVERLAY_MOD_ROLE_ID,
      hoist: false,
      hoistedRoleIds: new Set([STAFF_ROLE_ID]),
    });
  });

  test("returns undefined when disabled or missing", () => {
    const guild = {
      id: GUILD_ID,
      roles: [
        { id: GUILD_ID, name: "@everyone" },
        { id: MEMBER_ROLE_ID, name: "member", hoist: true },
      ],
    };

    expect(resolveAutoRole(guild, {}, console.warn, null)).toBe(undefined);
    expect(resolveAutoRole(guild, {}, console.warn, "missing")).toBe(undefined);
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

  test("hoisted autoRole assigns to roleless members and members with only unhoisted roles", () => {
    const policy: ResolvedAutoRole = {
      id: MEMBER_ROLE_ID,
      hoist: true,
      hoistedRoleIds: new Set([MEMBER_ROLE_ID, STAFF_ROLE_ID]),
    };

    expect(
      shouldAssignAutoRole(
        {
          id: "20",
          username: "roleless_everyone",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID],
        },
        policy,
      ),
    ).toBe(true);

    expect(
      shouldAssignAutoRole(
        {
          id: "21",
          username: "roleless_empty",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [],
        },
        policy,
      ),
    ).toBe(true);

    expect(
      shouldAssignAutoRole(
        {
          id: "22",
          username: "tag_only",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, TAG_ROLE_ID],
        },
        policy,
      ),
    ).toBe(true);

    expect(
      shouldAssignAutoRole(
        {
          id: "23",
          username: "unhoisted_mod",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, OVERLAY_MOD_ROLE_ID],
        },
        policy,
      ),
    ).toBe(true);
  });

  test("hoisted autoRole skips members holding autoRole, any hoisted role, bots, or pending", () => {
    const policy: ResolvedAutoRole = {
      id: MEMBER_ROLE_ID,
      hoist: true,
      hoistedRoleIds: new Set([MEMBER_ROLE_ID, STAFF_ROLE_ID]),
    };

    expect(
      shouldAssignAutoRole(
        {
          id: "30",
          username: "hoisted_tier",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, STAFF_ROLE_ID],
        },
        policy,
      ),
    ).toBe(false);

    expect(
      shouldAssignAutoRole(
        {
          id: "31",
          username: "hoisted_plus_tag",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, STAFF_ROLE_ID, TAG_ROLE_ID],
        },
        policy,
      ),
    ).toBe(false);

    expect(
      shouldAssignAutoRole(
        {
          id: "32",
          username: "already_member",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, MEMBER_ROLE_ID],
        },
        policy,
      ),
    ).toBe(false);

    expect(
      shouldAssignAutoRole(
        {
          id: "33",
          username: "bot_with_tag",
          isBot: true,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, TAG_ROLE_ID],
        },
        policy,
      ),
    ).toBe(false);

    expect(
      shouldAssignAutoRole(
        {
          id: "34",
          username: "pending_with_tag",
          isBot: false,
          pending: true,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, TAG_ROLE_ID],
        },
        policy,
      ),
    ).toBe(false);
  });

  test("unhoisted autoRole keeps legacy no-roles-besides-@everyone behavior", () => {
    const policy: ResolvedAutoRole = {
      id: MEMBER_ROLE_ID,
      hoist: false,
      hoistedRoleIds: new Set([STAFF_ROLE_ID]),
    };

    expect(
      shouldAssignAutoRole(
        {
          id: "40",
          username: "roleless",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID],
        },
        policy,
      ),
    ).toBe(true);

    expect(
      shouldAssignAutoRole(
        {
          id: "41",
          username: "tag_only",
          isBot: false,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID, TAG_ROLE_ID],
        },
        policy,
      ),
    ).toBe(false);

    expect(
      shouldAssignAutoRole(
        {
          id: "42",
          username: "bot",
          isBot: true,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID],
        },
        policy,
      ),
    ).toBe(false);

    expect(
      shouldAssignAutoRole(
        {
          id: "43",
          username: "pending",
          isBot: false,
          pending: true,
          guildId: GUILD_ID,
          roleIds: [GUILD_ID],
        },
        policy,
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

  test("supports ResolvedAutoRole in hoisted mode", async () => {
    const policy: ResolvedAutoRole = {
      id: MEMBER_ROLE_ID,
      hoist: true,
      hoistedRoleIds: new Set([MEMBER_ROLE_ID, STAFF_ROLE_ID]),
    };

    const members: MemberRoleSnapshot[] = [
      {
        id: "100",
        username: "roleless",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      },
      {
        id: "101",
        username: "tag_only",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID, TAG_ROLE_ID],
      },
      {
        id: "102",
        username: "hoisted_staff",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID, STAFF_ROLE_ID, TAG_ROLE_ID],
      },
      {
        id: "103",
        username: "already_member",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID, MEMBER_ROLE_ID],
      },
      {
        id: "104",
        username: "bot_user",
        isBot: true,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      },
    ];

    const calls: string[] = [];
    const summary = await reconcileMembers(
      members,
      policy,
      async (memberId, roleId) => {
        calls.push(`${memberId}:${roleId}`);
      },
    );

    expect(calls).toEqual([`100:${MEMBER_ROLE_ID}`, `101:${MEMBER_ROLE_ID}`]);
    expect(summary).toEqual({
      checked: 5,
      assigned: ["100", "101"],
      failed: [],
    });
  });

  test("supports ResolvedAutoRole in unhoisted mode", async () => {
    const policy: ResolvedAutoRole = {
      id: MEMBER_ROLE_ID,
      hoist: false,
      hoistedRoleIds: new Set([STAFF_ROLE_ID]),
    };

    const members: MemberRoleSnapshot[] = [
      {
        id: "200",
        username: "roleless",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID],
      },
      {
        id: "201",
        username: "tag_only",
        isBot: false,
        guildId: GUILD_ID,
        roleIds: [GUILD_ID, TAG_ROLE_ID],
      },
    ];

    const calls: string[] = [];
    const summary = await reconcileMembers(
      members,
      policy,
      async (memberId, roleId) => {
        calls.push(`${memberId}:${roleId}`);
      },
    );

    expect(calls).toEqual([`200:${MEMBER_ROLE_ID}`]);
    expect(summary).toEqual({
      checked: 2,
      assigned: ["200"],
      failed: [],
    });
  });
});
