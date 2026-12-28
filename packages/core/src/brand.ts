import type { APIEmbed } from "discord-api-types/v10";

export const BRAND = {
  ink: 0x0e0e10,
  surface: 0x1a1a1e,
  chalk: 0xf4f2ee,
  crimson: 0xc8102e,
  muted: 0x8e8d94,
} as const;

export interface EmbedInput {
  title?: string;
  description: string;
  footer?: string;
  color?: number;
}

export function elkinEmbed(input: EmbedInput): APIEmbed {
  return {
    title: input.title,
    description: input.description,
    color: input.color ?? BRAND.crimson,
    footer: input.footer ? { text: input.footer } : undefined,
  };
}
