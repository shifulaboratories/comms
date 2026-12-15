# Comms docs site

The Markdown guides in [`docs/`](../../docs) (plus the deploy guides in
[`deploy/`](../../deploy) and a page generated from [`.env.example`](../../.env.example)),
built into a static site with a sidebar, search, light and dark themes, and copy buttons.

```bash
pnpm --filter @comms/docs build   # → apps/docs/out
pnpm --filter @comms/docs dev     # build, then serve on http://localhost:3002
```

The guides stay plain Markdown, so they read the same on GitHub. Write links between them the
way GitHub expects (`[Updates](updates.md#railway)`); the build turns them into links between
pages, and any link to another repo file into a GitHub link.

**The build fails on a broken link**: a missing page or file, a `#heading` that doesn't exist, or
a missing image. CI runs it on every pull request.

## Adding a page

1. Write the Markdown file (usually in `docs/`). Its first `# Heading` becomes the page title.
2. Add it to the sidebar in [`src/site.mjs`](src/site.mjs).

GitHub alerts (`> [!TIP]`, `> [!NOTE]`, `> [!WARNING]`) render as callouts. Images are copied
from the repo, so screenshots in `docs/assets/` just work.

## Deploying

The output is plain static files with relative links, so it works from any host or subfolder:

- **Cloudflare:** `pnpm --filter @comms/docs deploy:cloudflare` (uses `wrangler.jsonc`).
- **Railway, Netlify, GitHub Pages, S3:** build, then serve `apps/docs/out`.
