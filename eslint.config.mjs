import next from "eslint-config-next/core-web-vitals";
import tseslint from "typescript-eslint";
import prettier from "eslint-config-prettier";
import playwright from "eslint-plugin-playwright";

export default tseslint.config(
  {
    ignores: [
      ".next/**",
      "node_modules/**",
      "drizzle/**",
      "design-reference/**",
      "test-results/**",
      ".vitest/**",
      "next-env.d.ts",
      // The documentation site is its own package with its own build output.
      "website/dist/**",
      "website/.astro/**",
      "website/node_modules/**",
    ],
  },

  ...next,
  ...tseslint.configs.recommended,

  {
    rules: {
      // An unused name is a mistake, unless it starts with an underscore.
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
      // The whole product depends on values whose shape the property type
      // decides at run time. `unknown` is the honest type; `any` is not.
      "@typescript-eslint/no-explicit-any": "error",
      "no-console": ["warn", { allow: ["warn", "error"] }],
      eqeqeq: ["error", "smart"],

      // `refs`, from eslint-config-next 16, reads dnd-kit's useSortable()
      // result as if it were a ref object, so every board component reports a
      // false positive.
      "react-hooks/refs": "off",
    },
  },

  {
    files: ["e2e/**/*.ts"],
    ...playwright.configs["flat/recommended"],
    rules: {
      ...playwright.configs["flat/recommended"].rules,
      // A spec waits for an event, never a time. The few waits that have no
      // event, as a drag's animation, say why on their own line.
      "playwright/no-wait-for-timeout": "error",
      "playwright/no-conditional-in-test": "off",
    },
  },

  // The `test` of e2e/helpers.ts fails a test whose page threw an error.
  // Playwright's own lets it pass unseen, so only the helper may import it.
  {
    files: ["e2e/**/*.ts"],
    ignores: ["e2e/helpers.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: ["@playwright/test", "playwright/test"].map((name) => ({
            name,
            importNames: ["test", "default"],
            message: "Import test from ./helpers: it fails a test whose page threw an error.",
          })),
        },
      ],
    },
  },

  // The promo recorder draws a page for a screen capture, not a Next page, so
  // next/image has nothing to optimise there.
  {
    files: ["scripts/promo/**"],
    rules: { "@next/next/no-img-element": "off" },
  },

  {
    files: [
      "src/db/seed.ts",
      "scripts/**/*.mjs",
      "website/scripts/**/*.mjs",
      "examples/**/*.mjs",
      "e2e/**/*.ts",
    ],
    rules: { "no-console": "off" },
  },

  // Formatting belongs to Prettier. This must stay last.
  prettier,
);
