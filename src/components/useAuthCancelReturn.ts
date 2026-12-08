import { useEffect, useRef } from "react";
import type { AuthActivitySnapshot } from "../runtime/auth_activity";

export type PreparationCloseReason = "confirmed-auth-cancel";

export function useAuthCancelReturn(
  job: AuthActivitySnapshot | null,
  active: boolean,
  targetKey: string,
  close?: () => void,
) {
  const owner = useRef<{ attemptId: string; targetKey: string } | null>(null);
  useEffect(() => {
    if (!active || owner.current?.targetKey !== targetKey) {
      owner.current = null;
      return;
    }
    if (
      job?.attemptId === owner.current.attemptId &&
      job.phase === "cancelled" &&
      job.confirmedProtocolCancel
    ) {
      owner.current = null;
      close?.();
    }
  }, [active, targetKey, job, close]);
  return (attemptId: string | undefined) => {
    if (active && attemptId && close) owner.current = { attemptId, targetKey };
  };
}
