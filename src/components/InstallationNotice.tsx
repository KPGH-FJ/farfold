import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { byteSize } from "../runtime/program_progress";
import type { InstallationPlan, SharedTool } from "../runtime/preparation";
import { INSTALLATION_SPACE as S } from "../runtime/installation_strings";

type Target =
  | { kind: "managed"; agentId: string; installationId: string }
  | { kind: "shared"; tool: SharedTool };
type Usage = { fileBytes: number; diskBytes: number };

export function MeasureInstallation({ target }: { target: Target }) {
  const [value, setValue] = useState<Usage | "pending" | "error" | null>(null);
  const measure = async () => {
    if (value === "pending") return;
    setValue("pending");
    try {
      const usage = await invoke<Usage>("agent_installation_space", { target });
      setValue(usage);
    } catch {
      setValue("error");
    }
  };
  return (
    <>
      <button
        type="button"
        className="btn btn-text"
        disabled={value === "pending"}
        onClick={() => void measure()}
      >
        {value === "pending"
          ? S.inspecting
          : target.kind === "shared" && target.tool === "node"
            ? S.nodeInspect
            : S.inspect}
      </button>
      {value === "error" && (
        <p role="alert" className="ac-error">
          {S.unavailable}
        </p>
      )}
      {value && typeof value === "object" && (
        <p role="status" className="auth-note">
          {S.actual(byteSize(value.diskBytes), byteSize(value.fileBytes))}{" "}
          {S.scope}
        </p>
      )}
    </>
  );
}

export function InstallationNotice({
  plan,
  reason,
}: {
  plan?: InstallationPlan;
  reason:
    | "prepare"
    | "separate"
    | "component"
    | "update"
    | "dependency"
    | "alternate";
}) {
  if (!plan) return null;
  if (plan.blocked)
    return (
      <p role="alert" className="ac-error">
        {plan.blocked}
      </p>
    );
  return (
    <div className="auth-note program-install-notice">
      <p>
        {S[reason]} {S.reserve(plan.reserveMiB)}
      </p>
      <p>
        {S.manage} <span className="installation-path">{plan.location}</span>
      </p>
      <p>{plan.tool ? S.shared : S.clean}</p>
      {plan.node && (
        <>
          <p>
            {S.node(plan.node.reserveMiB)}{" "}
            <span className="installation-path">{plan.node.location}</span>
          </p>
          {plan.node.present && (
            <MeasureInstallation
              key={plan.node.location}
              target={{ kind: "shared", tool: "node" }}
            />
          )}
        </>
      )}
    </div>
  );
}
