/**
 * Whether `session` is a platform admin acting as its user (Better-Auth's
 * admin plugin marks it with `impersonatedBy`). Support may look and
 * act, but what is the user's alone to decide is refused while this is
 * true: paying, subscribing or managing billing in their name, changing
 * who belongs to their workspace or who owns it, and deleting it.
 *
 * In a file of its own, with no import: the services that ask it must
 * not load the session machinery to do so.
 */
export function isImpersonating(session: object): boolean {
  const by = (session as { impersonatedBy?: unknown }).impersonatedBy;
  return typeof by === "string" && by !== "";
}
