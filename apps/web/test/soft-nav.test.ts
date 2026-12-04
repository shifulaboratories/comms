import { describe, it, expect, beforeEach, vi } from 'vitest';

// The rules for moving around the inbox without a page render.
const stored = new Set<string>();
vi.mock('next/navigation', () => ({ useRouter: () => ({}) }));
vi.mock('@/lib/thread-pages', () => ({ hasPage: (id: string) => stored.has(id) }));

type Nav = typeof import('../src/lib/soft-nav');
let nav: Nav;

function at(path: string) {
  const url = new URL(path, 'https://comms.test');
  vi.stubGlobal('window', { location: url });
}

beforeEach(async () => {
  vi.resetModules();
  stored.clear();
  nav = await import('../src/lib/soft-nav');
  at('/inbox');
});

describe('canSoftNavigate', () => {
  it('switches folders inside the inbox without a render', () => {
    expect(nav.canSoftNavigate('/inbox?status=snoozed')).toBe(true);
    expect(nav.canSoftNavigate('/inbox')).toBe(true);
  });

  it('opens a thread only when its screen data is held', () => {
    expect(nav.canSoftNavigate('/inbox/c1')).toBe(false);
    stored.add('c1');
    expect(nav.canSoftNavigate('/inbox/c1')).toBe(true);
  });

  it('goes back to the server-rendered thread the ordinary way', () => {
    stored.add('c1');
    nav.setRenderedThread('c1');
    expect(nav.canSoftNavigate('/inbox/c1')).toBe(false);
  });

  it('leaves everything outside the inbox alone', () => {
    expect(nav.canSoftNavigate('/settings')).toBe(false);
    expect(nav.canSoftNavigate('https://elsewhere.test/inbox')).toBe(false);
    expect(nav.canSoftNavigate('/inbox/c1/extra')).toBe(false);
    at('/settings');
    expect(nav.canSoftNavigate('/inbox?status=closed')).toBe(false);
  });

  it('lets the server send fullscreen layouts from the empty inbox to Focus', () => {
    nav.configureInboxNav({ fullscreen: true });
    expect(nav.canSoftNavigate('/inbox')).toBe(false);
    expect(nav.canSoftNavigate('/inbox?list=1')).toBe(true);
  });

  it('does nothing when switched off', () => {
    nav.configureInboxNav({ fullscreen: false, enabled: false });
    expect(nav.canSoftNavigate('/inbox?status=snoozed')).toBe(false);
  });
});

describe('inboxNavigate', () => {
  it('falls back to the router when the browser cannot draw it', () => {
    const push = vi.fn();
    const pushState = vi.fn();
    vi.stubGlobal('window', {
      location: new URL('https://comms.test/inbox'),
      history: { pushState },
    });
    nav.inboxNavigate({ push }, '/inbox/unknown');
    expect(push).toHaveBeenCalledWith('/inbox/unknown');
    nav.inboxNavigate({ push }, '/inbox?status=closed');
    expect(pushState).toHaveBeenCalledWith(null, '', '/inbox?status=closed');
    expect(push).toHaveBeenCalledTimes(1);
  });
});
