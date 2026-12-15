'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { signIn } from 'next-auth/react';
import { toast } from 'sonner';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent } from '@/components/ui/card';
import { createFirstAdmin } from '@/server/actions/auth';
import { validateSetup, type SetupErrors, type SetupField } from '@/lib/setup-validation';

export function SetupForm({ next = '/inbox' }: { next?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [form, setForm] = useState({ orgName: '', name: '', email: '', password: '' });
  const [errors, setErrors] = useState<SetupErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  function update(key: SetupField) {
    return (e: React.ChangeEvent<HTMLInputElement>) => {
      setForm((f) => ({ ...f, [key]: e.target.value }));
      // Clear a field's message as soon as someone starts fixing it.
      if (errors[key]) setErrors(({ [key]: _, ...rest }) => rest);
    };
  }

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setFormError(null);
    const local = validateSetup(form);
    if (Object.keys(local).length) {
      setErrors(local);
      const first = Object.keys(local)[0];
      if (first) document.getElementById(first)?.focus();
      return;
    }
    startTransition(async () => {
      let result: Awaited<ReturnType<typeof createFirstAdmin>>;
      try {
        result = await createFirstAdmin(form);
      } catch {
        setFormError(
          "Comms couldn't save your account. Check that the server is still running, then try again.",
        );
        return;
      }
      if (!result.ok) {
        if (result.fields && Object.keys(result.fields).length) setErrors(result.fields);
        else setFormError(result.error);
        return;
      }
      const signInResult = await signIn('credentials', {
        email: form.email,
        password: form.password,
        redirect: false,
      });
      if (signInResult?.error) {
        toast.success('Account created. Please sign in.');
        router.push('/login');
        return;
      }
      router.push(next);
      router.refresh();
    });
  }

  return (
    <Card>
      <CardContent className="pt-6">
        <form onSubmit={onSubmit} className="space-y-4" noValidate>
          {formError && (
            <p
              role="alert"
              className="border-destructive/30 bg-destructive/5 text-destructive rounded-md border px-3 py-2 text-[12.5px]"
            >
              {formError}
            </p>
          )}
          <div className="space-y-2">
            <Label htmlFor="orgName">Workspace name</Label>
            <Input
              id="orgName"
              placeholder="Acme Support"
              value={form.orgName}
              onChange={update('orgName')}
              aria-invalid={errors.orgName ? true : undefined}
              aria-describedby={errors.orgName ? 'orgName-error' : undefined}
              autoComplete="organization"
            />
            <FieldError id="orgName-error" message={errors.orgName} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="name">Your name</Label>
            <Input
              id="name"
              placeholder="Jane Doe"
              value={form.name}
              onChange={update('name')}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={errors.name ? 'name-error' : undefined}
              autoComplete="name"
              required
            />
            <FieldError id="name-error" message={errors.name} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              placeholder="jane@acme.com"
              value={form.email}
              onChange={update('email')}
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={errors.email ? 'email-error' : undefined}
              autoComplete="username"
              required
            />
            <FieldError id="email-error" message={errors.email} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              placeholder="At least 8 characters"
              value={form.password}
              onChange={update('password')}
              aria-invalid={errors.password ? true : undefined}
              aria-describedby={errors.password ? 'password-error' : undefined}
              autoComplete="new-password"
              required
            />
            <FieldError id="password-error" message={errors.password} />
          </div>
          <Button type="submit" className="w-full" disabled={pending}>
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Create workspace
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-destructive text-[12px]">
      {message}
    </p>
  );
}
