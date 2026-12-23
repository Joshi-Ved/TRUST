import os from "os";
import path from "path";
import type { NextConfig } from "next";

// `next dev` refuses its own scripts to any host but localhost, which leaves the page rendered but dead (no button
// works, including "Connect wallet"). Allow this machine's own addresses, plus DEV_ORIGINS for tunnels.
const devHosts = [
  "127.0.0.1",
  ...Object.values(os.networkInterfaces()).flatMap((list) => (list ?? []).filter((i) => i.family === "IPv4").map((i) => i.address)),
  ...(process.env.DEV_ORIGINS ?? "").split(",").map((h) => h.trim()).filter(Boolean),
];

const nextConfig: NextConfig = {
  // The repo has several lockfiles; without this Next guesses the root.
  turbopack: { root: path.resolve(__dirname) },
  allowedDevOrigins: [...new Set(devHosts)],
  agentRules: false,
  poweredByHeader: false,
  serverExternalPackages: ["@duckdb/node-api", "@duckdb/node-bindings"],
  // proxy.ts sees every request, and Next cuts bodies it buffers there at 10 MB. Dataset uploads may be 50 MB.
  experimental: { proxyClientMaxBodySize: "52mb" },
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Cross-Origin-Opener-Policy", value: "same-origin-allow-popups" },
        ...(process.env.NODE_ENV === "production" ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
      ],
    },
  ],
};

export default nextConfig;
