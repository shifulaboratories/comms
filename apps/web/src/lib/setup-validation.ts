/**
 * First-run form checks, shared by the setup form (instant feedback) and the
 * server action (the real gate). Errors name the field they belong to so the
 * form can show them under that field instead of in a toast that disappears.
 */

export interface SetupInput {
  orgName?: string;
  name: string;
  email: string;
  password: string;
}

export type SetupField = 'orgName' | 'name' | 'email' | 'password';

export type SetupErrors = Partial<Record<SetupField, string>>;

export const MIN_PASSWORD_LENGTH = 8;

// Deliberately loose: one @, something on each side, a dot in the domain.
// Anything stricter rejects real addresses; the server lowercases and trims.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateSetup(input: SetupInput): SetupErrors {
  const errors: SetupErrors = {};
  if ((input.orgName ?? '').trim().length > 80) {
    errors.orgName = 'Keep the workspace name under 80 characters.';
  }
  if (!input.name.trim()) errors.name = 'Enter your name, so teammates know who replied.';
  const email = input.email.trim();
  if (!email) errors.email = 'Enter your email. You sign in with it.';
  else if (!EMAIL.test(email)) errors.email = `"${email}" doesn't look like an email address.`;
  if (!input.password) errors.password = 'Choose a password.';
  else if (input.password.length < MIN_PASSWORD_LENGTH) {
    const short = MIN_PASSWORD_LENGTH - input.password.length;
    errors.password = `Use at least ${MIN_PASSWORD_LENGTH} characters (${short} more).`;
  } else if (input.password.trim() === input.email.trim()) {
    errors.password = "Don't use your email as your password.";
  }
  return errors;
}
