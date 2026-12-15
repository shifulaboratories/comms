// Comms docs: theme switch, mobile menu, copy buttons, the on-page table of
// contents highlight, and search over search-index.json. No dependencies.
(() => {
  const $ = (s, el = document) => el.querySelector(s);
  const root = document.documentElement;

  $('.theme').addEventListener('click', () => {
    const next = root.dataset.theme === 'dark' ? 'light' : 'dark';
    root.dataset.theme = next;
    localStorage.setItem('theme', next);
  });

  const menu = $('.menu');
  menu.addEventListener('click', () => {
    const open = document.body.classList.toggle('nav-open');
    menu.setAttribute('aria-expanded', String(open));
  });

  for (const btn of document.querySelectorAll('.copy')) {
    btn.addEventListener('click', async () => {
      await navigator.clipboard.writeText(btn.nextElementSibling.innerText);
      btn.textContent = 'Copied';
      setTimeout(() => (btn.textContent = 'Copy'), 1500);
    });
  }

  // Highlight the section you're reading in "On this page".
  const tocLinks = [...document.querySelectorAll('.toc a')];
  if (tocLinks.length && 'IntersectionObserver' in window) {
    const byId = new Map(tocLinks.map((a) => [a.hash.slice(1), a]));
    const observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue;
          tocLinks.forEach((a) => a.classList.remove('active'));
          byId.get(e.target.id)?.classList.add('active');
        }
      },
      { rootMargin: '-60px 0px -70% 0px' },
    );
    byId.forEach((_, id) => {
      const h = document.getElementById(id);
      if (h) observer.observe(h);
    });
  }

  // ---------- search
  const overlay = $('.search');
  const input = $('input', overlay);
  const list = $('.results', overlay);
  let index = null;
  let selected = 0;

  const escape = (s) =>
    s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const mark = (text, terms) =>
    terms.reduce(
      (s, t) =>
        s.replace(
          new RegExp(`(${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'),
          '<mark>$1</mark>',
        ),
      escape(text),
    );

  async function open() {
    overlay.hidden = false;
    input.focus();
    input.select();
    if (!index) {
      try {
        index = await (await fetch('search-index.json')).json();
      } catch {
        index = [];
      }
      run();
    }
  }
  const close = () => (overlay.hidden = true);

  function run() {
    const terms = input.value.toLowerCase().split(/\s+/).filter(Boolean);
    if (!terms.length || !index) {
      list.innerHTML = '';
      return;
    }
    const hits = [];
    for (const page of index) {
      const text = page.text.toLowerCase();
      const title = page.title.toLowerCase();
      if (!terms.every((t) => text.includes(t) || title.includes(t))) continue;
      let score = 0;
      for (const t of terms) {
        if (title.includes(t)) score += 10;
        score += Math.min(text.split(t).length - 1, 5);
      }
      // Point at the best heading on the page, if one matches.
      const heading = page.headings.find(([, h]) => terms.some((t) => h.toLowerCase().includes(t)));
      if (heading) score += 4;
      const at = text.indexOf(terms[0]);
      const snippet =
        at >= 0 ? page.text.slice(Math.max(0, at - 50), at + 90) : page.text.slice(0, 120);
      hits.push({ page, heading, snippet, score });
    }
    hits.sort((a, b) => b.score - a.score);
    selected = 0;
    list.innerHTML = hits.length
      ? hits
          .slice(0, 12)
          .map(
            ({ page, heading, snippet }, i) =>
              `<li><a href="${page.slug}.html${heading ? `#${heading[0]}` : ''}"${i === 0 ? ' class="on"' : ''}>${mark(page.title, terms)}${
                heading ? ` › ${mark(heading[1], terms)}` : ''
              }<small>…${mark(snippet, terms)}…</small></a></li>`,
          )
          .join('')
      : '<li class="none">Nothing found. Try fewer words.</li>';
  }

  function move(by) {
    const links = [...list.querySelectorAll('a')];
    if (!links.length) return;
    links[selected]?.classList.remove('on');
    selected = (selected + by + links.length) % links.length;
    links[selected].classList.add('on');
    links[selected].scrollIntoView({ block: 'nearest' });
  }

  $('.search-open').addEventListener('click', open);
  input.addEventListener('input', run);
  overlay.addEventListener('click', (e) => e.target === overlay && close());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') (e.preventDefault(), move(1));
    if (e.key === 'ArrowUp') (e.preventDefault(), move(-1));
    if (e.key === 'Enter') list.querySelectorAll('a')[selected]?.click();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    const typing = /INPUT|TEXTAREA/.test(document.activeElement?.tagName);
    if (!typing && (e.key === '/' || ((e.metaKey || e.ctrlKey) && e.key === 'k'))) {
      e.preventDefault();
      open();
    }
  });
})();
