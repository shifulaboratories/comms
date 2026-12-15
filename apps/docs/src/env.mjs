// Turns the repo's .env.example into the "Configuration reference" page, so the
// page can never drift from the file people actually copy.
//
// The file's shape: a header comment, then blocks that start with
// `# --- Title ---`. Inside a block, comment lines describe the variables that
// follow them; `NAME=value` (set) or `# NAME=value` (optional, commented out)
// are the variables themselves.

const VAR = /^#?\s?([A-Z][A-Z0-9_]+)=(.*)$/;
const SECTION = /^#\s*---\s*(.+?)\s*---\s*$/;

export function envToMarkdown(source) {
  const lines = source.split(/\r?\n/);
  const out = [
    '# Configuration reference',
    '',
    'Comms needs two variables, `DATABASE_URL` and `REDIS_URL`. Everything else is optional,',
    'and most of it can be set inside the app instead. On the office Mac, Comms for Mac sets all of',
    'this for you; on Railway the two required ones are one-click references.',
    '',
    'This page is generated from [`.env.example`](https://github.com/shifulaboratories/comms/blob/main/.env.example), the file to copy when you run',
    "Comms yourself. Set variables in your host's dashboard, or in a `.env` file next to the app.",
    '',
  ];

  let section = null;
  let notes = [];
  let vars = [];

  const flush = () => {
    if (!vars.length && !notes.length) return;
    const text = notes.join(' ').replace(/\s+/g, ' ').trim();
    if (vars.length) {
      out.push('| Variable | Example |', '| --- | --- |');
      for (const v of vars) {
        const example = v.value ? `\`${v.value.replace(/\|/g, '\\|')}\`` : '';
        out.push(`| \`${v.name}\`${v.required ? ' (required)' : ''} | ${example} |`);
      }
      out.push('');
    }
    if (text) out.push(text, '');
    notes = [];
    vars = [];
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    const sec = SECTION.exec(line);
    if (sec) {
      flush();
      section = sec[1];
      out.push(`## ${section}`, '');
      continue;
    }
    if (!section) continue; // the file's own header; the intro above replaces it
    if (!line.trim()) {
      flush();
      continue;
    }
    const v = VAR.exec(line);
    if (v) {
      // Notes written above a variable describe it: print them first.
      if (notes.length) {
        const text = notes.join(' ').replace(/\s+/g, ' ').trim();
        notes = [];
        flush();
        if (text) out.push(text, '');
      }
      vars.push({
        name: v[1],
        value: v[2].trim(),
        required: !line.startsWith('#') && /Required/i.test(section),
      });
      continue;
    }
    if (line.startsWith('#')) {
      const text = line
        .replace(/^#\s?/, '')
        // `http://localhost:<port>` would autolink and swallow the <port>.
        .replace(/(\S*<\w+>[^\s)]*)/g, '`$1`')
        .replace(/<(?![\w]+>`)/g, '&lt;');
      if (/^[─━=-]{4,}/.test(text)) continue;
      notes.push(text);
    }
  }
  flush();
  return out.join('\n');
}
