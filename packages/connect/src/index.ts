/**
 * @comms/connect — what a Comms instance and a Comms Connect relay agree on.
 *
 * Some vendors (GoHighLevel, HubSpot OAuth) allow one redirect URL and one
 * webhook URL per app, which a self-hosted Comms can't be. The relay is that
 * one address. It is optional: nothing in Comms needs it unless an admin turns
 * it on, and anyone can run their own (`apps/relay`).
 */
export * from './protocol.js';
export * from './seal.js';
export * from './signatures.js';
