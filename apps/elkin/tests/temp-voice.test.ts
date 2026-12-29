import {
  MEMBER_OVERWRITE_TYPE,
  type GuildBotConfig,
  type VoiceCreatorConfig,
} from "@dahdor/discord-core";
import { describe, expect, test } from "bun:test";
import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
  type Snowflake,
} from "discord-api-types/v10";
import {
  CREATOR_TEMP_VOICE_PERMS,
  TEMP_VOICE_DELETE_EMPTY_REASON,
  TEMP_VOICE_DELETE_ORPHAN_REASON,
  TempVoiceManager,
  type TempVoiceCreateChannelOptions,
  type TempVoiceGuildLike,
  type TempVoiceMemberLike,
  type TempVoiceOverwriteLike,
  type TempVoiceRuntimeChannel,
  type TempVoiceStateLike,
} from "../src/temp-voice.ts";

interface FakeChannel extends TempVoiceRuntimeChannel {
  membersMap: Set<Snowflake>;
  members: { readonly size: number };
  deletedReasons: string[];
  permissionOverwrites: {
    cache: Map<Snowflake, TempVoiceOverwriteLike>;
  };
}

interface FakeMember extends TempVoiceMemberLike {
  movedTo: Snowflake[];
}

function makeOverwrite(
  id: Snowflake,
  type: OverwriteType,
  allow = 0n,
  deny = 0n,
): TempVoiceOverwriteLike {
  return {
    id,
    type,
    allow: { bitfield: allow },
    deny: { bitfield: deny },
  };
}

function makeFakeChannel(opts: {
  id: Snowflake;
  name: string;
  type: ChannelType;
  parentId: Snowflake | null;
  overwrites?: TempVoiceOverwriteLike[];
  onDelete?: (reason?: string) => Promise<void>;
}): FakeChannel {
  const membersMap = new Set<Snowflake>();
  const deletedReasons: string[] = [];
  const cache = new Map<Snowflake, TempVoiceOverwriteLike>(
    (opts.overwrites ?? []).map((ow) => [ow.id, ow]),
  );

  return {
    id: opts.id,
    name: opts.name,
    type: opts.type,
    parentId: opts.parentId,
    membersMap,
    get members() {
      return { size: membersMap.size };
    },
    deletedReasons,
    permissionOverwrites: { cache },
    delete: async (reason?: string) => {
      if (opts.onDelete) {
        await opts.onDelete(reason);
      }
      deletedReasons.push(reason ?? "");
    },
  };
}

function createFakeGuild(opts?: {
  guildId?: Snowflake;
  onCreate?: (
    options: TempVoiceCreateChannelOptions,
    created: FakeChannel,
  ) => Promise<void>;
  onMove?: (member: FakeMember, channelId: Snowflake) => Promise<void>;
  deleteErrorCode?: number;
}) {
  const guildId = opts?.guildId ?? "100000000000000001";
  const channels = new Map<Snowflake, FakeChannel>();
  const voiceStates = new Map<
    Snowflake,
    { id: Snowflake; channelId: Snowflake | null }
  >();
  const createdRequests: TempVoiceCreateChannelOptions[] = [];
  const createdChannels: FakeChannel[] = [];
  let seq = 500;

  const addChannel = (ch: FakeChannel): FakeChannel => {
    const origDelete = ch.delete;
    ch.delete = async (reason?: string) => {
      if (opts?.deleteErrorCode !== undefined) {
        const err = Object.assign(new Error("Discord API error"), {
          code: opts.deleteErrorCode,
        });
        throw err;
      }
      await origDelete?.(reason);
      channels.delete(ch.id);
    };
    channels.set(ch.id, ch);
    return ch;
  };

  const guild: TempVoiceGuildLike = {
    id: guildId,
    channels: {
      cache: {
        get: (id) => channels.get(id),
        values: () => channels.values(),
      },
      create: async (options) => {
        createdRequests.push(options);
        seq += 1;
        const id = `200000000000000${seq}`;
        const created = addChannel(
          makeFakeChannel({
            id,
            name: options.name,
            type: options.type,
            parentId: options.parent ?? null,
            overwrites: options.permissionOverwrites.map((ow) =>
              makeOverwrite(ow.id, ow.type, ow.allow ?? 0n, ow.deny ?? 0n),
            ),
          }),
        );
        createdChannels.push(created);
        if (opts?.onCreate) {
          await opts.onCreate(options, created);
        }
        return created;
      },
    },
    voiceStates: {
      cache: {
        values: () => voiceStates.values(),
      },
    },
  };

  const makeMember = (
    id: Snowflake,
    displayName: string,
    isBot = false,
  ): FakeMember => {
    const member: FakeMember = {
      id,
      displayName,
      user: {
        bot: isBot,
        username: displayName.toLowerCase(),
        globalName: displayName,
      },
      movedTo: [],
      voice: {
        channelId: null,
        setChannel: async (channelId: Snowflake) => {
          member.movedTo.push(channelId);
          if (opts?.onMove) {
            await opts.onMove(member, channelId);
            return;
          }
          setUserChannel(member, channelId);
        },
      },
    };
    return member;
  };

  const setUserChannel = (
    member: FakeMember,
    nextChannelId: Snowflake | null,
  ): { oldState: TempVoiceStateLike; newState: TempVoiceStateLike } => {
    const prevChannelId = member.voice.channelId;
    if (prevChannelId) {
      channels.get(prevChannelId)?.membersMap.delete(member.id);
    }
    member.voice.channelId = nextChannelId;
    if (nextChannelId) {
      channels.get(nextChannelId)?.membersMap.add(member.id);
      voiceStates.set(member.id, { id: member.id, channelId: nextChannelId });
    } else {
      voiceStates.delete(member.id);
    }
    return {
      oldState: {
        id: member.id,
        guild,
        channelId: prevChannelId,
        member,
      },
      newState: {
        id: member.id,
        guild,
        channelId: nextChannelId,
        member,
      },
    };
  };

  // Seed default category + lobby
  const category = addChannel(
    makeFakeChannel({
      id: "200000000000000001",
      name: "gaming",
      type: ChannelType.GuildCategory,
      parentId: null,
      overwrites: [
        makeOverwrite(
          guildId,
          OverwriteType.Role,
          0n,
          PermissionFlagsBits.ViewChannel,
        ),
        makeOverwrite(
          "300000000000000001",
          OverwriteType.Role,
          PermissionFlagsBits.ViewChannel | PermissionFlagsBits.Connect,
          0n,
        ),
        // Stray member overwrite on category must NOT be copied to temp VCs
        makeOverwrite(
          "700000000000000999",
          MEMBER_OVERWRITE_TYPE,
          PermissionFlagsBits.ViewChannel,
          0n,
        ),
      ],
    }),
  );

  const lobby = addChannel(
    makeFakeChannel({
      id: "200000000000000010",
      name: "crear-vc",
      type: ChannelType.GuildVoice,
      parentId: category.id,
      overwrites: [
        makeOverwrite(
          "300000000000000002",
          OverwriteType.Role,
          PermissionFlagsBits.ViewChannel | PermissionFlagsBits.Connect,
          0n,
        ),
      ],
    }),
  );

  return {
    guild,
    guildId,
    category,
    lobby,
    channels,
    voiceStates,
    createdRequests,
    createdChannels,
    addChannel,
    makeMember,
    setUserChannel,
  };
}

function makeManager(
  guildId: Snowflake,
  voiceCreators: VoiceCreatorConfig[],
  opts?: {
    managedChannelIds?: Snowflake[];
    graceMs?: number;
    cooldownMs?: number;
    now?: () => number;
    isShuttingDown?: () => boolean;
  },
) {
  const warnings: string[] = [];
  const errors: string[] = [];
  const botConfigsByGuild = new Map<string, GuildBotConfig>([
    [guildId, { voiceCreators }],
  ]);
  const managedChannelIdsByGuild = new Map<string, Set<string>>([
    [
      guildId,
      new Set(
        opts?.managedChannelIds ?? ["200000000000000001", "200000000000000010"],
      ),
    ],
  ]);

  const manager = new TempVoiceManager({
    botConfigsByGuild,
    managedChannelIdsByGuild,
    graceMs: opts?.graceMs ?? 0,
    cooldownMs: opts?.cooldownMs ?? 3_000,
    now: opts?.now,
    isShuttingDown: opts?.isShuttingDown,
    warn: (m) => warnings.push(m),
    error: (m) => errors.push(m),
  });

  return { manager, warnings, errors };
}

describe("TempVoiceManager", () => {
  test("creates a temp VC with inherited role overwrites + scoped creator perms and moves the creator", async () => {
    const fx = createFakeGuild();
    const { manager, errors } = makeManager(fx.guildId, [
      {
        lobbyChannel: "gaming/crear-vc",
        nameTemplate: "🔊 {user}",
        userLimit: 5,
        bitrate: 64_000,
      },
    ]);

    const member = fx.makeMember("700000000000000001", "Diego");
    const join = fx.setUserChannel(member, fx.lobby.id);
    await manager.handleVoiceStateUpdate(join.oldState, join.newState);

    expect(errors).toEqual([]);
    expect(fx.createdRequests).toHaveLength(1);
    const req = fx.createdRequests[0]!;
    expect(req.name).toBe("🔊 Diego");
    expect(req.type).toBe(ChannelType.GuildVoice);
    expect(req.parent).toBe(fx.category.id);
    expect(req.userLimit).toBe(5);
    expect(req.bitrate).toBe(64_000);
    expect("position" in req).toBe(false);

    // Role overwrites copied from category + lobby; stray member overwrite NOT copied
    const roleOverwrites = req.permissionOverwrites.filter(
      (ow) => ow.type === OverwriteType.Role,
    );
    expect(roleOverwrites.map((ow) => ow.id).sort()).toEqual([
      fx.guildId,
      "300000000000000001",
      "300000000000000002",
    ]);

    // Creator overwrite strictly scoped (no Administrator or ManageRoles)
    const memberOverwrites = req.permissionOverwrites.filter(
      (ow) => ow.type === MEMBER_OVERWRITE_TYPE,
    );
    expect(memberOverwrites).toEqual([
      {
        id: member.id,
        type: MEMBER_OVERWRITE_TYPE,
        allow: CREATOR_TEMP_VOICE_PERMS,
      },
    ]);
    expect(
      (CREATOR_TEMP_VOICE_PERMS & PermissionFlagsBits.Administrator) === 0n,
    ).toBe(true);
    expect(
      (CREATOR_TEMP_VOICE_PERMS & PermissionFlagsBits.ManageRoles) === 0n,
    ).toBe(true);

    // Creator moved to the new channel
    const created = fx.createdChannels[0]!;
    expect(member.movedTo).toEqual([created.id]);
    expect(member.voice.channelId).toBe(created.id);
    expect(manager.getActiveTempChannelIds(fx.guildId).has(created.id)).toBe(
      true,
    );
  });

  test("omits bitrate when unconfigured and respects explicit target category override", async () => {
    const fx = createFakeGuild();
    const targetCat = fx.addChannel(
      makeFakeChannel({
        id: "200000000000000002",
        name: "temp-rooms",
        type: ChannelType.GuildCategory,
        parentId: null,
      }),
    );

    const { manager } = makeManager(fx.guildId, [
      { lobbyChannel: fx.lobby.id, category: "temp-rooms" },
    ]);

    const member = fx.makeMember("700000000000000001", "Ana");
    const join = fx.setUserChannel(member, fx.lobby.id);
    await manager.handleVoiceStateUpdate(join.oldState, join.newState);

    const req = fx.createdRequests[0]!;
    expect(req.name).toBe("Ana");
    expect(req.parent).toBe(targetCat.id);
    expect(req.userLimit).toBe(0);
    expect("bitrate" in req).toBe(false);
  });

  test("deletes orphan channel immediately if user leaves lobby while creation is in flight", async () => {
    let releaseCreate!: () => void;
    const createGate = new Promise<void>((resolve) => {
      releaseCreate = resolve;
    });

    const fx = createFakeGuild({
      onCreate: async () => {
        await createGate;
      },
    });
    const { manager } = makeManager(fx.guildId, [
      { lobbyChannel: "gaming/crear-vc" },
    ]);

    const member = fx.makeMember("700000000000000001", "Diego");
    const join = fx.setUserChannel(member, fx.lobby.id);
    const joinPromise = manager.handleVoiceStateUpdate(
      join.oldState,
      join.newState,
    );

    // User disconnects before channels.create finishes
    const leave = fx.setUserChannel(member, null);
    await manager.handleVoiceStateUpdate(leave.oldState, leave.newState);

    releaseCreate();
    await joinPromise;

    expect(fx.createdChannels).toHaveLength(1);
    const created = fx.createdChannels[0]!;
    expect(member.movedTo).toEqual([]);
    expect(created.deletedReasons).toEqual([TEMP_VOICE_DELETE_ORPHAN_REASON]);
    expect(fx.channels.has(created.id)).toBe(false);
    expect(manager.getActiveTempChannelIds(fx.guildId).has(created.id)).toBe(
      false,
    );
  });

  test("deletes orphan channel immediately if moving the creator fails", async () => {
    const fx = createFakeGuild({
      onMove: async () => {
        throw new Error("40032 Target user is not connected to voice");
      },
    });
    const { manager, warnings } = makeManager(fx.guildId, [
      { lobbyChannel: "gaming/crear-vc" },
    ]);

    const member = fx.makeMember("700000000000000001", "Diego");
    const join = fx.setUserChannel(member, fx.lobby.id);
    await manager.handleVoiceStateUpdate(join.oldState, join.newState);

    const created = fx.createdChannels[0]!;
    expect(warnings.some((w) => w.includes("failed to move"))).toBe(true);
    expect(created.deletedReasons).toEqual([TEMP_VOICE_DELETE_ORPHAN_REASON]);
    expect(fx.channels.has(created.id)).toBe(false);
  });

  test("enforces per-user in-flight lock and 3s cooldown against spam clicking", async () => {
    let clock = 10_000;
    let releaseFirstCreate!: () => void;
    let createCalls = 0;

    const fx = createFakeGuild({
      onCreate: async () => {
        createCalls += 1;
        if (createCalls === 1) {
          await new Promise<void>((resolve) => {
            releaseFirstCreate = resolve;
          });
        }
      },
    });
    const { manager } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      { cooldownMs: 3_000, now: () => clock },
    );

    const member = fx.makeMember("700000000000000001", "Diego");
    const join1 = fx.setUserChannel(member, fx.lobby.id);
    const p1 = manager.handleVoiceStateUpdate(join1.oldState, join1.newState);

    // Rapid duplicate event while first creation is still in-flight -> blocked by lock
    const p2 = manager.handleVoiceStateUpdate(
      { id: member.id, guild: fx.guild, channelId: null, member },
      { id: member.id, guild: fx.guild, channelId: fx.lobby.id, member },
    );
    await p2;
    releaseFirstCreate();
    await p1;

    expect(fx.createdRequests).toHaveLength(1);

    // Move back into lobby 1 second later -> blocked by 3s cooldown
    clock += 1_000;
    const rejoinEarly = fx.setUserChannel(member, fx.lobby.id);
    await manager.handleVoiceStateUpdate(
      rejoinEarly.oldState,
      rejoinEarly.newState,
    );
    expect(fx.createdRequests).toHaveLength(1);

    // Move out and rejoin after 3 seconds -> allowed
    clock += 2_500;
    const leaveLobby = fx.setUserChannel(member, null);
    await manager.handleVoiceStateUpdate(
      leaveLobby.oldState,
      leaveLobby.newState,
    );
    const rejoinAfterCooldown = fx.setUserChannel(member, fx.lobby.id);
    await manager.handleVoiceStateUpdate(
      rejoinAfterCooldown.oldState,
      rejoinAfterCooldown.newState,
    );
    expect(fx.createdRequests).toHaveLength(2);
  });

  test("keeps temp VC alive while occupied and deletes it once the last user leaves", async () => {
    const fx = createFakeGuild();
    const { manager } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      { graceMs: 0 },
    );

    const alice = fx.makeMember("700000000000000001", "Alice");
    const bob = fx.makeMember("700000000000000002", "Bob");

    // Alice joins lobby -> moved to temp VC (simulate gateway move event too)
    const aliceJoinLobby = fx.setUserChannel(alice, fx.lobby.id);
    await manager.handleVoiceStateUpdate(
      aliceJoinLobby.oldState,
      aliceJoinLobby.newState,
    );
    const tempVc = fx.createdChannels[0]!;
    await manager.handleVoiceStateUpdate(
      { id: alice.id, guild: fx.guild, channelId: fx.lobby.id, member: alice },
      { id: alice.id, guild: fx.guild, channelId: tempVc.id, member: alice },
    );

    // Bob joins Alice's temp VC
    const bobJoin = fx.setUserChannel(bob, tempVc.id);
    await manager.handleVoiceStateUpdate(bobJoin.oldState, bobJoin.newState);

    // Alice leaves -> Bob is still there, so channel MUST remain alive
    const aliceLeave = fx.setUserChannel(alice, null);
    await manager.handleVoiceStateUpdate(
      aliceLeave.oldState,
      aliceLeave.newState,
    );
    expect(fx.channels.has(tempVc.id)).toBe(true);
    expect(tempVc.deletedReasons).toEqual([]);

    // Bob leaves -> channel is now empty and deleted
    const bobLeave = fx.setUserChannel(bob, null);
    await manager.handleVoiceStateUpdate(bobLeave.oldState, bobLeave.newState);
    expect(fx.channels.has(tempVc.id)).toBe(false);
    expect(tempVc.deletedReasons).toEqual([TEMP_VOICE_DELETE_EMPTY_REASON]);
  });

  test("cancels pending grace delete if someone joins before timer fires and dispose() clears timers", async () => {
    const fx = createFakeGuild();
    const { manager } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      { graceMs: 40 },
    );

    const alice = fx.makeMember("700000000000000001", "Alice");
    const bob = fx.makeMember("700000000000000002", "Bob");

    const aliceJoinLobby = fx.setUserChannel(alice, fx.lobby.id);
    await manager.handleVoiceStateUpdate(
      aliceJoinLobby.oldState,
      aliceJoinLobby.newState,
    );
    const tempVc = fx.createdChannels[0]!;
    await manager.handleVoiceStateUpdate(
      { id: alice.id, guild: fx.guild, channelId: fx.lobby.id, member: alice },
      { id: alice.id, guild: fx.guild, channelId: tempVc.id, member: alice },
    );

    // Alice leaves -> grace timer scheduled
    const aliceLeave = fx.setUserChannel(alice, null);
    await manager.handleVoiceStateUpdate(
      aliceLeave.oldState,
      aliceLeave.newState,
    );
    expect(manager.getPendingDeleteCount()).toBe(1);

    // Bob joins before 40ms -> cancels grace timer
    const bobJoin = fx.setUserChannel(bob, tempVc.id);
    await manager.handleVoiceStateUpdate(bobJoin.oldState, bobJoin.newState);
    expect(manager.getPendingDeleteCount()).toBe(0);

    await Bun.sleep(60);
    expect(fx.channels.has(tempVc.id)).toBe(true);

    // Bob leaves -> timer scheduled, then dispose() clears it before it fires
    const bobLeave = fx.setUserChannel(bob, null);
    await manager.handleVoiceStateUpdate(bobLeave.oldState, bobLeave.newState);
    expect(manager.getPendingDeleteCount()).toBe(1);

    manager.dispose();
    expect(manager.getPendingDeleteCount()).toBe(0);

    await Bun.sleep(60);
    expect(fx.channels.has(tempVc.id)).toBe(true);
  });

  test("ignores 10003 Unknown Channel errors on delete", async () => {
    const fx = createFakeGuild({ deleteErrorCode: 10003 });
    const { manager, errors } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      { graceMs: 0 },
    );

    const orphan = fx.addChannel(
      makeFakeChannel({
        id: "200000000000000080",
        name: "stale",
        type: ChannelType.GuildVoice,
        parentId: fx.category.id,
        overwrites: [
          makeOverwrite(
            "700000000000000001",
            MEMBER_OVERWRITE_TYPE,
            CREATOR_TEMP_VOICE_PERMS,
          ),
        ],
      }),
    );

    const summary = await manager.reconcileGuild(fx.guild);
    expect(summary).toEqual({ tracked: 0, deleted: 1 });
    expect(errors).toEqual([]);
    expect(orphan.deletedReasons).toEqual([]);
  });

  test("reconcileGuild sweeps empty leftover temp VCs, tracks occupied ones, and never touches manual or managed VCs", async () => {
    const fx = createFakeGuild();

    // 1. Empty ephemeral temp VC left across restart -> swept
    const emptyOrphan = fx.addChannel(
      makeFakeChannel({
        id: "200000000000000081",
        name: "old-temp",
        type: ChannelType.GuildVoice,
        parentId: fx.category.id,
        overwrites: [
          makeOverwrite(
            "700000000000000001",
            MEMBER_OVERWRITE_TYPE,
            CREATOR_TEMP_VOICE_PERMS,
          ),
        ],
      }),
    );

    // 2. Occupied ephemeral temp VC left across restart -> tracked, not deleted
    const activeTemp = fx.addChannel(
      makeFakeChannel({
        id: "200000000000000082",
        name: "active-temp",
        type: ChannelType.GuildVoice,
        parentId: fx.category.id,
        overwrites: [
          makeOverwrite(
            "700000000000000002",
            MEMBER_OVERWRITE_TYPE,
            CREATOR_TEMP_VOICE_PERMS,
          ),
        ],
      }),
    );
    const occupant = fx.makeMember("700000000000000002", "Carlos");
    fx.setUserChannel(occupant, activeTemp.id);

    // 3. Manually created permanent VC in same category (NO member overwrite) -> NEVER touched
    const manualVc = fx.addChannel(
      makeFakeChannel({
        id: "200000000000000083",
        name: "manual-permanent",
        type: ChannelType.GuildVoice,
        parentId: fx.category.id,
        overwrites: [],
      }),
    );

    // 4. Declared static VC (in managedChannelIds) -> NEVER touched
    const declaredVc = fx.addChannel(
      makeFakeChannel({
        id: "200000000000000084",
        name: "static-vc",
        type: ChannelType.GuildVoice,
        parentId: fx.category.id,
        overwrites: [],
      }),
    );

    const { manager } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      {
        managedChannelIds: [fx.category.id, fx.lobby.id, declaredVc.id],
        graceMs: 0,
      },
    );

    const summary = await manager.reconcileGuild(fx.guild);
    expect(summary).toEqual({ tracked: 1, deleted: 1 });
    expect(fx.channels.has(emptyOrphan.id)).toBe(false);
    expect(fx.channels.has(activeTemp.id)).toBe(true);
    expect(fx.channels.has(manualVc.id)).toBe(true);
    expect(fx.channels.has(declaredVc.id)).toBe(true);
    expect(fx.channels.has(fx.lobby.id)).toBe(true);

    // When occupant later leaves the recovered temp VC, it is cleaned up!
    const leaveActive = fx.setUserChannel(occupant, null);
    await manager.handleVoiceStateUpdate(
      leaveActive.oldState,
      leaveActive.newState,
    );
    expect(fx.channels.has(activeTemp.id)).toBe(false);
    expect(activeTemp.deletedReasons).toEqual([TEMP_VOICE_DELETE_EMPTY_REASON]);

    // Joining and leaving the manually created permanent VC NEVER deletes it
    const joinManual = fx.setUserChannel(occupant, manualVc.id);
    await manager.handleVoiceStateUpdate(
      joinManual.oldState,
      joinManual.newState,
    );
    const leaveManual = fx.setUserChannel(occupant, null);
    await manager.handleVoiceStateUpdate(
      leaveManual.oldState,
      leaveManual.newState,
    );
    expect(fx.channels.has(manualVc.id)).toBe(true);
    expect(manualVc.deletedReasons).toEqual([]);
  });

  test("ignores bots, same-channel state changes, and skips work when shutting down", async () => {
    let shuttingDown = false;
    const fx = createFakeGuild();
    const { manager } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      { isShuttingDown: () => shuttingDown },
    );

    // Bot joining lobby is ignored
    const botMember = fx.makeMember("700000000000000099", "MusicBot", true);
    const botJoin = fx.setUserChannel(botMember, fx.lobby.id);
    await manager.handleVoiceStateUpdate(botJoin.oldState, botJoin.newState);
    expect(fx.createdRequests).toHaveLength(0);

    // Same-channel mute/deafen update in lobby is ignored
    const human = fx.makeMember("700000000000000001", "Diego");
    await manager.handleVoiceStateUpdate(
      { id: human.id, guild: fx.guild, channelId: fx.lobby.id, member: human },
      { id: human.id, guild: fx.guild, channelId: fx.lobby.id, member: human },
    );
    expect(fx.createdRequests).toHaveLength(0);

    // Shutdown prevents reconcile sweep and new creations
    shuttingDown = true;
    const orphan = fx.addChannel(
      makeFakeChannel({
        id: "200000000000000089",
        name: "shutdown-orphan",
        type: ChannelType.GuildVoice,
        parentId: fx.category.id,
        overwrites: [
          makeOverwrite(
            "700000000000000001",
            MEMBER_OVERWRITE_TYPE,
            CREATOR_TEMP_VOICE_PERMS,
          ),
        ],
      }),
    );
    expect(await manager.reconcileGuild(fx.guild)).toEqual({
      tracked: 0,
      deleted: 0,
    });
    expect(fx.channels.has(orphan.id)).toBe(true);

    const humanJoin = fx.setUserChannel(human, fx.lobby.id);
    await manager.handleVoiceStateUpdate(
      humanJoin.oldState,
      humanJoin.newState,
    );
    expect(fx.createdRequests).toHaveLength(0);
  });

  test("handleChannelDelete cancels armed grace timers and clears tracking with zero spurious DELETE calls", async () => {
    const fx = createFakeGuild();
    const { manager, errors } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      { graceMs: 40 },
    );

    const alice = fx.makeMember("700000000000000001", "Alice");
    const join = fx.setUserChannel(alice, fx.lobby.id);
    await manager.handleVoiceStateUpdate(join.oldState, join.newState);
    const tempVc = fx.createdChannels[0]!;
    await manager.handleVoiceStateUpdate(
      { id: alice.id, guild: fx.guild, channelId: fx.lobby.id, member: alice },
      { id: alice.id, guild: fx.guild, channelId: tempVc.id, member: alice },
    );

    let deleteCalls = 0;
    const origDelete = tempVc.delete;
    tempVc.delete = async (reason?: string) => {
      deleteCalls += 1;
      await origDelete?.(reason);
    };

    // Alice leaves -> grace timer armed
    const leave = fx.setUserChannel(alice, null);
    await manager.handleVoiceStateUpdate(leave.oldState, leave.newState);
    expect(manager.getPendingDeleteCount()).toBe(1);
    expect(manager.getActiveTempChannelIds(fx.guildId).has(tempVc.id)).toBe(
      true,
    );

    // Channel manually deleted by an admin before the grace timer fires
    fx.channels.delete(tempVc.id);
    manager.handleChannelDelete(fx.guildId, tempVc.id);

    expect(manager.getPendingDeleteCount()).toBe(0);
    expect(manager.getActiveTempChannelIds(fx.guildId).has(tempVc.id)).toBe(
      false,
    );

    await Bun.sleep(60);
    expect(deleteCalls).toBe(0);
    expect(tempVc.deletedReasons).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("reconcileGuild spares an in-flight newly-created temp VC and cancels stale timers before sweeping empty orphans", async () => {
    let releaseMove!: () => void;
    let moveStarted!: () => void;
    const moveStartedPromise = new Promise<void>((resolve) => {
      moveStarted = resolve;
    });
    const moveGate = new Promise<void>((resolve) => {
      releaseMove = resolve;
    });

    const fxHolder: { current?: ReturnType<typeof createFakeGuild> } = {};
    const fx = createFakeGuild({
      onMove: async (member, channelId) => {
        moveStarted();
        await moveGate;
        fxHolder.current?.setUserChannel(member, channelId);
      },
    });
    fxHolder.current = fx;

    const { manager } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      { graceMs: 50 },
    );

    // Also create a second empty orphan temp VC with an armed grace timer
    const staleOrphan = fx.addChannel(
      makeFakeChannel({
        id: "200000000000000088",
        name: "stale-with-timer",
        type: ChannelType.GuildVoice,
        parentId: fx.category.id,
        overwrites: [
          makeOverwrite(
            "700000000000000002",
            MEMBER_OVERWRITE_TYPE,
            CREATOR_TEMP_VOICE_PERMS,
          ),
        ],
      }),
    );
    const bob = fx.makeMember("700000000000000002", "Bob");
    const bobJoin = fx.setUserChannel(bob, staleOrphan.id);
    await manager.handleVoiceStateUpdate(bobJoin.oldState, bobJoin.newState);
    const bobLeave = fx.setUserChannel(bob, null);
    await manager.handleVoiceStateUpdate(bobLeave.oldState, bobLeave.newState);
    expect(manager.getPendingDeleteCount()).toBe(1);

    // Alice joins lobby -> temp VC is created, now paused mid-move
    const alice = fx.makeMember("700000000000000001", "Alice");
    const join = fx.setUserChannel(alice, fx.lobby.id);
    const joinPromise = manager.handleVoiceStateUpdate(
      join.oldState,
      join.newState,
    );

    await moveStartedPromise;
    const inFlightVc = fx.createdChannels[0]!;
    expect(fx.channels.has(inFlightVc.id)).toBe(true);

    // Reconcile runs right while Alice's newly-created VC is still empty & mid-move
    const summary = await manager.reconcileGuild(fx.guild);
    expect(summary).toEqual({ tracked: 1, deleted: 1 });
    expect(fx.channels.has(inFlightVc.id)).toBe(true);
    expect(inFlightVc.deletedReasons).toEqual([]);
    expect(manager.getActiveTempChannelIds(fx.guildId).has(inFlightVc.id)).toBe(
      true,
    );
    // Stale orphan was swept and its pending grace timer was canceled
    expect(fx.channels.has(staleOrphan.id)).toBe(false);
    expect(manager.getPendingDeleteCount()).toBe(0);

    // Finish the move and ensure subsequent leave cleans up cleanly
    releaseMove();
    await joinPromise;
    await manager.handleVoiceStateUpdate(
      { id: alice.id, guild: fx.guild, channelId: fx.lobby.id, member: alice },
      {
        id: alice.id,
        guild: fx.guild,
        channelId: inFlightVc.id,
        member: alice,
      },
    );
    expect(fx.channels.has(inFlightVc.id)).toBe(true);
    expect(manager.getActiveTempChannelIds(fx.guildId).has(inFlightVc.id)).toBe(
      true,
    );

    const aliceLeave = fx.setUserChannel(alice, null);
    await manager.handleVoiceStateUpdate(
      aliceLeave.oldState,
      aliceLeave.newState,
    );
    await Bun.sleep(70);
    expect(fx.channels.has(inFlightVc.id)).toBe(false);
    expect(inFlightVc.deletedReasons).toEqual([TEMP_VOICE_DELETE_EMPTY_REASON]);
  });

  test("uses guild.voiceStates.cache to prevent deleting occupied temp VCs when channel.members.size is 0 due to uncached members", async () => {
    const fx = createFakeGuild();
    const { manager } = makeManager(
      fx.guildId,
      [{ lobbyChannel: "gaming/crear-vc" }],
      { graceMs: 0 },
    );

    const alice = fx.makeMember("700000000000000001", "Alice");
    const join = fx.setUserChannel(alice, fx.lobby.id);
    await manager.handleVoiceStateUpdate(join.oldState, join.newState);
    const tempVc = fx.createdChannels[0]!;
    await manager.handleVoiceStateUpdate(
      { id: alice.id, guild: fx.guild, channelId: fx.lobby.id, member: alice },
      { id: alice.id, guild: fx.guild, channelId: tempVc.id, member: alice },
    );

    // Simulate an uncached GuildMember in tempVc:
    // guild.voiceStates.cache has the user, but channel.members.size is 0 and occupancy map didn't see them join.
    fx.voiceStates.set("700000000000000099", {
      id: "700000000000000099",
      channelId: tempVc.id,
    });
    tempVc.membersMap.clear();

    // Alice leaves -> occupancyByGuild drops to 0 and channel.members.size === 0,
    // yet guild.voiceStates.cache still shows the uncached member -> MUST NOT delete!
    const aliceLeave = fx.setUserChannel(alice, null);
    await manager.handleVoiceStateUpdate(
      aliceLeave.oldState,
      aliceLeave.newState,
    );
    expect(tempVc.members.size).toBe(0);
    expect(fx.channels.has(tempVc.id)).toBe(true);
    expect(tempVc.deletedReasons).toEqual([]);

    // Reconcile also sees guild.voiceStates.cache and preserves the channel despite channel.members.size === 0
    const summary = await manager.reconcileGuild(fx.guild);
    expect(summary).toEqual({ tracked: 1, deleted: 0 });
    expect(fx.channels.has(tempVc.id)).toBe(true);
    expect(tempVc.deletedReasons).toEqual([]);

    // Once the uncached member disconnects from voiceStates, the channel is deleted
    fx.voiceStates.delete("700000000000000099");
    await manager.handleVoiceStateUpdate(
      {
        id: "700000000000000099",
        guild: fx.guild,
        channelId: tempVc.id,
        member: null,
      },
      {
        id: "700000000000000099",
        guild: fx.guild,
        channelId: null,
        member: null,
      },
    );
    expect(fx.channels.has(tempVc.id)).toBe(false);
    expect(tempVc.deletedReasons).toEqual([TEMP_VOICE_DELETE_EMPTY_REASON]);
  });
});
