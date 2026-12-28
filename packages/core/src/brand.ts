import type { APIEmbed } from "discord-api-types/v10";

export const BRAND = {
  ink: 0x0e0e10,
  surface: 0x1a1a1e,
  chalk: 0xf4f2ee,
  crimson: 0xc8102e,
  muted: 0x8e8d94,
} as const;

const HEX_COLOR_RE = /^(?:#|0x)?([0-9a-fA-F]{6})$/;

export function parseColor(
  input: string | number | undefined,
  fallback: number = BRAND.crimson,
): number {
  if (input === undefined) return fallback;
  if (typeof input === "number") {
    if (!Number.isInteger(input) || input < 0 || input > 0xffffff) {
      throw new Error(`Invalid numeric color: ${input} (expected 0..0xFFFFFF)`);
    }
    return input;
  }
  const trimmed = input.trim();
  if (!trimmed) return fallback;
  if (trimmed === "0") return 0;
  const match = HEX_COLOR_RE.exec(trimmed);
  if (!match?.[1]) {
    throw new Error(
      `Invalid hex color "${input}" (expected #RRGGBB, e.g. #7E162B)`,
    );
  }
  return Number.parseInt(match[1], 16);
}

export function formatHexColor(color: number): string {
  return `#${color.toString(16).toUpperCase().padStart(6, "0")}`;
}

export interface EmbedInput {
  title?: string;
  description: string;
  footer?: string;
  color?: string | number;
}

export function elkinEmbed(input: EmbedInput): APIEmbed {
  return {
    title: input.title,
    description: input.description,
    color: parseColor(input.color, BRAND.crimson),
    footer: input.footer ? { text: input.footer } : undefined,
  };
}
