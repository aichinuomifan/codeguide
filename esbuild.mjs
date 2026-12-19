// esbuild-wasm provides the same bundler API without depending on a platform-specific
// native service process. This keeps `npm run build` reliable in sandboxed environments.
import * as esbuild from "esbuild-wasm";

await esbuild.initialize({});

const watch = process.argv.includes("--watch");

const common = {
  bundle: true,
  sourcemap: true,
  minify: false,
  logLevel: "info",
  external: ["vscode"]
};

const builds = [
  {
    ...common,
    entryPoints: ["src/extension.ts"],
    outfile: "dist/extension.js",
    platform: "node",
    format: "cjs",
    target: "node20"
  },
  {
    ...common,
    entryPoints: ["src/webview/main.ts"],
    outfile: "dist/webview.js",
    platform: "browser",
    format: "iife",
    target: "es2022"
  }
];

if (watch) {
  const contexts = await Promise.all(builds.map((options) => esbuild.context(options)));
  await Promise.all(contexts.map((context) => context.watch()));
  console.log("CodeGuide watch mode started");
  process.on("SIGINT", async () => {
    await Promise.all(contexts.map((context) => context.dispose()));
    esbuild.stop();
    process.exit(0);
  });
} else {
  try {
    await Promise.all(builds.map((options) => esbuild.build(options)));
  } finally {
    esbuild.stop();
  }
}
