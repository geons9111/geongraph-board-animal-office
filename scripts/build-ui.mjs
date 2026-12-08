#!/usr/bin/env node
/**
 * Bundle ui/src/main.ts + ui/src/styles.css into a single self-contained
 * CSP-compliant HTML file: dist/app.html (zero external CDN requests).
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, "..");

const entryTs = path.join(ROOT, "ui", "src", "main.ts");
const stylesCss = path.join(ROOT, "ui", "src", "styles.css");
const wikiDir = path.join(ROOT, "wiki");
const distDir = path.join(ROOT, "dist");
const outHtml = path.join(distDir, "app.html");

function loadWikiPages() {
  const pages = [];
  if (fs.existsSync(wikiDir)) {
    const order = ["Operations-Commands.md", "Home.md"];
    const files = fs
      .readdirSync(wikiDir)
      .filter((f) => f.endsWith(".md"))
      .sort((a, b) => {
        const ia = order.indexOf(a);
        const ib = order.indexOf(b);
        if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        return a.localeCompare(b);
      });
    for (const f of files) {
      pages.push({
        id: f.replace(/\.md$/i, ""),
        filename: f,
        title: f === "Operations-Commands.md" ? "운영·관리 명령" : f === "Home.md" ? "Wiki 홈 · 구성" : f.replace(/\.md$/i, ""),
        markdown: fs.readFileSync(path.join(wikiDir, f), "utf8"),
      });
    }
  }
  return pages;
}

async function run() {
  const wikiPages = loadWikiPages();
  const result = await build({
    entryPoints: [entryTs],
    bundle: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: ["es2022"],
    charset: "utf8",
    minify: true,
    legalComments: "none",
    define: {
      "process.env.NODE_ENV": '"production"',
      __GEONGRAPH_WIKI_PAGES__: JSON.stringify(wikiPages),
    },
  });

  if (!result.outputFiles || result.outputFiles.length === 0) {
    throw new Error("esbuild produced no output.");
  }

  const jsCode = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const cssCode = fs.readFileSync(stylesCss, "utf8").replace(/<\/style/gi, "<\\/style");

  const html = `<!DOCTYPE html>
<html lang="ko" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>geonGraph 상황판</title>
  <style>
${cssCode}
  </style>
</head>
<body>
  <div id="app">
    <div class="loading-shell">
      <div class="spinner" aria-hidden="true"></div>
      <div>geonGraph 상황판 연결 중...</div>
    </div>
  </div>
  <script type="module">
${jsCode}
  </script>
</body>
</html>
`;

  fs.mkdirSync(distDir, { recursive: true });
  fs.writeFileSync(outHtml, html, "utf8");
  const bytes = Buffer.byteLength(html, "utf8");
  console.log(`[build-ui] Wrote ${outHtml} (${bytes} bytes, ${(bytes / 1024).toFixed(1)} KiB)`);
}

run().catch((err) => {
  console.error("[build-ui] Failed:", err);
  process.exit(1);
});
