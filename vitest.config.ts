import { mergeConfig } from "vite";
import { configDefaults, defineConfig } from "vitest/config";
import viteConfig from "./vite.config.ts";

export default mergeConfig(
  viteConfig,
  defineConfig({
    test: {
      // Bundle the locked icon and Markdown dependency trees once instead
      // of resolving their modules in each isolated worker. Keep the actual
      // renderers, application imports, mocks and time limits intact.
      deps: {
        optimizer: {
          ssr: {
            enabled: true,
            include: ["@phosphor-icons/react", "react-markdown", "remark-gfm"],
          },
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
