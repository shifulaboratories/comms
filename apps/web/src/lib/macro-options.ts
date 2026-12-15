import type { MacroActions } from '@comms/db';
import type { MacroOption } from '@/components/inbox/macro-picker';
import { describeMacroActions, macroHasActions } from '@/lib/macro-actions';

/** A stored macro as the composer's `/` picker needs it. */
export function toMacroOption(
  m: {
    id: string;
    name: string;
    body: string;
    shortcut: string | null;
    actions: MacroActions | null;
    usageCount: number;
  },
  names: { agents?: Map<string, string>; tags?: Map<string, string> } = {},
): MacroOption {
  return {
    id: m.id,
    name: m.name,
    body: m.body,
    shortcut: m.shortcut,
    hasActions: macroHasActions(m.actions),
    sendNow: Boolean(m.actions?.sendNow),
    actionSummary: describeMacroActions(m.actions, names),
    usageCount: m.usageCount,
  };
}
