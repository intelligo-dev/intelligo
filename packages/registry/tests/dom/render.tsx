/**
 * Renders an item's component as an installed app would: inside
 * next-intl's provider, with the item's own English messages under the
 * item's name, so a test reads the copy a person would read.
 */

import type { ReactElement } from "react";
import { render, type RenderResult } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";

/** Messages by namespace: `{ "team-settings": en }`. */
export type ItemMessages = Record<string, Record<string, unknown>>;

export function renderItem(
  ui: ReactElement,
  messages: ItemMessages
): RenderResult {
  return render(
    <NextIntlClientProvider locale="en" messages={messages} timeZone="UTC">
      {ui}
    </NextIntlClientProvider>
  );
}
