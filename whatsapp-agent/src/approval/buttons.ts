/**
 * One-tap approval (process review T7; 03_EFFICIENCY_AUDIT §3).
 *
 * The buttons are a shortcut to the typed commands, never a second way to
 * decide: *Approve* is turned into exactly `APPROVE <ref>` and goes through
 * the same parser and the same owner-only checks. *Change figure* and
 * *Decline* decide nothing; they ask for the figure or the reason, and the
 * answer is turned into `APPROVE <ref> <amount>` or `DECLINE <ref> <reason>`.
 *
 * Typed commands are unchanged and still listed in the approval message.
 */

import { formatAmount } from '../money.ts';

export type ButtonAction = 'approve' | 'change' | 'decline';

export interface ButtonPress {
  action: ButtonAction;
  reference: string;
}

/** A reference from src/reference.ts: a letter, then three of A–Z/2–9 without I/O. */
const REFERENCE = /^[A-HJ-NP-Z][A-HJ-NP-Z2-9]{3}$/;

/** How long a "what figure?" / "what reason?" question stays open. */
export const ASK_OPEN_MS = 30 * 60 * 1000;

export function approvalButtons(reference: string, suggestedLoanCents: number | null): {
  body: string;
  buttons: { id: string; title: string }[];
} {
  const buttons = [
    ...(suggestedLoanCents ? [{ id: `approve:${reference}`, title: 'Approve' }] : []),
    { id: `change:${reference}`, title: suggestedLoanCents ? 'Change figure' : 'Set figure' },
    { id: `decline:${reference}`, title: 'Decline' },
  ];
  const body = suggestedLoanCents
    ? `${reference}: approve at ${formatAmount(suggestedLoanCents)}? Tap below, or type the commands above.`
    : `${reference}: there's no suggested figure. Tap *Set figure* to give one, or type the commands above.`;
  return { body, buttons };
}

export function parseApprovalButton(id: string): ButtonPress | null {
  const match = /^(approve|change|decline):([A-Z0-9]{4})$/.exec(id);
  if (!match || !REFERENCE.test(match[2]!)) return null;
  return { action: match[1] as ButtonAction, reference: match[2]! };
}

/** The question sent after *Change figure*; its first word is the reference. */
export function askAmount(reference: string): string {
  return `${reference}: what figure should we offer? Reply with the amount only, e.g. 2800. ` +
    `It is approved at that figure, the same as typing *APPROVE ${reference} <amount>*.`;
}

/** The question sent after *Decline*; its first word is the reference. */
export function askReason(reference: string): string {
  return `${reference}: what is the reason? Your reply is sent to the customer with the decline, ` +
    `the same as typing *DECLINE ${reference} <reason>*. Reply *CANCEL* to leave it pending.`;
}

/**
 * The reference an ask-amount / ask-reason message was about: "A1B2: what
 * figure…" since 23 December 2026, "A1B2 — what figure…" before it. Both
 * are read, so a question asked before the change still closes.
 */
export function referenceOfAsk(body: string): string | null {
  const first = /^(\S{4})(?::| —) /.exec(body)?.[1];
  return first && REFERENCE.test(first) ? first : null;
}

export interface OpenAskQuestion {
  reference: string;
  kind: 'amount' | 'reason';
  at: string;
}

/**
 * Questions still open if nothing else closed them: the latest asking per
 * reference and kind, inside ASK_OPEN_MS. Whether a question is closed by a
 * decision or a cancellation is a router concern, which also reads the
 * stored decisions/cancellations; this helper only ages.
 */
export function openAskQuestions(
  rows: readonly { body: string; kind: string; at: string }[],
  nowMs: number,
): OpenAskQuestion[] {
  const latest = new Map<string, OpenAskQuestion>();
  for (const row of rows) {
    if (row.kind !== 'ask-amount' && row.kind !== 'ask-reason') continue;
    if (!(nowMs - Date.parse(row.at) < ASK_OPEN_MS)) continue;
    const reference = referenceOfAsk(row.body);
    if (!reference) continue;
    const kind = row.kind === 'ask-amount' ? 'amount' : 'reason';
    const key = `${reference}:${kind}`;
    const existing = latest.get(key);
    if (!existing || Date.parse(row.at) > Date.parse(existing.at)) {
      latest.set(key, { reference, kind, at: row.at });
    }
  }
  return [...latest.values()].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
}

const WHICH_ONE = 'Which one? Nothing was changed. More than one question is open';
/** Whether the last message to him was that question, so a bare answer is still unclear. */
export function askedWhichOne(body: string): boolean {
  return body.startsWith(WHICH_ONE);
}

/** Several questions open and a bare answer: change nothing, ask which one. */
export function whichOneMessage(questions: readonly OpenAskQuestion[]): string {
  const lines = questions.map((question) => question.kind === 'amount'
    ? `• ${question.reference}: what figure should we offer? Reply *APPROVE ${question.reference} <amount>*.`
    : `• ${question.reference}: what is the reason? Reply *DECLINE ${question.reference} <reason>*.`);
  return `${WHICH_ONE}. Please send it again with the reference:\n${lines.join('\n')}`;
}

/** "2800", "N$2,800", "2 800.00" — an amount and nothing else. */
export function isBareAmount(text: string): boolean {
  return /^(n\$\s?)?\d[\d\s,.]*$/i.test(text.trim());
}

/**
 * Whether an answer to "what is the reason?" can be read as the reason.
 * Conservative on purpose: a decline messages the customer and cannot be
 * undone by chat, so anything that might be a change of mind or another
 * command is not a reason, and is handled as it would have been anyway.
 */
export function readsAsReason(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (/^[A-Z]{2,}\b/.test(trimmed)) return false; // a typed command: CANCEL, APPROVE, TAKE…
  return !/\b(cancel|approve|approved|accept|yes|ok|okay|wait|stop|hold|don'?t|do not|never ?mind|undo|mistake|wrong)\b/i.test(trimmed);
}
