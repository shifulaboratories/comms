'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Check, Copy, Link2, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { createInvite, revokeInvite } from '@/server/actions/invites';

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied`);
  } catch {
    toast.error('Couldn’t copy. Select the text and copy it yourself.');
  }
}

/**
 * Invite by link: the admin types an email, gets a message to paste into
 * Slack or an email, and the teammate chooses their own password.
 */
export function InviteTeammate({ roles }: { roles: { id: string; name: string }[] }) {
  const router = useRouter();
  const defaultRoleId = roles.find((r) => r.name === 'Agent')?.id ?? roles[0]?.id ?? '';
  const [open, setOpen] = useState(false);
  const [pending, start] = useTransition();
  const [email, setEmail] = useState('');
  const [roleId, setRoleId] = useState(defaultRoleId);
  const [made, setMade] = useState<{ link: string; message: string } | null>(null);

  function reset() {
    setEmail('');
    setRoleId(defaultRoleId);
    setMade(null);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) reset();
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Link2 className="mr-1.5 h-4 w-4" />
          Invite teammate
        </Button>
      </DialogTrigger>
      <DialogContent>
        {made ? (
          <>
            <DialogHeader>
              <DialogTitle>Send this to {email}</DialogTitle>
              <DialogDescription>
                Paste it into Slack, Teams or an email. It has the app downloads and their own link,
                where they choose a password.
              </DialogDescription>
            </DialogHeader>
            <Textarea
              readOnly
              value={made.message}
              rows={11}
              className="font-mono text-xs"
              onFocus={(e) => e.currentTarget.select()}
            />
            <DialogFooter className="gap-2 sm:justify-between">
              <Button variant="outline" onClick={() => reset()}>
                Invite someone else
              </Button>
              <div className="flex gap-2">
                <Button variant="outline" onClick={() => copy(made.link, 'Link')}>
                  <Link2 className="mr-1.5 h-4 w-4" />
                  Copy link only
                </Button>
                <Button onClick={() => copy(made.message, 'Invite')}>
                  <Copy className="mr-1.5 h-4 w-4" />
                  Copy invite
                </Button>
              </div>
            </DialogFooter>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              start(async () => {
                const res = await createInvite({ email, roleId });
                if (!res.ok) {
                  toast.error(res.error);
                  return;
                }
                setMade({ link: res.link, message: res.message });
                router.refresh();
              });
            }}
          >
            <DialogHeader>
              <DialogTitle>Invite a teammate</DialogTitle>
              <DialogDescription>
                You’ll get a link to send them. They choose their own name and password, on any
                computer or phone.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <Label htmlFor="i-email">Their email</Label>
                <Input
                  id="i-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="jane@yourcompany.com"
                  autoFocus
                  required
                />
              </div>
              <div className="space-y-2">
                <Label>Role</Label>
                <Select value={roleId} onValueChange={setRoleId}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {roles.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Create invite
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** Invites nobody has used yet: copy again, or cancel. */
export function PendingInvites({
  invites,
}: {
  invites: { id: string; email: string; expiresAt: string; link: string; message: string }[];
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [copied, setCopied] = useState<string | null>(null);
  if (!invites.length) return null;

  return (
    <div className="rounded-lg border">
      <div className="border-b px-4 py-2.5">
        <h3 className="text-sm font-medium">Waiting to join</h3>
      </div>
      <ul className="divide-y">
        {invites.map((i) => (
          <li key={i.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
            <div className="min-w-0">
              <p className="truncate text-sm">{i.email}</p>
              <p className="text-muted-foreground text-xs">
                Link works until {new Date(i.expiresAt).toLocaleDateString()}
              </p>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  await copy(i.message, 'Invite');
                  setCopied(i.id);
                  setTimeout(() => setCopied(null), 1500);
                }}
              >
                {copied === i.id ? (
                  <Check className="mr-1.5 h-3.5 w-3.5" />
                ) : (
                  <Copy className="mr-1.5 h-3.5 w-3.5" />
                )}
                Copy invite
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const res = await revokeInvite(i.id);
                    if (!res.ok) toast.error(res.error);
                    router.refresh();
                  })
                }
              >
                Cancel
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
