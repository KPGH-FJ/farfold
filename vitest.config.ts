import { mergeConfig } from "vite";
import { configDefaults, defineConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      // The icon entry imports more than 1,500 modules. Bundle the locked
      // dependency once so cold component imports do not repeat that file I/O
      // in every test worker. Keep real icons, mocks and time limits intact.
      deps: {
        optimizer: {
          ssr: { enabled: true, include: ["@phosphor-icons/react"] },
        },
      },
      // Research downloads and frozen evidence are not Farfold test inputs.
      include: [
        "src/**/*.{test,spec}.?(c|m)[jt]s?(x)",
        "scripts/**/*.{test,spec}.?(c|m)[jt]s?(x)",
      ],
      // The standalone design prototype uses its own Node test runner.
      exclude: [...configDefaults.exclude, "src-tauri/target/**", ".design/**"],
    },
  }),
);
