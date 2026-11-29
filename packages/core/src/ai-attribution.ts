/**
 * How much of a sent reply the AI wrote.
 *
 * Reports answer "how much did the AI handle", which only means something if
 * a draft the agent rewrote end to end doesn't count the same as one they
 * sent untouched. This measures it on words, in order: the share of the final
 * message's words that appear, in sequence, in what the AI produced (a
 * longest-common-subsequence over word tokens). Cheap, deterministic and
 * explainable — "92% of the words were the AI's".
 */

export type AiAssistKind =
  /** The pre-computed or on-demand suggested reply. */
  | 'draft'
  /** The agent's own draft, rewritten by "Improve". */
  | 'improve'
  /** Inline autocomplete accepted with Tab. */
  | 'complete'
  /** Written and sent by an AI agent over MCP or the API, no human in between. */
  | 'agent';

export interface AiAttribution {
  kind: AiAssistKind;
  /** 0–1: share of the sent words that came from the AI. */
  share: number;
  /** True when the agent changed the AI's words before sending. */
  edited: boolean;
  /** Where an `agent` send came from, e.g. 'mcp'. */
  via?: string;
}

const tokens = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s']/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);

/** Length of the longest common subsequence of two token lists. */
function lcs(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  // Bounded: replies are short, but never let a pasted essay go quadratic.
  const A = a.slice(0, 600);
  const B = b.slice(0, 600);
  let prev = new Array<number>(B.length + 1).fill(0);
  for (let i = 1; i <= A.length; i++) {
    const cur = new Array<number>(B.length + 1).fill(0);
    for (let j = 1; j <= B.length; j++) {
      cur[j] = A[i - 1] === B[j - 1] ? prev[j - 1]! + 1 : Math.max(prev[j]!, cur[j - 1]!);
    }
    prev = cur;
  }
  return prev[B.length]!;
}

export function attributeAi(input: {
  kind: AiAssistKind;
  /** What the AI produced (for `complete`, just the accepted continuation). */
  aiText: string;
  /** What was actually sent, before the signature was appended. */
  sentText: string;
  via?: string;
}): AiAttribution | null {
  const sent = tokens(input.sentText);
  const ai = tokens(input.aiText);
  if (!sent.length || !ai.length) return null;
  const common = lcs(ai, sent);
  if (common === 0) return null;
  const share = Math.round((common / sent.length) * 100) / 100;
  const edited =
    input.kind === 'complete' ? share < 1 : common !== sent.length || common !== ai.length;
  return {
    kind: input.kind,
    share: Math.min(1, share),
    edited,
    ...(input.via ? { via: input.via } : {}),
  };
}
