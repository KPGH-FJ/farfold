import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState } from "react";
import { ACCESS_STRINGS as S } from "../runtime/access_strings";

export function useSetupDirectory(
  agentId: string,
  entryCwd: string | null | undefined,
  active: boolean,
  setError: (error: string | null) => void,
) {
  const [defaultCwd, setDefaultCwd] = useState<string | null>(null);
  const [revision, retryDirectory] = useState(0);
  const lookup = useRef<(() => Promise<string | null>) | null>(null);

  // A covering palette interrupts a connection, not the page's location.
  const visible = useRef<object | null>(null);
  useEffect(() => {
    visible.current = active ? {} : null;
    return () => {
      visible.current = null;
    };
  }, [active]);

  useEffect(() => {
    setError(null);
    setDefaultCwd(null);
    let pending: Promise<string | null> | undefined;
    // Opening the page and connecting from it share a lookup. A failed
    // lookup can be retried by either action without reopening setup.
    const read = (): Promise<string | null> =>
      (pending ??= invoke<string>("app_default_working_directory")
        .then((value) => {
          if (lookup.current !== read) return null;
          setDefaultCwd(value);
          return value;
        })
        .catch(() => {
          pending = undefined;
          if (lookup.current === read && !entryCwd)
            setError(S.defaultDirectoryError);
          return null;
        }));
    lookup.current = read;
    void read();
    return () => {
      lookup.current = null;
    };
  }, [agentId, entryCwd, revision]);

  return {
    cwd: entryCwd ?? defaultCwd,
    defaultCwd,
    retryDirectory,
    readDirectory: async () => {
      const owner = visible.current;
      const read = lookup.current;
      if (!owner || !read) return null;
      const directory = await read();
      return visible.current === owner && lookup.current === read
        ? directory
        : null;
    },
  };
}
