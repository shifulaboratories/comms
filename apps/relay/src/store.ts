import type { RelayProvider, SealedEvent } from '@comms/connect';

export interface Instance {
  id: string;
  tokenHash: string;
  publicKey: string;
}

export interface OAuthSession {
  id: string;
  instanceId: string;
  provider: RelayProvider;
  /** Where the browser goes when it is done. */
  returnUrl: string;
  /** Hash of the cookie given to the browser that pressed Continue. */
  browserHash: string | null;
  expiresAt: number;
}

export interface Store {
  createInstance(i: Instance): Promise<void>;
  getInstance(id: string): Promise<Instance | null>;
  /** Removes the instance and everything routed to it. */
  deleteInstance(id: string): Promise<void>;

  putSession(s: OAuthSession): Promise<void>;
  getSession(id: string): Promise<OAuthSession | null>;
  /** Fetch and delete in one step: a session works once. */
  takeSession(id: string): Promise<OAuthSession | null>;

  /** Route an account to an instance. Returns the instance it was routed to before, if any. */
  putAccount(p: RelayProvider, accountId: string, instanceId: string): Promise<string | null>;
  getAccount(p: RelayProvider, accountId: string): Promise<string | null>;
  deleteAccount(p: RelayProvider, accountId: string, instanceId: string): Promise<void>;

  putHook(id: string, instanceId: string): Promise<void>;
  getHook(id: string): Promise<string | null>;
  countHooks(instanceId: string): Promise<number>;
  deleteHook(id: string, instanceId: string): Promise<void>;

  /** False when the instance's queue is already `max` long. */
  pushEvent(instanceId: string, e: SealedEvent, expiresAt: number, max: number): Promise<boolean>;
  /** Oldest first. */
  listEvents(instanceId: string, limit: number, now: number): Promise<SealedEvent[]>;
  ackEvents(instanceId: string, ids: string[]): Promise<void>;

  prune(now: number): Promise<void>;
}

/** For tests and for trying the relay out: everything is lost on restart. */
export class MemoryStore implements Store {
  private instances = new Map<string, Instance>();
  private sessions = new Map<string, OAuthSession>();
  private accounts = new Map<string, string>();
  private hooks = new Map<string, string>();
  private events: (SealedEvent & { instanceId: string; expiresAt: number })[] = [];

  async createInstance(i: Instance) {
    this.instances.set(i.id, i);
  }
  async getInstance(id: string) {
    return this.instances.get(id) ?? null;
  }
  async deleteInstance(id: string) {
    this.instances.delete(id);
    for (const [k, s] of this.sessions) if (s.instanceId === id) this.sessions.delete(k);
    for (const m of [this.accounts, this.hooks])
      for (const [k, v] of m) if (v === id) m.delete(k);
    this.events = this.events.filter((e) => e.instanceId !== id);
  }
  async putSession(s: OAuthSession) {
    this.sessions.set(s.id, { ...s });
  }
  async getSession(id: string) {
    return this.sessions.get(id) ?? null;
  }
  async takeSession(id: string) {
    const s = this.sessions.get(id) ?? null;
    this.sessions.delete(id);
    return s;
  }
  async putAccount(p: RelayProvider, accountId: string, instanceId: string) {
    const key = `${p}:${accountId}`;
    const prev = this.accounts.get(key) ?? null;
    this.accounts.set(key, instanceId);
    return prev;
  }
  async getAccount(p: RelayProvider, accountId: string) {
    return this.accounts.get(`${p}:${accountId}`) ?? null;
  }
  async deleteAccount(p: RelayProvider, accountId: string, instanceId: string) {
    const key = `${p}:${accountId}`;
    if (this.accounts.get(key) === instanceId) this.accounts.delete(key);
  }
  async putHook(id: string, instanceId: string) {
    this.hooks.set(id, instanceId);
  }
  async getHook(id: string) {
    return this.hooks.get(id) ?? null;
  }
  async countHooks(instanceId: string) {
    return [...this.hooks.values()].filter((v) => v === instanceId).length;
  }
  async deleteHook(id: string, instanceId: string) {
    if (this.hooks.get(id) === instanceId) this.hooks.delete(id);
  }
  async pushEvent(instanceId: string, e: SealedEvent, expiresAt: number, max: number) {
    if (this.events.filter((x) => x.instanceId === instanceId).length >= max) return false;
    this.events.push({ ...e, instanceId, expiresAt });
    return true;
  }
  async listEvents(instanceId: string, limit: number, now: number) {
    return this.events
      .filter((e) => e.instanceId === instanceId && e.expiresAt > now)
      .slice(0, limit)
      .map(({ id, sealed }) => ({ id, sealed }));
  }
  async ackEvents(instanceId: string, ids: string[]) {
    this.events = this.events.filter((e) => e.instanceId !== instanceId || !ids.includes(e.id));
  }
  async prune(now: number) {
    this.events = this.events.filter((e) => e.expiresAt > now);
    for (const [k, s] of this.sessions) if (s.expiresAt <= now) this.sessions.delete(k);
  }
}
