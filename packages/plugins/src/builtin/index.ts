import type { CommsPlugin } from '@comms/plugin-sdk';
import shopify from './shopify.js';
import stripe from './stripe.js';
import hubspot from './hubspot.js';
import salesforce from './salesforce.js';
import pipedrive from './pipedrive.js';
import attio from './attio.js';

/**
 * Apps that ship with Comms. Shipping is not installing: each one stays
 * dormant until an admin installs it from Settings → Admin → Apps.
 */
export const BUILTIN_PLUGINS: CommsPlugin[] = [
  shopify,
  stripe,
  hubspot,
  salesforce,
  pipedrive,
  attio,
] as unknown as CommsPlugin[];

export { shopify, stripe, hubspot, salesforce, pipedrive, attio };
