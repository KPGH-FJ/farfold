import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  createReadStream,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { readJsonInput } from "./acceptance-receipts.mjs";

const runner = ["corepack", "pnpm", "tauri", "build", "--ci"];
const target = "aarch64-apple-darwin";
const git = (...args) =>
  execFileSync("git", args, { encoding: "utf8", stdio: "pipe" }).trim();
const stamp = ({ dev, ino, size, mtimeMs, ctimeMs }) => [
  dev,
  ino,
  size,
  mtimeMs,
  ctimeMs,
];

function sourceIdentity() {
  assert.ok(
    !git("status", "--porcelain", "--untracked-files=normal"),
    "Build evidence needs a clean committed source checkout.",
  );
  return {
    sourceCommit: git("rev-parse", "HEAD"),
    sourceTree: git("rev-parse", "HEAD^{tree}"),
  };
}

function resourceFile(root, relative, maxSize) {
  const file = join(root, relative);
  assert.equal(realpathSync(file), file, `Linked Qoder resource: ${relative}.`);
  const stat = lstatSync(file);
  assert.ok(
    stat.isFile() && stat.size > 0 && stat.size <= maxSize,
    `Invalid Qoder resource: ${relative}.`,
  );
  return readFileSync(file);
}

function verifyResourceTree(staged, packaged, relative) {
  const expectedDir = join(staged, relative);
  const packagedDir = join(packaged, relative);
  assert.equal(
    realpathSync(expectedDir),
    expectedDir,
    `Linked Qoder directory: ${relative}.`,
  );
  assert.equal(
    realpathSync(packagedDir),
    packagedDir,
    `Linked Qoder directory: ${relative}.`,
  );
  const expected = readdirSync(expectedDir, { withFileTypes: true });
  const actual = new Map(
    readdirSync(packagedDir, { withFileTypes: true }).map((entry) => [
      entry.name,
      entry,
    ]),
  );
  let files = 0;
  for (const item of expected) {
    const entry = actual.get(item.name);
    const path = join(relative, item.name);
    assert.ok(entry, `Missing packaged Qoder resource: ${path}.`);
    if (item.isDirectory() && entry.isDirectory()) {
      files += verifyResourceTree(staged, packaged, path);
    } else {
      assert.ok(
        item.isFile() && entry.isFile(),
        `Invalid Qoder resource: ${path}.`,
      );
      const originalFile = join(staged, path);
      const actualFile = join(packaged, path);
      assert.ok(
        lstatSync(originalFile).size === lstatSync(actualFile).size &&
          readFileSync(originalFile).equals(readFileSync(actualFile)),
        `Packaged Qoder resource differs from staging: ${path}.`,
      );
      files += 1;
    }
  }
  assert.equal(
    actual.size,
    expected.length,
    `Unexpected packaged Qoder resources in ${relative}.`,
  );
  return files;
}

function verifyPackagedQoder(bundle, checkout) {
  const sdkName = "@qoder-ai/qoder-agent-sdk";
  const lock = JSON.parse(
    readFileSync(
      join(checkout, "scripts", "qoder-history-sdk", "package-lock.json"),
      "utf8",
    ),
  );
  const staged = join(realpathSync(checkout), "src-tauri", "resources");
  const packaged = join(realpathSync(bundle), "Contents", "Resources");
  const direct = lock.packages[""].dependencies;
  const sdkVersion = direct[sdkName];
  assert.ok(
    sdkVersion,
    "The Qoder history SDK is missing from the dependency lock.",
  );
  function matchingResource(relative, maxSize) {
    const original = resourceFile(staged, relative, maxSize);
    const actual = resourceFile(packaged, relative, maxSize);
    assert.ok(
      actual.equals(original),
      `Packaged Qoder resource differs from staging: ${relative}.`,
    );
    return actual;
  }
  for (const [name, version] of Object.entries(direct)) {
    const file = join(
      "qoder-history-sdk",
      "node_modules",
      name,
      "package.json",
    );
    const manifest = JSON.parse(matchingResource(file, 64 * 1024));
    assert.equal(manifest.name, name, `Unexpected identity in ${file}.`);
    assert.equal(manifest.version, version, `Unexpected version in ${file}.`);
    assert.equal(
      version,
      lock.packages[`node_modules/${name}`].version,
      `Unexpected locked version in ${file}.`,
    );
    if (name === sdkName) {
      assert.equal(
        manifest.type,
        "module",
        `Unexpected module type in ${file}.`,
      );
      assert.equal(
        manifest.exports?.["."]?.default,
        "./dist/index.js",
        `Unexpected public entry in ${file}.`,
      );
    }
  }
  const entry = matchingResource(
    join("qoder-history-sdk", "node_modules", sdkName, "dist", "index.js"),
    1024 * 1024,
  );
  return {
    qoderHistorySdkVersion: sdkVersion,
    qoderHistoryResourceFiles: verifyResourceTree(
      staged,
      packaged,
      join("qoder-history-sdk", "node_modules"),
    ),
    qoderHistoryEntrySha256: createHash("sha256").update(entry).digest("hex"),
  };
}

function macOSVersionParts(version) {
  const match = /^(\d{1,5})\.(\d{1,5})(?:\.(\d{1,5}))?$/.exec(version);
  assert.ok(match, "Invalid macOS minimum system version in the package.");
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

export function verifyPackagedIdentity(
  bundle,
  executable,
  versions,
  manifest,
  checkout = process.cwd(),
) {
  const info = join(bundle, "Contents", "Info.plist");
  const plist = (key) =>
    execFileSync("/usr/libexec/PlistBuddy", ["-c", `Print ${key}`, info], {
      encoding: "utf8",
      stdio: "pipe",
    }).trim();
  assert.equal(
    plist("CFBundleIdentifier"),
    "ai.farfold.desktop",
    "Unexpected Farfold bundle identity.",
  );
  assert.equal(
    plist("CFBundleExecutable"),
    "farfold",
    "The package launches a different executable.",
  );
  const bundleVersion = plist("CFBundleShortVersionString");
  assert.equal(
    bundleVersion,
    versions.marketing,
    "Packaged Farfold version differs from the source configuration.",
  );
  assert.equal(
    plist("CFBundleVersion"),
    versions.build,
    "The package build version differs from the source configuration.",
  );
  const architecture = execFileSync("/usr/bin/lipo", ["-archs", executable], {
    encoding: "utf8",
    stdio: "pipe",
  }).trim();
  assert.equal(architecture, "arm64", "The packaged executable is not arm64.");

  const minimumSystemVersion = plist("LSMinimumSystemVersion");
  const build = execFileSync(
    "/usr/bin/xcrun",
    ["vtool", "-show-build", executable],
    {
      encoding: "utf8",
      stdio: "pipe",
    },
  );
  const macOSBuilds = [
    ...build.matchAll(
      /^[ \t]*platform[ \t]+MACOS[ \t]*\r?\n[ \t]*minos[ \t]+([\d.]+)[ \t]*$/gm,
    ),
  ];
  assert.equal(
    macOSBuilds.length,
    1,
    "The packaged executable must have exactly one macOS deployment version.",
  );
  const executableMinimumSystemVersion = macOSBuilds[0][1];
  const declared = macOSVersionParts(minimumSystemVersion);
  assert.deepEqual(
    declared,
    macOSVersionParts(versions.minimum),
    "The package minimum macOS version differs from the source configuration.",
  );
  const linked = macOSVersionParts(executableMinimumSystemVersion);
  const difference = declared
    .map((part, index) => part - linked[index])
    .find((part) => part !== 0);
  assert.ok(
    (difference ?? 0) >= 0,
    `The bundle declares macOS ${minimumSystemVersion} but the executable requires ${executableMinimumSystemVersion}.`,
  );

  const packagedManifest = readFileSync(
    join(bundle, "Contents", "Resources", "release-manifest.json"),
  );
  assert.ok(
    packagedManifest.equals(manifest),
    "The packaged release manifest differs from the source file.",
  );
  return {
    ...verifyPackagedQoder(bundle, checkout),
    bundleVersion,
    minimumSystemVersion,
    executableMinimumSystemVersion,
    releaseManifestSha256: createHash("sha256")
      .update(packagedManifest)
      .digest("hex"),
  };
}

// Only typed package identity fields may leave the build runner. Do not
// forward path names, tool diagnostics or extra metadata from manifests.
export function publicBuildRecord(record) {
  const fields = {};
  for (const [keys, pattern] of [
    [["sourceCommit", "sourceTree"], /^[0-9a-f]{40}$/],
    [
      ["binarySha256", "releaseManifestSha256", "qoderHistoryEntrySha256"],
      /^[0-9a-f]{64}$/,
    ],
    [
      [
        "bundleVersion",
        "minimumSystemVersion",
        "executableMinimumSystemVersion",
        "qoderHistorySdkVersion",
      ],
      /^\d{1,6}(?:\.\d{1,6}){1,3}$/,
    ],
    [["builtAt"], /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/],
  ]) {
    for (const key of keys) {
      assert.ok(
        typeof record[key] === "string" && pattern.test(record[key]),
        "Invalid package identity field.",
      );
      fields[key] = record[key];
    }
  }
  const { schemaVersion, platform, qoderHistoryResourceFiles } = record;
  assert.ok(
    schemaVersion === 1 &&
      platform === "macos-arm64" &&
      Number.isSafeInteger(qoderHistoryResourceFiles) &&
      qoderHistoryResourceFiles > 0,
    "Invalid package record.",
  );
  return { schemaVersion, platform, qoderHistoryResourceFiles, ...fields };
}

// The hosted InstallLifecycle job never starts the app. Bind its installer
// and post-NSIS image to the checkout without treating them as UI evidence.
export async function verifyWindowsBuild(directory, installer, sourceCommit) {
  assert.match(sourceCommit, /^[a-f0-9]{40}$/);
  const sourceTree = git("rev-parse", "--verify", sourceCommit + "^{tree}");
  assert.match(sourceTree, /^[a-f0-9]{40}$/);
  const config = JSON.parse(
    git("show", sourceCommit + ":src-tauri/tauri.conf.json"),
  );
  const read = (name, digest) =>
    readJsonInput(join(directory, name + ".json"), digest);
  const { value: selected, sha256 } = await read("build-selection", true);
  const build = await read("build.result");
  const lifecycle = await read("lifecycle.result");
  const images = await read("installed-images");
  for (const item of [selected, build, lifecycle]) {
    assert.equal(item.sourceHead, sourceCommit);
    assert.equal(item.scope, "InstallLifecycle");
  }
  assert.equal(lifecycle.selectionSha256, sha256);
  assert.equal(build.passed, true);
  assert.equal(build.naturalBuildExitCode, 0);
  assert.equal(build.preprocessNaturalExitCode, 0);
  assert.equal(build.sourceInputsStable, true);
  assert.equal(lifecycle.passed, true);
  assert.equal(lifecycle.AppOrAgentLaunchRequested, false);
  assert.equal(lifecycle.inputsAfterSha256, selected.inputsAfterSha256);
  const initial = await read("inputs-before", true);
  const final = await read("inputs-after", true);
  assert.equal(initial.sha256, selected.inputsBeforeSha256);
  assert.equal(final.sha256, selected.inputsAfterSha256);
  assert.deepEqual(initial.value, final.value);
  assert.equal(selected.identifier, "ai.farfold.desktop");
  assert.equal(selected.identifier, config.identifier);
  assert.equal(selected.version, config.version);
  assert.match(selected.version, /^\d{1,6}(?:\.\d{1,6}){2}$/);
  assert.equal(selected.definitions.PRODUCTNAME, "Farfold");
  assert.equal(selected.definitions.BUNDLEID, selected.identifier);
  assert.equal(selected.definitions.VERSION, selected.version);
  assert.equal(selected.definitions.MAINBINARYNAME, "farfold");
  assert.equal(selected.definitions.ARCH, "x64");
  assert.equal(selected.definitions.INSTALLMODE, "currentUser");
  const binarySha256 = selected.bundledMainImageSha256;
  assert.match(binarySha256, /^[0-9a-f]{64}$/);
  assert.equal(images.main.sha256, binarySha256);
  assert.equal(images.expectedBundledMainSha256, binarySha256);
  const before = lstatSync(installer);
  assert.ok(before.isFile() && before.size > 0 && before.size <= 1024 ** 3);
  assert.equal(realpathSync(installer), resolve(installer));
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(installer)) hash.update(chunk);
  assert.deepEqual(stamp(lstatSync(installer)), stamp(before));
  const installerSha256 = hash.digest("hex");
  assert.equal(installerSha256, selected.installerSha256);
  assert.match(
    build.finishedAtUtc,
    /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3,7}Z$/,
  );
  const builtAt = new Date(build.finishedAtUtc).toISOString();
  assert.ok(Date.parse(builtAt) <= Date.parse(lifecycle.startedAtUtc));
  return {
    schemaVersion: 1,
    platform: "windows-x64",
    sourceCommit,
    sourceTree,
    binarySha256,
    installerSha256,
    bundleVersion: selected.version,
    builtAt,
  };
}

async function recordMacBuild(source) {
  assert.ok(
    process.platform === "darwin" && process.arch === "arm64",
    "This build recorder packages the macOS arm64 candidate.",
  );
  const config = JSON.parse(readFileSync("src-tauri/tauri.conf.json", "utf8"));
  const platformConfigPath = "src-tauri/tauri.macos.conf.json";
  const platformConfig = existsSync(platformConfigPath)
    ? JSON.parse(readFileSync(platformConfigPath, "utf8"))
    : {};
  const macOSConfig = {
    ...config.bundle?.macOS,
    ...platformConfig.bundle?.macOS,
  };
  const versions = {
    marketing: config.version,
    build: config.bundle?.macOS?.bundleVersion ?? config.version,
    minimum: Object.hasOwn(macOSConfig, "minimumSystemVersion")
      ? macOSConfig.minimumSystemVersion
      : "10.13",
  };
  const manifest = readFileSync("src-tauri/resources/release-manifest.json");
  assert.equal(
    JSON.parse(manifest).version,
    versions.marketing,
    "The release manifest and package configuration declare different versions.",
  );
  const metadata = JSON.parse(
    execFileSync(
      "cargo",
      [
        "metadata",
        "--format-version=1",
        "--no-deps",
        "--locked",
        "--manifest-path",
        "src-tauri/Cargo.toml",
      ],
      { encoding: "utf8", stdio: "pipe" },
    ),
  );
  const bundle = join(
    metadata.target_directory,
    target,
    "release",
    "bundle",
    "macos",
    "Farfold.app",
  );
  const executable = join(bundle, "Contents", "MacOS", "farfold");
  const previous = existsSync(executable) ? stamp(lstatSync(executable)) : null;
  const [program, ...args] = runner;
  execFileSync(
    program,
    [...args, "--target", target, "--bundles", "app", "--", "--locked"],
    { stdio: "ignore" },
  );
  const packaged = lstatSync(executable);
  assert.ok(
    packaged.isFile() && packaged.size > 0,
    "Packaged Farfold executable unavailable.",
  );
  assert.notDeepEqual(
    stamp(packaged),
    previous,
    "Build did not refresh the expected packaged executable.",
  );
  const identity = verifyPackagedIdentity(
    bundle,
    executable,
    versions,
    manifest,
  );
  execFileSync(
    "/usr/bin/codesign",
    ["--verify", "--strict", "--deep", bundle],
    { stdio: "ignore" },
  );
  const hash = createHash("sha256");
  for await (const bytes of createReadStream(executable)) hash.update(bytes);
  assert.deepEqual(
    stamp(lstatSync(executable)),
    stamp(packaged),
    "Packaged executable changed while recording evidence.",
  );
  assert.deepEqual(
    sourceIdentity(),
    source,
    "Committed source changed during the build.",
  );
  return publicBuildRecord({
    schemaVersion: 1,
    ...source,
    ...identity,
    binarySha256: hash.digest("hex"),
    platform: "macos-arm64",
    builtAt: new Date().toISOString(),
  });
}

async function main([output, ...extra]) {
  const windows = extra.length === 3 && extra[0] === "--windows";
  assert.ok(
    output && (!extra.length || windows),
    "Use record-delivery-build.mjs <new-build-report.json> [--windows <lifecycle-dir> <installer.exe>].",
  );
  const report = resolve(output);
  assert.ok(!existsSync(report), "Build report already exists.");
  const source = sourceIdentity();
  const result = windows
    ? await verifyWindowsBuild(extra[1], extra[2], source.sourceCommit)
    : await recordMacBuild(source);
  if (windows) assert.deepEqual(sourceIdentity(), source);
  writeFileSync(report, `${JSON.stringify(result, null, 2)}\n`, {
    flag: "wx",
    mode: 0o600,
  });
  console.log("Build evidence recorded.");
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    await main(process.argv.slice(2));
  } catch {
    console.error(
      "Build verification failed. Check the package and source locally.",
    );
    process.exitCode = 1;
  }
}
