/**
 * Built-in Wiki viewer tab for geonGraph Board Village.
 * Renders bundled wiki/*.md pages (Operations-Commands.md, Home.md) with
 * headings, tables, and 1-click copyable command blocks (zero external CDN).
 */

export interface WikiPage {
  id: string;
  filename: string;
  title: string;
  markdown: string;
}

declare const __GEONGRAPH_WIKI_PAGES__: WikiPage[] | undefined;

export function getBundledWikiPages(): WikiPage[] {
  try {
    return Array.isArray(__GEONGRAPH_WIKI_PAGES__) ? __GEONGRAPH_WIKI_PAGES__ : [];
  } catch {
    return [];
  }
}

function esc(v: unknown): string {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatInline(raw: string): string {
  let s = esc(raw);
  s = s.replace(/`([^`]+)`/g, '<code class="mono wiki-inline-code">$1</code>');
  s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  return s;
}

function renderMarkdownToHtml(md: string): string {
  const lines = String(md || "").replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  let i = 0;
  let codeIdx = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    const fenceMatch = line.match(/^```(\S*)/);
    if (fenceMatch) {
      const lang = fenceMatch[1] || "text";
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      i += 1; // skip closing ```
      const codeText = codeLines.join("\n");
      const cid = `gg-wiki-code-${codeIdx++}`;
      out.push(`
        <div class="wiki-code-wrap">
          <div class="row-between wiki-code-head">
            <span class="mono tiny muted">${esc(lang)}</span>
            <button class="btn btn-xs btn-primary" data-wiki-copy="${cid}">명령 복사</button>
          </div>
          <pre class="code-box" id="${cid}">${esc(codeText)}</pre>
        </div>
      `);
      continue;
    }

    // Markdown table
    if (line.trim().startsWith("|") && i + 1 < lines.length && /^\s*\|[\s:-|]+\|\s*$/.test(lines[i + 1])) {
      const parseCells = (ln: string) =>
        ln
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((c) => c.trim());
      const headers = parseCells(line);
      i += 2;
      const bodyRows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith("|")) {
        bodyRows.push(parseCells(lines[i]));
        i += 1;
      }
      out.push(`
        <div class="table-wrap">
          <table>
            <thead><tr>${headers.map((h) => `<th>${formatInline(h)}</th>`).join("")}</tr></thead>
            <tbody>
              ${bodyRows.map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join("")}</tr>`).join("")}
            </tbody>
          </table>
        </div>
      `);
      continue;
    }

    // Headings
    const hMatch = line.match(/^(#{1,4})\s+(.+)$/);
    if (hMatch) {
      const lvl = hMatch[1].length;
      const text = hMatch[2];
      const cls = lvl === 1 ? "title-lg" : lvl === 2 ? "title-md" : "title-sm";
      const anchor = `wiki-sec-${out.length}`;
      out.push(`<h${Math.min(lvl + 1, 4)} id="${anchor}" class="${cls} wiki-h">${formatInline(text)}</h${Math.min(lvl + 1, 4)}>`);
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^---+$/.test(line.trim())) {
      out.push(`<hr class="wiki-hr" />`);
      i += 1;
      continue;
    }

    // Blockquote
    if (line.trim().startsWith("> ")) {
      out.push(`<div class="banner">${formatInline(line.trim().slice(2))}</div>`);
      i += 1;
      continue;
    }

    // Unordered list
    if (/^\s*-\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*-\s+/.test(lines[i])) {
        items.push(`<li>${formatInline(lines[i].replace(/^\s*-\s+/, ""))}</li>`);
        i += 1;
      }
      out.push(`<ul class="wiki-list">${items.join("")}</ul>`);
      continue;
    }

    if (!line.trim()) {
      i += 1;
      continue;
    }

    out.push(`<p class="wiki-p">${formatInline(line)}</p>`);
    i += 1;
  }

  return out.join("\n");
}

export function renderWikiTab(activePageId: string): string {
  const pages = getBundledWikiPages();
  if (!pages.length) {
    return `
      <div class="pm-tab-stack" data-sec="pm-wiki">
        <section class="card">
          <h2 class="title-md">📖 운영 Wiki</h2>
          <div class="muted">번들된 Wiki 문서가 없습니다. <code>wiki/*.md</code> 작성 후 <code>npm run build</code>를 실행해 주세요.</div>
        </section>
      </div>
    `;
  }

  const active = pages.find((p) => p.id === activePageId) || pages[0];
  const pageBtns = pages
    .map(
      (p) =>
        `<button class="wb-nav-item ${p.id === active.id ? "active" : ""}" data-wiki-page="${esc(p.id)}">
          <span>📄 ${esc(p.title)}</span>
          <span class="mono tiny muted">${esc(p.filename)}</span>
        </button>`
    )
    .join("");

  const renderedHtml = renderMarkdownToHtml(active.markdown);
  const tocMatches = [...renderedHtml.matchAll(/<h3 id="(wiki-sec-\d+)"[^>]*>(.*?)<\/h3>/g)];
  const tocLinks = tocMatches
    .map(
      (m) =>
        `<a class="wiki-toc-link" href="#${esc(m[1])}">${m[2].replace(/<[^>]+>/g, "")}</a>`
    )
    .join("");

  return `
    <div class="pm-tab-stack" data-sec="pm-wiki">
      <div class="wb-split-wiki">
        <aside class="card wiki-toc-panel">
          <h2 class="title-sm">📖 Wiki 페이지</h2>
          <div class="wb-nav-list">${pageBtns}</div>
          ${
            tocLinks
              ? `<div class="wiki-toc-group"><div class="title-sm" style="margin-top:8px;">빠른 목차</div><nav class="wiki-toc-nav">${tocLinks}</nav></div>`
              : ""
          }
          <div class="mono tiny muted break-all" style="margin-top:8px;">~/.gemini/config/plugins/geongraph-board/wiki/${esc(active.filename)}</div>
        </aside>

        <section class="card">
          <div class="wiki-body">
            ${renderedHtml}
          </div>
        </section>
      </div>
    </div>
  `;
}
