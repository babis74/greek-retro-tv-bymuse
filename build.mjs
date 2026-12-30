// Builds the standalone bundle GitHub Pages serves:
// assets/app.js + assets/app.css from src/ (React + Tailwind, minified).
// Run with: bun install && bun run build
import tailwind from "bun-plugin-tailwind";

const result = await Bun.build({
  entrypoints: ["./src/main.tsx"],
  outdir: "./assets",
  naming: "app.[ext]",
  minify: true,
  target: "browser",
  define: { "process.env.NODE_ENV": '"production"' },
  plugins: [tailwind],
});

if (!result.success) {
  for (const log of result.logs) console.error(log);
  process.exit(1);
}
for (const output of result.outputs) {
  console.log(output.path, `${(output.size / 1024).toFixed(0)} KB`);
}
