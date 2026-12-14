import { INQUIRY as S } from "./elicitation_strings";

export type PatternInput = { name: string; pattern: string; text: string };
export type PatternReport = {
  inputs: PatternInput[];
  errors: Map<string, string>;
};

export type PatternBatch = { owner: object; inputs: PatternInput[] };

// Editing an unrelated field must not disable Submit again and send Tab to Decline.
export function patternBatch(
  current: PatternBatch | undefined,
  owner: object,
  inputs: PatternInput[] | undefined,
): PatternBatch | undefined {
  if (!inputs?.length) return;
  if (
    current?.owner === owner &&
    current.inputs.length === inputs.length &&
    inputs.every(({ name, pattern, text }, i) => {
      const prior = current.inputs[i];
      return (
        prior.name === name && prior.pattern === pattern && prior.text === text
      );
    })
  )
    return current;
  return { owner, inputs };
}

export function checkPatterns(
  inputs: PatternInput[],
  onResult: (report: PatternReport) => void,
) {
  let worker: Worker | undefined;
  let disposed = false;
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const dispose = () => {
    disposed = true;
    clearTimeout(start);
    clearTimeout(deadline);
    worker?.terminate();
    worker = undefined;
  };
  function finish(data?: unknown) {
    if (disposed) return;
    dispose();
    const errors = new Map<string, string>();
    const matches =
      Array.isArray(data) && data.length === inputs.length ? data : [];
    inputs.forEach(({ name }, i) => {
      if (matches[i] !== true)
        errors.set(name, matches[i] === false ? S.mismatch : S.checkFailed);
    });
    onResult({ inputs, errors });
  }
  // One worker per edited batch, never one worker per field or stream event.
  const start = setTimeout(() => {
    try {
      worker = new Worker(
        new URL("../workers/elicitation_pattern.worker.ts", import.meta.url),
        { type: "module" },
      );
      worker.onmessage = (event) => finish(event.data);
      worker.onmessageerror = worker.onerror = () => finish();
      deadline = setTimeout(() => finish(), 1000);
      worker.postMessage(
        inputs.map(({ pattern, text }) => ({ pattern, text })),
      );
    } catch {
      finish();
    }
  }, 40);
  return dispose;
}
