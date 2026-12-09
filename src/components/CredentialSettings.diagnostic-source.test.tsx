import { beforeEach, expect, it, vi } from "vitest";
import {
  h,
  render,
  child,
  byComponent,
  button,
  click,
  field,
  input,
  flush,
  settle,
  rootView,
  editorView,
  labelInput,
} from "./CredentialSettings.test-harness";
import { CredentialSettings } from "./CredentialSettings";
import type { ApiResult, Credential } from "../runtime/credentials";
import { STRINGS } from "../runtime/strings";
import { API_EDITOR_STRINGS as E } from "../runtime/api_editor_strings";
const S = STRINGS.credentials;
const original: Credential = {
  id: "source",
  label: "Service",
  provider: "Fixture",
  endpoint: "https://example.invalid/v1",
  apiType: "chat-completions",
  revision: "r1",
  models: ["same-model"],
  complete: true,
  deleting: false,
  grants: [],
};

beforeEach(() => {
  h.slots.clear();
  h.effects.clear();
  h.pending.length = 0;
  h.fetchModels.mockReset();
  h.test.mockReset();
  h.items = [original];
  vi.stubGlobal("window", new EventTarget());
});

it.each(["test", "list"] as const)(
  "uses the reviewed stored key only for its own revision during a pending model %s",
  async (operation) => {
    rootView();
    flush();
    await settle();
    click(button(rootView(), S.edit));
    input(labelInput(editorView()), "Retained local name");
    const panel = () =>
      child("test", byComponent(editorView(), "ApiTestPanel"));
    panel();
    flush();
    let finish!: (value: ApiResult) => void;
    const request = operation === "test" ? h.test : h.fetchModels;
    request.mockImplementation(
      () => new Promise<ApiResult>((resolve) => (finish = resolve)),
    );
    click(
      operation === "test"
        ? button(panel(), S.startTest)
        : button(editorView(), S.fetchModels),
    );
    const { requestId } = request.mock.calls[0][0];

    // The selected editor refreshes the retained library after its confirmed save.
    const selected = render("root", () =>
      CredentialSettings({
        cards: [],
        editService: {
          agentId: "agent",
          id: original.id,
          revision: original.revision,
        },
        onReturn: () => {},
      }),
    );
    h.items = [{ ...original, revision: "r2" }];
    (
      byComponent(selected, "SelectedServiceEditor").props.onSaved as () => void
    )();
    await settle();
    panel();
    flush();
    finish({
      requestId,
      status: "success",
      message: "Old source passed",
      responseText: "OK",
      models: ["old-source-model"],
    });
    await settle();

    expect(
      [...editorView(), ...panel()].some(
        (node) =>
          node.props.children === "Old source passed" ||
          node.props.children === "old-source-model",
      ),
    ).toBe(false);
    expect(
      editorView().some((node) => node.props.children === E.savedKeyChanged),
    ).toBe(true);
    expect(labelInput(editorView()).props.value).toBe("Retained local name");
    expect(byComponent(editorView(), "ApiTestPanel").props.disabled).toBe(true);
    expect(request).toHaveBeenCalledTimes(1);
    input(field(editorView(), S.secret), "new-explicit-test-only-key");
    expect(byComponent(editorView(), "ApiTestPanel").props.disabled).toBe(
      false,
    );
    expect(request).toHaveBeenCalledTimes(1);
  },
);
