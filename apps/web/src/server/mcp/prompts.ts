import type { PromptDefinition } from './protocol';

/**
 * Ready-made jobs a person can start from their AI app's prompt menu, so
 * "triage my inbox" is one click instead of a paragraph of instructions.
 * Pure text: the model does the work with the tools it was given, and the
 * access level decides which prompts appear at all.
 */
export const PROMPTS: PromptDefinition[] = [
  {
    name: 'catch_me_up',
    title: 'Catch me up',
    description: 'What happened in the inbox and what needs you, in a short briefing.',
    arguments: [
      {
        name: 'since',
        description: 'How far back, e.g. "this morning" or "24 hours". Default: today.',
      },
    ],
    render: ({ since }) =>
      `Catch me up on Comms${since ? ` since ${since}` : ' for today'}.
1. Call inbox_overview.
2. list_conversations with assignee "me", then with assignee "unassigned" (unreadOnly true first), and slaBreached true.
3. For the ones that look important, get_conversation to read them.
Then give me a short briefing: what needs a reply from me (most urgent first, with who and why), anything breaching SLA, and anything unassigned worth picking up. One line each, with the conversation number. Don't change anything.`,
  },
  {
    name: 'triage_inbox',
    title: 'Triage the inbox',
    description: 'Sort unassigned conversations: tag, prioritise, assign or close the noise.',
    needs: 'drafts',
    arguments: [
      { name: 'limit', description: 'How many conversations to go through. Default 25.' },
    ],
    render: ({ limit }) =>
      `Triage my Comms inbox.
1. list_tags and list_teammates so you know the options.
2. list_conversations with assignee "unassigned" and limit ${Number(limit) > 0 ? Number(limit) : 25}.
3. For each, read it with get_conversation and decide: priority (urgent only for real emergencies), which existing tags fit, and whether it is noise (automated messages, one-time codes, spam) that can be closed.
4. Apply the changes with tag_conversation and update_conversation, or bulk_update_conversations for groups that get the same change.
Do not reply to anyone. When done, give me a table: conversation, what you changed, and why.`,
  },
  {
    name: 'draft_replies',
    title: 'Draft replies for me',
    description: 'Write drafts for conversations waiting on you. Nothing is sent.',
    needs: 'drafts',
    arguments: [
      { name: 'tone', description: 'e.g. "warm and brief". Default: match how the team writes.' },
    ],
    render: ({ tone }) =>
      `Draft replies for the Comms conversations waiting on me.
1. list_conversations with assignee "me" and unreadOnly true (if none, use status "open").
2. For each, get_conversation, and lookup_customer when it is about an order, a charge or an account.
3. Write a reply ${tone ? `in a ${tone} tone` : 'that matches how the team already writes in that thread'}. Answer only what you can back up from the thread or lookup_customer; if you can't, write a short holding reply and add an internal note saying what's missing.
4. Save each with draft_reply (never send_reply).
Finish with a list of the drafts you left, so I can open each one, check it and press Send.`,
  },
  {
    name: 'summarize_conversation',
    title: 'Summarize a conversation',
    description: 'A short summary of one thread and the customer behind it.',
    arguments: [
      {
        name: 'conversation',
        description: 'Conversation id, number, or the person’s name.',
        required: true,
      },
    ],
    render: ({ conversation }) =>
      `Summarize the Comms conversation "${conversation}". An id or a number like "#1042" works directly; for a name, find it with find_contacts or search_conversations first.
Read it with get_conversation (messageLimit 200) and the person with get_contact.
Give me: who they are, what they want, what we've promised, what's still open, and a suggested next step. Keep it under 120 words. Don't change anything.`,
  },
  {
    name: 'team_report',
    title: 'How is the team doing?',
    description: 'Response times, SLA, CSAT and AI share, with what changed and what to fix.',
    arguments: [{ name: 'days', description: 'How far back. Default 7.' }],
    render: ({ days }) => {
      const n = Number(days) > 0 ? Math.min(Number(days), 365) : 7;
      return `Report on how the team handled Comms over the last ${n} days.
1. get_report with days ${n}, then again with days ${n * 2} so you can compare with the period before.
2. If SLA breaches are high, list_conversations with slaBreached true to see which ones.
Give me: volume, median first response, SLA breaches, CSAT, how much the AI did, and who carried the load. Then the one or two things most worth fixing. Keep it short and don't change anything. If reports are switched off or I lack permission, say so and stop.`;
    },
  },
];
