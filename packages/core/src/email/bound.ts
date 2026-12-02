/**
 * The email provider a composition root bound, if it bound one. A leaf
 * of its own, importing no provider SDK, so environment validation can
 * ask whether one is bound without loading any.
 */

import { createRegistryRef } from "../registry";

/** `EmailProvider`, by shape: `provider.ts` owns the name. */
type Provider = {
  send(params: {
    to: string | string[];
    subject: string;
    html: string;
    from?: string;
    replyTo?: string;
    template?: { key: string; variables?: Record<string, string | number> };
  }): Promise<{ id: string }>;
};

const bound = createRegistryRef<Provider | null>("core/email-provider", null);

export function bindEmailProvider(provider: Provider | null): void {
  bound.set(provider);
}

export function boundEmailProvider(): Provider | null {
  return bound.get();
}
