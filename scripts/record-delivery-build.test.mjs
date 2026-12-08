import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyPackagedIdentity } from "./record-delivery-build.mjs";

describe.skipIf(process.platform !== "darwin")(
  "packaged macOS identity",
  () => {
    const manifest = Buffer.from('{"version":"0.1.7"}\n');
    const versions = { marketing: "0.1.7", build: "42" };
    let bundle;
    let info;
    let executable;
    let resource;

    function writeInfo({
      binary = "farfold",
      version = "0.1.7",
      build = "42",
    } = {}) {
      writeFileSync(
        info,
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>ai.farfold.desktop</string>
<key>CFBundleExecutable</key><string>${binary}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${build}</string>
</dict></plist>`,
      );
    }

    beforeAll(() => {
      bundle = mkdtempSync(join(tmpdir(), "farfold-delivery-identity-"));
      info = join(bundle, "Contents", "Info.plist");
      resource = join(bundle, "Contents", "Resources", "release-manifest.json");
      executable = join(bundle, "arm64-probe");
      mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
      execFileSync(
        "/usr/bin/xcrun",
        ["clang", "-arch", "arm64", "-c", "-x", "c", "-", "-o", executable],
        { input: "int farfold_delivery_identity_probe;" },
      );
    });

    afterAll(() => {
      if (bundle) rmSync(bundle, { recursive: true, force: true });
    });

    it("reads the marketing version and source resource from the package", () => {
      writeInfo();
      writeFileSync(resource, manifest);
      expect(
        verifyPackagedIdentity(bundle, executable, versions, manifest),
      ).toEqual({
        bundleVersion: "0.1.7",
        releaseManifestSha256: createHash("sha256")
          .update(manifest)
          .digest("hex"),
      });
    });

    it.each([
      [{ binary: "different" }, /different executable/],
      [{ version: "0.1.8" }, /Farfold version differs/],
      [{ build: "43" }, /build version differs/],
    ])("rejects a conflicting Info.plist value %j", (change, message) => {
      writeInfo(change);
      expect(() =>
        verifyPackagedIdentity(bundle, executable, versions, manifest),
      ).toThrow(message);
    });

    it("rejects changed manifest bytes even though the version still agrees", () => {
      writeInfo();
      writeFileSync(resource, Buffer.from('{"version":"0.1.7"} '));
      expect(() =>
        verifyPackagedIdentity(bundle, executable, versions, manifest),
      ).toThrow(/manifest differs/);
    });
  },
);

it.skipIf(process.platform !== "darwin" || process.arch !== "arm64")(
  "records the signed arm64 package through the normal command entry point",
  () => {
    const root = mkdtempSync(join(tmpdir(), "farfold-build-recorder-"));
    try {
      const checkout = join(root, "checkout");
      const tools = join(root, "tools");
      const target = join(root, "target");
      const output = join(
        target,
        "aarch64-apple-darwin",
        "release",
        "bundle",
        "macos",
      );
      const bundle = join(root, "Farfold.app");
      const executable = join(bundle, "Contents", "MacOS", "farfold");
      const resources = join(bundle, "Contents", "Resources");
      const inputResources = join(checkout, "src-tauri", "resources");
      for (const directory of [
        tools,
        output,
        join(bundle, "Contents", "MacOS"),
        resources,
        inputResources,
      ])
        mkdirSync(directory, { recursive: true });
      const manifest = '{"version":"0.1.7"}\n';
      writeFileSync(join(resources, "release-manifest.json"), manifest);
      writeFileSync(join(inputResources, "release-manifest.json"), manifest);
      writeFileSync(
        join(checkout, "src-tauri", "tauri.conf.json"),
        JSON.stringify({
          version: "0.1.7",
          bundle: { macOS: { bundleVersion: "42" } },
        }),
      );
      writeFileSync(
        join(bundle, "Contents", "Info.plist"),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>ai.farfold.desktop</string>
<key>CFBundleExecutable</key><string>farfold</string>
<key>CFBundleShortVersionString</key><string>0.1.7</string>
<key>CFBundleVersion</key><string>42</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`,
      );
      execFileSync(
        "/usr/bin/xcrun",
        ["clang", "-arch", "arm64", "-x", "c", "-", "-o", executable],
        { input: "int main(void) { return 0; }" },
      );
      execFileSync("/usr/bin/codesign", ["--sign", "-", "--force", bundle]);
      const runGit = (...args) =>
        execFileSync(
          "git",
          [
            "-c",
            "core.hooksPath=/dev/null",
            "-c",
            "commit.gpgsign=false",
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            ...args,
          ],
          { cwd: checkout, encoding: "utf8" },
        ).trim();
      runGit("init", "-q");
      runGit("add", "src-tauri");
      runGit("commit", "-qm", "Add isolated recorder sources");
      // Only the build-command boundary is controlled. The CLI reads the
      // checkout, calls macOS package tools and writes the real JSON output.
      writeFileSync(
        join(tools, "cargo"),
        '#!/bin/sh\n[ "$1" = metadata ] || exit 4\nprintf \'{"target_directory":"%s"}\\n\' "$FARFOLD_RECORD_FIXTURE_TARGET"\n',
        { mode: 0o700 },
      );
      writeFileSync(
        join(tools, "corepack"),
        '#!/bin/sh\n[ "$*" = "pnpm tauri build --ci --target aarch64-apple-darwin --bundles app -- --locked" ] || exit 5\n/bin/cp -R "$FARFOLD_RECORD_FIXTURE_BUNDLE" "$FARFOLD_RECORD_FIXTURE_OUTPUT"\n',
        { mode: 0o700 },
      );
      const report = join(root, "build-report.json");
      execFileSync(
        process.execPath,
        [
          fileURLToPath(
            new URL("./record-delivery-build.mjs", import.meta.url),
          ),
          report,
        ],
        {
          cwd: checkout,
          env: {
            ...process.env,
            PATH: tools + ":" + process.env.PATH,
            FARFOLD_RECORD_FIXTURE_TARGET: target,
            FARFOLD_RECORD_FIXTURE_BUNDLE: bundle,
            FARFOLD_RECORD_FIXTURE_OUTPUT: output,
          },
        },
      );
      expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject({
        sourceCommit: runGit("rev-parse", "HEAD"),
        sourceTree: runGit("rev-parse", "HEAD^{tree}"),
        bundleVersion: "0.1.7",
        releaseManifestSha256: createHash("sha256")
          .update(manifest)
          .digest("hex"),
        binarySha256: createHash("sha256")
          .update(readFileSync(executable))
          .digest("hex"),
        platform: "macos-arm64",
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  },
);
