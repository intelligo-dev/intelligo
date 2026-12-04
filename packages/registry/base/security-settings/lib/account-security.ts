import "server-only";

/**
 * The account security service, bound once: the sessions an account is
 * signed in from, and ending them.
 */

import { createAccountSecurityService } from "@intelligo-dev/auth";

export const accountSecurity = createAccountSecurityService();
