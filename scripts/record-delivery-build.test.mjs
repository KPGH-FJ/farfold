import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
