// Deterministic store workload. Timing is not installed-app frame/input latency.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async () => []),
  Channel: class {
    onmessage = (_: unknown) => {};
  },
}));
import type { ThreadState } from "./session_types";
import { threads } from "./sessions";

const chunksPerStream = 1_000;
const bytesPerChunk = 64;

type RoutedChunk = { key: string; text: string };

const store = threads as unknown as {
  applyChannelEvent(key: string, event: unknown): void;
};

function createWorkload(name: string) {
  const streams = ["a", "b"].map((streamId) => {
    const id = `perf-${name}-${streamId}`;
    const state = threads.markOpenFailed(
      `fixture:/perf:${id}`,
      "fixture",
      "/perf",
      id,
      "fixture",
    );
    state.openError = null;
    const chunks = Array.from({ length: chunksPerStream }, (_, sequence) =>
      `${streamId}:${String(sequence).padStart(4, "0")}`.padEnd(
        bytesPerChunk,
        "-",
      ),
    );
    return { state, chunks };
  });
  const events = streams[0].chunks.flatMap((_, sequence) =>
    streams.map(({ state, chunks }) => ({
      key: state.key,
      text: chunks[sequence],
    })),
  );
  return { streams, events };
}

function applyChunk({ key, text }: RoutedChunk) {
  store.applyChannelEvent(key, {
    update: {
      sessionUpdate: "agent_message_chunk",
      content: { type: "text", text },
    },
  });
}

function hasExactOutput({
  state,
  chunks,
}: {
  state: ThreadState;
  chunks: string[];
}) {
  const [item] = state.items;
  return (
    state.items.length === 1 &&
    item.kind === "agent" &&
    item.text === chunks.join("")
  );
}

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => vi.useRealTimers());

it("preserves two interleaved streams under a fixed notification workload", () => {
  const { streams, events } = createWorkload("normal");
  let notifications = 0;
  let threadNotifications = 0;
  const stop = threads.subscribe(() => notifications++);
  const stopThreads = streams.map(({ state }) =>
    threads.subscribeThread(state.key, () => threadNotifications++),
  );
  const samples: number[] = [];
  const start = performance.now();
  try {
    for (const event of events) {
      const at = performance.now();
      applyChunk(event);
      samples.push(performance.now() - at);
    }
    vi.advanceTimersByTime(32);
  } finally {
    stop();
    stopThreads.forEach((unsubscribe) => unsubscribe());
  }
  samples.sort((a, b) => a - b);
  console.info(
    "STORE_WORKLOAD",
    JSON.stringify({
      tier: "synthetic_fixture",
      chunks: events.length,
      bytesPerChunk,
      notifications,
      threadNotifications,
      elapsedMs: performance.now() - start,
      eventP95Ms: samples[Math.ceil(samples.length * 0.95) - 1],
    }),
  );
  expect(notifications).toBe(0);
  expect(threadNotifications).toBe(2);
  expect(streams.map(hasExactOutput)).toEqual([true, true]);
});

const routingErrors: {
  name: string;
  change: (events: RoutedChunk[]) => RoutedChunk[];
  exactOutput: boolean[];
}[] = [
  {
    name: "swapped targets",
    change: (events) => {
      const [firstA, firstB] = events;
      return events.map((event) => ({
        ...event,
        key: event.key === firstA.key ? firstB.key : firstA.key,
      }));
    },
    exactOutput: [false, false],
  },
  {
    name: "dropped chunk",
    change: ([, ...events]) => events,
    exactOutput: [false, true],
  },
  {
    name: "duplicated chunk",
    change: ([first, ...events]) => [first, first, ...events],
    exactOutput: [false, true],
  },
  {
    name: "reordered chunks",
    change: ([firstA, firstB, secondA, ...events]) => [
      secondA,
      firstB,
      firstA,
      ...events,
    ],
    exactOutput: [false, true],
  },
];

it.each(routingErrors)("detects $name in interleaved streams", (testCase) => {
  const { streams, events } = createWorkload(testCase.name);
  testCase.change(events).forEach(applyChunk);
  vi.advanceTimersByTime(32);
  expect(streams.map(hasExactOutput)).toEqual(testCase.exactOutput);
});
