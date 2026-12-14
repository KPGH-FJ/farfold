import { INQUIRY as S } from "./elicitation_strings";
import type { PatternInput } from "./elicitation_pattern";

type Property = Record<string, unknown>;
type Choice = { value: string; label: string };
export interface FieldSpec {
  name: string;
  title: string;
  description?: string;
  required: boolean;
  kind:
    | "text"
    | "number"
    | "integer"
    | "boolean"
    | "select"
    | "multi"
    | "unsupported";
  choices: Choice[];
  min?: number;
  max?: number;
  format?: string;
  pattern?: string;
}

function object(value: unknown): value is Property {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Only accept constraints represented by the field we will actually submit.
// ACP metadata is opaque and must not be interpreted as schema keywords.
function supportedKeys(value: Property, ...keys: string[]) {
  const allowed = ["type", "title", "description", "_meta", ...keys];
  return Object.keys(value).every((key) => allowed.includes(key));
}

// An empty option value is an answer. It must not share the unselected placeholder.
function choicesFor(property: Property): Choice[] {
  const result: Choice[] = [];
  const lists = [property.enum, property.oneOf, property.anyOf].filter(
    (list) => list != null,
  );
  // Single-select schemas can supply both a value list and titled options.
  // Restrict the titled options to the intersection, even for a stale answer.
  if (property.enum != null && property.oneOf != null && lists.length === 2) {
    const allowed = new Set(
      choicesFor({ enum: property.enum }).map(({ value }) => value),
    );
    return choicesFor({ oneOf: property.oneOf }).filter(({ value }) =>
      allowed.has(value),
    );
  }
  const [options] = lists;
  if (lists.length !== 1 || !Array.isArray(options)) return [];
  const titled = property.enum == null;
  const seen = new Set<string>();
  for (const option of options) {
    if (
      titled &&
      (!object(option) ||
        !supportedKeys(option, "const") ||
        (option.type !== undefined && option.type !== "string"))
    )
      return [];
    const value = titled ? option.const : option;
    if (typeof value !== "string" || seen.has(value)) return [];
    const label =
      titled && typeof option.title === "string" ? option.title : value;
    seen.add(value);
    result.push({ value, label: label || value || S.emptyChoice });
  }
  return result;
}

function field(name: string, property: unknown, required: boolean): FieldSpec {
  const prop = object(property) ? property : {};
  const spec: FieldSpec = {
    name,
    required,
    title: typeof prop.title === "string" ? prop.title : name,
    description:
      typeof prop.description === "string" ? prop.description : undefined,
    choices: [],
    kind: "unsupported",
  };
  const bounds = (min: unknown, max: unknown) => {
    for (const n of [min, max]) {
      if (n == null) continue;
      if (typeof n !== "number" || !Number.isFinite(n)) return false;
      // An integer answer can still be bounded by fractional numbers.
      if (
        (prop.type === "string" || prop.type === "array") &&
        (!Number.isInteger(n) || n < 0)
      )
        return false;
    }
    if (typeof min === "number") spec.min = min;
    if (typeof max === "number") spec.max = max;
    return true;
  };
  switch (prop.type) {
    case "boolean":
      if (supportedKeys(prop, "default")) spec.kind = "boolean";
      break;
    case "number":
    case "integer":
      if (
        supportedKeys(prop, "default", "minimum", "maximum") &&
        bounds(prop.minimum, prop.maximum)
      )
        spec.kind = prop.type;
      break;
    case "string":
      if (
        !supportedKeys(
          prop,
          "default",
          "minLength",
          "maxLength",
          "format",
          "pattern",
          "enum",
          "oneOf",
          "anyOf",
        ) ||
        !bounds(prop.minLength, prop.maxLength) ||
        (prop.pattern != null && typeof prop.pattern !== "string") ||
        (prop.format != null &&
          (typeof prop.format !== "string" ||
            !["date", "date-time", "email", "uri"].includes(prop.format)))
      )
        break;
      if (typeof prop.format === "string") spec.format = prop.format;
      if (typeof prop.pattern === "string") spec.pattern = prop.pattern;
      if (prop.enum == null && prop.oneOf == null && prop.anyOf == null)
        spec.kind = "text";
      else {
        spec.choices = choicesFor(prop);
        if (spec.choices.length) spec.kind = "select";
      }
      break;
    case "array": {
      const items = prop.items;
      if (
        !supportedKeys(
          prop,
          "default",
          "minItems",
          "maxItems",
          "items",
          "uniqueItems",
        ) ||
        !bounds(prop.minItems, prop.maxItems) ||
        !object(items) ||
        !supportedKeys(items, "enum", "anyOf") ||
        (items.type !== undefined && items.type !== "string")
      )
        break;
      spec.choices = choicesFor(items);
      if (spec.choices.length) spec.kind = "multi";
    }
  }
  return spec;
}

export function fieldsFromSchema(schema: Property | null): FieldSpec[] | null {
  if (!schema) return null;
  // The protocol defaults an omitted properties map to an empty one.
  // A malformed map or an unrepresented schema is not a confirmation.
  const { properties = {} } = schema;
  const required = schema.required ?? [];
  if (
    !supportedKeys(
      schema,
      "properties",
      "required",
      "$schema",
      "additionalProperties",
    ) ||
    (schema.additionalProperties !== undefined &&
      typeof schema.additionalProperties !== "boolean") ||
    !object(properties) ||
    (schema.type !== undefined && schema.type !== "object") ||
    !Array.isArray(required) ||
    required.some(
      (name) => typeof name !== "string" || !Object.hasOwn(properties, name),
    )
  )
    return null;
  const names = new Set(required);
  return Object.entries(properties).map(([name, prop]) =>
    field(name, prop, names.has(name)),
  );
}

type Answer = { value?: unknown; error?: string; missing?: boolean };

function bounded(
  spec: FieldSpec,
  value: unknown,
  size: number,
  minMessage: (n: number) => string,
  maxMessage: (n: number) => string,
): Answer {
  if (spec.min !== undefined && size < spec.min)
    return { error: minMessage(spec.min) };
  if (spec.max !== undefined && size > spec.max)
    return { error: maxMessage(spec.max) };
  return { value };
}

// Compare decimal digits with the representation the reply actually sends.
// Compare exponents without expanding them, even for an underflow such as 1e-999.
function decimal(text: string): string | null {
  const match = /^([+-]?)([0-9]*)(?:\.([0-9]*))?(?:[eE]([+-]?[0-9]+))?$/.exec(
    text,
  );
  if (!match) return null;
  const [, sign, whole, fraction = "", exponent = "0"] = match;
  if (!whole && !fraction) return null;
  const digits = (whole + fraction).replace(/^0+/, "");
  if (!digits) return "0";
  let end = digits.length;
  while (digits[end - 1] === "0") end--;
  const order = Number(exponent) - fraction.length + digits.length;
  return (sign === "-" ? "-" : "") + digits.slice(0, end) + "e" + order;
}

function calendarDate(text: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(text + "T00:00:00Z");
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === text
  );
}

// RFC 5321 address literals use four decimal octets or a tagged IPv6 address.
// The URL parser alone would accept abbreviated IPv4, ports and paths.
function emailLiteral(domain: string) {
  if (!domain.startsWith("[") || !domain.endsWith("]")) return false;
  const address = domain.slice(1, -1);
  if (!/^IPv6:/i.test(address)) {
    const parts = address.split(".");
    return (
      parts.length === 4 &&
      parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
    );
  }
  const host = address.slice(5);
  if (!/^[\da-f:.]+$/i.test(host)) return false;
  try {
    new URL(`http://[${host}]/`);
    return true;
  } catch {
    return false;
  }
}

function formatError(
  format: string | undefined,
  text: string,
): string | undefined {
  switch (format) {
    case "date":
      return calendarDate(text) ? undefined : S.date;
    case "date-time": {
      // ISO 8601 supports a compact as well as a separated representation.
      // Validate the calendar date without rewriting the submitted value.
      const match =
        /^(\d{4}-\d{2}-\d{2})[Tt](\d{2}):(\d{2})(?::(\d{2})(?:[.,]\d+)?)?(?:[Zz]|[+-](\d{2})(?::?(\d{2}))?)?$/.exec(
          text,
        ) ??
        /^(\d{8})[Tt](\d{2})(\d{2})(?:(\d{2})(?:[.,]\d+)?)?(?:[Zz]|[+-](\d{2})(\d{2})?)?$/.exec(
          text,
        );
      if (
        !match ||
        !calendarDate(match[1].replace(/^(\d{4})(\d{2})(\d{2})$/, "$1-$2-$3"))
      )
        return S.dateTime;
      const [hour, minute, second = 0, zoneHour = 0, zoneMinute = 0] = match
        .slice(2)
        .map((n) => Number(n ?? 0));
      if (
        hour > 23 ||
        minute > 59 ||
        second > 59 ||
        zoneHour > 23 ||
        zoneMinute > 59
      )
        return S.dateTime;
      return;
    }
    case "uri":
      // Parse the supplied address only. Never fetch it or follow it.
      if (
        /[\s\\<>"{}|^`\u0000-\u001f\u007f]/u.test(text) ||
        text.indexOf("#") !== text.lastIndexOf("#") ||
        /%(?![A-Fa-f0-9]{2})/.test(text)
      )
        return S.uri;
      try {
        new URL(text);
        return;
      } catch {
        return S.uri;
      }
    case "email": {
      const at = text.lastIndexOf("@");
      if (at < 1) return S.email;
      const local = text.slice(0, at),
        domain = text.slice(at + 1);
      const quoted = /^"(?:[^"\\\u0000-\u001f\u007f]|\\[ -~])*"$/u.test(local);
      if (
        !quoted &&
        (/[\s\u0000-\u001f\u007f<>(),:;\\@"[\]]/u.test(local) ||
          local.startsWith(".") ||
          local.endsWith(".") ||
          local.includes(".."))
      )
        return S.email;
      if (domain.startsWith("["))
        return emailLiteral(domain) ? undefined : S.email;
      if (
        domain
          .split(".")
          .some(
            (label) =>
              !label ||
              label.startsWith("-") ||
              label.endsWith("-") ||
              !/^[-\p{L}\p{M}\p{N}]+$/u.test(label),
          )
      )
        return S.email;
    }
  }
}

function check(spec: FieldSpec, raw: unknown): Answer {
  if (spec.kind === "unsupported") return { error: S.unsupportedField };
  if (spec.kind === "boolean")
    return {
      value: spec.required || raw !== undefined ? raw === true : undefined,
    };
  if (raw === undefined) return { missing: spec.required };
  if (
    (raw === "" && spec.kind !== "select") ||
    (spec.kind === "multi" && Array.isArray(raw) && raw.length === 0)
  )
    return spec.required ? { error: S.requiredField } : {};
  switch (spec.kind) {
    case "number":
    case "integer": {
      // Keep the input text until validation, including while switching threads.
      const value = typeof raw === "string" ? Number(raw) : raw;
      if (typeof value !== "number" || !Number.isFinite(value))
        return { error: S.invalidNumber };
      if (spec.kind === "integer") {
        if (!Number.isInteger(value)) return { error: S.integer };
        if (!Number.isSafeInteger(value)) return { error: S.integerPrecision };
      }
      if (typeof raw === "string" && decimal(raw) !== decimal(String(value)))
        return { error: S.numberPrecision };
      return bounded(spec, value, value, S.minimum, S.maximum);
    }
    case "multi": {
      const allowed = new Set(spec.choices.map((c) => c.value));
      if (!Array.isArray(raw) || raw.some((v) => !allowed.delete(v)))
        return { error: S.invalidChoice };
      return bounded(spec, raw, raw.length, S.minItems, S.maxItems);
    }
    case "select":
    case "text": {
      if (
        typeof raw !== "string" ||
        (spec.kind === "select" && !spec.choices.some((c) => c.value === raw))
      )
        return { error: S.invalidChoice };
      const error = formatError(spec.format, raw);
      if (error) return { error };
      const length =
        spec.min === undefined && spec.max === undefined
          ? 0
          : Array.from(raw).length;
      return bounded(spec, raw, length, S.minLength, S.maxLength);
    }
  }
}

export function formAnswer(fields: FieldSpec[], values: Property) {
  const errors = new Map<string, string>();
  const patterns: PatternInput[] = [];
  const entries: [string, unknown][] = [];
  let missing = false;
  for (const spec of fields) {
    const raw = Object.hasOwn(values, spec.name)
      ? values[spec.name]
      : undefined;
    const answer = check(spec, raw);
    if (answer.error) errors.set(spec.name, answer.error);
    if (answer.missing) missing = true;
    if (typeof answer.value === "string" && spec.pattern)
      patterns.push({
        name: spec.name,
        pattern: spec.pattern,
        text: answer.value,
      });
    if (answer.value !== undefined) entries.push([spec.name, answer.value]);
  }
  return {
    errors,
    patterns,
    content: missing || errors.size ? null : Object.fromEntries(entries),
  };
}
