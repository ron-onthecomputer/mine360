// Shared flat ESLint config for every Mine360 package and app.
import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import reactRefresh from "eslint-plugin-react-refresh";
import globals from "globals";
import tseslint from "typescript-eslint";

const ignores = {
  ignores: ["**/dist/**", "**/dev-dist/**", "**/coverage/**", "**/playwright-report/**", "**/test-results/**"],
};

/** Base config for TypeScript packages without React. */
export const base = tseslint.config(ignores, js.configs.recommended, ...tseslint.configs.recommended, {
  languageOptions: {
    ecmaVersion: 2023,
    globals: { ...globals.browser, ...globals.node },
  },
  rules: {
    "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_" }],
    "@typescript-eslint/consistent-type-imports": ["error", { fixStyle: "inline-type-imports" }],
  },
});

/** Config for React packages and Vite apps. */
export const react = tseslint.config(...base, {
  files: ["**/*.{ts,tsx}"],
  plugins: {
    "react-hooks": reactHooks,
    "react-refresh": reactRefresh,
  },
  rules: {
    ...reactHooks.configs.recommended.rules,
    "react-refresh/only-export-components": ["warn", { allowConstantExport: true }],
  },
});

export default base;
