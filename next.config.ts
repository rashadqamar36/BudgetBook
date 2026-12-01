import type { NextConfig } from "next";

/**
 * BudgetBook is a client-rendered, offline-first app: data lives in IndexedDB on the
 * device and syncs with Supabase. A static export gives one HTML file per screen,
 * which the service worker precaches so the app opens with no connection.
 * Security headers are set by the host (vercel.json), since static exports cannot.
 */
const nextConfig: NextConfig = {
  output: "export",
  trailingSlash: true,
  images: { unoptimized: true },
  reactStrictMode: true,
  poweredByHeader: false,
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
