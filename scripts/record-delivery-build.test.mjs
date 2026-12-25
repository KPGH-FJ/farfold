import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  publicBuildRecord,
  verifyPackagedIdentity,
  verifyWindowsBuild,
} from "./record-delivery-build.mjs";

const sdkName = "@qoder-ai/qoder-agent-sdk";
const sdkPath = join("qoder-history-sdk", "node_modules", sdkName);
const sdkEntry = Buffer.from("export const read = () => [];\n");
const mcpModule = join(
  "qoder-history-sdk",
  "node_modules",
  "@modelcontextprotocol",
  "sdk",
  "dist",
  "esm",
  "server",
  "mcp.js",
);

function writeQoderFixture(checkout, packagedResources) {
  const specification = join(checkout, "scripts", "qoder-history-sdk");
  mkdirSync(specification, { recursive: true });
  const lock = readFileSync(
    new URL("./qoder-history-sdk/package-lock.json", import.meta.url),
  );
  writeFileSync(join(specification, "package-lock.json"), lock);
  const staged = join(checkout, "src-tauri", "resources", "qoder-history-sdk");
  for (const [name, version] of Object.entries(
    JSON.parse(lock).packages[""].dependencies,
  )) {
    const pkg = join(staged, "node_modules", name);
    mkdirSync(pkg, { recursive: true });
    const manifest = { name, version };
    if (name === sdkName) {
      Object.assign(manifest, {
        type: "module",
        exports: { ".": { default: "./dist/index.js" } },
      });
      mkdirSync(join(pkg, "dist"), { recursive: true });
      writeFileSync(join(pkg, "dist", "index.js"), sdkEntry);
    }
    writeFileSync(join(pkg, "package.json"), JSON.stringify(manifest));
  }
  const module = join(checkout, "src-tauri", "resources", mcpModule);
  mkdirSync(join(module, ".."), { recursive: true });
  writeFileSync(module, "export const marker = 1;");
  cpSync(staged, join(packagedResources, "qoder-history-sdk"), {
    recursive: true,
  });
}

describe.skipIf(process.platform !== "darwin")(
  "packaged macOS identity",
  () => {
    const manifest = Buffer.from('{"version":"0.1.7"}\n');
    const versions = { marketing: "0.1.7", build: "42" };
    let bundle;
    let checkout;
    let info;
    let executable;
    let resource;

    const verify = (minimum = "11.0", binary = executable) =>
      verifyPackagedIdentity(
        bundle,
        binary,
        { ...versions, minimum },
        manifest,
        checkout,
      );
    function changeDeclaration(dir, fields) {
      const path = join(dir, "package.json");
      const data = JSON.parse(readFileSync(path, "utf8"));
      writeFileSync(path, JSON.stringify({ ...data, ...fields }));
    }

    function writeInfo({
      binary = "farfold",
      version = "0.1.7",
      build = "42",
      minimum = "11.0",
    } = {}) {
      writeFileSync(
        info,
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>ai.farfold.desktop</string>
<key>CFBundleExecutable</key><string>${binary}</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${build}</string>
<key>LSMinimumSystemVersion</key><string>${minimum}</string>
</dict></plist>`,
      );
    }

    beforeAll(() => {
      bundle = mkdtempSync(join(tmpdir(), "farfold-delivery-identity-"));
      checkout = join(bundle, "checkout");
      info = join(bundle, "Contents", "Info.plist");
      resource = join(bundle, "Contents", "Resources", "release-manifest.json");
      executable = join(bundle, "arm64-probe");
      mkdirSync(join(bundle, "Contents", "Resources"), { recursive: true });
      writeQoderFixture(checkout, join(bundle, "Contents", "Resources"));
      execFileSync(
        "/usr/bin/xcrun",
        [
          "clang",
          "-arch",
          "arm64",
          "-mmacosx-version-min=11.0",
          "-c",
          "-x",
          "c",
          "-",
          "-o",
          executable,
        ],
        { input: "int farfold_delivery_identity_probe;" },
      );
    });

    afterAll(() => {
      if (bundle) rmSync(bundle, { recursive: true, force: true });
    });

    it("reads the marketing version and source resource from the package", () => {
      writeInfo();
      writeFileSync(resource, manifest);
      expect(verify()).toEqual({
        bundleVersion: "0.1.7",
        minimumSystemVersion: "11.0",
        executableMinimumSystemVersion: "11.0",
        qoderHistorySdkVersion: "1.0.61",
        qoderHistoryResourceFiles: 5,
        qoderHistoryEntrySha256: createHash("sha256")
          .update(sdkEntry)
          .digest("hex"),
        releaseManifestSha256: createHash("sha256")
          .update(manifest)
          .digest("hex"),
      });
    });

    it.each([
      [{ binary: "different" }, /different executable/],
      [{ version: "0.1.8" }, /Farfold version differs/],
      [{ build: "43" }, /build version differs/],
      [{ minimum: "10.13" }, /declares macOS 10\.13 but.*requires 11\.0/],
    ])("rejects a conflicting Info.plist value %j", (change, message) => {
      writeInfo(change);
      expect(() => verify(change.minimum)).toThrow(message);
    });

    it.each([
      [
        "missing SDK",
        (pkg) => rmSync(pkg, { recursive: true }),
        /qoder-agent-sdk/,
      ],
      [
        "wrong version",
        (pkg) => changeDeclaration(pkg, { version: "0.0.0" }),
        /qoder-agent-sdk/,
      ],
      [
        "wrong package and staging version",
        (pkg) => {
          for (const dir of [
            pkg,
            join(checkout, "src-tauri", "resources", sdkPath),
          ]) {
            changeDeclaration(dir, { version: "0.0.0" });
          }
        },
        /version/,
      ],
      [
        "unusable public declaration in package and staging",
        (pkg) => {
          for (const dir of [
            pkg,
            join(checkout, "src-tauri", "resources", sdkPath),
          ]) {
            changeDeclaration(dir, { exports: {} });
          }
        },
        /public entry/,
      ],
      [
        "missing public entry",
        (pkg) => rmSync(join(pkg, "dist", "index.js")),
        /index\.js/,
      ],
      [
        "different public entry",
        (pkg) => writeFileSync(join(pkg, "dist", "index.js"), "export {};"),
        /index\.js/,
      ],
      [
        "linked public entry",
        (pkg) => {
          const path = join(pkg, "dist", "index.js");
          rmSync(path);
          symlinkSync(
            join(
              checkout,
              "src-tauri",
              "resources",
              sdkPath,
              "dist",
              "index.js",
            ),
            path,
          );
        },
        /index\.js/,
      ],
      [
        "missing direct dependency",
        (pkg) => rmSync(join(pkg, "..", "..", "zod", "package.json")),
        /zod/,
      ],
      [
        "missing module imported by the Qoder SDK",
        (pkg) => rmSync(join(pkg, "..", "..", "..", "..", mcpModule)),
        /mcp\.js/,
      ],
      [
        "same-length replacement of an imported dependency",
        (pkg) =>
          writeFileSync(
            join(pkg, "..", "..", "..", "..", mcpModule),
            "export const marker = 2;",
          ),
        /mcp\.js/,
      ],
      [
        "linked imported dependency",
        (pkg) => {
          const file = join(pkg, "..", "..", "..", "..", mcpModule);
          rmSync(file);
          symlinkSync(
            join(checkout, "src-tauri", "resources", mcpModule),
            file,
          );
        },
        /mcp\.js/,
      ],
    ])("rejects a package with %s", (_reason, change, message) => {
      writeInfo();
      writeFileSync(resource, manifest);
      const resources = join(bundle, "Contents", "Resources");
      const sdk = join(resources, sdkPath);
      try {
        change(sdk);
        expect(() => verify()).toThrow(message);
      } finally {
        rmSync(join(resources, "qoder-history-sdk"), {
          recursive: true,
          force: true,
        });
        writeQoderFixture(checkout, resources);
      }
    });

    it("accepts a deliberately higher declared system minimum", () => {
      writeInfo({ minimum: "11.1" });
      writeFileSync(resource, manifest);
      expect(verify("11.1")).toMatchObject({
        minimumSystemVersion: "11.1",
        executableMinimumSystemVersion: "11.0",
      });
    });

    it("rejects a higher package minimum that the source does not declare", () => {
      writeInfo({ minimum: "19.0" });
      writeFileSync(resource, manifest);
      expect(() => verify()).toThrow(
        /package minimum macOS version differs from the source configuration/,
      );
    });

    it("uses the macOS minimum from the macOS load command", () => {
      writeInfo();
      writeFileSync(resource, manifest);
      const input = join(bundle, "single-platform-probe");
      const output = join(bundle, "multi-platform-probe");
      execFileSync(
        "/usr/bin/xcrun",
        [
          "clang",
          "-arch",
          "arm64",
          "-mmacosx-version-min=11.0",
          "-Wl,-headerpad,512",
          "-x",
          "c",
          "-",
          "-o",
          input,
        ],
        { input: "int main(void) { return 0; }" },
      );
      execFileSync("/usr/bin/xcrun", [
        "vtool",
        "-set-build-version",
        "maccatalyst",
        "11.0",
        "15.0",
        "-set-build-version",
        "macos",
        "14.0",
        "15.0",
        "-replace",
        "-output",
        output,
        input,
      ]);
      expect(() => verify("11.0", output)).toThrow(
        /declares macOS 11\.0 but the executable requires 14\.0/,
      );
    });

    it("rejects changed manifest bytes even though the version still agrees", () => {
      writeInfo();
      writeFileSync(resource, Buffer.from('{"version":"0.1.7"} '));
      expect(() => verify()).toThrow(/manifest differs/);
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
      writeQoderFixture(checkout, resources);
      const manifest = '{"version":"0.1.7"}\n';
      writeFileSync(join(resources, "release-manifest.json"), manifest);
      writeFileSync(join(inputResources, "release-manifest.json"), manifest);
      writeFileSync(
        join(checkout, "src-tauri", "tauri.conf.json"),
        JSON.stringify({
          version: "0.1.7",
          bundle: {
            macOS: { bundleVersion: "42", minimumSystemVersion: "10.13" },
          },
        }),
      );
      writeFileSync(
        join(checkout, "src-tauri", "tauri.macos.conf.json"),
        JSON.stringify({ bundle: { macOS: { minimumSystemVersion: "11.1" } } }),
      );
      writeFileSync(
        join(bundle, "Contents", "Info.plist"),
        `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>ai.farfold.desktop</string>
<key>CFBundleExecutable</key><string>farfold</string>
<key>CFBundleShortVersionString</key><string>0.1.7</string>
<key>CFBundleVersion</key><string>42</string>
<key>LSMinimumSystemVersion</key><string>11.1</string>
<key>CFBundlePackageType</key><string>APPL</string>
</dict></plist>`,
      );
      execFileSync(
        "/usr/bin/xcrun",
        [
          "clang",
          "-arch",
          "arm64",
          "-mmacosx-version-min=11.0",
          "-x",
          "c",
          "-",
          "-o",
          executable,
        ],
        { input: "int main(void) { return 0; }" },
      );
      execFileSync("/usr/bin/codesign", ["--sign", "-", "--force", bundle], {
        stdio: "pipe",
      });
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
      runGit("add", "src-tauri", "scripts");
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
        '#!/bin/sh\n[ "$*" = "pnpm tauri build --ci --target aarch64-apple-darwin --bundles app -- --locked" ] || exit 5\necho "$PWD"\necho "$PWD" >&2\n/bin/cp -R "$FARFOLD_RECORD_FIXTURE_BUNDLE" "$FARFOLD_RECORD_FIXTURE_OUTPUT"\n',
        { mode: 0o700 },
      );
      const report = join(root, "build-report.json");
      const log = execFileSync(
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
      expect(log.toString().trim()).toBe("Build evidence recorded.");
      expect(readFileSync(report, "utf8")).not.toContain(root);
      expect(JSON.parse(readFileSync(report, "utf8"))).toMatchObject({
        sourceCommit: runGit("rev-parse", "HEAD"),
        sourceTree: runGit("rev-parse", "HEAD^{tree}"),
        bundleVersion: "0.1.7",
        minimumSystemVersion: "11.1",
        executableMinimumSystemVersion: "11.0",
        qoderHistorySdkVersion: "1.0.61",
        qoderHistoryResourceFiles: 5,
        qoderHistoryEntrySha256: createHash("sha256")
          .update(sdkEntry)
          .digest("hex"),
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

it("only projects typed package evidence and refuses embedded diagnostics in version fields", () => {
  const marker = "synthetic-private-build";
  const report = {
    schemaVersion: 1,
    sourceCommit: "a".repeat(40),
    sourceTree: "b".repeat(40),
    binarySha256: "c".repeat(64),
    releaseManifestSha256: "d".repeat(64),
    qoderHistoryEntrySha256: "e".repeat(64),
    bundleVersion: "0.1.7",
    minimumSystemVersion: "11.1",
    executableMinimumSystemVersion: "11.0",
    qoderHistorySdkVersion: "1.0.61",
    qoderHistoryResourceFiles: 5,
    platform: "macos-arm64",
    builtAt: "2026-10-24T00:00:00.000Z",
  };
  expect(
    publicBuildRecord({ ...report, executable: marker, report: marker }),
  ).toEqual(report);
  for (const key of [
    "bundleVersion",
    "qoderHistorySdkVersion",
    "sourceTree",
    "builtAt",
  ]) {
    expect(() => publicBuildRecord({ ...report, [key]: marker })).toThrow(
      "Invalid package identity field",
    );
  }
});

it("binds the Windows lifecycle to the actual setup and post-NSIS program, rejecting mixed records", async () => {
  // Windows TEMP can be a short alias. Use the native parent for this fixture.
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), "farfold-nsis-"));
  const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
  const write = (id, value) => {
    const bytes = JSON.stringify(value);
    writeFileSync(join(dir, id + ".json"), bytes);
    return digest(bytes);
  };
  try {
    const git = (...args) =>
      execFileSync("git", args, { encoding: "utf8" }).trim();
    const sourceHead = git("rev-parse", "HEAD");
    const { identifier, version } = JSON.parse(
      git("show", sourceHead + ":src-tauri/tauri.conf.json"),
    );
    const origin = { sourceHead, scope: "InstallLifecycle" };
    const setup = join(dir, "setup.exe");
    writeFileSync(setup, "synthetic-installer");
    const installerSha256 = digest("synthetic-installer");
    const binarySha256 = digest("synthetic-nsis");
    const inputsAfterSha256 = write("inputs-after", { synthetic: true });
    const selected = {
      ...origin,
      identifier,
      version,
      installerSha256,
      inputsAfterSha256,
      inputsBeforeSha256: write("inputs-before", { synthetic: true }),
      bundledMainImageSha256: binarySha256,
      mainImageSha256: digest("pre-nsis"),
      definitions: {
        PRODUCTNAME: "Farfold",
        BUNDLEID: identifier,
        VERSION: version,
        MAINBINARYNAME: "farfold",
        ARCH: "x64",
        INSTALLMODE: "currentUser",
      },
      installer: "synthetic-private-path",
    };
    const life = {
      ...origin,
      inputsAfterSha256,
      passed: true,
      AppOrAgentLaunchRequested: false,
      selectionSha256: write("build-selection", selected),
      startedAtUtc: "2026-10-24T00:00:02.0000000Z",
    };
    const build = {
      ...origin,
      passed: true,
      sourceInputsStable: true,
      naturalBuildExitCode: 0,
      preprocessNaturalExitCode: 0,
      finishedAtUtc: "2026-10-24T00:00:01.0123456Z",
    };
    const images = {
      main: { sha256: binarySha256 },
      expectedBundledMainSha256: binarySha256,
    };
    const verify = () => verifyWindowsBuild(dir, setup, sourceHead);
    write("lifecycle.result", life);
    write("build.result", build);
    write("installed-images", images);
    expect(await verify()).toEqual({
      schemaVersion: 1,
      platform: "windows-x64",
      sourceCommit: sourceHead,
      sourceTree: git("rev-parse", "HEAD^{tree}"),
      binarySha256,
      installerSha256,
      bundleVersion: version,
      builtAt: "2026-10-24T00:00:01.012Z",
    });
    for (const [file, record, change] of [
      ["build.result", build, { sourceHead: "0".repeat(40) }],
      ["build.result", build, { sourceInputsStable: false }],
      ["lifecycle.result", life, { passed: false }],
      ["lifecycle.result", life, { selectionSha256: digest("other") }],
      [
        "installed-images",
        images,
        { main: { sha256: selected.mainImageSha256 } },
      ],
    ]) {
      write(file, { ...record, ...change });
      await expect(verify()).rejects.toThrow();
      write(file, record);
    }
    writeFileSync(setup, "other-installer");
    await expect(verify()).rejects.toThrow();
    writeFileSync(setup, "synthetic-installer");
    const selectionSha256 = write("build-selection", {
      ...selected,
      version: "9999.0.1",
      definitions: { ...selected.definitions, VERSION: "9999.0.1" },
    });
    write("lifecycle.result", { ...life, selectionSha256 });
    await expect(verify()).rejects.toThrow();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
