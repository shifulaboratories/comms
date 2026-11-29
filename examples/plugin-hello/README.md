# Example Comms app: Hello Accounts

A complete remote app in two files:

- `src/plugin.ts` declares the app with `definePlugin` (manifest + a `lookup` hook).
- `src/worker.ts` serves it from a Cloudflare Worker with `createRemoteHandler`.

```sh
npm install
npx wrangler deploy src/worker.ts --name comms-plugin-hello
```

Install it in Comms from **Settings → Admin → Apps → Install an app by URL** with
the worker URL, then store the signing secret Comms shows you:

```sh
npx wrangler secret put COMMS_SECRET
```

The same `plugin.ts` also runs inside a self-hosted Comms: publish it to npm (or
point at a file) and list it in `COMMS_PLUGINS`. See [docs/plugins.md](../../docs/plugins.md).
