/** Test transport only: identity comes from this fixture's actual reply. */
export function emitOpeningHeader(
  wire: { channel: { onmessage(event: unknown): void }; openToken: string },
  result: { cwd: string; nativeSessionId: string; connectionId: string },
): void {
  wire.channel.onmessage({
    kind: "sessionOpening",
    openToken: wire.openToken,
    cwd: result.cwd,
    sessionId: result.nativeSessionId,
    connectionId: result.connectionId,
  });
}

/** Simulate the marker emitted on the update stream, separate from IPC progress. */
type PromptConnection = { sessionId: string; connectionId: string };
export function promptOfferEvent(
  args: PromptConnection,
  promptReceiptId: number,
) {
  return {
    kind: "promptOffered",
    sessionId: args.sessionId,
    connectionId: args.connectionId,
    promptReceiptId,
  };
}
export function emitPromptOffer(
  threads: typeof import("./sessions").threads,
  args: PromptConnection,
  promptReceiptId: number,
): void {
  const matches = [...threads.getSnapshot().threads.values()].filter(
    (s) =>
      s.nativeSessionId === args.sessionId &&
      s.connectionId === args.connectionId,
  );
  if (matches.length !== 1) throw new Error("Expected one prompt connection");
  const stream = threads as unknown as {
    applyChannelEvent(key: string, event: unknown): void;
  };
  stream.applyChannelEvent(
    matches[0].key,
    promptOfferEvent(args, promptReceiptId),
  );
}
