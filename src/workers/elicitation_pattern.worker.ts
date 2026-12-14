// Supplied patterns run only in this disposable worker. The card owns the
// deadline and terminates it on timeout, editing, dismissal, or unmount.
globalThis.onmessage = (
  event: MessageEvent<{ pattern: string; text: string }[]>,
) => {
  globalThis.postMessage(
    event.data.map(({ pattern, text }) => {
      try {
        return new RegExp(pattern, "u").test(text);
      } catch {
        return null;
      }
    }),
  );
};
export {};
