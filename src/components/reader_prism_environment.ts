// The worker returns source offsets; disable Prism's unrelated HTML message handler.
Object.assign(self, {
  Prism: { manual: true, disableWorkerMessageHandler: true },
});
export {};
