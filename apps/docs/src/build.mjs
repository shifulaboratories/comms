#!/usr/bin/env node
// Builds the Comms docs into static HTML in apps/docs/out.
//
//   node src/build.mjs            build, and fail on any broken link or image
//   node src/build.mjs --serve    build, then serve out/ on http://localhost:3002
//
// Every page is a Markdown file elsewhere in the repo (see site.mjs), so the
// docs stay readable on GitHub and there is one copy of each guide. Links are
// relative, so the output works from any path or host: Cloudflare static
// assets, GitHub Pages, a subfolder of the marketing site, or file://.

import { createServer } from 'node:http';
import { cp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, extname, join, normalize, posix, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Marked } from 'marked';
import { nav, site } from './site.mjs';
import { envToMarkdown } from './env.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const appDir = resolve(here, '..');
const repoRoot = resolve(appDir, '../..');
const outDir = join(appDir, 'out');

const pages = nav.flatMap((group) => group.pages.map((p) => ({ ...p, section: group.section })));
const bySource = new Map(pages.map((p) => [normalize(p.file), p]));
const problems = [];

// ---------------------------------------------------------------- helpers

export function slugify(text) {
  // GitHub's heading anchors: lowercase, drop punctuation, spaces to hyphens.
  return text
    .toLowerCase()
    .replace(/<[^>]+>/g, '')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

function escapeHtml(s) {
  return s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
}

function plain(tokens) {
  return (tokens ?? []).map((t) => (t.tokens ? plain(t.tokens) : (t.text ?? t.raw ?? ''))).join('');
}

const isExternal = (href) => /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(href);

// ---------------------------------------------------------------- rendering

function renderPage(page, markdown) {
  const sourceDir = posix.dirname(page.file);
  const headings = [];
  const usedIds = new Map();
  const ids = new Set();
  const links = [];
  const images = [];

  const uniqueId = (text) => {
    const base = slugify(text) || 'section';
    const n = usedIds.get(base) ?? 0;
    usedIds.set(base, n + 1);
    const id = n ? `${base}-${n}` : base;
    ids.add(id);
    return id;
  };

  // Turn a link written for GitHub into one that works on this site.
  const rewrite = (href, kind) => {
    if (!href || isExternal(href) || href.startsWith('#')) return href;
    const [pathPart, hash = ''] = href.split('#');
    const target = posix.normalize(posix.join(sourceDir, decodeURIComponent(pathPart)));
    if (target.startsWith('..')) {
      problems.push(`${page.file}: link leaves the repo: ${href}`);
      return href;
    }
    const linked = bySource.get(normalize(target));
    if (linked && kind === 'link') {
      links.push({ slug: linked.slug, hash, href });
      return `${linked.slug}.html${hash ? `#${hash}` : ''}`;
    }
    if (kind === 'image') {
      images.push(target);
      return `files/${target}`;
    }
    // Any other repo file or folder: show it on GitHub.
    links.push({ file: target, href });
    const view = extname(target) ? 'blob' : 'tree';
    return `${site.repo}/${view}/${site.branch}/${target}${hash ? `#${hash}` : ''}`;
  };

  const marked = new Marked({ gfm: true });
  marked.use({
    walkTokens(token) {
      if (token.type === 'link') token.href = rewrite(token.href, 'link');
      if (token.type === 'image') token.href = rewrite(token.href, 'image');
      if (token.type === 'html') {
        // README-style <img src="…"> inside raw HTML.
        token.text = token.text.replace(
          /(<img[^>]*\ssrc=")([^"]+)(")/g,
          (_, a, src, b) => a + rewrite(src, 'image') + b,
        );
      }
    },
    renderer: {
      heading({ tokens, depth }) {
        const text = plain(tokens);
        const id = uniqueId(text);
        if (depth === 2 || depth === 3) headings.push({ depth, text, id });
        const inner = this.parser.parseInline(tokens);
        return `<h${depth} id="${id}"><a class="anchor" href="#${id}" aria-hidden="true">#</a>${inner}</h${depth}>\n`;
      },
      blockquote({ tokens }) {
        // GitHub alerts: > [!NOTE], > [!TIP], > [!WARNING]…
        const first = tokens[0];
        const m =
          first?.type === 'paragraph' &&
          /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*/.exec(first.raw);
        if (m) {
          const kind = m[1].toLowerCase();
          const body = this.parser
            .parse(tokens)
            .replace(/\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]\s*(<br>)?/, '');
          return `<div class="callout callout-${kind}"><p class="callout-title">${m[1][0] + m[1].slice(1).toLowerCase()}</p>${body}</div>\n`;
        }
        return `<blockquote>${this.parser.parse(tokens)}</blockquote>\n`;
      },
      code({ text, lang }) {
        const language = (lang || '').split(/\s/)[0];
        const cls = language ? ` class="language-${escapeHtml(language)}"` : '';
        return `<div class="code"><button class="copy" type="button" aria-label="Copy">Copy</button><pre><code${cls}>${escapeHtml(text)}</code></pre></div>\n`;
      },
    },
  });

  // Wrap tables so wide ones scroll on phones instead of breaking the page.
  let body = marked
    .parse(markdown)
    .replace(/<table>/g, '<div class="table"><table>')
    .replace(/<\/table>/g, '</table></div>');
  // The page title comes from the first h1; drop it from the body (the layout prints it).
  let title = page.title;
  body = body.replace(/^<h1 id="[^"]*">(?:<a[^>]*>#<\/a>)?([\s\S]*?)<\/h1>\n?/, (_, h) => {
    title = h.replace(/<[^>]+>/g, '').trim() || page.title;
    return '';
  });
  return { title, body, headings, links, images, ids };
}

function searchText(html) {
  return html
    .replace(/<pre[\s\S]*?<\/pre>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(
      /&(amp|lt|gt|quot|#39);/g,
      (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[e],
    )
    .replace(/\s+/g, ' ')
    .trim();
}

// ---------------------------------------------------------------- layout

function layout(page, rendered, prev, next) {
  const sidebar = nav
    .map(
      (g) =>
        `<p class="nav-section">${escapeHtml(g.section)}</p><ul>${g.pages
          .map(
            (p) =>
              `<li><a href="${p.slug}.html"${p.slug === page.slug ? ' aria-current="page"' : ''}>${escapeHtml(p.title)}</a></li>`,
          )
          .join('')}</ul>`,
    )
    .join('');

  const toc = rendered.headings.length
    ? `<nav class="toc" aria-label="On this page"><p>On this page</p><ul>${rendered.headings
        .map((h) => `<li class="d${h.depth}"><a href="#${h.id}">${escapeHtml(h.text)}</a></li>`)
        .join('')}</ul></nav>`
    : '';

  const pager = `<nav class="pager">${
    prev
      ? `<a class="prev" href="${prev.slug}.html"><span>Previous</span>${escapeHtml(prev.title)}</a>`
      : '<span></span>'
  }${next ? `<a class="next" href="${next.slug}.html"><span>Next</span>${escapeHtml(next.title)}</a>` : ''}</nav>`;

  const editUrl = `${site.repo}/edit/${site.branch}/${page.file}`;
  const pageTitle = page.slug === 'index' ? site.title : `${rendered.title} · ${site.title}`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(pageTitle)}</title>
<meta name="description" content="${escapeHtml(searchText(rendered.body).slice(0, 155))}">
<link rel="icon" href="files/docs/assets/readme/app-icon.png">
<link rel="stylesheet" href="assets/style.css">
<script>document.documentElement.dataset.theme=localStorage.getItem('theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light')</script>
</head>
<body>
<header class="top">
  <button class="menu" type="button" aria-label="Menu" aria-expanded="false">☰</button>
  <a class="brand" href="index.html"><img src="files/docs/assets/readme/app-icon.png" alt="" width="24" height="24">Comms <span>docs</span></a>
  <button class="search-open" type="button"><span>Search</span><kbd>/</kbd></button>
  <a class="gh" href="${site.repo}">GitHub</a>
  <button class="theme" type="button" aria-label="Switch light and dark"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg></button>
</header>
<div class="shell">
  <aside class="sidebar">${sidebar}</aside>
  <main>
    <article>
      <p class="eyebrow">${escapeHtml(page.section)}</p>
      <h1>${escapeHtml(rendered.title)}</h1>
      ${rendered.body}
      <p class="edit"><a href="${editUrl}">Edit this page on GitHub</a></p>
      ${pager}
    </article>
    ${toc}
  </main>
</div>
<div class="search" hidden>
  <div class="search-box" role="dialog" aria-label="Search the docs">
    <input type="search" placeholder="Search the docs" aria-label="Search the docs" autocomplete="off">
    <ul class="results"></ul>
  </div>
</div>
<script src="assets/app.js" defer></script>
</body>
</html>
`;
}

// ---------------------------------------------------------------- build

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function build() {
  await rm(outDir, { recursive: true, force: true });
  await mkdir(join(outDir, 'assets'), { recursive: true });

  const rendered = new Map();
  for (const page of pages) {
    const source = await readFile(join(repoRoot, page.file), 'utf8');
    const markdown = page.generated === 'env' ? envToMarkdown(source) : source;
    rendered.set(page.slug, renderPage(page, markdown));
  }

  // Every link between pages must land on a page and, with a #hash, a heading.
  const images = new Set();
  for (const page of pages) {
    const r = rendered.get(page.slug);
    for (const link of r.links) {
      if (link.slug) {
        if (link.hash && !rendered.get(link.slug).ids.has(link.hash)) {
          problems.push(`${page.file}: no heading #${link.hash} in ${link.href}`);
        }
      } else if (!(await exists(join(repoRoot, link.file)))) {
        problems.push(`${page.file}: broken link ${link.href}`);
      }
    }
    for (const img of r.images) {
      if (await exists(join(repoRoot, img))) images.add(img);
      else problems.push(`${page.file}: missing image ${img}`);
    }
    // In-page anchors.
    const own = [...r.body.matchAll(/href="#([^"]+)"/g)].map((m) => m[1]);
    for (const id of own)
      if (!r.ids.has(id)) problems.push(`${page.file}: no heading #${id} on the page`);
  }

  if (problems.length) {
    console.error(`docs: ${problems.length} problem(s)\n  ${problems.join('\n  ')}`);
    process.exit(1);
  }

  const index = [];
  for (const [i, page] of pages.entries()) {
    const r = rendered.get(page.slug);
    await writeFile(join(outDir, `${page.slug}.html`), layout(page, r, pages[i - 1], pages[i + 1]));
    index.push({
      slug: page.slug,
      title: r.title,
      section: page.section,
      headings: r.headings.map((h) => [h.id, h.text]),
      text: searchText(r.body).slice(0, 20000),
    });
  }
  await writeFile(
    join(outDir, '404.html'),
    layout(
      { slug: '404', title: 'Not found', section: 'Comms docs', file: 'docs/index.md' },
      {
        title: 'Page not found',
        body: '<p>That page moved or never existed. Try the search, or start at the <a href="index.html">overview</a>.</p>',
        headings: [],
      },
    ),
  );
  await writeFile(join(outDir, 'search-index.json'), JSON.stringify(index));
  await cp(join(appDir, 'theme'), join(outDir, 'assets'), { recursive: true });
  for (const img of [...images, 'docs/assets/readme/app-icon.png']) {
    await mkdir(dirname(join(outDir, 'files', img)), { recursive: true });
    await cp(join(repoRoot, img), join(outDir, 'files', img));
  }
  console.log(
    `docs: ${pages.length} pages, ${images.size} images → ${relative(process.cwd(), outDir) || '.'}`,
  );
}

const types = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
};

function serve(port = Number(process.env.PORT) || 3002) {
  createServer(async (req, res) => {
    let path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.endsWith('/')) path += 'index.html';
    let file = join(outDir, normalize(path));
    if (!file.startsWith(outDir)) return res.writeHead(403).end();
    if (!extname(file) && (await exists(`${file}.html`))) file += '.html';
    try {
      const body = await readFile(file);
      res
        .writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' })
        .end(body);
    } catch {
      res
        .writeHead(404, { 'content-type': 'text/html' })
        .end(await readFile(join(outDir, '404.html')));
    }
  }).listen(port, () => console.log(`docs: http://localhost:${port}`));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await build();
  if (process.argv.includes('--serve')) serve();
}
