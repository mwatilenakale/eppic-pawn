/**
 * Which Meta webhook fields a payload actually carried.
 *
 * Exists because "zero events parsed" is ambiguous and the ambiguity costs
 * hours. Meta delivers message events, delivery receipts and read receipts on
 * the same hook, and the receipts correctly produce nothing to answer. Without
 * this, a shop whose webhook is subscribed to `message_status` but *not* to
 * `messages` sees a steady stream of requests, every one parsing to zero
 * events, and no way to tell that from a parser that has stopped working.
 *
 * Field names only. No message content, no numbers.
 */
export function describeWebhookFields(payload: unknown): string {
  try {
    const body = payload as { entry?: { changes?: { field?: string; value?: Record<string, unknown> }[] }[] };
    const seen: string[] = [];
    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const keys = Object.keys(change.value ?? {})
          .filter((key) => key !== 'messaging_product' && key !== 'metadata');
        seen.push(`${change.field ?? '?'}[${keys.join(',') || 'empty'}]`);
      }
    }
    return seen.join(' ') || '(no entry/changes)';
  } catch {
    return '(unreadable)';
  }
}
