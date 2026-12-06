import type { Metadata } from 'next';
import Link from 'next/link';
import { pillars, useCases } from '@/lib/use-cases';
import { Arrow } from '@/components/ui/icons';

export const metadata: Metadata = {
  title: 'iMessage for business teams: real estate, recruiting, sales and support',
  description:
    'How real estate, recruiting, agency, sales and support teams run a shared iMessage inbox on their own Mac and number with Comms. No per-line fees.',
  alternates: { canonical: '/for' },
};

export default function UseCasesIndex() {
  return (
    <>
      <section className="container pb-12 pt-36 sm:pt-44">
        <p className="text-accent-soft text-[13px] font-medium">Who it&rsquo;s for</p>
        <h1 className="text-gradient mt-3 max-w-[18ch] text-5xl leading-[1.02] sm:text-6xl">
          One iMessage number. Your whole team behind it.
        </h1>
        <p className="text-muted-foreground mt-6 max-w-[60ch] text-lg leading-relaxed">
          {pillars.map((p) => p.h).join('. ')}.
        </p>
      </section>

      <section className="container pb-24">
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {useCases.map((u) => (
            <Link
              key={u.slug}
              href={`/for/${u.slug}`}
              className="panel group flex flex-col rounded-2xl p-6 transition-transform duration-300 hover:-translate-y-0.5"
            >
              <p className="text-accent-soft text-[12px] font-medium">{u.audience}</p>
              <h2 className="mt-3 text-lg leading-snug">{u.headline}</h2>
              <p className="text-muted-foreground mt-3 flex-1 text-sm leading-relaxed">{u.description}</p>
              <span className="text-foreground mt-5 inline-flex items-center gap-1.5 text-sm">
                See how <Arrow className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
              </span>
            </Link>
          ))}
        </div>
      </section>
    </>
  );
}
