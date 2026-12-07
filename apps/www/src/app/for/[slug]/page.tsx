import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getUseCase, pillars, useCases, type UseCase } from '@/lib/use-cases';
import { comparisons } from '@/lib/posts';
import { site, downloads } from '@/lib/site';
import { Arrow, Check } from '@/components/ui/icons';

export const dynamicParams = false;

export function generateStaticParams() {
  return useCases.map((u) => ({ slug: u.slug }));
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const u = getUseCase((await params).slug);
  if (!u) return {};
  return {
    title: u.title,
    description: u.description,
    keywords: u.keywords,
    alternates: { canonical: `/for/${u.slug}` },
    openGraph: { type: 'website', title: u.title, description: u.description, url: `/for/${u.slug}` },
  };
}

function Example({ items }: { items: UseCase['example'] }) {
  return (
    <div className="panel rounded-3xl p-5 sm:p-6" aria-label="Example conversation">
      <div className="space-y-3">
        {items.map((m) =>
          m.from === 'note' ? (
            <p
              key={m.text}
              className="rounded-xl border border-amber-300/20 bg-amber-300/[0.06] px-3.5 py-2.5 text-[13px] leading-relaxed text-amber-100/90"
            >
              <span className="font-medium">Internal note · </span>
              {m.text}
            </p>
          ) : (
            <div key={m.text} className={m.from === 'us' ? 'flex justify-end' : 'flex'}>
              <p
                className={
                  m.from === 'us'
                    ? 'max-w-[80%] rounded-2xl rounded-br-md bg-[#0a84ff] px-4 py-2.5 text-[15px] leading-snug text-white'
                    : 'max-w-[80%] rounded-2xl rounded-bl-md bg-white/[0.09] px-4 py-2.5 text-[15px] leading-snug'
                }
              >
                {m.text}
              </p>
            </div>
          ),
        )}
      </div>
    </div>
  );
}

export default async function UseCasePage({ params }: Props) {
  const u = getUseCase((await params).slug);
  if (!u) notFound();

  const url = `${site.url}/for/${u.slug}`;
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: u.title,
      description: u.description,
      url,
      about: {
        '@type': 'SoftwareApplication',
        name: site.name,
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'macOS, Windows, Linux, Web',
        offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: u.faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
  ];
  const others = useCases.filter((o) => o.slug !== u.slug);

  return (
    <>
      <script
        type="application/ld+json"
        // Our own static data, serialized; < is escaped so no string can close the tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />

      <section className="relative overflow-hidden pb-16 pt-36 sm:pt-44">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="animate-aurora bg-accent/20 absolute -top-40 left-1/4 h-[460px] w-[460px] rounded-full blur-[130px]" />
        </div>
        <div className="container relative grid items-center gap-12 lg:grid-cols-[1.15fr_1fr]">
          <div>
            <p className="text-accent-soft text-[13px] font-medium">{u.eyebrow}</p>
            <h1 className="text-gradient mt-3 max-w-[18ch] text-5xl leading-[1.02] sm:text-6xl">
              {u.headline}
            </h1>
            <p className="text-muted-foreground mt-6 max-w-[58ch] text-lg leading-relaxed">{u.lede}</p>
            <div className="mt-8 flex flex-wrap gap-3">
              <a href={downloads.macServerAppleSilicon} className="btn-primary h-11 px-5">
                Download Comms for Mac <Arrow className="h-4 w-4" />
              </a>
              <Link href={site.contact} className="btn-ghost h-11 px-5">
                Have us set it up
              </Link>
            </div>
          </div>
          <Example items={u.example} />
        </div>
      </section>

      <section className="container pb-20">
        <div className="grid gap-4 md:grid-cols-3">
          {pillars.map((p) => (
            <div key={p.h} className="panel rounded-2xl p-6">
              <Check className="text-accent-soft h-5 w-5" />
              <h2 className="mt-4 text-lg">{p.h}</h2>
              <p className="text-muted-foreground mt-2 text-sm leading-relaxed">{p.p}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container pb-20">
        <h2 className="max-w-[22ch] text-3xl leading-tight sm:text-4xl">What goes wrong today</h2>
        <div className="mt-8 grid gap-8 md:grid-cols-3">
          {u.pains.map((p) => (
            <div key={p.h}>
              <h3 className="text-lg">{p.h}</h3>
              <p className="text-muted-foreground mt-2 leading-relaxed">{p.p}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container pb-20">
        <h2 className="max-w-[22ch] text-3xl leading-tight sm:text-4xl">How your team works in Comms</h2>
        <div className="mt-8 grid gap-4 sm:grid-cols-2">
          {u.workflow.map((w) => (
            <div key={w.h} className="panel rounded-2xl p-6">
              <h3 className="text-lg">{w.h}</h3>
              <p className="text-muted-foreground mt-2 leading-relaxed">{w.p}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="container pb-20">
        <div className="mx-auto max-w-[760px]">
          <h2 className="text-3xl">Questions</h2>
          <div className="border-line mt-6 divide-y divide-white/[0.08] border-y">
            {u.faq.map((f) => (
              <div key={f.q} className="py-5">
                <h3 className="text-[16px] font-medium">{f.q}</h3>
                <p className="text-muted-foreground mt-2 leading-relaxed">{f.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="container pb-24">
        <div className="panel rounded-3xl p-8 sm:p-10">
          <h2 className="text-3xl leading-tight">Put your iMessage number in a team inbox today.</h2>
          <p className="text-muted-foreground mt-4 max-w-[60ch] leading-relaxed">
            Free and open source, about ten minutes to set up on the Mac signed in to your iMessage.
            Or we can set it up for you and connect it to the tools you already use.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/setup" className="btn-primary h-11 px-5">
              See the setup guide <Arrow className="h-4 w-4" />
            </Link>
            <Link href="/pricing" className="btn-ghost h-11 px-5">
              Pricing
            </Link>
            <Link href={site.contact} className="btn-ghost h-11 px-5">
              Talk to us
            </Link>
          </div>
        </div>

        <div className="mt-14 grid gap-10 sm:grid-cols-2">
          <div>
            <h2 className="text-xl">Comms for other teams</h2>
            <ul className="mt-4 space-y-2.5">
              {others.map((o) => (
                <li key={o.slug}>
                  <Link href={`/for/${o.slug}`} className="text-accent-soft hover:underline">
                    {o.audience}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div>
            <h2 className="text-xl">Compare</h2>
            <ul className="mt-4 space-y-2.5">
              {comparisons.slice(0, 4).map((c) => (
                <li key={c.slug}>
                  <Link href={`/blog/${c.slug}`} className="text-accent-soft hover:underline">
                    Comms vs {c.competitor}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </>
  );
}
