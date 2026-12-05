/**
 * A notification's words, in the reader's language.
 *
 * A notification is stored with a title and a message written when it
 * was created, in English, and with what it is about in `metadata`.
 * Shown, it is written again from the messages: `types.<type>.title`
 * and `types.<type>.message` in the `notifications` namespace, filled
 * from the metadata. The stored text is what shows for a type the
 * messages do not name (a product's own, until it adds the keys) and
 * for a row that lacks what the message needs.
 */

/** The translator of the `notifications` namespace, as far as this reads it. */
export interface NotificationTranslator {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
}

export interface NotificationRow {
  type: string;
  title: string;
  message: string;
  metadata?: Record<string, unknown> | null;
}

/** What a message may name: the metadata's text and numbers. */
function variables(
  metadata: Record<string, unknown>,
  formatAmount: (micros: number, currency: string) => string
): Record<string, string | number> {
  const values: Record<string, string | number> = {};
  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value === "string" || typeof value === "number") {
      values[key] = value;
    }
  }
  // Amounts are stored in micros with their currency, and written the
  // way the reader's locale writes money.
  const { currency } = metadata;
  if (typeof currency === "string") {
    for (const [name, key] of [
      ["used", "usedMicros"],
      ["allowance", "allowanceMicros"],
    ] as const) {
      const micros = metadata[key];
      if (typeof micros !== "number") continue;
      try {
        values[name] = formatAmount(micros, currency);
      } catch {
        // An amount that cannot be written leaves its name out, and the
        // message that asks for it keeps the stored text.
      }
    }
  }
  return values;
}

/** The names a message asks for: `{name}` and `{name, number}`. */
function asked(message: string): string[] {
  return [...message.matchAll(/\{\s*([A-Za-z0-9_]+)\s*[,}]/g)].map(
    (match) => match[1]!
  );
}

export function notificationText(
  row: NotificationRow,
  t: NotificationTranslator & { raw?: (key: string) => unknown },
  formatAmount: (micros: number, currency: string) => string
): { title: string; message: string } {
  const values = variables(row.metadata ?? {}, formatAmount);

  const write = (part: "title" | "message"): string => {
    const key = `types.${row.type}.${part}`;
    if (!t.has(key)) return row[part];
    // A row that lacks a name the message asks for keeps its own text:
    // half a sentence is worse than the English one.
    const template = t.raw?.(key);
    if (
      typeof template === "string" &&
      asked(template).some((name) => !(name in values))
    ) {
      return row[part];
    }
    try {
      return t(key, values);
    } catch {
      return row[part];
    }
  };

  return { title: write("title"), message: write("message") };
}
