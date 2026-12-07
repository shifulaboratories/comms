import type { MetadataRoute } from 'next';
import { site } from '@/lib/site';
import { posts } from '@/lib/posts';
import { useCases } from '@/lib/use-cases';

// Static so it works in the Cloudflare static export too.
export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  const pages = ['', '/pricing', '/setup', '/contact', '/blog', '/for'].map((path) => ({
    url: `${site.url}${path}`,
    changeFrequency: 'monthly' as const,
    priority: path === '' ? 1 : 0.7,
  }));
  const articles = posts.map((p) => ({
    url: `${site.url}/blog/${p.slug}`,
    lastModified: p.date,
    changeFrequency: 'monthly' as const,
    priority: 0.6,
  }));
  const audiences = useCases.map((u) => ({
    url: `${site.url}/for/${u.slug}`,
    changeFrequency: 'monthly' as const,
    priority: 0.7,
  }));
  return [...pages, ...audiences, ...articles];
}
