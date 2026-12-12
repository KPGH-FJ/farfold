import { useEffect, useId, useRef, useState } from "react";
import { chooseDirectory } from "../runtime/dialogs";
import { useWorktreeBranches } from "./useWorktreeBranches";
import type {
  WorktreeCreate,
  WorktreeInspection,
  WorktreeRef,
} from "../runtime/worktree_types";
import {
  WORKTREE_STRINGS as S,
  worktreeBlockerMessage,
  worktreeFailureMessage,
} from "../runtime/worktree_strings";

export function WorktreeCreateForm({
  inspection,
  disabled,
  current,
  onCreate,
  onAdopt,
  branchVersion,
  focusOrigin,
}: {
  inspection: WorktreeInspection;
  disabled: boolean;
  current: () => boolean;
  branchVersion?: string;
  focusOrigin?: HTMLButtonElement | null;
  onCreate: (input: WorktreeCreate) => void;
  onAdopt: (path: string) => void;
}) {
  const [mode, setMode] = useState<"new" | "existing">("new");
  const [name, setName] = useState("");
  const [parent, setParent] = useState("");
  const [directory, setDirectory] = useState("");
  const [inspectionView, setInspectionView] = useState<"create" | "locations">(
    inspection.blockers.length ? "locations" : "create",
  );
  const listId = useId(),
    formId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    const title = heading.current;
    if (
      title &&
      current() &&
      focusOrigin &&
      focusOrigin.isConnected &&
      title.ownerDocument.activeElement === focusOrigin
    )
      title.focus();
  }, [inspection.inspectionId]);
  const [selected, setSelected] = useState<WorktreeRef | null>(null);
  const refKey = (row: WorktreeRef) => row.oid + ":" + row.ref;
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const state = useRef({ inspection, disabled, current });
  state.current = { inspection, disabled, current };
  const busy = useRef(false);
  const allowed = () =>
    state.current.inspection === inspection &&
    !state.current.disabled &&
    state.current.current();
  const run = async (action: () => Promise<void>) => {
    if (busy.current || !allowed()) return;
    busy.current = true;
    setReading(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      if (allowed()) setError(worktreeFailureMessage(reason));
    } finally {
      busy.current = false;
      setReading(false);
    }
  };
  const creating =
    inspection.blockers.length === 0 && inspectionView === "create";
  const branches = useWorktreeBranches(
    inspection.inspectionId,
    branchVersion,
    creating && !disabled,
    mode === "existing",
    current,
  );
  const { refs, cursor } = branches;
  const branch =
    selected &&
    refs.find((item) => item.ref === selected.ref && item.oid === selected.oid);
  const oid = selected ? branch?.oid : inspection.head.oid;
  const valid =
    !!parent &&
    !!directory.trim() &&
    !/[\\/\0]/.test(directory) &&
    ![".", ".."].includes(directory) &&
    (mode === "new" ? !!name.trim() && !!oid : !!branch && !branch.inUse);
  return (
    <section className="worktree-create">
      <h3 className="worktree-inspection-heading" ref={heading} tabIndex={-1}>
        所选仓库位置 <code className="worktree-path">{inspection.root}</code>
      </h3>
      <div
        className="worktree-inspection-views"
        role="group"
        aria-label="仓库操作"
      >
        {!inspection.blockers.length && (
          <button
            type="button"
            aria-pressed={creating}
            aria-controls={formId}
            onClick={() => setInspectionView("create")}
          >
            新建
          </button>
        )}
        <button
          type="button"
          aria-pressed={!creating}
          aria-controls={listId}
          onClick={() => setInspectionView("locations")}
        >
          {S.repositoryLocations} · {inspection.trees.length}
        </button>
      </div>
      <ul
        className="worktree-list"
        hidden={creating}
        id={listId}
        aria-label={S.repositoryLocations}
      >
        {inspection.trees.map((tree) => (
          <li key={tree.path}>
            <span>
              <strong>{tree.branch ?? S.currentCommit}</strong>
              <span className="worktree-path">{tree.path}</span>
            </span>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={disabled || reading || tree.locked}
              onClick={() => {
                if (allowed()) onAdopt(tree.path);
              }}
            >
              {S.adopt}
            </button>
          </li>
        ))}
      </ul>
      {inspection.blockers.length ? (
        <>
          <p role="status">{S.blocked}</p>
          <details>
            <summary>{S.details}</summary>
            <ul>
              {inspection.blockers.map((code) => (
                <li key={code}>{worktreeBlockerMessage(code)}</li>
              ))}
            </ul>
          </details>
        </>
      ) : (
        <form
          hidden={!creating}
          id={formId}
          onSubmit={(event) => {
            event.preventDefault();
            if (
              !creating ||
              !allowed() ||
              busy.current ||
              branches.reading ||
              !valid ||
              !oid
            )
              return;
            onCreate({
              inspectionId: inspection.inspectionId,
              parentPath: parent,
              directoryName: directory,
              branch:
                mode === "new"
                  ? { kind: "new", name, startOid: oid }
                  : {
                      kind: "existing",
                      ref: branch!.ref,
                      expectedOid: branch!.oid,
                    },
            });
          }}
        >
          <h3>{S.create}</h3>
          <p>{S.noSetup}</p>
          <label>
            {S.branch}
            <select
              value={mode}
              disabled={disabled || reading}
              onChange={(event) => {
                if (allowed())
                  setMode(
                    event.target.value === "existing" ? "existing" : "new",
                  );
              }}
            >
              <option value="new">{S.newBranch}</option>
              <option value="existing">{S.existingBranch}</option>
            </select>
          </label>
          {mode === "new" && (
            <label>
              {S.branchName}
              <input
                maxLength={1024}
                value={name}
                disabled={disabled || reading}
                onChange={(event) => {
                  if (allowed()) setName(event.target.value);
                }}
              />
            </label>
          )}
          <label>
            {mode === "new" ? S.start : S.existingBranch}
            <select
              value={selected ? refKey(selected) : ""}
              disabled={disabled || reading}
              onChange={(event) => {
                if (allowed())
                  setSelected(
                    refs.find((row) => refKey(row) === event.target.value) ??
                      null,
                  );
              }}
            >
              <option value="">
                {mode === "new" ? S.currentCommit : S.existingBranch}
              </option>
              {selected && !branch && (
                <option value={refKey(selected)} disabled>
                  {selected.ref.replace(/^refs\/heads\//, "")} · 待重新选择
                </option>
              )}
              {refs.map((ref) => (
                <option
                  key={ref.ref}
                  value={refKey(ref)}
                  disabled={mode === "existing" && ref.inUse}
                >
                  {ref.ref.replace(/^refs\/heads\//, "")}
                  {ref.inUse ? ` (${S.inUse})` : ""}
                </option>
              ))}
            </select>
          </label>
          {branches.reading && <p role="status">正在读取分支…</p>}
          {branches.error && <p role="alert">{branches.error}</p>}
          {mode === "existing" && cursor === null && !refs.length && (
            <p role="status">没有可选择的本地分支。</p>
          )}
          {mode === "existing" &&
            refs.length > 0 &&
            refs.every((row) => row.inUse) && (
              <p role="status">已列出的分支都在其他工作位置使用。</p>
            )}
          {selected && !branch && !branches.reading && (
            <p role="status">请重新选择起点或已有分支。</p>
          )}
          {cursor !== null && refs.length < 1000 && !branches.reading && (
            <button
              type="button"
              className="btn btn-ghost"
              disabled={disabled || reading}
              onClick={() => void branches.load()}
            >
              {branches.error
                ? "重试读取分支"
                : cursor === undefined
                  ? "读取分支"
                  : S.more}
            </button>
          )}
          {cursor !== null && refs.length >= 1000 && (
            <p role="status">{S.refsLimit}</p>
          )}
          <label>
            {S.parent}
            <button
              type="button"
              className="btn btn-ghost worktree-path"
              disabled={disabled || reading}
              onClick={() =>
                void run(async () => {
                  const path = await chooseDirectory(parent || inspection.root);
                  if (path && allowed()) setParent(path);
                })
              }
            >
              {parent || S.selectParent}
            </button>
          </label>
          <label>
            {S.directory}
            <input
              maxLength={255}
              value={directory}
              disabled={disabled || reading}
              onChange={(event) => {
                if (allowed()) setDirectory(event.target.value);
              }}
            />
          </label>
          <button
            type="submit"
            className="btn btn-primary"
            disabled={!valid || disabled || reading || branches.reading}
          >
            {S.create}
          </button>
        </form>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
