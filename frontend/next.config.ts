import path from "path";
import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Pin the workspace root to the monorepo (the app imports the shared Big Data engines from services/analytics).
  turbopack: { root: path.resolve(__dirname, "..") },
};

export default nextConfig;
