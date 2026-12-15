import { requirePermissionPage } from '@/lib/session';
import { listAgents, listMacros, listTags } from '@/server/queries';
import { MacroManager } from '@/components/settings/macro-manager';

export const dynamic = 'force-dynamic';

export default async function MacrosSettingsPage() {
  await requirePermissionPage('workspace.manage');
  const [macros, tags, agents] = await Promise.all([listMacros(), listTags(), listAgents()]);
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold">Macros</h2>
        <p className="text-muted-foreground text-sm">
          A message with variables, plus actions to run with it. Type <code>/</code> in the
          composer, press <kbd>;</kbd>, or find a macro in ⌘K to apply one.
        </p>
      </div>
      <MacroManager
        macros={macros.map((m) => ({
          id: m.id,
          name: m.name,
          body: m.body,
          shortcut: m.shortcut,
          actions: m.actions ?? {},
          usageCount: m.usageCount,
        }))}
        tags={tags.map((t) => ({ id: t.id, name: t.name }))}
        agents={agents.map((a) => ({ id: a.id, name: a.name, email: a.email }))}
      />
    </div>
  );
}
