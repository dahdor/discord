import {
  normalizePermissions,
  parseColor,
  type ServerConfig,
} from "@dahdor/discord-core";
import { describe, expect, test } from "bun:test";
import {
  ChannelType,
  OverwriteType,
  PermissionFlagsBits,
} from "discord-api-types/v10";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = join(import.meta.dir, "..");
const SCHEMA_PATH = join(REPO_ROOT, "schema", "server.schema.json");
const EXAMPLE_PATH = join(REPO_ROOT, "examples", "community.json");
const SNOWFLAKE_RE = /^\d{17,20}$/;

type JsonSchema = {
  $schema?: string;
  $id?: string;
  $ref?: string;
  $defs?: Record<string, JsonSchema>;
  type?: string | string[];
  required?: string[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: boolean;
  items?: JsonSchema;
  uniqueItems?: boolean;
  enum?: unknown[];
  pattern?: string;
  minimum?: number;
  maximum?: number;
  minLength?: number;
  maxLength?: number;
  oneOf?: JsonSchema[];
};

function matchesJsonType(value: unknown, expected: string): boolean {
  switch (expected) {
    case "null":
      return value === null;
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number" && !Number.isNaN(value);
    case "array":
      return Array.isArray(value);
    case "object":
      return (
        typeof value === "object" && value !== null && !Array.isArray(value)
      );
    default:
      return false;
  }
}

function validateAgainstSchema(
  value: unknown,
  schema: JsonSchema,
  root: JsonSchema,
  path = "$",
): string[] {
  if (schema.$ref) {
    const match = /^#\/\$defs\/([^/]+)$/.exec(schema.$ref);
    const defName = match?.[1];
    const target = defName ? root.$defs?.[defName] : undefined;
    if (!target) return [`${path}: unresolved $ref ${schema.$ref}`];
    return validateAgainstSchema(value, target, root, path);
  }

  const errors: string[] = [];

  if (schema.oneOf) {
    const matches = schema.oneOf.filter(
      (sub) => validateAgainstSchema(value, sub, root, path).length === 0,
    );
    if (matches.length !== 1) {
      errors.push(
        `${path}: expected value to match exactly one schema in oneOf (matched ${matches.length})`,
      );
    }
    return errors;
  }

  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesJsonType(value, t))) {
      errors.push(`${path}: expected type ${allowed.join(" | ")}`);
      return errors;
    }
  }

  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: value ${JSON.stringify(value)} not in enum`);
  }

  if (typeof value === "string") {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: string shorter than minLength ${schema.minLength}`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: string longer than maxLength ${schema.maxLength}`);
    }
    if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
      errors.push(
        `${path}: string "${value}" does not match ${schema.pattern}`,
      );
    }
  }

  if (typeof value === "number") {
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: ${value} < minimum ${schema.minimum}`);
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      errors.push(`${path}: ${value} > maximum ${schema.maximum}`);
    }
  }

  if (Array.isArray(value)) {
    if (schema.uniqueItems) {
      const seen = new Set(value.map((v) => JSON.stringify(v)));
      if (seen.size !== value.length) {
        errors.push(`${path}: duplicate items in array`);
      }
    }
    if (schema.items) {
      for (let i = 0; i < value.length; i += 1) {
        errors.push(
          ...validateAgainstSchema(
            value[i],
            schema.items,
            root,
            `${path}[${i}]`,
          ),
        );
      }
    }
  }

  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const req of schema.required ?? []) {
      if (!(req in obj)) {
        errors.push(`${path}: missing required property "${req}"`);
      }
    }
    for (const [key, propVal] of Object.entries(obj)) {
      const propSchema = schema.properties?.[key];
      if (!propSchema) {
        if (schema.additionalProperties === false) {
          errors.push(`${path}: unexpected property "${key}"`);
        }
        continue;
      }
      errors.push(
        ...validateAgainstSchema(propVal, propSchema, root, `${path}.${key}`),
      );
    }
  }

  return errors;
}

const schema = JSON.parse(readFileSync(SCHEMA_PATH, "utf8")) as JsonSchema;
const exampleConfig = JSON.parse(
  readFileSync(EXAMPLE_PATH, "utf8"),
) as ServerConfig;

describe("schema/server.schema.json", () => {
  test("declares JSON Schema Draft 2020-12 and covers all Discord PermissionFlagsBits names", () => {
    expect(schema.$schema).toBe("https://json-schema.org/draft/2020-12/schema");
    expect(schema.$id).toBe(
      "https://raw.githubusercontent.com/dahdor/elkin/main/schema/server.schema.json",
    );

    const schemaPerms = schema.$defs?.permissionName?.enum as string[];
    expect(schemaPerms).toEqual(Object.keys(PermissionFlagsBits).sort());
  });

  test("validates examples/community.json with zero errors", () => {
    expect(validateAgainstSchema(exampleConfig, schema, schema)).toEqual([]);
  });

  test("rejects invalid Snowflakes, colors, permission names, and unknown keys", () => {
    const invalid = structuredClone(exampleConfig) as unknown as Record<
      string,
      unknown
    >;
    invalid.guildId = "not-a-snowflake";
    invalid.unknownField = true;
    (invalid.roles as Array<Record<string, unknown>>)[0]!.color = "not-a-color";
    (invalid.roles as Array<Record<string, unknown>>)[0]!.permissions = [
      "NotARealPermission",
    ];

    const errors = validateAgainstSchema(invalid, schema, schema);
    expect(errors.length).toBeGreaterThanOrEqual(4);
    expect(errors.some((e) => e.includes("$.guildId"))).toBe(true);
    expect(errors.some((e) => e.includes("unknownField"))).toBe(true);
    expect(errors.some((e) => e.includes("$.roles[0].color"))).toBe(true);
    expect(errors.some((e) => e.includes("$.roles[0].permissions"))).toBe(true);
  });

  test("validates valid bot.voiceCreators rules and rejects invalid ones", () => {
    const valid = structuredClone(exampleConfig);
    valid.bot = {
      ...valid.bot,
      voiceCreators: [
        { lobbyChannel: "community/lounge" },
        {
          lobbyChannel: "200000000000000012",
          category: "community",
          nameTemplate: "vc · {user}",
          userLimit: 6,
          bitrate: 64000,
        },
        {
          lobbyChannel: "community/lounge",
          category: null,
          userLimit: 0,
        },
      ],
    };
    expect(validateAgainstSchema(valid, schema, schema)).toEqual([]);

    const invalid = structuredClone(exampleConfig) as unknown as Record<
      string,
      unknown
    >;
    invalid.bot = {
      embedColor: "#C8102E",
      voiceCreators: [
        { category: "community" }, // missing required lobbyChannel
        { lobbyChannel: "", userLimit: 100, bitrate: 4000, extra: true },
      ],
    };
    const errors = validateAgainstSchema(invalid, schema, schema);
    expect(
      errors.some((e) =>
        e.includes(
          '$.bot.voiceCreators[0]: missing required property "lobbyChannel"',
        ),
      ),
    ).toBe(true);
    expect(
      errors.some((e) => e.includes("$.bot.voiceCreators[1].lobbyChannel")),
    ).toBe(true);
    expect(
      errors.some((e) => e.includes("$.bot.voiceCreators[1].userLimit")),
    ).toBe(true);
    expect(
      errors.some((e) => e.includes("$.bot.voiceCreators[1].bitrate")),
    ).toBe(true);
    expect(
      errors.some((e) =>
        e.includes('$.bot.voiceCreators[1]: unexpected property "extra"'),
      ),
    ).toBe(true);
  });
});

describe("examples/community.json invariants", () => {
  test("all configured Snowflake IDs are valid and unique", () => {
    expect(exampleConfig.$schema).toBe("../schema/server.schema.json");
    expect(exampleConfig.guildId).toMatch(SNOWFLAKE_RE);

    const roleIds = exampleConfig.roles
      .map((r) => r.id)
      .filter(Boolean) as string[];
    expect(new Set(roleIds).size).toBe(roleIds.length);
    for (const id of roleIds) expect(id).toMatch(SNOWFLAKE_RE);

    const channelIds = [
      ...exampleConfig.categories.map((c) => c.id),
      ...exampleConfig.channels.map((c) => c.id),
    ].filter(Boolean) as string[];
    expect(new Set(channelIds).size).toBe(channelIds.length);
    for (const id of channelIds) expect(id).toMatch(SNOWFLAKE_RE);

    const automodIds = exampleConfig.automod.map((r) => r.id);
    expect(new Set(automodIds).size).toBe(automodIds.length);
    for (const id of automodIds) expect(id).toMatch(SNOWFLAKE_RE);
  });

  test("referential integrity: categories, overwrite targets, bot config, colors, and permissions resolve", () => {
    const categoryNames = new Set(exampleConfig.categories.map((c) => c.name));
    const roleNames = new Set([
      "@everyone",
      ...exampleConfig.roles.map((r) => r.name),
    ]);
    const channelIds = new Set(
      exampleConfig.channels.map((c) => c.id).filter(Boolean),
    );

    if (exampleConfig.bot?.embedColor !== undefined) {
      expect(() => parseColor(exampleConfig.bot?.embedColor)).not.toThrow();
    }
    if (exampleConfig.bot?.autoRole) {
      expect(roleNames.has(exampleConfig.bot.autoRole)).toBe(true);
    }

    for (const role of exampleConfig.roles) {
      expect(() => parseColor(role.color, 0)).not.toThrow();
      expect(() => normalizePermissions(role.permissions)).not.toThrow();
    }

    for (const cat of exampleConfig.categories) {
      for (const ow of cat.overwrites ?? []) {
        expect(ow.type).toBe(OverwriteType.Role);
        expect(roleNames.has(ow.target) || SNOWFLAKE_RE.test(ow.target)).toBe(
          true,
        );
        expect(() => normalizePermissions(ow.allow)).not.toThrow();
        expect(() => normalizePermissions(ow.deny)).not.toThrow();
      }
    }

    for (const ch of exampleConfig.channels) {
      if (ch.category) {
        expect(categoryNames.has(ch.category)).toBe(true);
      }
      for (const ow of ch.overwrites ?? []) {
        expect(ow.type).toBe(OverwriteType.Role);
        expect(roleNames.has(ow.target) || SNOWFLAKE_RE.test(ow.target)).toBe(
          true,
        );
        expect(() => normalizePermissions(ow.allow)).not.toThrow();
        expect(() => normalizePermissions(ow.deny)).not.toThrow();
      }
    }

    if (exampleConfig.settings.systemChannelId) {
      expect(channelIds.has(exampleConfig.settings.systemChannelId)).toBe(true);
    }
    if (exampleConfig.settings.safetyAlertsChannelId) {
      expect(channelIds.has(exampleConfig.settings.safetyAlertsChannelId)).toBe(
        true,
      );
    }
  });

  test("voice channels configure 64 kbps bitrate and staff category denies @everyone ViewChannel", () => {
    const voiceChannels = exampleConfig.channels.filter(
      (c) => c.type === ChannelType.GuildVoice,
    );
    expect(voiceChannels.length).toBeGreaterThan(0);
    for (const vc of voiceChannels) {
      expect(vc.bitrate).toBe(64_000);
    }

    const staffCategory = exampleConfig.categories.find(
      (c) => c.name === "staff",
    );
    expect(staffCategory).toBeDefined();
    const catEveryone = staffCategory?.overwrites?.find(
      (ow) => ow.target === "@everyone",
    );
    expect(catEveryone).toBeDefined();
    expect(
      (BigInt(normalizePermissions(catEveryone?.deny)) &
        PermissionFlagsBits.ViewChannel) !==
        0n,
    ).toBe(true);

    for (const ch of exampleConfig.channels.filter(
      (c) => c.category === "staff",
    )) {
      const everyone = ch.overwrites?.find((ow) => ow.target === "@everyone");
      expect(everyone).toBeDefined();
      expect(
        (BigInt(normalizePermissions(everyone?.deny)) &
          PermissionFlagsBits.ViewChannel) !==
          0n,
      ).toBe(true);
    }
  });
});
