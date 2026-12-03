import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { loadEffectiveRequirements } from "./effective-requirements.mjs";
import { observeInstalledApp } from "./observe-installed-app.mjs";
import {
  beginInstalledCase,
  finishInstalledCase,
} from "./record-installed-case.mjs";

vi.mock("./observe-installed-app.mjs", () => ({
  observeInstalledApp: vi.fn(),
}));
vi.mock("./effective-requirements.mjs", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    loadEffectiveRequirements: vi.fn(actual.loadEffectiveRequirements),
  };
});

it.each(["product contract", "shared spec rule"])(
  "retains begin and finish observations but refuses to seal across a %s change",
  async (changedSource) => {
    const root = await mkdtemp(join(tmpdir(), "farfold-installed-case-"));
    try {
      const effective = loadEffectiveRequirements(process.cwd());
      const scenario = effective.scenarios.get("AC-PREVIEW-01");
      const binarySha256 = "a".repeat(64);
      const observed = { app: { binarySha256 }, platform: "darwin-arm64" };
      vi.mocked(observeInstalledApp)
        .mockResolvedValueOnce({
          ...observed,
          observedAt: "2026-12-02T12:00:00.000Z",
        })
        .mockResolvedValueOnce({
          ...observed,
          observedAt: "2026-12-02T12:00:04.000Z",
        });
      const selected = join(root, "selected.json");
      const dir = join(root, "preview-run");
      await writeFile(
        selected,
        JSON.stringify({
          binarySha256,
          productCommit: "fixture-candidate",
          observedAgentVersion: "fixture-program",
          agentId: "fixture-agent",
          caseId: "file-preview",
          conditions: [{ id: "P15", excerpt: scenario.condition.slice(0, 12) }],
          observations: { "preview-visible": true },
        }),
      );
      await beginInstalledCase(dir, selected);
      const manifest = JSON.parse(await readFile(join(dir, "manifest.json")));
      const [expected] = manifest.expectedCases;
      expect(expected.requirementIds).toEqual([scenario.id]);
      expect(expected.dependencies).toContainEqual(
        expect.stringMatching(/^effective-requirements:[a-f0-9]{64}$/),
      );
      const spec = effective.specs.get(scenario.specId);
      if (changedSource === "product contract") {
        const [source] = spec.contractSources;
        effective.sourceFragments.set(
          source,
          `${effective.sourceFragments.get(source)}\nA changed applicable clause.`,
        );
      } else {
        const shared = spec.sharedRules.find(({ path }) =>
          path.endsWith("#公共规范"),
        );
        expect(shared).toBeDefined();
        shared.text += "\n每次预览前必须先获得用户的明确确认。";
      }
      vi.mocked(loadEffectiveRequirements).mockReturnValueOnce(effective);
      const uiPath = join(root, "readback.json");
      const ui = {
        startedAt: "2026-12-02T12:00:01.000Z",
        finishedAt: "2026-12-02T12:00:03.000Z",
        observations: { "preview-visible": true },
      };
      await writeFile(uiPath, JSON.stringify(ui));
      await expect(finishInstalledCase(dir, uiPath)).rejects.toThrow(
        "current requirement source changed",
      );
      expect(
        JSON.parse(await readFile(join(dir, "ui-observation.json"))),
      ).toEqual(ui);
      expect(JSON.parse(await readFile(join(dir, "after.json")))).toMatchObject(
        observed,
      );
      await expect(readFile(join(dir, "receipt.json"))).rejects.toMatchObject({
        code: "ENOENT",
      });
    } finally {
      await rm(root, { recursive: true });
    }
  },
);
