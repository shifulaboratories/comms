import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getPost, posts, type Comparison, type Guide, type Section } from '@/lib/posts';
import { site, downloads } from '@/lib/site';
import { Arrow, Check } from '@/components/ui/icons';

export const dynamicParams = false;

export function generateStaticParams() {
  return posts.map((p) => ({ slug: p.slug }));
}

type Props = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const post = getPost((await params).slug);
  if (!post) return {};
  return {
    title: post.title,
    description: post.description,
    keywords: post.keywords,
    alternates: { canonical: `/blog/${post.slug}` },
    openGraph: {
      type: 'article',
      title: post.title,
      description: post.description,
      publishedTime: post.date,
      url: `/blog/${post.slug}`,
    },
  };
}

const fmt = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', {
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });

function Sections({ items }: { items: Section[] }) {
  return (
    <div className="space-y-12">
      {items.map((s) => (
        <section key={s.h}>
          <h2 className="text-2xl leading-tight sm:text-3xl">{s.h}</h2>
          {s.p.map((p) => (
            <p key={p} className="text-muted-foreground mt-4 text-[17px] leading-relaxed">
              {p}
            </p>
          ))}
        </section>
      ))}
    </div>
  );
}

function VsTable({ post }: { post: Comparison }) {
  return (
    <div className="panel overflow-x-auto rounded-2xl">
      <table className="w-full min-w-[520px] text-left text-sm">
        <thead>
          <tr className="border-line border-b">
            <th className="text-subtle w-[28%] px-5 py-4 font-medium" />
            <th className="text-accent-soft px-5 py-4 font-semibold">Comms</th>
            <th className="text-muted-foreground px-5 py-4 font-medium">{post.competitor}</th>
          </tr>
        </thead>
        <tbody>
          {post.rows.map((r) => (
            <tr key={r.label} className="border-line border-b last:border-0">
              <td className="text-subtle px-5 py-3.5 align-top">{r.label}</td>
              <td className="text-foreground px-5 py-3.5 align-top">
                <span className="flex gap-2">
                  <Check className="text-accent-soft mt-[3px] h-4 w-4 shrink-0" />
                  {r.comms}
                </span>
              </td>
              <td className="text-muted-foreground px-5 py-3.5 align-top">{r.them}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cta() {
  return (
    <div className="panel mt-16 rounded-3xl p-8 sm:p-10">
      <h2 className="text-3xl leading-tight">Put your iMessage number in a team inbox today.</h2>
      <p className="text-muted-foreground mt-4 max-w-[56ch] leading-relaxed">
        Install Comms on the Mac signed in to iMessage, invite your team, and answer together. Free
        and open source, about ten minutes to set up.
      </p>
      <div className="mt-7 flex flex-wrap gap-3">
        <a href={downloads.macServerAppleSilicon} className="btn-primary h-11 px-5">
          Download Comms for Mac <Arrow className="h-4 w-4" />
        </a>
        <Link href="/setup" className="btn-ghost h-11 px-5">
          See the setup guide
        </Link>
        <Link href={site.contact} className="btn-ghost h-11 px-5">
          Have us set it up
        </Link>
      </div>
    </div>
  );
}

export default async function PostPage({ params }: Props) {
  const post = getPost((await params).slug);
  if (!post) notFound();

  const url = `${site.url}/blog/${post.slug}`;
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'Article',
      headline: post.title,
      description: post.description,
      datePublished: post.date,
      dateModified: post.date,
      mainEntityOfPage: url,
      author: { '@type': 'Organization', name: site.name, url: site.url },
      publisher: { '@type': 'Organization', name: site.name, url: site.url },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: post.faq.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
  ];
  // Same kind and group first, so a texting comparison suggests other texting comparisons.
  const key = (p: (typeof posts)[number]) => `${p.kind}:${p.kind === 'vs' ? (p.group ?? '') : ''}`;
  const related = posts
    .filter((p) => p.slug !== post.slug)
    .sort((a, b) => Number(key(b) === key(post)) - Number(key(a) === key(post)))
    .slice(0, 3);

  return (
    <article className="container pb-24 pt-36 sm:pt-44">
      <script
        type="application/ld+json"
        // Our own static data, serialized; < is escaped so no string can close the tag.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <div className="mx-auto max-w-[760px]">
        <Link href="/blog" className="text-muted-foreground hover:text-foreground text-sm">
          ← Blog
        </Link>
        <h1 className="text-gradient mt-6 text-4xl leading-[1.05] sm:text-5xl">{post.title}</h1>
        <p className="text-subtle mt-5 text-sm">
          {fmt(post.date)}
          {post.kind === 'vs' && <> · {post.competitor} pricing and features checked {post.checked}</>}
        </p>

        {post.kind === 'vs' ? (
          <VsBody post={post} />
        ) : (
          <GuideBody post={post} />
        )}

        <section className="mt-16">
          <h2 className="text-2xl">Questions</h2>
          <div className="border-line mt-5 divide-y divide-white/[0.08] border-y">
            {post.faq.map((f) => (
              <div key={f.q} className="py-5">
                <h3 className="text-[16px] font-medium">{f.q}</h3>
                <p className="text-muted-foreground mt-2 leading-relaxed">{f.a}</p>
              </div>
            ))}
          </div>
        </section>

        <Cta />

        <section className="mt-16">
          <h2 className="text-xl">Keep reading</h2>
          <ul className="mt-4 space-y-3">
            {related.map((r) => (
              <li key={r.slug}>
                <Link href={`/blog/${r.slug}`} className="text-accent-soft hover:underline">
                  {r.title}
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </article>
  );
}

function VsBody({ post }: { post: Comparison }) {
  return (
    <>
      <div className="panel mt-8 rounded-2xl p-6">
        <p className="text-accent-soft text-[13px] font-medium">The short answer</p>
        <p className="mt-2 text-[17px] leading-relaxed">{post.tldr}</p>
      </div>
      <div className="mt-10">
        <VsTable post={post} />
      </div>
      <div className="mt-14">
        <Sections items={post.pains} />
      </div>
      <section className="mt-12">
        <h2 className="text-2xl leading-tight">When {post.competitor} is the better fit</h2>
        <p className="text-muted-foreground mt-4 text-[17px] leading-relaxed">
          {post.fit}{' '}
          <a href={post.competitorUrl} target="_blank" rel="noreferrer nofollow" className="underline underline-offset-4">
            See {post.competitor}&rsquo;s current pricing
          </a>
          .
        </p>
      </section>
    </>
  );
}

function GuideBody({ post }: { post: Guide }) {
  return (
    <>
      <p className="mt-8 text-[19px] leading-relaxed">{post.intro}</p>
      <div className="mt-12">
        <Sections items={post.sections} />
      </div>
    </>
  );
}
