/**
 * The message an admin sends a new teammate: where to get the app, and their
 * own join link. Shared by the invite dialog and its tests.
 */

const RELEASES = 'https://github.com/shifulaboratories/comms/releases/latest/download';

export const DESKTOP_DOWNLOADS = {
  windows: `${RELEASES}/Comms-Desktop-Setup.exe`,
  mac: `${RELEASES}/Comms-Desktop-Mac.dmg`,
  linux: `${RELEASES}/Comms-Desktop-Linux.AppImage`,
} as const;

/** Invites last two weeks: long enough for a weekend, short enough to matter if leaked. */
export const INVITE_TTL_DAYS = 14;

export function inviteMessage(input: {
  workspace: string;
  link: string;
  inviter?: string;
}): string {
  const from = input.inviter ? `${input.inviter} invited you` : "You're invited";
  return [
    `${from} to ${input.workspace} on Comms, where we answer customer messages together.`,
    '',
    '1. Get the app for your computer (or skip this and use a browser or your phone):',
    `   Windows: ${DESKTOP_DOWNLOADS.windows}`,
    `   Mac: ${DESKTOP_DOWNLOADS.mac}`,
    `   Linux: ${DESKTOP_DOWNLOADS.linux}`,
    '2. Open your invite link, or paste it into the app, and choose a password:',
    `   ${input.link}`,
    '',
    `The link is just for you and works for ${INVITE_TTL_DAYS} days.`,
  ].join('\n');
}

/**
 * Where a join link should point. The address the admin is using wins, unless
 * it's this machine's own localhost (an admin on the office Mac itself), in
 * which case the Mac's network address is the one teammates can open.
 */
export function joinBaseUrl(base: string, lanUrl?: string | null): string {
  const local = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/?$/i.test(base);
  return (local && lanUrl ? lanUrl : base).replace(/\/+$/, '');
}

export type InviteState = 'pending' | 'accepted' | 'revoked' | 'expired';

export function inviteState(
  invite: { acceptedAt: Date | null; revoked: boolean; expiresAt: Date },
  now = new Date(),
): InviteState {
  if (invite.acceptedAt) return 'accepted';
  if (invite.revoked) return 'revoked';
  if (invite.expiresAt.getTime() <= now.getTime()) return 'expired';
  return 'pending';
}
