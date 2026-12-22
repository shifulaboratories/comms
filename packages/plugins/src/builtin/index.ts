import type { CommsPlugin } from '@comms/plugin-sdk';
import shopify from './shopify.js';
import stripe from './stripe.js';
import hubspot from './hubspot.js';
import salesforce from './salesforce.js';
import pipedrive from './pipedrive.js';
import attio from './attio.js';
import slack from './slack.js';
import teams from './teams.js';
import calendly from './calendly.js';
import calcom from './calcom.js';
import googleCalendar from './google-calendar.js';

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
  slack,
  teams,
  calendly,
  calcom,
  googleCalendar,
] as unknown as CommsPlugin[];

export {
  shopify,
  stripe,
  hubspot,
  salesforce,
  pipedrive,
  attio,
  slack,
  teams,
  calendly,
  calcom,
  googleCalendar,
};
