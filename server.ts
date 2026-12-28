import {
  bits,
  type OverwriteConfig,
  type ServerConfig,
} from "@dahdor/discord-core";
import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
} from "discord-api-types/v10";

export const GUILD_ID = "1135372963101822976";

export const ROLE_IDS = {
  dahdor: "1135374449034674196",
  mod: "1191470965809483847",
  homie: "1191490654539354353",
  miembro: "1191471500142854145",
  bot: "1586932458795049184",
  minecraft: "1272593036655726723",
  rl: "1586948562221138182",
} as const;

export const CHANNEL_IDS = {
  generalCategory: "1135372963894542357",
  generalChat: "1135372963894542359",
  generalClips: "1135380691224375316",
  generalVc: "1135372963894542360",
  privadoCategory: "1191405059704103053",
  privadoChat: "1191405536583888988",
  privadoStaff: "1191427281986539601",
  privadoVc: "1191420334893703218",
  privadoRl: "1281382086179029144",
  chafolandCategory: "1586903727783149608",
  chafolandChat: "1272592297699180564",
} as const;

const ACCESS = bits(
  PermissionFlagsBits.ViewChannel,
  PermissionFlagsBits.Connect,
);

const PRIVADO_OVERWRITES: OverwriteConfig[] = [
  { target: "@everyone", type: OverwriteType.Role, deny: ACCESS },
  { target: "homie", type: OverwriteType.Role, allow: ACCESS },
  { target: "mod", type: OverwriteType.Role, allow: ACCESS },
];

const STAFF_OVERWRITES: OverwriteConfig[] = [
  { target: "@everyone", type: OverwriteType.Role, deny: ACCESS },
  { target: "mod", type: OverwriteType.Role, allow: ACCESS },
];

const CHAFOLAND_OVERWRITES: OverwriteConfig[] = [
  { target: "@everyone", type: OverwriteType.Role, deny: ACCESS },
  { target: "minecraft", type: OverwriteType.Role, allow: ACCESS },
  { target: "mod", type: OverwriteType.Role, allow: ACCESS },
];

const RL_OVERWRITES: OverwriteConfig[] = [
  { target: "@everyone", type: OverwriteType.Role, deny: ACCESS },
  { target: "rl", type: OverwriteType.Role, allow: ACCESS },
  { target: "mod", type: OverwriteType.Role, allow: ACCESS },
];

export const SERVER_CONFIG: ServerConfig = {
  guildId: GUILD_ID,
  settings: {
    name: "dahdor",
    description: null,
    verificationLevel: 1,
    explicitContentFilter: 2,
    defaultMessageNotifications: 1,
    preferredLocale: "es-419",
    afkChannelId: null,
    afkTimeout: 300,
    systemChannelId: CHANNEL_IDS.generalChat,
    systemChannelFlags: 12,
    safetyAlertsChannelId: CHANNEL_IDS.privadoStaff,
  },
  roles: [
    {
      id: ROLE_IDS.dahdor,
      name: "dahdor",
      color: 0xc8102e,
      hoist: true,
      mentionable: false,
      permissions: "0",
    },
    {
      id: ROLE_IDS.mod,
      name: "mod",
      color: 0xd46a5e,
      hoist: false,
      mentionable: false,
      permissions: "2279383868383366",
    },
    {
      id: ROLE_IDS.homie,
      name: "homie",
      color: 0xd9b282,
      hoist: true,
      mentionable: false,
      permissions: "0",
    },
    {
      id: ROLE_IDS.miembro,
      name: "miembro",
      color: 0xb8b3ac,
      hoist: true,
      mentionable: false,
      permissions: "0",
    },
    {
      id: ROLE_IDS.bot,
      name: "bot",
      color: 0x6f99b5,
      hoist: true,
      mentionable: false,
      permissions: "0",
    },
    {
      id: ROLE_IDS.minecraft,
      name: "minecraft",
      color: 0,
      hoist: false,
      mentionable: false,
      permissions: "0",
    },
    {
      id: ROLE_IDS.rl,
      name: "rl",
      color: 0,
      hoist: false,
      mentionable: false,
      permissions: "0",
    },
  ],
  categories: [
    {
      id: CHANNEL_IDS.generalCategory,
      name: "┊🌐・general",
      position: 1,
      overwrites: [],
    },
    {
      id: CHANNEL_IDS.privadoCategory,
      name: "┆🔒・privado",
      position: 5,
      overwrites: PRIVADO_OVERWRITES,
    },
    {
      id: CHANNEL_IDS.chafolandCategory,
      name: "┆🧊・chafoland",
      position: 6,
      overwrites: CHAFOLAND_OVERWRITES,
    },
  ],
  channels: [
    {
      id: CHANNEL_IDS.generalChat,
      name: "chat",
      type: ChannelType.GuildText,
      category: "┊🌐・general",
      position: 0,
      topic: null,
      nsfw: false,
      rateLimitPerUser: 0,
      overwrites: [],
    },
    {
      id: CHANNEL_IDS.generalClips,
      name: "clips",
      type: ChannelType.GuildText,
      category: "┊🌐・general",
      position: 1,
      topic: null,
      nsfw: false,
      rateLimitPerUser: 0,
      overwrites: [],
    },
    {
      id: CHANNEL_IDS.generalVc,
      name: "vc",
      type: ChannelType.GuildVoice,
      category: "┊🌐・general",
      position: 0,
      bitrate: 64_000,
      userLimit: 0,
      nsfw: false,
      overwrites: [],
    },
    {
      id: CHANNEL_IDS.privadoChat,
      name: "chat",
      type: ChannelType.GuildText,
      category: "┆🔒・privado",
      position: 2,
      topic: null,
      nsfw: false,
      rateLimitPerUser: 0,
      overwrites: PRIVADO_OVERWRITES,
    },
    {
      id: CHANNEL_IDS.privadoStaff,
      name: "staff",
      type: ChannelType.GuildText,
      category: "┆🔒・privado",
      position: 3,
      topic: null,
      nsfw: false,
      rateLimitPerUser: 0,
      overwrites: STAFF_OVERWRITES,
    },
    {
      id: CHANNEL_IDS.privadoVc,
      name: "vc",
      type: ChannelType.GuildVoice,
      category: "┆🔒・privado",
      position: 1,
      bitrate: 64_000,
      userLimit: 0,
      nsfw: false,
      overwrites: PRIVADO_OVERWRITES,
    },
    {
      id: CHANNEL_IDS.privadoRl,
      name: "rl",
      type: ChannelType.GuildVoice,
      category: "┆🔒・privado",
      position: 3,
      bitrate: 64_000,
      userLimit: 0,
      nsfw: false,
      overwrites: RL_OVERWRITES,
    },
    {
      id: CHANNEL_IDS.chafolandChat,
      name: "chat",
      type: ChannelType.GuildText,
      category: "┆🧊・chafoland",
      position: 4,
      topic: null,
      nsfw: false,
      rateLimitPerUser: 0,
      overwrites: CHAFOLAND_OVERWRITES,
    },
  ],
  automod: [
    {
      id: "1191489273774477382",
      name: "Bloquear palabras marcadas con frecuencia",
      enabled: false,
      exemptRoles: [],
      exemptChannels: [],
    },
    {
      id: "1191489305647009812",
      name: "Bloquear posible contenido de spam",
      enabled: true,
      exemptRoles: [],
      exemptChannels: [],
    },
    {
      id: "1191489377600290877",
      name: "Bloquear palabras en los nombres de perfil de los miembros",
      enabled: false,
      exemptRoles: [],
      exemptChannels: [],
    },
    {
      id: "1191489731469520946",
      name: "Block Mention Spam",
      enabled: true,
      exemptRoles: [],
      exemptChannels: [],
    },
  ],
};

export default SERVER_CONFIG;
