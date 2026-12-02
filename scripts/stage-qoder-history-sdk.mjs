import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// The history reader uses macOS process and filesystem confinement.
if (process.platform !== "darwin") process.exit(0);

const specification = fileURLToPath(
  new URL("./qoder-history-sdk/", import.meta.url),
);
const resource = fileURLToPath(
  new URL("../src-tauri/resources/qoder-history-sdk/", import.meta.url),
);
const dependencies = JSON.parse(
  readFileSync(join(specification, "package.json"), "utf8"),
).dependencies;
const staging = mkdtempSync(join(dirname(resource), ".qoder-history-stage-"));

function install(mode) {
  const result = spawnSync(
    "npm",
    [
      "ci",
      mode,
      "--ignore-scripts",
      "--omit=dev",
      "--bin-links=false",
      "--no-audit",
      "--no-fund",
      "--fetch-retries=0",
      "--fetch-timeout=15000",
      "--registry=https://registry.npmjs.org/",
    ],
    { cwd: staging, stdio: "inherit", timeout: 60_000 },
  );
  if (result.error) throw result.error;
  return result.status === 0;
}

try {
  for (const file of ["package.json", "package-lock.json"]) {
    copyFileSync(join(specification, file), join(staging, file));
  }
  if (!install("--offline") && !install("--prefer-offline")) {
    throw new Error(
      "Could not install the locked Qoder history SDK dependencies.",
    );
  }

  const modules = join(staging, "node_modules");
  for (const [name, version] of Object.entries(dependencies)) {
    const manifest = JSON.parse(
      readFileSync(join(modules, name, "package.json"), "utf8"),
    );
    if (manifest.name !== name || manifest.version !== version) {
      throw new Error(`Unexpected package identity for ${name}.`);
    }
  }

  const destination = join(resource, "node_modules");
  const previous = join(staging, "previous-node_modules");
  if (existsSync(destination)) {
    if (!lstatSync(destination).isDirectory()) {
      throw new Error("Invalid Qoder history SDK resource directory.");
    }
    renameSync(destination, previous);
  }
  try {
    renameSync(modules, destination);
  } catch (error) {
    if (existsSync(previous)) renameSync(previous, destination);
    throw error;
  }
} finally {
  rmSync(staging, { force: true, recursive: true });
}
