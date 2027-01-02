// Loaded only in the private OpenCode process for the selected service.
// The hook runs even when a saved permission would skip the ACP approval.
export default {
  id: "farfold.foreground",
  async setup({ tool, session, options }) {
    await tool.hook("execute.before", (event) => {
      const name = event.info?.name ?? event.tool;
      if (!["shell", "bash", "execute"].includes(name)) return;
      const input = event.input;
      // Newer durable calls can turn a foreground timeout into a background
      // job. The hook has no safe way to keep the original timeout there.
      if (
        !input ||
        typeof input !== "object" ||
        Array.isArray(input) ||
        (input.background !== undefined && input.background !== false) ||
        "codemode" in event
      ) {
        throw new Error(
          "Farfold requires foreground execution. This call cannot be kept in the foreground. Do not retry it.",
        );
      }
    });
    // Registration is ordered. The local service refuses a missing marker,
    // including when OpenCode ignores an unavailable plugin at startup.
    await session.hook(
      "http.request",
      ({ request }) => {
        if (request.method === "POST" && request.url === options.url) {
          request.headers.set("x-farfold-foreground", options.proof);
        }
      },
      { providerID: options.providerID },
    );
  },
};
