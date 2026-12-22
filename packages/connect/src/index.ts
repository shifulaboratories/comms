/**
 * @comms/connect — signing in to GoHighLevel and HubSpot, and the optional relay.
 *
 * A self-hosted Comms connects straight to both with a developer app its owner
 * made (`oauth.ts`). That needs an https address the vendor can reach; a Comms
 * without one can collect its messages from a relay (`apps/relay`) that its
 * owner, or someone they trust, hosts.
 */
export * from './oauth.js';
export * from './protocol.js';
export * from './seal.js';
export * from './signatures.js';
