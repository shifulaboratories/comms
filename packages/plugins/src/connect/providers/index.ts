import type { Adapter, ConnectProvider } from '../types.js';
import { gohighlevel } from './gohighlevel.js';
import { hubspot } from './hubspot.js';
import { zendesk } from './zendesk.js';

export const ADAPTERS: Record<ConnectProvider, Adapter> = { gohighlevel, hubspot, zendesk };
