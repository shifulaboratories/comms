import 'server-only';
import { getOptionalFeatures } from '@comms/db';
import { isSlaAtRisk, type SlaSettings } from '@comms/core/sla-policy';
import { db } from '@/server/db';
import { getSetting } from '@/server/settings';

/**
 * Is this reply about to be overdue? Only ever true while SLA policies are on
 * and a warning window is set; otherwise the ticket panel looks as it always
 * has.
 */
export async function slaAtRisk(due: Date | null | undefined, now = new Date()): Promise<boolean> {
  if (!due) return false;
  const { slaPolicies } = await getOptionalFeatures(db);
  if (!slaPolicies) return false;
  const sla = await getSetting<SlaSettings>('sla');
  return isSlaAtRisk(due, sla?.warnBeforeMinutes, now);
}
