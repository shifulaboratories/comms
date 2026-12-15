'use client';

import { TooltipProvider } from '@/components/ui/tooltip';
import { ThemeProvider } from '@/components/app/theme-provider';
import { MotionProvider } from '@/components/ui/motion';

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={200}>
        <MotionProvider>{children}</MotionProvider>
      </TooltipProvider>
    </ThemeProvider>
  );
}
