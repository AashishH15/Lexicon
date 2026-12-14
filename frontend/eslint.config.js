import js from "@eslint/js";
import globals from "globals";
import reactPlugin from "eslint-plugin-react";
import reactRefresh from "eslint-plugin-react-refresh";

export default [
  {
    ignores: ["dist/**", "node_modules/**", "src-tauri/target/**"],
  },
  // Match prior ESLint 8 `eslint .` defaults (`*.js` files, ignore unused catch bindings).
  {
    ...js.configs.recommended,
    files: ["**/*.js"],
  },
  {
    ...reactPlugin.configs.flat.recommended,
    files: ["**/*.js"],
  },
  {
    ...reactPlugin.configs.flat["jsx-runtime"],
    files: ["**/*.js"],
  },
  {
    files: ["**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
      },
    },
    settings: {
      react: {
        version: "detect",
      },
    },
    plugins: {
      "react-refresh": reactRefresh,
    },
    rules: {
      "no-unused-vars": ["error", { caughtErrors: "none" }],
    },
  },
];
