/** The few pages a person sees while connecting. No scripts, no assets. */
const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

function page(title: string, body: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
:root{color-scheme:light dark}body{font:15px/1.55 system-ui,sans-serif;display:grid;place-items:center;min-height:100vh;margin:0;padding:24px;box-sizing:border-box}
main{max-width:420px}h1{font-size:20px;margin:0 0 12px}code{font-size:14px;font-weight:600;word-break:break-all}
button{font:inherit;font-weight:600;padding:10px 18px;border-radius:9px;border:0;background:#111;color:#fff;cursor:pointer}
@media(prefers-color-scheme:dark){button{background:#fff;color:#111}}p.small{opacity:.7;font-size:13px}</style></head><body><main>${body}</main></body></html>`;
}

export function confirmPage(vendor: string, host: string): string {
  return page(
    `Connect ${vendor}`,
    `<h1>Connect ${esc(vendor)} to Comms</h1>
<p>This gives the Comms running at <code>${esc(host)}</code> access to the ${esc(vendor)} account you pick next.</p>
<p>Only continue if you started this yourself from that address. If someone sent you this link, close the page.</p>
<form method="post"><button type="submit">Continue to ${esc(vendor)}</button></form>`,
  );
}

export function messagePage(title: string, text: string): string {
  return page(title, `<h1>${esc(title)}</h1><p>${esc(text)}</p>`);
}
