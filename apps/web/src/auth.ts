import NextAuth, { type NextAuthConfig } from 'next-auth';
import { DrizzleAdapter } from '@auth/drizzle-adapter';
import Credentials from 'next-auth/providers/credentials';
import Google from 'next-auth/providers/google';
import GitHub from 'next-auth/providers/github';
import Nodemailer from 'next-auth/providers/nodemailer';
import { eq } from '@comms/db';
import { clientIp, hitRateLimit, loadConfig, logger } from '@comms/core';
import { db } from './server/db';
import { verifyPassword } from './server/password';
import { users, accounts, sessions, verificationTokens } from '@comms/db';
import { checkSignIn, fetchGithubVerifiedEmails } from './server/sign-in-policy';

/** Password guesses allowed per address, and per client, in each window. */
const LOGIN_WINDOW_S = 15 * 60;
const LOGIN_PER_EMAIL = 10;
const LOGIN_PER_IP = 50;

/**
 * Build the provider list from whatever the operator has configured, in the
 * environment or in Settings → Admin. Called per request (see the lazy config
 * below), so turning on Google or GitHub sign-in needs no restart.
 */
function buildProviders(): NextAuthConfig['providers'] {
  const cfg = loadConfig();
  const providers: NextAuthConfig['providers'] = [
    Credentials({
      name: 'Email and password',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(creds, request) {
        const email = String(creds?.email ?? '')
          .trim()
          .toLowerCase();
        const password = String(creds?.password ?? '');
        if (!email || !password) return null;

        // Slow down password guessing: per address (stops a targeted guess
        // from many machines) and per client (stops spraying many addresses).
        const window = { limit: LOGIN_PER_EMAIL, windowSeconds: LOGIN_WINDOW_S };
        const byEmail = await hitRateLimit('login-email', email, window);
        const byIp = await hitRateLimit('login-ip', clientIp(request.headers), {
          ...window,
          limit: LOGIN_PER_IP,
        });
        if (!byEmail.allowed || !byIp.allowed) {
          logger.warn({ by: byEmail.allowed ? 'ip' : 'email' }, 'sign-in rate limited');
          return null;
        }

        const user = await db.query.users.findFirst({ where: eq(users.email, email) });
        if (!user || !user.hashedPassword || user.status === 'disabled') return null;

        const ok = await verifyPassword(password, user.hashedPassword);
        if (!ok) return null;

        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
        };
      },
    }),
  ];

  if (cfg.googleSignIn) {
    providers.push(
      Google({
        clientId: cfg.GOOGLE_CLIENT_ID,
        clientSecret: cfg.GOOGLE_CLIENT_SECRET,
        allowDangerousEmailAccountLinking: true,
      }),
    );
  }

  if (cfg.githubSignIn) {
    providers.push(
      GitHub({
        clientId: cfg.GITHUB_ID,
        clientSecret: cfg.GITHUB_SECRET,
        allowDangerousEmailAccountLinking: true,
      }),
    );
  }

  if (cfg.smtpEnabled) {
    providers.push(
      Nodemailer({
        server: {
          host: cfg.SMTP_HOST,
          port: cfg.SMTP_PORT ?? 587,
          auth:
            cfg.SMTP_USER && cfg.SMTP_PASSWORD
              ? { user: cfg.SMTP_USER, pass: cfg.SMTP_PASSWORD }
              : undefined,
        },
        from: cfg.SMTP_FROM,
      }),
    );
  }

  return providers;
}

const adapter = DrizzleAdapter(db, {
  usersTable: users,
  accountsTable: accounts,
  sessionsTable: sessions,
  verificationTokensTable: verificationTokens,
});

export const { handlers, auth, signIn, signOut } = NextAuth(() => ({
  // Adapter persists users/accounts and magic-link verification tokens.
  adapter,
  secret: loadConfig().authSecret,
  trustHost: true, // Railway assigns the host dynamically
  session: { strategy: 'jwt' },
  pages: { signIn: '/login' },
  providers: buildProviders(),
  callbacks: {
    // OAuth and magic links sign in existing, active teammates only, and only
    // with an address the provider has verified. See server/sign-in-policy.ts.
    async signIn({ user, account, profile }) {
      if (!account) return false;
      const verdict = await checkSignIn(
        {
          provider: account.provider,
          type: account.type,
          email: user?.email ?? (profile?.email as string | undefined),
          profile: (profile ?? null) as Record<string, unknown> | null,
          accessToken: account.access_token ?? null,
        },
        {
          async userStatus(email) {
            const row = await db.query.users.findFirst({
              where: eq(users.email, email),
              columns: { status: true },
            });
            return row?.status ?? null;
          },
          githubVerifiedEmails: fetchGithubVerifiedEmails,
        },
      );
      if (verdict.ok) return true;
      logger.info({ provider: account.provider, reason: verdict.reason }, 'sign-in refused');
      return false;
    },
    // The token carries identity only. Authorization (role, permissions) is
    // read from the database per request — see `@/lib/session` — so a role
    // change applies immediately instead of at the next sign-in.
    async jwt({ token, user }) {
      if (user) token.id = user.id;
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        const id = token.id as string | undefined;
        if (id) session.user.id = id;
      }
      return session;
    },
  },
}));
