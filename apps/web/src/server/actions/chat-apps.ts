'use server';

import { auditLogs, isLocalUrl } from '@comms/db';
import {
  linkChatPerson,
  listChatPeople,
  slackCreateUrl,
  TEAMS_MESSAGES_PATH,
  type ChatPersonView,
} from '@comms/plugins';
import { db } from '@/server/db';
import { publicBaseUrl } from '@/server/public-url';
import { listAgents } from '@/server/queries';
import { requirePermission, requirePermissionForRead } from '@/lib/session';

/** Setup help and teammate linking for Slack and Microsoft Teams. */

export interface ChatSetup {
  /** Create the Slack app for Socket Mode: works anywhere. */
  slackSocketUrl: string;
  /** Create it with this instance's address; null when Slack couldn't reach it. */
  slackHttpUrl: string | null;
  /** The bot's messaging endpoint; null when Teams couldn't reach it. */
  teamsEndpoint: string | null;
}

export async function getChatSetup(): Promise<ChatSetup> {
  await requirePermissionForRead('system.admin');
  const base = await publicBaseUrl();
  const reachable = base.startsWith('https://') && !isLocalUrl(base);
  return {
    slackSocketUrl: slackCreateUrl(null),
    slackHttpUrl: reachable ? slackCreateUrl(base) : null,
    teamsEndpoint: reachable ? `${base}${TEAMS_MESSAGES_PATH}` : null,
  };
}

export interface ChatPeople {
  people: ChatPersonView[];
  teammates: { id: string; name: string }[];
}

export async function getChatPeople(installationId: string): Promise<ChatPeople> {
  await requirePermissionForRead('system.admin');
  const [people, agents] = await Promise.all([listChatPeople(installationId), listAgents()]);
  return { people, teammates: agents.map((a) => ({ id: a.id, name: a.name || a.email })) };
}

/** Choose who a chat user acts as in Comms; null means nobody. */
export async function setChatPerson(
  personId: string,
  userId: string | null,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const me = await requirePermission('system.admin');
  if (userId && !(await listAgents()).some((a) => a.id === userId)) {
    return { ok: false, error: 'That teammate is not active.' };
  }
  if (!(await linkChatPerson(personId, userId))) {
    return { ok: false, error: 'That person is no longer listed.' };
  }
  await db
    .insert(auditLogs)
    .values({
      actorUserId: me.id,
      action: 'app.link_person',
      entityType: 'app',
      entityId: personId,
      metadata: { userId },
    })
    .catch(() => {});
  return { ok: true };
}
