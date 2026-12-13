import type { NextConfig } from "next";
import { execSync } from "node:child_process";
// Build id shown in 설정 and baked into the service worker (scripts/build-sw.mjs uses the same rule).
const buildId = (() => {
  const v = process.env.TUNELY_BUILD_ID || process.env.VERCEL_GIT_COMMIT_SHA;
  if (v) return v.slice(0, 7);
  try {
    return (
      execSync("git rev-parse --short HEAD", {
        stdio: ["ignore", "pipe", "ignore"],
      })
        .toString()
        .trim() || "dev"
    );
  } catch {
    return "dev";
  }
})();
const dev = process.env.NODE_ENV === "development";
const config: NextConfig = {
  output: "export",
  env: { NEXT_PUBLIC_BUILD_ID: buildId },
  images: { unoptimized: true },
  turbopack: { root: process.cwd() },
  ...(dev
    ? {
        async rewrites() {
          return [
            {
              source: "/api/:path*",
              destination: "http://127.0.0.1:8000/api/:path*",
            },
          ];
        },
      }
    : {}),
};
export default config;
