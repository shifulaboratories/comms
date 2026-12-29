/**
 * Who may finish signing in with Google, GitHub or an emailed link.
 *
 * Comms is a team inbox: people join through an invite (which creates their
 * account), never by turning up with an OAuth login. So these providers only
 * sign in a teammate who already has an active account, and only when the
 * provider vouches that the email address really belongs to the person.
 * Without the second check, "allowDangerousEmailAccountLinking" would let
 * anyone who adds a teammate's address to their GitHub account, unverified,
 * sign in as that teammate.
 *
 * Passwords (the credentials provider) have their own check in `authorize`.
 */

export interface SignInAttempt {
  provider: string;
  /** Auth.js account type: 'oauth' | 'oidc' | 'email' | 'credentials' | … */
  type: string;
  email: string | null | undefined;
  /** The provider profile (Google's carries `email_verified`). */
  profile?: Record<string, unknown> | null;
  /** The provider access token (GitHub: used to read the verified-email list). */
  accessToken?: string | null;
}

export interface SignInDeps {
  /** The existing account's status for this email, or null when there is none. */
  userStatus(email: string): Promise<string | null>;
  /** GitHub's verified addresses for the token's owner. */
  githubVerifiedEmails?(accessToken: string): Promise<string[]>;
}

export type SignInVerdict =
  | { ok: true }
  | { ok: false; reason: 'no_account' | 'unverified' | 'disabled' };

export async function checkSignIn(
  attempt: SignInAttempt,
  deps: SignInDeps,
): Promise<SignInVerdict> {
  if (attempt.type === 'credentials') return { ok: true };

  const email = (attempt.email ?? '').trim().toLowerCase();
  if (!email) return { ok: false, reason: 'unverified' };

  if (attempt.provider === 'google') {
    if (attempt.profile?.email_verified !== true) return { ok: false, reason: 'unverified' };
  } else if (attempt.provider === 'github') {
    if (!attempt.accessToken || !deps.githubVerifiedEmails) {
      return { ok: false, reason: 'unverified' };
    }
    let verified: string[];
    try {
      verified = await deps.githubVerifiedEmails(attempt.accessToken);
    } catch {
      return { ok: false, reason: 'unverified' };
    }
    if (!verified.some((e) => e.trim().toLowerCase() === email)) {
      return { ok: false, reason: 'unverified' };
    }
  } else if (attempt.type !== 'email') {
    // A provider this policy doesn't know how to verify: refuse rather than trust it.
    return { ok: false, reason: 'unverified' };
  }
  // 'email' (magic link): proving control of the inbox is the verification.

  const status = await deps.userStatus(email);
  if (!status) return { ok: false, reason: 'no_account' };
  if (status !== 'active') return { ok: false, reason: 'disabled' };
  return { ok: true };
}

/** GitHub's /user/emails, keeping only addresses GitHub has verified. */
export async function fetchGithubVerifiedEmails(accessToken: string): Promise<string[]> {
  const res = await fetch('https://api.github.com/user/emails', {
    headers: {
      authorization: `Bearer ${accessToken}`,
      accept: 'application/vnd.github+json',
      'user-agent': 'comms',
    },
    signal: AbortSignal.timeout(5000),
  });
  if (!res.ok) throw new Error(`GitHub /user/emails returned ${res.status}`);
  const list = (await res.json()) as Array<{ email?: unknown; verified?: unknown }>;
  return Array.isArray(list)
    ? list
        .filter((e) => e.verified === true && typeof e.email === 'string')
        .map((e) => e.email as string)
    : [];
}
