import { elkinEmbed } from "@dahdor/discord-core";
import type { APIEmbed } from "discord-api-types/v10";

export interface InviteSnapshot {
  code: string;
  uses: number;
  inviterTag?: string;
  inviterId?: string;
}

export interface TrackedInvite {
  uses: number;
  inviterTag?: string;
  inviterId?: string;
}

export class InviteTracker {
  private readonly byGuild = new Map<string, Map<string, TrackedInvite>>();

  seed(guildId: string, invites: Iterable<InviteSnapshot>): void {
    const next = new Map<string, TrackedInvite>();
    for (const inv of invites) {
      next.set(inv.code, {
        uses: inv.uses,
        inviterTag: inv.inviterTag,
        inviterId: inv.inviterId,
      });
    }
    this.byGuild.set(guildId, next);
  }

  upsert(guildId: string, invite: InviteSnapshot): void {
    let guildMap = this.byGuild.get(guildId);
    if (!guildMap) {
      guildMap = new Map<string, TrackedInvite>();
      this.byGuild.set(guildId, guildMap);
    }
    guildMap.set(invite.code, {
      uses: invite.uses,
      inviterTag: invite.inviterTag,
      inviterId: invite.inviterId,
    });
  }

  remove(guildId: string, code: string): void {
    this.byGuild.get(guildId)?.delete(code);
  }

  get(guildId: string, code: string): TrackedInvite | undefined {
    return this.byGuild.get(guildId)?.get(code);
  }

  reconcileJoin(
    guildId: string,
    latestInvites: Iterable<InviteSnapshot>,
  ): InviteSnapshot | null {
    const previous = this.byGuild.get(guildId);
    const next = new Map<string, TrackedInvite>();
    const incremented: InviteSnapshot[] = [];

    for (const inv of latestInvites) {
      const prev = previous?.get(inv.code);
      const inviterTag = inv.inviterTag ?? prev?.inviterTag;
      const inviterId = inv.inviterId ?? prev?.inviterId;
      next.set(inv.code, {
        uses: inv.uses,
        inviterTag,
        inviterId,
      });

      if (previous !== undefined && inv.uses > (prev?.uses ?? 0)) {
        incremented.push({
          code: inv.code,
          uses: inv.uses,
          inviterTag,
          inviterId,
        });
      }
    }

    this.byGuild.set(guildId, next);
    return incremented.length === 1 ? (incremented[0] ?? null) : null;
  }
}

export interface MemberJoinEmbedInput {
  memberTag: string;
  memberId: string;
  invite: InviteSnapshot | null;
  color?: string | number;
}

export function formatMemberJoinEmbed(input: MemberJoinEmbedInput): APIEmbed {
  const lines = [`member: <@${input.memberId}> (\`${input.memberTag}\`)`];

  if (input.invite) {
    const usesLabel = input.invite.uses === 1 ? "use" : "uses";
    lines.push(
      `invite: \`${input.invite.code}\` (${input.invite.uses} ${usesLabel})`,
    );
    if (input.invite.inviterId && input.invite.inviterTag) {
      lines.push(
        `inviter: <@${input.invite.inviterId}> (\`${input.invite.inviterTag}\`)`,
      );
    } else if (input.invite.inviterId) {
      lines.push(`inviter: <@${input.invite.inviterId}>`);
    } else if (input.invite.inviterTag) {
      lines.push(`inviter: \`${input.invite.inviterTag}\``);
    }
  } else {
    lines.push("invite: invite unknown");
  }

  return elkinEmbed({
    title: "member joined",
    description: lines.join("\n"),
    footer: `member id: ${input.memberId}`,
    color: input.color,
  });
}

export interface MemberLeaveEmbedInput {
  memberTag: string;
  memberId: string;
  color?: string | number;
}

export function formatMemberLeaveEmbed(input: MemberLeaveEmbedInput): APIEmbed {
  return elkinEmbed({
    title: "member left",
    description: `member: <@${input.memberId}> (\`${input.memberTag}\`)`,
    footer: `member id: ${input.memberId}`,
    color: input.color,
  });
}
