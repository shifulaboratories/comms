'use client';

import { signOut } from 'next-auth/react';
import { clearLocalCache } from '@/lib/local-cache';
import { clearQueue } from '@/lib/offline-queue';
import { LogOut, Settings, Monitor, Moon, Sun, ChevronsUpDown } from 'lucide-react';
import Link from 'next/link';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { useTheme, type Theme } from '@/components/app/theme-provider';
import { cn, initials } from '@/lib/utils';

const THEMES: { value: Theme; label: string; icon: React.ElementType }[] = [
  { value: 'light', label: 'Light', icon: Sun },
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'system', label: 'System', icon: Monitor },
];

export function UserMenu({
  user,
}: {
  user: { name?: string | null; email?: string | null; image?: string | null };
}) {
  const { theme, setTheme } = useTheme();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger className="hover:bg-accent data-[state=open]:bg-accent group flex w-full items-center gap-2.5 rounded-lg p-2 text-left transition-colors duration-150">
        <Avatar className="ring-border h-7 w-7 ring-1">
          {user.image && <AvatarImage src={user.image} alt={user.name ?? ''} />}
          <AvatarFallback className="text-[11px] font-semibold">
            {initials(user.name)}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-medium leading-tight">{user.name ?? 'Account'}</p>
          <p className="text-muted-foreground truncate text-[11px] leading-tight">{user.email}</p>
        </div>
        <ChevronsUpDown className="text-muted-foreground/60 group-hover:text-muted-foreground h-3.5 w-3.5 shrink-0 transition-colors" />
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" side="top" className="w-60">
        <DropdownMenuLabel className="text-muted-foreground truncate text-xs font-normal">
          {user.email}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />

        {/* Segmented theme control — one row, no nested submenu to hunt through. */}
        <div className="px-1 py-1">
          <div className="bg-secondary/70 flex items-center gap-1 rounded-lg p-0.5">
            {THEMES.map((t) => {
              const Icon = t.icon;
              const active = theme === t.value;
              return (
                <button
                  key={t.value}
                  type="button"
                  onClick={() => setTheme(t.value)}
                  className={cn(
                    'ease-smooth flex flex-1 items-center justify-center gap-1.5 rounded-[0.4rem] px-2 py-1.5 text-[11px] font-medium transition-all duration-200',
                    active
                      ? 'bg-surface text-foreground shadow-xs'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                  aria-pressed={active}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {t.label}
                </button>
              );
            })}
          </div>
        </div>

        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/settings">
            <Settings className="mr-2 h-4 w-4" />
            Settings
          </Link>
        </DropdownMenuItem>
        <DropdownMenuItem
          onClick={async () => {
            // Nothing of this person's may stay on a shared machine.
            clearQueue();
            await clearLocalCache();
            await signOut({ callbackUrl: '/login' });
          }}
        >
          <LogOut className="mr-2 h-4 w-4" />
          Sign out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
