import type { Config } from "tailwindcss";

const token = (name: string) => `rgb(var(--${name}) / <alpha-value>)`;

const config: Config = {
  content: ["./components/**/*.{ts,tsx}", "./app/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        ground: token("ground"),
        panel: token("panel"),
        well: token("well"),
        line: token("line"),
        ink: { DEFAULT: token("ink"), soft: token("ink-soft") },
        flame: { DEFAULT: token("flame"), deep: token("flame-deep") },
        marine: token("marine"),
        good: token("good"),
        warn: token("warn"),
        bad: token("bad"),
      },
      fontFamily: {
        sans: ["Archivo Variable", "system-ui", "sans-serif"],
        mono: ["ui-monospace", "SF Mono", "Cascadia Mono", "Consolas", "monospace"],
      },
      borderRadius: { DEFAULT: "3px", lg: "6px" },
    },
  },
  plugins: [],
};

export default config;
