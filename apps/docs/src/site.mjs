// The docs site's table of contents. Each page is a Markdown file somewhere in
// the repo, so the same file reads well on GitHub and here. Paths are relative
// to the repo root. A link from one of these files to another becomes a link
// between pages; a link to any other repo file goes to GitHub.

export const site = {
  title: 'Comms docs',
  repo: 'https://github.com/shifulaboratories/comms',
  branch: 'main',
};

export const nav = [
  {
    section: 'Get started',
    pages: [
      { slug: 'index', file: 'docs/index.md', title: 'Overview' },
      { slug: 'setup', file: 'docs/setup.md', title: 'Set up Comms' },
      { slug: 'installers', file: 'docs/installers.md', title: 'Downloads and installers' },
    ],
  },
  {
    section: 'Hosting',
    pages: [
      { slug: 'hosting', file: 'docs/hosting.md', title: 'Choose where it runs' },
      { slug: 'mac-mini', file: 'deploy/mac-mini/README.md', title: 'Mac mini, by hand' },
      { slug: 'railway', file: 'docs/railway.md', title: 'Railway' },
      { slug: 'cloudflare', file: 'deploy/cloudflare/README.md', title: 'Cloudflare' },
      { slug: 'docker', file: 'docs/docker.md', title: 'Docker and Supabase' },
      {
        slug: 'configuration',
        file: '.env.example',
        title: 'Configuration reference',
        generated: 'env',
      },
    ],
  },
  {
    section: 'Messaging',
    pages: [
      { slug: 'bluebubbles', file: 'docs/bluebubbles.md', title: 'iMessage and BlueBubbles' },
      { slug: 'channels', file: 'docs/channels.md', title: 'WhatsApp, Signal and more' },
      { slug: 'slack-teams', file: 'docs/slack-teams.md', title: 'Slack and Microsoft Teams' },
    ],
  },
  {
    section: 'Apps',
    pages: [
      { slug: 'plugins', file: 'docs/plugins.md', title: 'Apps and CRM integrations' },
      { slug: 'calendly', file: 'docs/calendly.md', title: 'Calendly' },
      { slug: 'calcom', file: 'docs/calcom.md', title: 'Cal.com' },
      { slug: 'google-calendar', file: 'docs/google-calendar.md', title: 'Google Calendar' },
      { slug: 'stripe', file: 'docs/stripe.md', title: 'Stripe' },
      { slug: 'shopify', file: 'docs/shopify.md', title: 'Shopify' },
      { slug: 'hubspot', file: 'docs/hubspot.md', title: 'HubSpot' },
      { slug: 'attio', file: 'docs/attio.md', title: 'Attio' },
      { slug: 'connect', file: 'docs/connect.md', title: 'Connecting other inboxes' },
      { slug: 'hubspot-inbox', file: 'docs/hubspot-inbox.md', title: 'HubSpot’s inbox' },
      { slug: 'gohighlevel', file: 'docs/gohighlevel.md', title: 'GoHighLevel' },
      { slug: 'zendesk', file: 'docs/zendesk.md', title: 'Zendesk' },
    ],
  },
  {
    section: 'AI and developers',
    pages: [
      { slug: 'mcp', file: 'docs/mcp.md', title: 'Claude, ChatGPT and MCP' },
      { slug: 'api', file: 'docs/api.md', title: 'REST API and webhooks' },
      { slug: 'automation', file: 'docs/automation.md', title: 'Zapier, Make and n8n' },
    ],
  },
  {
    section: 'Run it',
    pages: [
      { slug: 'updates', file: 'docs/updates.md', title: 'Updates' },
      { slug: 'troubleshooting', file: 'docs/troubleshooting.md', title: 'Troubleshooting' },
      { slug: 'signing', file: 'docs/signing.md', title: 'Signing the installers' },
    ],
  },
];
