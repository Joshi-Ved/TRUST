import next from "eslint-config-next/core-web-vitals";
import typescript from "eslint-config-next/typescript";

const config = [
  { ignores: [".next/**", "node_modules/**", "coverage/**", "next-env.d.ts", "src/declarations/**", "postcss.config.js"] },
  ...next,
  ...typescript,
  {
    rules: {
      // Errors caught from wallets and platforms have no useful type, so the code reads them as `any` on purpose.
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      // `a ? b() : c()` and `ok && run()` as statements are used throughout for short handlers.
      "@typescript-eslint/no-unused-expressions": "off",
      // These prepare code for the React Compiler, which this app does not use. Turn them on together with it.
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/preserve-manual-memoization": "off",
      "react-hooks/purity": "off",
      "react-hooks/refs": "off",
    },
  },
];

export default config;
