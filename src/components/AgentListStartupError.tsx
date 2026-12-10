import { useRef, useState } from "react";
import { LIBRARY } from "../runtime/library_strings";

export function AgentListStartupError({
  message,
  refresh,
}: {
  message: string;
  refresh: () => Promise<void>;
}) {
  const pending = useRef(false);
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    if (pending.current) return;
    pending.current = true;
    setRetrying(true);
    try {
      await refresh();
    } catch {
      // The directory is still unavailable. Keep its error and the retry action.
    } finally {
      pending.current = false;
      setRetrying(false);
    }
  };

  return (
    <main className="main">
      <div className="library-empty" aria-busy={retrying}>
        <p role="alert">{message}</p>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={retrying}
          onClick={() => void retry()}
        >
          {retrying ? LIBRARY.loading : LIBRARY.retry}
        </button>
      </div>
    </main>
  );
}
