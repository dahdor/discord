import { PermissionFlagsBits } from "discord-api-types/v10";

export type PermissionName = keyof typeof PermissionFlagsBits;
export type PermissionSpec = string | readonly PermissionName[];

const PERMISSION_ENTRIES = Object.entries(PermissionFlagsBits) as Array<
  [PermissionName, bigint]
>;

const PERMISSION_MAP = new Map<string, bigint>(
  PERMISSION_ENTRIES.map(([name, value]) => [name, value]),
);

const NUMERIC_RE = /^\d+$/;

export function normalizePermissions(spec: PermissionSpec | undefined): string {
  if (spec === undefined) return "0";

  if (typeof spec === "string") {
    const trimmed = spec.trim();
    if (!trimmed) return "0";
    if (!NUMERIC_RE.test(trimmed)) {
      const named = PERMISSION_MAP.get(trimmed);
      if (named !== undefined) return named.toString();
      throw new Error(`Invalid permission value "${spec}"`);
    }
    return BigInt(trimmed).toString();
  }

  let acc = 0n;
  for (const name of spec) {
    const bit = PERMISSION_MAP.get(name);
    if (bit === undefined) {
      throw new Error(`Unknown Discord permission name "${name}"`);
    }
    acc |= bit;
  }
  return acc.toString();
}

export function bitfieldToPermissionNames(
  bitfield: string | bigint | undefined,
): PermissionName[] {
  if (bitfield === undefined) return [];
  const value =
    typeof bitfield === "bigint" ? bitfield : BigInt(bitfield || "0");
  if (value === 0n) return [];

  const names: PermissionName[] = [];
  for (const [name, bit] of PERMISSION_ENTRIES) {
    if ((value & bit) === bit) {
      names.push(name);
    }
  }
  return names.sort();
}
