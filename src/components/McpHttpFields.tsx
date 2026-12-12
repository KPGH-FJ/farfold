import { useId, useState } from "react";
import type { McpHttpInput } from "../runtime/mcp_add_types";
import { MCP_HTTP_ADD_STRINGS as S } from "../runtime/mcp_add_strings";

/** Shared input only; the caller owns review, scope and the operation's effects. */
export function McpHttpFields({
  input,
  disabled,
  onChange,
  problem,
  nameMessage = S.errors.invalidName,
}: {
  input: McpHttpInput;
  disabled: boolean;
  problem?: string | null;
  nameMessage?: string;
  onChange(input: McpHttpInput): void;
}) {
  const id = useId();
  const [touched, setTouched] = useState(() => ({ name: false, url: false }));
  const nameError = problem === "invalidName" && !!(input.name || touched.name);
  const urlError = problem === "invalidUrl" && !!(input.url || touched.url);
  return (
    <>
      <label>
        {S.name}
        <input
          aria-label={S.name}
          aria-invalid={nameError || undefined}
          aria-describedby={nameError ? id + "-name" : undefined}
          onBlur={() => setTouched((prev) => ({ ...prev, name: true }))}
          value={input.name}
          disabled={disabled}
          autoComplete="off"
          spellCheck={false}
          onChange={(event) =>
            onChange({ ...input, name: event.currentTarget.value })
          }
        />
        {nameError && (
          <small className="mcp-field-error" id={id + "-name"}>
            {nameMessage}
          </small>
        )}
      </label>
      <label>
        {S.address}
        <input
          aria-label={S.address}
          aria-invalid={urlError || undefined}
          aria-describedby={urlError ? id + "-url" : undefined}
          onBlur={() => setTouched((prev) => ({ ...prev, url: true }))}
          type="text"
          value={input.url}
          disabled={disabled}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          onChange={(event) =>
            onChange({ ...input, url: event.currentTarget.value })
          }
        />
        {urlError && (
          <small className="mcp-field-error" id={id + "-url"}>
            {S.errors.invalidUrl}
          </small>
        )}
      </label>
    </>
  );
}
