import { useEffect, useRef, useState } from "react";

type CopyStatus = "copied" | "failed";

export function useClipboardFeedback(text: string, successDuration?: number) {
  const request = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [feedback, setFeedback] = useState<{
    text: string;
    status: CopyStatus;
  } | null>(null);

  useEffect(() => {
    setFeedback(null);
    return () => {
      request.current += 1;
      clearTimeout(timer.current);
    };
  }, [text]);

  const copy = async () => {
    const current = ++request.current;
    clearTimeout(timer.current);
    setFeedback(null);
    let status: CopyStatus = "copied";
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      status = "failed";
    }
    if (request.current !== current) return;
    setFeedback({ text, status });
    if (status === "copied" && successDuration !== undefined) {
      timer.current = setTimeout(() => {
        if (request.current === current) setFeedback(null);
      }, successDuration);
    }
  };
  return { copy, status: feedback?.text === text ? feedback.status : null };
}
