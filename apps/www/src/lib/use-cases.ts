/**
 * Use-case landing pages (/for/<slug>), as data, like the blog posts in
 * posts.ts. One typed object per audience keeps every page on the same layout
 * and the same JSON-LD.
 *
 * Rules for the copy:
 *  - Only describe features that ship in the repo today (assignment rules,
 *    notes, macros, scheduled sends, SLA, autopilot, MCP, CRM plugins…).
 *  - Claims about other products stay general here; the specific, dated ones
 *    live in the comparison posts, which link to the vendors' own pages.
 *  - Comms is for conversations, not blasts. Never pitch bulk cold outreach:
 *    Apple flags iMessage accounts that send to many strangers.
 */

import type { Faq } from '@/lib/posts';

export type UseCase = {
  slug: string;
  /** Short name for cards and the nav, e.g. "Real estate". */
  audience: string;
  /** <title>, written for the search phrase. */
  title: string;
  /** Meta description, under ~155 characters. */
  description: string;
  keywords: string[];
  eyebrow: string;
  headline: string;
  lede: string;
  /** What goes wrong today, in the reader's own terms. */
  pains: { h: string; p: string }[];
  /** How Comms handles each part of their day. */
  workflow: { h: string; p: string }[];
  /** A short example exchange shown on the page. */
  example: { from: 'them' | 'us' | 'note'; text: string }[];
  faq: Faq[];
};

/** The same three reasons on every page. */
export const pillars = [
  {
    h: 'On your own Mac and number',
    p: 'Comms runs on a Mac mini in your office, signed in to the iMessage your customers already text. Messages and photos stay on that Mac.',
  },
  {
    h: 'No per-line or per-seat fees',
    p: 'iMessage API services rent you a line by the month. Comms is free and open source: buy the Mac once, add as many teammates as you like.',
  },
  {
    h: 'A real team inbox, with AI',
    p: 'Assignment, internal notes, macros, snooze and SLAs, plus AI summaries and suggested replies. Connect Claude or ChatGPT to work the inbox as a teammate.',
  },
] as const;

const setupFaq: Faq = {
  q: 'What do we need to set it up?',
  a: 'A Mac that stays on (a Mac mini is ideal) signed in to your business iMessage account. Install Comms for Mac, follow five setup screens, and invite your team. Teammates use the desktop app on Windows, Mac or Linux, or any browser. Most teams are running in about ten minutes.',
};

const outboundFaq: Faq = {
  q: 'Can we use it to text a big list of people at once?',
  a: 'No, and you should be wary of any tool that offers that over iMessage. Apple flags accounts that message large numbers of people who have not texted them, which can get your number blocked. Comms is built for conversations with people who know you: replies, follow-ups and one-to-one outreach.',
};

export const useCases: UseCase[] = [
  {
    slug: 'real-estate',
    audience: 'Real estate',
    title: 'iMessage for real estate teams: one shared inbox for every lead',
    description:
      'Give your brokerage one iMessage inbox. Route buyer and seller texts to the right agent, keep notes on every lead, and sync with your CRM. No per-line fees.',
    keywords: [
      'imessage for real estate',
      'real estate team texting',
      'shared text inbox for realtors',
      'brokerage texting platform',
    ],
    eyebrow: 'For real estate teams',
    headline: 'Every lead texts one number. Your whole team can answer.',
    lede: 'Buyers and sellers text, they do not fill in forms. Comms puts your brokerage number in a shared iMessage inbox so showings get booked by whoever is free, not whoever happened to give out their cell.',
    pains: [
      {
        h: 'Leads live on agents’ personal phones',
        p: 'When an agent leaves, their texts and their leads leave with them. Nobody else can see what was promised to whom.',
      },
      {
        h: 'Slow replies lose the showing',
        p: 'A buyer texting about a listing on a Saturday will book with whoever answers first. If that text sits on one agent’s phone, it waits.',
      },
      {
        h: 'Green bubbles look like spam',
        p: 'Many texting platforms send plain SMS from a short code or new number. Your clients are used to blue bubbles from people they know.',
      },
    ],
    workflow: [
      {
        h: 'Round-robin new leads',
        p: 'New conversations are assigned automatically, round-robin or to whoever has the fewest open, so every lead has an owner within seconds.',
      },
      {
        h: 'Notes the client never sees',
        p: 'Leave an internal note on the thread: pre-approval amount, the listings they liked, the showing agent. The next person picks up with full context.',
      },
      {
        h: 'Macros for the questions you answer daily',
        p: 'Open house times, disclosure packets, how to get pre-approved. One click, then edit before sending.',
      },
      {
        h: 'Your CRM stays in sync',
        p: 'Built-in HubSpot, Salesforce, Pipedrive and Attio apps show the contact and their deals beside the conversation and log the thread back to the CRM.',
      },
    ],
    example: [
      {
        from: 'them',
        text: 'Hi! Is the 3 bed on Maple still available? Could we see it Saturday?',
      },
      {
        from: 'note',
        text: 'Assigned to Dana (round-robin). Pre-approved, met at the open house last week.',
      },
      {
        from: 'us',
        text: 'It is! Dana here. I have 11:00 or 2:30 on Saturday. Which works better?',
      },
    ],
    faq: [
      {
        q: 'Can each agent keep their own number?',
        a: 'Yes. Each Mac signed in to an Apple ID is one inbox in Comms, so you can run a shared brokerage number, agents’ own numbers, or both, side by side in one app.',
      },
      {
        q: 'Does it work with our CRM?',
        a: 'HubSpot, Salesforce, Pipedrive and Attio are built in: contacts are matched or created and conversations are logged to their timeline. Anything else with an API can be connected through webhooks or the REST API.',
      },
      setupFaq,
      outboundFaq,
    ],
  },
  {
    slug: 'recruiting',
    audience: 'Recruiting',
    title: 'iMessage for recruiters: a shared candidate inbox for your agency',
    description:
      'Candidates answer texts faster than email. Comms gives your recruiting team one iMessage inbox with assignment, notes and ATS-friendly webhooks. No per-line fees.',
    keywords: [
      'imessage for recruiters',
      'recruiting text messaging',
      'candidate texting platform',
      'staffing agency texting',
    ],
    eyebrow: 'For recruiting and staffing',
    headline: 'Text candidates from a number they trust, as a team.',
    lede: 'Candidates ignore email and unknown numbers, but they answer a blue bubble. Comms lets your whole desk work one iMessage inbox, so interview confirmations and offer questions never wait on one recruiter’s phone.',
    pains: [
      {
        h: 'Candidates go quiet on email',
        p: 'Interview confirmations, document requests and start-date logistics stall when they sit in an inbox nobody checks.',
      },
      {
        h: 'Handoffs break the thread',
        p: 'A sourcer starts the conversation, a recruiter runs the interviews, an account manager makes the offer. On personal phones, each handoff starts from zero.',
      },
      {
        h: 'Compliance wants a record',
        p: 'Texts on personal devices are hard to audit and impossible to keep when someone leaves.',
      },
    ],
    workflow: [
      {
        h: 'One thread per candidate, shared',
        p: 'Assign a conversation to the recruiter who owns the role, reassign it at the offer stage, and keep every message in one history.',
      },
      {
        h: 'Schedule the reminder',
        p: 'Write the “see you at 10 tomorrow” text now and schedule it to send in the morning.',
      },
      {
        h: 'AI summaries before the call',
        p: 'Open a long thread and get a summary of where the candidate stands, what they asked and what was promised.',
      },
      {
        h: 'Connect your ATS',
        p: 'Webhooks and the REST API push conversations into your ATS, or let Claude or ChatGPT read the inbox over MCP and update records for you.',
      },
    ],
    example: [
      {
        from: 'us',
        text: 'Hi Sam, it’s Priya from Northwind. Still good for the 10:00 with the hiring manager tomorrow?',
      },
      { from: 'them', text: 'Yes! Should I bring anything?' },
      {
        from: 'note',
        text: 'Macro: interview prep. Reassign to Leo after the interview for the offer.',
      },
    ],
    faq: [
      {
        q: 'Does it connect to our ATS?',
        a: 'There is no built-in ATS app yet. Comms has webhooks, a REST API and an MCP server, so most ATSs can be connected in an afternoon, or we can build it for you.',
      },
      {
        q: 'Do we keep the messages when a recruiter leaves?',
        a: 'Yes. The conversations belong to the shared inbox on your Mac, not to anyone’s phone. Disable their account and their threads stay with the team.',
      },
      setupFaq,
      outboundFaq,
    ],
  },
  {
    slug: 'agencies',
    audience: 'Agencies',
    title: 'iMessage for agencies: answer every client text as a team',
    description:
      'Clients text your agency, not a ticket form. Comms puts those iMessages in a shared inbox with assignment, notes and SLAs, on your own Mac. No per-seat fees.',
    keywords: [
      'imessage for agencies',
      'agency client communication',
      'shared imessage inbox',
      'client texting for agencies',
    ],
    eyebrow: 'For agencies and studios',
    headline: 'Clients text you. Now the whole account team can see it.',
    lede: 'Your best clients skip the ticket form and text the founder. Comms turns that iMessage number into a shared inbox, so account managers can answer, loop in the right person and nothing slips over a weekend.',
    pains: [
      {
        h: 'Client requests land on one person’s phone',
        p: 'The founder or account lead becomes the bottleneck, and requests get lost between texts, Slack and email.',
      },
      {
        h: 'Group chats get messy',
        p: 'Adding your whole team to a client’s group text means everyone sees everything, including the internal back-and-forth that should not be there.',
      },
      {
        h: 'No one knows if it was handled',
        p: 'Without status or ownership, a text can sit for days while everyone assumes someone else answered.',
      },
    ],
    workflow: [
      {
        h: 'Open, pending, snoozed, closed',
        p: 'Treat each client thread like a ticket, with an owner, a priority and a status the whole team can see.',
      },
      {
        h: 'Talk about it without the client',
        p: 'Internal notes sit inside the thread. Discuss scope or pricing privately, then reply.',
      },
      {
        h: 'SLAs so nothing goes stale',
        p: 'Set a first-response target and see which threads are about to miss it.',
      },
      {
        h: 'Every client in one view',
        p: 'Tags and saved views by client, project or retainer. Add WhatsApp or Signal later in the same inbox if clients use them.',
      },
    ],
    example: [
      { from: 'them', text: 'Can we push the launch to Thursday? Legal needs another day.' },
      { from: 'note', text: 'Maya, can design hit Thursday? Tagged Acme, priority high.' },
      { from: 'us', text: 'Thursday works. Maya is moving the review to Wednesday afternoon.' },
    ],
    faq: [
      {
        q: 'Our clients also use WhatsApp. Can those go in too?',
        a: 'Yes, optionally. WhatsApp, Signal, Telegram, Instagram and more can join the same inbox through open-source bridges. Each one is off until you switch it on.',
      },
      {
        q: 'Do clients see our internal notes?',
        a: 'Never. Notes live in Comms only and are never sent over iMessage.',
      },
      setupFaq,
      outboundFaq,
    ],
  },
  {
    slug: 'sales-teams',
    audience: 'Sales teams',
    title: 'iMessage for sales teams: blue-bubble texting with CRM sync',
    description:
      'Reach warm leads where they already talk: iMessage. Comms gives your sales team a shared inbox on your own number with HubSpot, Salesforce, Pipedrive and Attio built in.',
    keywords: [
      'imessage for sales',
      'sales texting platform',
      'imessage crm integration',
      'blue bubble texting for sales',
    ],
    eyebrow: 'For sales teams',
    headline: 'Close over iMessage, with the CRM watching.',
    lede: 'Warm leads are quick to answer a text from someone they know. Comms gives your reps one iMessage inbox on your own number, logs every thread to your CRM, and keeps managers able to see the pipeline.',
    pains: [
      {
        h: 'Deals happen in texts the CRM never sees',
        p: 'Reps negotiate on personal phones, then forget to log it. Forecasts run on half the story.',
      },
      {
        h: 'Per-line pricing adds up',
        p: 'iMessage API services typically charge per line, per month. A number for every rep gets expensive fast.',
      },
      {
        h: 'Coverage gaps cost deals',
        p: 'When a rep is out, their leads wait. Nobody else can see the conversation to step in.',
      },
    ],
    workflow: [
      {
        h: 'CRM beside every conversation',
        p: 'HubSpot, Salesforce, Pipedrive and Attio apps show the contact, company and open deals next to the thread, and log the conversation back.',
      },
      {
        h: 'Shared coverage',
        p: 'Assign leads to reps, reassign when someone is out, and let managers see every open thread.',
      },
      {
        h: 'Follow up on time',
        p: 'Snooze a thread until the day the prospect asked you to check back, or schedule the follow-up text now.',
      },
      {
        h: 'AI that drafts, you decide',
        p: 'Suggested replies grounded in your notes and the thread. Optional autopilot can answer routine questions, with a rule per topic.',
      },
    ],
    example: [
      { from: 'them', text: 'Got the proposal. Can we do annual billing instead?' },
      {
        from: 'note',
        text: 'HubSpot: Acme, deal stage Proposal, $24k. Annual is fine at 10% off.',
      },
      {
        from: 'us',
        text: 'Absolutely. Annual comes with 10% off. I’ll send the updated order form now.',
      },
    ],
    faq: [
      {
        q: 'Can we use it for cold outreach?',
        a: outboundFaq.a,
      },
      {
        q: 'Which CRMs are supported?',
        a: 'HubSpot, Salesforce, Pipedrive and Attio have built-in apps. Shopify and Stripe apps show orders and payments. Anything else connects through webhooks, the REST API or MCP.',
      },
      setupFaq,
    ],
  },
  {
    slug: 'customer-support',
    audience: 'Customer support',
    title: 'iMessage customer support: a help desk for your business number',
    description:
      'Run customer support over iMessage like a real help desk: shared inbox, tickets, macros, SLAs and AI replies, on your own Mac and number. Free and open source.',
    keywords: [
      'imessage customer support',
      'imessage help desk',
      'text message support software',
      'shared imessage inbox for support',
    ],
    eyebrow: 'For support teams',
    headline: 'A help desk for the number your customers already text.',
    lede: 'Customers would rather text than wait on hold. Comms turns your iMessage number into a support queue with tickets, macros, SLAs and AI, so a small team can answer like a big one.',
    pains: [
      {
        h: 'Texts don’t fit your help desk',
        p: 'Most help desks treat texting as an add-on through a carrier SMS number, not the iMessage conversation your customers already have with you.',
      },
      {
        h: 'Two agents, one reply',
        p: 'Share an iPhone between agents and customers get two answers, or none.',
      },
      {
        h: 'The same ten questions, all day',
        p: 'Hours, order status, returns. Your team types the same answers over and over.',
      },
    ],
    workflow: [
      {
        h: 'Tickets out of every conversation',
        p: 'Status, priority, assignment, tags and SLAs. Comms makes sure two agents replying at once never collide.',
      },
      {
        h: 'Macros and AI suggestions',
        p: 'One-click answers for common questions, and AI-suggested replies that use your notes and the customer’s history.',
      },
      {
        h: 'Autopilot for the routine',
        p: 'Optional and off by default. Turn it on per topic: draft only, send after a delay you can cancel, or send straight away.',
      },
      {
        h: 'Orders and payments in view',
        p: 'Shopify and Stripe apps show the customer’s orders and payments next to the thread. Escalate to your help desk through webhooks.',
      },
    ],
    example: [
      { from: 'them', text: 'Where’s my order? It said Tuesday.' },
      { from: 'note', text: 'Shopify: #4821 shipped Monday, UPS, out for delivery today.' },
      { from: 'us', text: 'It’s out for delivery today! Here’s the tracking link: …' },
    ],
    faq: [
      {
        q: 'Is this Apple Messages for Business?',
        a: 'No. Apple Messages for Business is Apple’s official channel, where customers start chats from Apple Maps, Safari or your site, and it requires Apple approval and a messaging service provider. Comms uses an ordinary iMessage account on your Mac, so customers text your normal number and you can text them back.',
      },
      {
        q: 'Can it replace Zendesk or Intercom?',
        a: 'For iMessage, yes: Comms has tickets, macros, SLAs, notes and AI. If you keep another help desk for email and chat, escalate threads into it through webhooks.',
      },
      setupFaq,
    ],
  },
];

export const getUseCase = (slug: string) => useCases.find((u) => u.slug === slug);
