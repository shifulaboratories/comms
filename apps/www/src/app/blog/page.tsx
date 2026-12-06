import type { Metadata } from 'next';
import Link from 'next/link';
import { apiComparisons, textingComparisons, guides, type Post } from '@/lib/posts';
import { Arrow } from '@/components/ui/icons';

export const metadata: Metadata = {
  title: 'Blog: iMessage for business, compared',
  description:
    'How Comms compares with iMessage APIs like Sendblue and Linq, and texting tools like Front, Zendesk, Podium and Quo.',
  alternates: { canonical: '/blog' },
};

function Card({ post }: { post: Post }) {
  return (
    <Link
      href={`/blog/${post.slug}`}
      className="panel group flex flex-col rounded-2xl p-6 transition-transform duration-300 hover:-translate-y-0.5"
    >
      <p className="text-accent-soft text-[12px] font-medium">
        {post.kind === 'vs' ? `Comms vs ${post.competitor}` : 'Guide'}
      </p>
      <h3 className="mt-3 text-lg leading-snug">{post.title}</h3>
      <p className="text-muted-foreground mt-3 flex-1 text-sm leading-relaxed">{post.description}</p>
      <span className="text-foreground mt-5 inline-flex items-center gap-1.5 text-sm">
        Read <Arrow className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
      </span>
    </Link>
  );
}

export default function BlogIndex() {
  return (
    <>
      <section className="container pb-12 pt-36 sm:pt-44">
        <p className="text-accent-soft text-[13px] font-medium">Blog</p>
        <h1 className="text-gradient mt-3 max-w-[18ch] text-5xl leading-[1.02] sm:text-6xl">
          iMessage for business, without renting a line.
        </h1>
        <p className="text-muted-foreground mt-6 max-w-[60ch] text-lg leading-relaxed">
          How Comms compares with the iMessage APIs and texting tools, and what is really going on
          behind every blue bubble a business sends.
        </p>
      </section>

      {[
        { h: 'Compared with iMessage APIs', items: apiComparisons },
        { h: 'Compared with business texting and help desks', items: textingComparisons },
      ].map((g) => (
        <section key={g.h} className="container pb-16">
          <h2 className="text-2xl">{g.h}</h2>
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {g.items.map((p) => (
              <Card key={p.slug} post={p} />
            ))}
          </div>
        </section>
      ))}

      <section className="container pb-24">
        <h2 className="text-2xl">Guides</h2>
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {guides.map((p) => (
            <Card key={p.slug} post={p} />
          ))}
        </div>
      </section>
    </>
  );
}
