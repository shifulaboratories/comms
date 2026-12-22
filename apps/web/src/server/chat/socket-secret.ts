import { createHmac } from 'node:crypto';
import { loadConfig } from '@comms/core';

/** Signs what our own Socket Mode connection hands to the events route. */
export function socketSecret(): string {
  return createHmac('sha256', loadConfig().appSecret).update('slack-socket').digest('hex');
}
