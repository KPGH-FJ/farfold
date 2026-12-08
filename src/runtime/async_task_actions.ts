import { invoke } from "@tauri-apps/api/core";
import {
  canStopAsyncTask,
  type AsyncTask,
  type StopRequest,
} from "./async_tasks";
import type { ThreadState } from "./session_types";
import { pauseQueue } from "./queue";

export async function stopAsyncTask(
  thread: ThreadState,
  task: AsyncTask,
  current: () => ThreadState | undefined,
  emit: () => void,
): Promise<void> {
  if (current() !== thread || !canStopAsyncTask(thread, task)) return;
  const owner = thread.asyncTasks!;
  const taskId = task.asyncTaskId,
    agentId = thread.agentId,
    cwd = thread.cwd;
  const action: NonNullable<AsyncTask["stopAction"]> = {};
  const prior = task.stopRequest;
  const ownedTask = () => {
    const state = thread.asyncTasks;
    if (
      current() !== thread ||
      thread.connectionLost ||
      thread.reconnecting ||
      thread.openError ||
      thread.connectionId !== owner.connectionId ||
      thread.nativeSessionId !== owner.sessionId ||
      thread.agentId !== agentId ||
      thread.cwd !== cwd ||
      state?.connectionId !== owner.connectionId ||
      state.sessionId !== owner.sessionId
    )
      return undefined;
    return state.tasks.find(
      (candidate) =>
        candidate.asyncTaskId === taskId && candidate.stopAction === action,
    );
  };
  task.stopAction = action;
  task.stopRequest = "requested";
  pauseQueue(thread, thread.queuePaused ?? "stopped");
  emit();
  if (!ownedTask()) {
    delete task.stopAction;
    if (task.stopRequest === "requested") task.stopRequest = prior;
    return;
  }
  const complete = (status: StopRequest) => {
    const currentTask = ownedTask();
    if (!currentTask) return;
    delete currentTask.stopAction;
    // Once the task owner reports uncertainty, only subsequent snapshots can
    // resolve it. An older request reply can arrive over a separate channel.
    if (currentTask.stopRequest !== "accepted" && !action.ownerReportedUnknown)
      currentTask.stopRequest = status;
    emit();
  };
  // An observation bound, never proof that the remote command ended.
  const timer = setTimeout(() => {
    const currentTask = ownedTask();
    if (currentTask?.stopRequest === "requested") {
      currentTask.stopRequest = "unknown";
      emit();
    }
  }, 11_000);
  try {
    const reply = await invoke<Record<string, unknown>>("session_stop_task", {
      agentId,
      cwd,
      sessionId: owner.sessionId,
      connectionId: owner.connectionId,
      taskId,
    });
    const valid =
      reply &&
      reply.connectionId === owner.connectionId &&
      reply.sessionId === owner.sessionId &&
      reply.asyncTaskId === taskId &&
      typeof reply.status === "string" &&
      ["accepted", "rejected", "unknown"].includes(reply.status);
    complete(valid ? (reply.status as StopRequest) : "unknown");
  } catch {
    complete("unknown");
  } finally {
    clearTimeout(timer);
  }
}
