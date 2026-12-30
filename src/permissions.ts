/** Every permission here is enforced in src/cases.ts. Do not add one without enforcing it. */
export const PERMISSIONS = [
  "reports.view",       // open cases assigned to you, with their reports and notes
  "evidence.review",    // read evidence on cases assigned to you
  "evidence.download",  // export evidence on assigned cases
  "flags.review",       // read automated moderation flags (includes flagged text)
  "cases.note",         // add internal notes to assigned cases
  "cases.assign",       // list all cases; open, assign and transfer cases
  "restrictions.apply", // temporary restrictions on the subject of an assigned case
  "cases.resolve",      // resolve assigned cases
  "appeals.view",       // see appeals
  "appeals.review",     // start review, request information
  "appeals.decide"      // uphold, reduce, reverse or close
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export function parsePermissions(value: unknown): Permission[] | null {
  if (!Array.isArray(value) || value.some(v => !(PERMISSIONS as readonly unknown[]).includes(v))) return null;
  return PERMISSIONS.filter(p => value.includes(p));
}
