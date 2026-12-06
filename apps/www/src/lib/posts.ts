/**
 * Blog posts, as data. No MDX or CMS: the site exports as static files, and
 * typed objects keep every post on the same layout (and the same JSON-LD).
 *
 * Comparison posts lead with the problems Comms solves better. Keep every
 * claim about a competitor checkable: their own pricing page or docs, with the
 * month it was read in `checked`. Re-check before changing a number.
 */

export type Faq = { q: string; a: string };
export type Section = { h: string; p: string[] };

type Base = {
  slug: string;
  title: string;
  /** Meta description: under ~155 characters, says who it's for. */
  description: string;
  /** ISO date first published. */
  date: string;
  /** Search phrases this post is written to answer. */
  keywords: string[];
  faq: Faq[];
};

export type Comparison = Base & {
  kind: 'vs';
  competitor: string;
  competitorUrl: string;
  /** Month the competitor's public pricing and docs were read. */
  checked: string;
  /** Two or three sentences: the answer, up top. */
  tldr: string;
  rows: { label: string; comms: string; them: string }[];
  /** The pain points where Comms wins, strongest first. */
  pains: Section[];
  /** Who the competitor still suits. Short and fair: it makes the rest believable. */
  fit: string;
};

export type Guide = Base & {
  kind: 'guide';
  intro: string;
  sections: Section[];
};

export type Post = Comparison | Guide;

const commsPrice = 'Free and open source (AGPLv3); you supply a Mac';

export const posts: Post[] = [
  {
    kind: 'vs',
    slug: 'comms-vs-sendblue',
    competitor: 'Sendblue',
    competitorUrl: 'https://sendblue.com/pricing',
    checked: 'December 2026',
    date: '2026-12-06',
    title: 'Comms vs Sendblue: a team iMessage inbox without per-line fees',
    description:
      'Sendblue rents you an iMessage line on its Macs for $100+ a month. Comms runs on your own Mac and number, with a shared team inbox built in.',
    keywords: ['sendblue alternative', 'sendblue pricing', 'imessage api for business', 'sendblue vs'],
    tldr: 'Sendblue is an iMessage API for developers: it rents you a phone number on a Mac in its data center, from $100 a month per line. Comms gives your team a shared iMessage inbox on a Mac you own, using the number your customers already have, with no per-line fee.',
    rows: [
      { label: 'What it is', comms: 'Shared team inbox and help desk', them: 'Developer API and webhooks' },
      { label: 'Price', comms: commsPrice, them: '$100/mo per line; outbound and team plans by quote' },
      { label: 'Phone number', comms: 'Your existing number', them: 'A new number Sendblue assigns' },
      { label: 'Where messages live', comms: 'On your Mac or your cloud', them: "On Sendblue's servers" },
      { label: 'Assign, notes, macros, SLAs', comms: 'Built in', them: 'Build it yourself' },
      { label: 'Claude / ChatGPT (MCP)', comms: 'Built in, acts as a teammate', them: 'MCP server for sending' },
      { label: 'WhatsApp, Signal and more', comms: 'Optional, same inbox', them: 'No' },
    ],
    pains: [
      {
        h: 'You pay rent on every number, every month',
        p: [
          "Sendblue's production plan is $100 per month for each dedicated line, and outbound and multi-line team plans are quote-only. Five numbers is about $6,000 a year before you've written a line of inbox code.",
          'Comms is free to self-host. The only hardware is a Mac signed in to iMessage, which you buy once. Add teammates without adding seats or lines.',
        ],
      },
      {
        h: 'Your customers have to learn a new number',
        p: [
          "A rented line is a brand-new number. Every customer who already texts your business, your owner or your account manager has to be told to save a different one, and the history stays on the old phone.",
          'Comms connects to the Apple ID and number you already use, so existing threads and contacts come with you. Customers notice nothing except faster replies.',
        ],
      },
      {
        h: 'An API is not an inbox',
        p: [
          'Sendblue gives you endpoints and webhooks. To actually answer customers as a team you still need to build the inbox: assignment, statuses, internal notes, canned replies, collision handling when two people reply at once, and search.',
          'Comms ships all of that. Conversations become tickets with an owner, a status and a priority, teammates leave private notes, macros send common replies in one click, and sends are serialized per conversation so two agents never talk over each other.',
        ],
      },
      {
        h: 'Your messages sit on someone else\'s Mac',
        p: [
          "With a hosted line, every customer message passes through and is stored by the provider. For many teams that's the part legal asks about first.",
          'Comms runs on infrastructure you own: the office Mac, or your own cloud account. Photos and history stay on your hardware.',
        ],
      },
      {
        h: 'AI should work the inbox, not just send texts',
        p: [
          'Comms has a built-in MCP server, so Claude, ChatGPT or Cursor can triage, draft, tag, assign and close conversations like a teammate, with a drafts-only mode when you want a human to approve every send.',
        ],
      },
    ],
    fit: 'Sendblue makes sense if you are a developer building your own product on iMessage, you want a number you never have to think about hardware for, and you need SOC 2 paperwork today.',
    faq: [
      {
        q: 'Is Comms a Sendblue alternative?',
        a: 'Yes, for teams that want to answer customers over iMessage together. Comms is a shared inbox and help desk on your own Mac and number; Sendblue is an API that rents you a line on its hardware.',
      },
      {
        q: 'Does Sendblue use real Macs?',
        a: 'Yes. Sendblue says it runs real Mac minis in data centers, each signed in to an Apple ID. Comms uses the same kind of Mac, except it is yours.',
      },
      {
        q: 'Can Comms send iMessage from code too?',
        a: 'Yes. Comms has an API with tokens and an MCP server, so scripts and AI agents can read and send messages through the same inbox your team uses.',
      },
    ],
  },
  {
    kind: 'vs',
    slug: 'comms-vs-linq',
    competitor: 'Linq',
    competitorUrl: 'https://linqapp.com',
    checked: 'December 2026',
    date: '2026-12-06',
    title: 'Comms vs Linq: iMessage for your team without an enterprise contract',
    description:
      'Linq sells quote-only iMessage lines with setup fees and annual contracts. Comms is a free, self-hosted iMessage team inbox on your own number.',
    keywords: ['linq alternative', 'linq blue pricing', 'linq imessage api', 'imessage for business'],
    tldr: 'Linq sells iMessage, RCS and SMS lines to companies building AI agents, priced by quote with setup fees and annual contracts. Comms gives your team a shared iMessage inbox on a Mac and number you own, free to self-host and set up in about ten minutes.',
    rows: [
      { label: 'What it is', comms: 'Shared team inbox and help desk', them: 'Messaging API for AI agents' },
      { label: 'Price', comms: commsPrice, them: 'Quote only; customers report setup fees and annual terms' },
      { label: 'Time to first message', comms: 'About 10 minutes', them: 'Sales call first' },
      { label: 'Phone number', comms: 'Your existing number', them: 'Numbers Linq provides' },
      { label: 'Where messages live', comms: 'On your Mac or your cloud', them: "On Linq's platform" },
      { label: 'Team inbox', comms: 'Built in', them: 'Build it yourself' },
    ],
    pains: [
      {
        h: 'No price on the page, a contract at the end',
        p: [
          "Linq doesn't publish prices. Buyers report setup fees in the hundreds to thousands of dollars and annual commitments. That's fine for a funded AI company sending millions of messages, and a lot of friction for a team that wants to answer its customers.",
          'Comms is open source. Download it, install it on the Mac, invite the team. If you want it set up for you, that is a fixed quote for work, not rent on your own messages.',
        ],
      },
      {
        h: 'Built for bots, not for your team',
        p: [
          "Linq's product is infrastructure for AI agents. Humans answering customers still need an inbox on top: who owns this conversation, what did we promise, what's still open.",
          'Comms is that inbox, with tickets, notes, macros and SLAs. AI joins through the built-in MCP server and autopilot rules you control, so people and agents work the same queue.',
        ],
      },
      {
        h: 'Your relationships stay on your number',
        p: [
          'Lines from any hosted provider belong to that provider. If you leave, the number and the history may not come with you.',
          'With Comms the Apple ID, the number and every message stay yours. Stop using Comms tomorrow and your Mac still has every conversation in Messages.',
        ],
      },
    ],
    fit: 'Linq is a strong pick if you are a large consumer brand or AI company that needs managed numbers at high volume, RCS and voice from one vendor, and a dedicated account team.',
    faq: [
      {
        q: 'Is there a free alternative to Linq for iMessage?',
        a: 'Comms is free and open source. It runs on a Mac you own and turns your iMessage number into a shared team inbox with an API and MCP server for AI agents.',
      },
      {
        q: 'Does Comms work with AI agents like Linq does?',
        a: 'Yes. Comms has a built-in MCP server and API tokens, so Claude, ChatGPT or your own agent can read, draft and send, with access levels such as drafts-only.',
      },
    ],
  },
  {
    kind: 'vs',
    slug: 'comms-vs-loopmessage',
    competitor: 'LoopMessage',
    competitorUrl: 'https://loopmessage.com',
    checked: 'December 2026',
    date: '2026-12-06',
    title: 'Comms vs LoopMessage: skip the warm-up, keep your number',
    description:
      'LoopMessage needs a DUNS number, an Apple ID, a warm-up period and add-on fees. Comms uses the number you already have, in a team inbox.',
    keywords: ['loopmessage alternative', 'loopmessage pricing', 'imessage api no warm up'],
    tldr: 'LoopMessage rents iMessage senders with daily contact caps, a warm-up period and monthly add-ons for the phone number, SMS and RCS. Comms uses the number your customers already text and gives your whole team one inbox for it.',
    rows: [
      { label: 'What it is', comms: 'Shared team inbox and help desk', them: 'iMessage sending API' },
      { label: 'Price', comms: commsPrice, them: 'From $59.99/mo, plus add-ons for number, SMS and RCS' },
      { label: 'Setup', comms: 'Install on the Mac, connect iMessage', them: 'DUNS, Apple ID and a warm-up period' },
      { label: 'Phone number', comms: 'Your existing number, already trusted', them: 'A new sender that must be warmed up' },
      { label: 'Team inbox', comms: 'Built in', them: 'Build it yourself' },
    ],
    pains: [
      {
        h: 'Warm-up exists because the number is new',
        p: [
          'Fresh senders look like spam to Apple, so providers make you warm them up slowly and cap how many people you can reach per day.',
          'A number that has texted real customers for years already looks like what it is: a business talking to people it knows. Comms uses that number instead of starting from zero.',
        ],
      },
      {
        h: 'Add-ons add up',
        p: [
          'The base plan is only the start: the phone number, SMS fallback and RCS are each extra every month.',
          'Comms has no line, seat or message fees. iMessage comes through your Mac, and other channels such as WhatsApp, Signal and SMS can join the same inbox through optional open-source bridges.',
        ],
      },
      {
        h: 'Sending is half the job',
        p: [
          'Customers reply. Someone has to own that reply, see what was said before, and close the loop. Comms turns every conversation into a ticket your team can assign, note and resolve.',
        ],
      },
    ],
    fit: 'LoopMessage can suit a developer who needs a single programmatic sender quickly and has no Mac or existing business number to bring.',
    faq: [
      {
        q: 'Do I need to warm up a number with Comms?',
        a: 'No. Comms connects to the Apple ID and number you already use. Like any iMessage account, it is meant for real conversations rather than bulk cold messages.',
      },
    ],
  },
  {
    kind: 'vs',
    slug: 'comms-vs-blooio',
    competitor: 'Blooio',
    competitorUrl: 'https://blooio.com',
    checked: 'December 2026',
    date: '2026-12-06',
    title: 'Comms vs Blooio: own your iMessage line instead of sharing one',
    description:
      'Blooio rents shared and dedicated iMessage numbers by the month. Comms runs on your Mac with your number and gives your team one shared inbox.',
    keywords: ['blooio alternative', 'blooio pricing', 'shared imessage number for business'],
    tldr: 'Blooio rents iMessage numbers, from a shared number at the low end to dedicated outbound lines, billed monthly per number. Comms puts your own number in a shared team inbox on hardware you control, with no monthly line fee.',
    rows: [
      { label: 'What it is', comms: 'Shared team inbox and help desk', them: 'iMessage API and integrations' },
      { label: 'Price', comms: commsPrice, them: 'Monthly per number, shared or dedicated' },
      { label: 'Phone number', comms: 'Your existing number', them: 'Shared pool or a rented dedicated number' },
      { label: 'Where messages live', comms: 'On your Mac or your cloud', them: "On Blooio's platform" },
      { label: 'Team inbox', comms: 'Built in', them: 'Via integrations such as HubSpot and GoHighLevel' },
    ],
    pains: [
      {
        h: 'A shared number is shared with strangers',
        p: [
          "Cheap tiers put many businesses on one number, so your customers see a number that isn't really yours and other senders' behaviour can affect it.",
          'With Comms the number is yours alone, and it is the one your customers already have saved.',
        ],
      },
      {
        h: 'Your data, your hardware',
        p: [
          'Comms runs on the office Mac or your own cloud account, so messages and photos never sit on a third party\'s platform. That is a simpler answer when a customer or auditor asks where their texts go.',
        ],
      },
      {
        h: 'An inbox your whole team can use',
        p: [
          'Comms gives every teammate the same live inbox on Windows, Mac, Linux or a browser, with assignment, notes, macros and SLAs. No CRM required to see who is handling what.',
        ],
      },
    ],
    fit: 'Blooio is a reasonable choice if you live inside GoHighLevel or HubSpot, want iMessage piped into it, and are happy renting the number.',
    faq: [
      {
        q: 'Can several teammates reply from one iMessage number with Comms?',
        a: 'Yes. That is what Comms is for: one number, one shared inbox, with per-conversation send ordering so replies never collide.',
      },
    ],
  },
  {
    kind: 'vs',
    slug: 'comms-vs-brevo',
    competitor: 'Brevo (Sendinblue)',
    competitorUrl: 'https://www.brevo.com/pricing/',
    checked: 'December 2026',
    date: '2026-12-06',
    title: 'Comms vs Brevo (Sendinblue): blue bubbles instead of green',
    description:
      'Brevo, formerly Sendinblue, sends carrier SMS and WhatsApp campaigns. Comms answers customers over iMessage from your own number, as a team.',
    keywords: ['brevo alternative', 'sendinblue alternative', 'brevo imessage', 'sendinblue sms'],
    tldr: "Brevo (formerly Sendinblue) is an email and SMS marketing platform. Its texts go out as carrier SMS, the green bubble, paid per message. Comms is for conversations: your team answers customers over iMessage from your own number, in one shared inbox.",
    rows: [
      { label: 'What it is', comms: 'Two-way team inbox for iMessage', them: 'Email and SMS marketing platform' },
      { label: 'iMessage', comms: 'Yes, from your own number', them: 'No; SMS and WhatsApp only' },
      { label: 'Price', comms: commsPrice, them: 'Plan fee plus SMS credits per message' },
      { label: 'Carrier registration', comms: 'Not needed for iMessage', them: 'A2P / sender registration for SMS' },
      { label: 'Best at', comms: 'Real conversations with customers', them: 'Opt-in marketing blasts' },
    ],
    pains: [
      {
        h: 'Green bubbles look like marketing',
        p: [
          "People treat a short-code SMS as an ad. An iMessage from a real number looks like a person, gets read receipts and typing indicators, and supports full-quality photos.",
        ],
      },
      {
        h: 'Every text costs credits',
        p: [
          'Brevo bills SMS by the message on top of your plan. Comms sends iMessage through your own Apple ID, with no per-message charge.',
        ],
      },
      {
        h: 'Replies need a home',
        p: [
          'Campaign tools are built to send. When customers write back, Comms gives the reply an owner, a status and a full history, and lets your team answer together.',
        ],
      },
    ],
    fit: 'Brevo is the better tool for opt-in email and SMS marketing campaigns to large lists. Plenty of teams use a marketing tool for blasts and Comms for the conversations that follow.',
    faq: [
      {
        q: 'Does Brevo support iMessage?',
        a: 'Not as of December 2026. Brevo sends SMS and WhatsApp. To text customers over iMessage from your own number, use a Mac-based tool like Comms.',
      },
      {
        q: 'Is Sendinblue the same as Brevo?',
        a: 'Yes. Sendinblue renamed itself Brevo in 2023.',
      },
    ],
  },
  {
    kind: 'vs',
    slug: 'comms-vs-text',
    competitor: 'Text.com',
    competitorUrl: 'https://www.text.com',
    checked: 'December 2026',
    date: '2026-12-06',
    title: 'Comms vs Text.com: a help desk that speaks iMessage',
    description:
      'Text.com (formerly LiveChat) adds SMS to its help desk. Comms is a help desk built on iMessage, self-hosted on your own number.',
    keywords: ['text.com alternative', 'livechat sms', 'imessage help desk', 'business texting inbox'],
    tldr: 'Text.com, the company formerly called LiveChat, is a strong website chat and help desk suite adding business SMS. Comms is a help desk built around iMessage, the app your iPhone customers already live in, running on your own Mac and number.',
    rows: [
      { label: 'Main channel', comms: 'iMessage, plus optional WhatsApp, Signal, SMS', them: 'Website chat, plus SMS and social' },
      { label: 'iMessage', comms: 'Yes, from your own number', them: 'No' },
      { label: 'Price', comms: commsPrice, them: 'Per-seat plans, plus per-number and SMS credits' },
      { label: 'Hosting', comms: 'Your Mac or your cloud', them: 'Their cloud' },
      { label: 'Seat limits', comms: 'None', them: 'Priced per agent' },
    ],
    pains: [
      {
        h: 'Your customers are in Messages, not on your website',
        p: [
          'Chat widgets only work while the customer is on your page. A text thread follows them all day, and on iPhone that thread is iMessage.',
        ],
      },
      {
        h: 'Per-seat pricing taxes a growing team',
        p: [
          'Help desk suites charge for each agent. Comms has no seat limit when you self-host, so adding the night shift or a part-timer costs nothing.',
        ],
      },
      {
        h: 'Keep conversations off someone else\'s cloud',
        p: [
          'Comms stores everything on hardware you control, which keeps customer conversations inside your own walls.',
        ],
      },
    ],
    fit: 'Text.com is a good fit if website chat is your main support channel and you want a large hosted suite with ticketing, chat and AI from one vendor.',
    faq: [
      {
        q: 'Is Text.com the same company as LiveChat?',
        a: 'Yes. LiveChat Software renamed itself Text, and LiveChat is now one of its products.',
      },
    ],
  },
  {
    kind: 'guide',
    slug: 'how-imessage-apis-work',
    date: '2026-12-06',
    title: 'How business iMessage APIs actually work (and why you might not need one)',
    description:
      'Apple has no public iMessage API. Here is how Sendblue, Linq and others really deliver blue bubbles, and the cheaper way to do it yourself.',
    keywords: ['imessage api', 'how does sendblue work', 'imessage for business', 'is there an imessage api'],
    intro:
      "Apple does not offer a public iMessage API. Every company selling business iMessage is doing the same thing behind the curtain: running real Apple hardware signed in to real Apple IDs. Once you know that, the question becomes whose Mac it should be.",
    sections: [
      {
        h: 'The secret is a rack of Macs',
        p: [
          'Providers such as Sendblue say it plainly: they operate real Mac minis in data centers, each signed in to an Apple ID with a phone number. Your API call goes to their server, which tells one of those Macs to send the message through Messages.',
          'Some also pair iPhones to anchor the phone number and fall back to SMS. The result on the customer\'s phone is an ordinary blue bubble.',
        ],
      },
      {
        h: 'Why they charge per line',
        p: [
          "Each line is a Mac, an Apple ID, a number and someone watching it. So pricing is per line per month, typically from about $40 to $300, and the high-volume outbound plans are quote-only.",
          'Because Apple publishes no sending limits, providers also cap how many new people each line can message per day and encourage flows where the customer texts first.',
        ],
      },
      {
        h: 'The official route: Apple Messages for Business',
        p: [
          "Apple's sanctioned option lets customers start a chat from Maps, Safari or Siri with your verified brand. It goes through a provider such as Zendesk or Twilio, needs Apple's review, requires live agents, and your business can't send the first message.",
        ],
      },
      {
        h: 'The do-it-yourself route: your own Mac',
        p: [
          'If the provider is just running a Mac, you can run one too. A Mac mini signed in to your business Apple ID does exactly the same job, with the number your customers already know and no monthly line fee.',
          'What you need on top is software that turns that Mac into something a team can use. That is what Comms does: it installs on the Mac, connects iMessage through the open-source BlueBubbles bridge, and gives everyone a shared inbox on Windows, Mac, Linux or the web, with an API and MCP server for automation.',
        ],
      },
      {
        h: 'Use it the way iMessage is meant to be used',
        p: [
          'Whoever owns the Mac, iMessage is for conversations, not cold blasts. Teams that text people who know them, reply quickly and let customers start threads have the fewest problems, whatever tool they use.',
        ],
      },
    ],
    faq: [
      {
        q: 'Is there an official iMessage API?',
        a: 'No. Apple offers Apple Messages for Business for customer-started chats, but no API to send iMessage from a phone number. Every iMessage API runs on real Apple devices.',
      },
      {
        q: 'What is the cheapest way to use iMessage for business?',
        a: 'Run it on a Mac you own. Comms is free and open source and turns that Mac into a shared team inbox, with no per-line or per-seat fees.',
      },
    ],
  },
  {
    kind: 'guide',
    slug: 'apple-messages-for-business-vs-imessage-inbox',
    date: '2026-12-06',
    title: 'Apple Messages for Business vs a shared iMessage inbox: which one fits?',
    description:
      'Apple Messages for Business needs approval and customers must message first. A shared iMessage inbox lets your team text from your own number today.',
    keywords: ['apple messages for business alternative', 'apple business chat', 'business imessage'],
    intro:
      'There are two ways to talk to customers in the Messages app: the official Apple Messages for Business channel, and a shared inbox on a regular iMessage number. They solve different problems.',
    sections: [
      {
        h: 'Apple Messages for Business, in short',
        p: [
          'Customers tap a Message button in Maps, Safari, Siri or your app and land in a chat with your verified logo. You connect through an approved provider, pass Apple\'s brand and experience review, and must staff live agents during business hours.',
          "The catch: the customer has to start the conversation, follow-ups are limited, some industries (including health businesses) can't onboard, and approval can take weeks.",
        ],
      },
      {
        h: 'A shared iMessage inbox, in short',
        p: [
          'Your team shares one ordinary iMessage number, the one your customers already text. You can reach out first, send photos and files at full quality, and anyone on the team can pick up the thread.',
          'With Comms that inbox runs on a Mac you own and is set up in about ten minutes, with no approval process.',
        ],
      },
      {
        h: 'How to choose',
        p: [
          'Pick Apple Messages for Business if you are a large brand with an always-staffed contact center and want customers to find you from Maps and Safari.',
          'Pick a shared iMessage inbox if you are a team whose customers already text a person, you want to start conversations as well as answer them, and you want to be live this week.',
        ],
      },
    ],
    faq: [
      {
        q: 'Can I use both?',
        a: 'Yes. Some teams run Apple Messages for Business for inbound discovery and keep a shared iMessage number for existing relationships.',
      },
    ],
  },
];

export const getPost = (slug: string) => posts.find((p) => p.slug === slug);

export const comparisons = posts.filter((p): p is Comparison => p.kind === 'vs');
export const guides = posts.filter((p): p is Guide => p.kind === 'guide');
