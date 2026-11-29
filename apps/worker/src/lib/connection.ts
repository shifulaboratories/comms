import { getDb, eq, asc } from '@comms/db';
import { channelConnections, inboxes } from '@comms/db';
import { BlueBubblesClient, decryptSecret, loadConfig, rankConnections } from '@comms/core';

type ConnectionRow = typeof channelConnections.$inferSelect;

export interface LoadedConnection {
  connection: ConnectionRow;
  client: BlueBubblesClient;
}

/** Build an authenticated BlueBubbles client for a connection row. */
export function clientFor(connection: ConnectionRow): BlueBubblesClient {
  const password = decryptSecret(connection.credentialsEncrypted, loadConfig().appSecret);
  return new BlueBubblesClient({ serverUrl: connection.serverUrl, password });
}

/** Load a channel connection and build an authenticated BlueBubbles client. */
export async function loadConnection(connectionId: string): Promise<LoadedConnection> {
  const db = getDb();
  const connection = await db.query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
  });
  if (!connection) throw new Error(`Channel connection ${connectionId} not found`);
  return { connection, client: clientFor(connection) };
}

/** Every Mac behind an inbox, primary first. */
export async function loadInboxConnections(inboxId: string): Promise<ConnectionRow[]> {
  return getDb().query.channelConnections.findMany({
    where: eq(channelConnections.inboxId, inboxId),
    orderBy: [asc(channelConnections.priority), asc(channelConnections.createdAt)],
  });
}

/**
 * Pick the Macs a reply in this conversation should be attempted through,
 * best first. See `rankConnections` in @comms/core for the rules.
 */
export async function routeConversation(conv: {
  inboxId: string;
  connectionId: string | null;
  isGroup: boolean;
}) {
  const db = getDb();
  const [connections, inbox] = await Promise.all([
    loadInboxConnections(conv.inboxId),
    db.query.inboxes.findFirst({
      where: eq(inboxes.id, conv.inboxId),
      columns: { settings: true },
    }),
  ]);
  return rankConnections(connections, {
    preferredId: conv.connectionId,
    acrossNumbers: Boolean(inbox?.settings?.failoverAcrossNumbers),
    isGroup: conv.isGroup,
  });
}
