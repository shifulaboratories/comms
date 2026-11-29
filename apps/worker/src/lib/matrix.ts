import { getDb, eq } from '@comms/db';
import { channelConnections } from '@comms/db';
import { MatrixClient, decryptSecret, loadConfig } from '@comms/core';

export interface LoadedMatrixConnection {
  connection: typeof channelConnections.$inferSelect;
  client: MatrixClient;
  userId: string;
}

/** Load a Matrix (bridged networks) connection and build an authenticated client. */
export async function loadMatrixConnection(connectionId: string): Promise<LoadedMatrixConnection> {
  const connection = await getDb().query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
  });
  if (!connection) throw new Error(`Channel connection ${connectionId} not found`);
  if (connection.provider !== 'matrix') {
    throw new Error(`Connection ${connectionId} is ${connection.provider}, not matrix`);
  }
  const accessToken = decryptSecret(connection.credentialsEncrypted, loadConfig().appSecret);
  const client = new MatrixClient({ homeserverUrl: connection.serverUrl, accessToken });
  let userId = connection.capabilities?.userId;
  if (!userId) {
    userId = (await client.whoami()).user_id;
    await getDb()
      .update(channelConnections)
      .set({ capabilities: { ...connection.capabilities, userId } })
      .where(eq(channelConnections.id, connectionId));
  }
  return { connection, client, userId };
}

/** Provider of a connection, without loading credentials. */
export async function connectionProvider(connectionId: string): Promise<string | null> {
  const row = await getDb().query.channelConnections.findFirst({
    where: eq(channelConnections.id, connectionId),
    columns: { provider: true },
  });
  return row?.provider ?? null;
}
