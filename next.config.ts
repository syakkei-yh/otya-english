import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "standalone",
  // Localhost loopback server inside Electron: skip gzip/brotli CPU overhead on every response
  compress: false,
  poweredByHeader: false,
  productionBrowserSourceMaps: false,
  images: {
    unoptimized: true,
  },
  outputFileTracingExcludes: {
    "*": [
      "standalone-bundle/**",
      "build-resources/**",
      "docs/**",
      "extensions/**",
      "electron/**",
      ".git/**",
      "dist/mac*/**",
      "dist/win-unpacked/**",
      "dist/*.dmg",
      "dist/*.exe",
      "dist/*.blockmap",
      "dist/*.yml",
      "dist/*.yaml",
      "node_modules/sharp/**",
      "node_modules/@img/**",
      "node_modules/typescript/**",
      "node_modules/eslint/**",
      "node_modules/electron/**",
      "node_modules/electron-builder/**",
    ],
  },
  cacheComponents: true,
  partialPrefetching: true,
  async headers() {
    const assetCache = [
      {
        key: "Cache-Control",
        value: "public, max-age=86400, stale-while-revalidate=604800",
      },
    ];
    return [
      { source: "/otya-icon.png", headers: assetCache },
      { source: "/otya-logo-square.png", headers: assetCache },
      { source: "/otya-logo-wide.png", headers: assetCache },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
