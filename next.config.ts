import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // E2E builds into its own directory so a run never overwrites a developer's running `next dev`.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  // Tailwind v4 is configured through the installed adapter. Keep Webpack available for the
  // isolated Playwright build; the adapter is also a compatible Webpack loader.
  webpack: (config) => {
    config.module.rules.push({
      test: /globals\.css$/,
      use: [
        {
          loader: require.resolve("@tailwindcss/turbopack"),
          options: { base: process.cwd(), optimize: true },
        },
      ],
    });
    return config;
  },
};

export default nextConfig;
