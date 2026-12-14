import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkPatterns, patternBatch } from "./elicitation_pattern";
import { INQUIRY as S } from "./elicitation_strings";

const inputs = [
  { name: "area", pattern: "^[0-9]{4}$", text: "0123" },
  { name: "word", pattern: "^abc", text: "ABC" },
];
const started: TestWorker[] = [];
class TestWorker {
  constructor() {
    started.push(this);
  }
  terminate = vi.fn();
  postMessage = vi.fn();
  onmessage?: (event: { data: unknown }) => void;
  onerror?: () => void;
}
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("Worker", TestWorker);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  started.length = 0;
});

it("checks just the requested fields in one worker and keeps errors separate", () => {
  const result = vi.fn();
  checkPatterns(inputs, result);
  vi.advanceTimersByTime(50);
  expect(started).toHaveLength(1);
  const [worker] = started;
  expect(worker.postMessage).toHaveBeenCalledWith(
    inputs.map(({ pattern, text }) => ({ pattern, text })),
  );
  worker.onmessage?.({ data: [true, false] });
  expect(result.mock.calls[0][0].inputs).toBe(inputs);
  expect(result.mock.calls[0][0].errors).toEqual(
    new Map([["word", S.mismatch]]),
  );
  worker.onmessage?.({ data: [true, true] });
  vi.runAllTimers();
  expect(result).toHaveBeenCalledOnce();
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it("cancels queued and active checks on replacement without accepting late success", () => {
  const result = vi.fn();
  checkPatterns(inputs, result)();
  vi.advanceTimersByTime(50);
  expect(started).toHaveLength(0);
  const dispose = checkPatterns(inputs, result);
  vi.advanceTimersByTime(50);
  dispose();
  started[0].onmessage?.({ data: [true, true] });
  vi.runAllTimers();
  expect(result).not.toHaveBeenCalled();
  expect(started[0].terminate).toHaveBeenCalledOnce();
});

it.each(["timeout", "failure", "short", "invalid"])(
  "does not approve on %s",
  (mode) => {
    const result = vi.fn();
    checkPatterns(inputs, result);
    vi.advanceTimersByTime(50);
    if (mode === "failure") started[0].onerror?.();
    if (mode === "short") started[0].onmessage?.({ data: [true] });
    if (mode === "invalid") started[0].onmessage?.({ data: [null, "true"] });
    vi.advanceTimersByTime(1100);
    expect(result).toHaveBeenCalledWith({
      inputs,
      errors: new Map(inputs.map((x) => [x.name, S.checkFailed])),
    });
    expect(started[0].terminate).toHaveBeenCalledOnce();
  },
);

it("fails closed when workers cannot start", () => {
  vi.stubGlobal("Worker", undefined);
  const result = vi.fn();
  checkPatterns(inputs, result);
  vi.runAllTimers();
  expect(result.mock.calls[0][0].errors.size).toBe(2);
});

it("does not recheck identical patterns after editing a different field in the same request", () => {
  const owner = {};
  const current = patternBatch(undefined, owner, inputs);
  const edited = inputs.map((item) => ({ ...item }));
  expect(patternBatch(current, owner, edited)).toBe(current);
  for (const patch of [
    { name: "other" },
    { pattern: "^a" },
    { text: "3210" },
  ]) {
    expect(
      patternBatch(current, owner, [{ ...edited[0], ...patch }, edited[1]]),
    ).not.toBe(current);
  }
  expect(patternBatch(current, owner, [edited[1]])).not.toBe(current);
  expect(patternBatch(current, {}, edited)).not.toBe(current);
  expect(patternBatch(current, owner, [])).toBeUndefined();
  expect(patternBatch(current, owner, undefined)).toBeUndefined();
});
