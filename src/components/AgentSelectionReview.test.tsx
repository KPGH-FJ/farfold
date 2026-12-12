import { expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AgentCommitSelection,
  AgentSelectionReview,
  selectionReviewRows,
} from "./AgentSelectionReview";
import type { Credential } from "../runtime/credentials";
import type { ConfigOptionView } from "../runtime/session_types";
import { AGENT_REDESIGN as U } from "../runtime/agent_redesign_strings";
import { STRINGS } from "../runtime/strings";

it("distinguishes the selected API model from the Agent's reported model", () => {
  const service = { id: "s", revision: "one", model: "api-model" };
  const options: ConfigOptionView[] = [
    {
      id: "model",
      category: "model",
      name: U.model,
      type: "select",
      currentValue: "reported-model",
      options: [],
    },
  ];
  const rows = selectionReviewRows(
    { service, config: {} },
    { service, config: { model: "reported-model" } },
    [],
    options,
  );
  expect(rows.map((row) => row.name)).toEqual(["Agent 报告的模型"]);
});

it("labels boolean values and retains an older string value for explicit comparison", () => {
  const rows = selectionReviewRows(
    { service: null, config: { toggle: "off" } },
    { service: null, config: { toggle: false } },
    [],
    [
      {
        id: "toggle",
        name: "Toggle",
        type: "boolean",
        currentValue: false,
        options: [],
      },
    ],
  );
  expect(rows).toEqual([
    {
      key: "option:toggle",
      name: "Toggle",
      before: "off",
      after: STRINGS.options.disabled,
    },
  ]);
});

it("keeps a removed or changed service unknown rather than describing the new revision as the previous source", () => {
  const previous = {
    service: { id: "s", revision: "one", model: "old-model" },
    config: { mode: "one" },
  };
  const next = {
    service: { id: "s", revision: "two", model: "new-model" },
    config: { mode: "two" },
  };
  const records = [
    {
      id: "s",
      revision: "two",
      label: "New service",
      endpoint: "https://new.example",
    },
  ] as Credential[];
  const rows = selectionReviewRows(previous, next, records, [
    {
      id: "mode",
      name: "Work mode",
      type: "select",
      currentValue: "two",
      options: [
        { name: "One", value: "one" },
        { name: "Two", value: "two" },
      ],
    },
  ]);
  expect(rows[0].before).toBe(U.selectedSource);
  expect(rows[0].after).toBe("New service · https://new.example");
  expect(rows[1]).toEqual({
    key: "service:model",
    name: U.model,
    before: "old-model",
    after: "new-model",
  });
  expect(rows[2]).toEqual({
    key: "option:mode",
    name: "Work mode",
    before: "One",
    after: "Two",
  });
  expect(previous.service.revision).toBe("one");
});

it("shows the selected API source and model at commit without substituting a reported model or a service revision", () => {
  const selection = {
    service: { id: "s", revision: "one", model: "selected-model" },
    config: { model: "reported-model" },
  };
  const services = [
    { id: "s", revision: "two", label: "Different service" },
    { id: "s", revision: "one", label: "Selected service" },
  ] as Credential[];
  const html = renderToStaticMarkup(
    <AgentCommitSelection
      selection={selection}
      services={services}
      options={[]}
      apiChoice
    />,
  );
  expect(html).toContain("Selected service");
  expect(html).toContain("selected-model");
  expect(html).not.toContain("Different service");
  expect(html).not.toContain("reported-model");
});

it("labels an Agent-managed model selected through a declared option", () => {
  const html = renderToStaticMarkup(
    <AgentCommitSelection
      selection={{ service: null, config: { engine: "selected" } }}
      services={[]}
      options={[
        {
          id: "engine",
          category: "model",
          name: "Engine",
          type: "select",
          currentValue: "different",
          options: [{ value: "selected", name: "Selected engine" }],
        },
      ]}
      apiChoice={false}
    />,
  );
  expect(html).toContain(U.existingSource);
  expect(html).toContain("Selected engine");
  expect(html).not.toContain("different");
});

it("shows configuration differences without exposing structured payloads and leaves equal selections quiet", () => {
  const before = { service: null, config: { hidden: { secret: "internal" } } };
  const after = { service: null, config: { hidden: { secret: "different" } } };
  const html = renderToStaticMarkup(
    <AgentSelectionReview
      before={before}
      after={after}
      services={[]}
      options={[]}
    />,
  );
  expect(html).toContain(U.notProvided);
  expect(html).not.toContain("internal");
  expect(html).not.toContain("different");
  expect(
    renderToStaticMarkup(
      <AgentSelectionReview
        before={before}
        after={before}
        services={[]}
        options={[]}
      />,
    ),
  ).toBe("");
});
