import { XLSX_LIMITS, XlsxError } from "./xlsx_types";
import {
  XLSX_INPUT_WARNING_CODES,
  XLSX_INPUT_WARNING_UNITS,
  checkedXlsxInputRequest,
  type XlsxInputScope,
  type XlsxInputWarning,
} from "./xlsx_input_types";

export function invalid(): never {
  throw new XlsxError("invalid");
}
export function obj(
  value: unknown,
  keys: readonly string[],
): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  const v = value as Record<string, unknown>;
  if (
    Object.keys(v).length !== keys.length ||
    Object.keys(v).some((k) => !keys.includes(k))
  )
    invalid();
  return v;
}
export function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) invalid();
  return value;
}
export function str(
  value: unknown,
  max = XLSX_LIMITS.outputText,
  empty = true,
): string {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!empty && !value.length) ||
    value.includes("\0")
  )
    invalid();
  for (let i = 0; i < value.length; i++) {
    const n = value.charCodeAt(i);
    if (n >= 0xd800 && n <= 0xdbff) {
      const b = value.charCodeAt(++i);
      if (!(b >= 0xdc00 && b <= 0xdfff)) invalid();
    } else if (n >= 0xdc00 && n <= 0xdfff) invalid();
  }
  return value;
}
export function int(value: unknown, min: number, max: number): number {
  if (
    !Number.isSafeInteger(value) ||
    (value as number) < min ||
    (value as number) > max
  )
    invalid();
  return value as number;
}
export function checkedXlsxInputScope(value: unknown): XlsxInputScope {
  const v = obj(value, ["mode", "sheetIds"]),
    { mode } = checkedXlsxInputRequest({ mode: v.mode });
  const sheetIds = list(v.sheetIds, XLSX_LIMITS.sheets).map((s) =>
    str(s, 4096, false),
  );
  if (!sheetIds.length || new Set(sheetIds).size !== sheetIds.length) invalid();
  return { mode, sheetIds };
}
export function checkedXlsxInputWarnings(value: unknown): XlsxInputWarning[] {
  let previous = -1;
  return list(value, XLSX_INPUT_WARNING_CODES.length).map((item) => {
    const v = obj(item, ["code", "count"]),
      index = XLSX_INPUT_WARNING_CODES.indexOf(
        v.code as XlsxInputWarning["code"],
      );
    if (index <= previous || index < 0) invalid();
    previous = index;
    const code = XLSX_INPUT_WARNING_CODES[index],
      unit = XLSX_INPUT_WARNING_UNITS[code];
    const max =
      unit === "presence"
        ? 1
        : unit === "parts"
          ? XLSX_LIMITS.parts
          : unit === "cells" || unit === "formulas"
            ? XLSX_LIMITS.cells
            : unit === "categories"
              ? 64
              : XLSX_LIMITS.xmlNodes;
    return { code, count: int(v.count, 1, max) };
  });
}
