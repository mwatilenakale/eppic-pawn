/**
 * Lukas and staff talking to the shop in their own words.
 *
 * Until December 2026 the owner's side of WhatsApp was a list of commands —
 * TAKE, SAY, BACK, WAITING, APPROVE — and anything that was not one of them
 * fell through to the approval parser. So "OK, you can reply to the
 * customer", sent a minute after being told a customer needed him, was read
 * as an approval attempt and answered "Nothing is waiting for a decision" —
 * and with one application pending, it would have *approved* it. The
 * customer side had a memory; the owner side had none, and the two did not
 * share what they knew.
 *
 * This reads a message from a member of staff against the same records the
 * customer conversations live in: who is waiting on a person and why, what
 * is pending, what the shop last told this person and which customer that
 * was about (`staff_messages`). The AI says what the message means; this
 * file checks it against those records and does it — but only the things a
 * sentence may do:
 *
 *  - hand a conversation back to the agent, take it, send or ask the
 *    customer something, describe a case, list what is waiting;
 *  - never a decision about money or acceptance. Those are offered back as
 *    the exact command to send, so the one path that moves money stays the
 *    strict parser it always was (root CLAUDE.md: the AI never approves).
 *
 * When it cannot tell which customer is meant, it asks. It does not guess.
 *
 * The commands still work exactly as before and are checked first; this is
 * what happens to everything else. Without the AI (no key, budget spent,
 * OpenAI down) a small set of plain-word rules covers the common cases.
 */

import type { Rules } from '../playbook/index.ts';
import type { Conversation, Store, User } from '../store/index.ts';
import type { ConversationBrain, StaffReading } from '../brain/index.ts';
import type { CaseLine, StaffAction } from '../brain/staff.ts';
import { guardReply } from '../brain/guard.ts';
import { can } from './access.ts';
import { referenceFor } from '../reference.ts';
import { parseOwnerReply } from '../approval/index.ts';
import { log } from '../log.ts';

export interface StaffCase {
  ref: string;
  conversation: Conversation;
  name: string | null;
  phone: string;
  item: string | null;
  step: string;
  heldReason: string;
  heldBy: string | null;
  approvalRef: string | null;
  categoryQuestion: string | null;
  lastFromCustomer: { body: string; at: string } | null;
  lastAt: string;
}

export interface AssistantResult {
  /** What the member of staff is told. */
  staffMessage: string;
  /** The customer conversation this was about, so the next reply can be read against it. */
  conversationId?: string | null;
  customerPhone?: string;
  customerMessage?: string;
  /** For the log and the tests. */
  action: StaffAction | 'unread';
  source: 'ai' | 'rules';
}

export interface AssistantDeps {
  store: Store;
  rules: Rules;
  brain: ConversationBrain | null;
  /** The intake's "where were we" line for a customer being handed back. */
  resumePrompt: (phone: string) => string | null;
  /** Read-only book answers (BOOK, DUE, OVERDUE, CUSTOMER x), or null if not one. */
  answerBook: (command: string, user: User) => string | null;
  ownerName: string;
  clock?: () => Date;
}

/** How long a human reply keeps the agent from talking over them. */
export const HUMAN_ACTIVE_MS = 30 * 60 * 1000;

export class StaffAssistant {
  readonly #deps: AssistantDeps;

  constructor(deps: AssistantDeps) {
    this.#deps = deps;
  }

  /** Everything currently open that a member of staff might mean. */
  cases(): StaffCase[] {
    const store = this.#deps.store;
    const now = (this.#deps.clock ?? (() => new Date()))();
    const byId = new Map<string, Conversation & { customer_name: string | null; customer_phone: string }>();

    for (const held of store.heldConversations()) byId.set(held.id, held);
    for (const approval of store.pendingApprovals()) {
      if (!approval.conversation_id || byId.has(approval.conversation_id)) continue;
      const conversation = this.#withCustomer(approval.conversation_id);
      if (conversation) byId.set(conversation.id, conversation);
    }
    for (const request of store.pendingCategoryRequests()) {
      if (!request.conversation_id || byId.has(request.conversation_id)) continue;
      const conversation = this.#withCustomer(request.conversation_id);
      if (conversation) byId.set(conversation.id, conversation);
    }
    const since = new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString();
    for (const recent of store.recentConversations(since, 8)) {
      if (!byId.has(recent.id)) byId.set(recent.id, recent);
    }

    const approvals = store.pendingApprovals();
    const requests = store.pendingCategoryRequests();
    return [...byId.values()].slice(0, 12).map((conversation, index) => {
      const state = safeState(conversation.state);
      const messages = store.messages(conversation.id);
      const lastIn = [...messages].reverse().find((message) => message.direction === 'in');
      const item = state.itemId ? store.item(state.itemId) : null;
      const approval = approvals.find((entry) => entry.conversation_id === conversation.id);
      const request = requests.find((entry) => entry.conversation_id === conversation.id);
      return {
        ref: `C${index + 1}`,
        conversation,
        name: conversation.customer_name,
        phone: conversation.customer_phone,
        item: item?.description || state.answers?.['item-description']?.response || state.pendingItemText || null,
        step: state.step ?? 'unknown',
        heldReason: conversation.held_reason,
        heldBy: conversation.held_by,
        approvalRef: approval ? referenceFor(approval.id) : null,
        categoryQuestion: request ? request.description : null,
        lastFromCustomer: lastIn ? { body: lastIn.body, at: lastIn.created_at } : null,
        lastAt: messages.at(-1)?.created_at ?? '',
      };
    });
  }

  /** Reads one message from a member of staff and does what it asks, if it may. */
  async handle(text: string, user: User): Promise<AssistantResult> {
    const cases = this.cases();
    const focus = this.#focus(user, cases);
    const brain = this.#deps.brain;

    let reading: StaffReading | null = null;
    if (brain) {
      const history = this.#deps.store.staffMessages(user.id, 10).map((message) => ({
        direction: message.direction,
        body: message.body,
        ref: cases.find((entry) => entry.conversation.id === message.conversation_id)?.ref ?? null,
      }));
      const result = await brain.readStaff({
        role: user.role === 'owner' ? 'owner' : 'staff',
        firstName: user.name.split(/\s+/)[0]!,
        cases: cases.map((entry) => ({ ref: entry.ref, line: this.#line(entry) }) satisfies CaseLine),
        pending: this.#pendingLines(cases),
        focusRef: focus?.ref ?? null,
        // The newest message is the one being read; it is not history yet.
        history: history.slice(0, -1),
        text,
      });
      reading = result.value;
    }

    const source: 'ai' | 'rules' = reading ? 'ai' : 'rules';
    const plain = reading ?? readPlainWords(text);
    if (!plain) {
      return {
        action: 'unread', source,
        staffMessage:
          "I didn't follow that, sorry. You can tell me things like *carry on with the customer*, *what's happening with Ndapewa?*, " +
          "*show me what's waiting*, or *ask him for a photo of the charger*. The commands (APPROVE, SAY, BACK…) still work too.",
      };
    }
    const result = this.#act(plain, text, user, cases, focus);
    log('staff.assistant', { role: user.role, action: result.action, source, case: result.conversationId ? 'yes' : 'no' });
    return { ...result, source };
  }

  #act(reading: StaffReading, text: string, user: User, cases: StaffCase[], focus: StaffCase | null): Omit<AssistantResult, 'source'> {
    const { action } = reading;
    const mayReply = can(user, 'conversations.reply');

    if (action === 'list_handovers') return { action, staffMessage: this.#handoverList(cases) };
    if (action === 'list_pending') return { action, staffMessage: this.#pendingList(cases, user) };
    if (action === 'book_query') {
      const answer = reading.bookCommand ? this.#deps.answerBook(reading.bookCommand, user) : null;
      return { action, staffMessage: answer ?? 'Send *BOOK*, *DUE*, *OVERDUE* or *CUSTOMER <name>* for that.' };
    }
    if (action === 'decision') return { action, staffMessage: this.#decision(reading, user) };
    if (action === 'answer' || action === 'clarify') {
      return { action, staffMessage: reading.replyToStaff ?? 'Which customer do you mean?' };
    }

    // Everything else is about one customer. Find which, or ask.
    const candidates = action === 'resume' ? cases.filter((entry) => entry.heldReason) : cases;
    const chosen = this.#resolve(reading.caseRef, text, candidates, focus);
    if (!chosen) {
      if (candidates.length === 0) {
        return {
          action,
          staffMessage: action === 'resume'
            ? "Nobody is waiting on a person right now — I'm already replying to everyone."
            : 'There are no open customer conversations right now.',
        };
      }
      return {
        action: 'clarify',
        staffMessage: `Which customer do you mean?\n${candidates.slice(0, 8).map((entry) => `• ${this.#who(entry)} — ${this.#status(entry)}`).join('\n')}\n\nReply with their name.`,
      };
    }

    const who = this.#who(chosen);
    const about = chosen.conversation.id;

    if (action === 'case_status') return { action, conversationId: about, staffMessage: this.#summary(chosen) };

    if (!mayReply) return { action, conversationId: about, staffMessage: 'You cannot reply to customers from here.' };

    if (action === 'resume') {
      if (!chosen.heldReason) return { action, conversationId: about, staffMessage: `I'm already looking after ${who}.` };
      this.#deps.store.releaseConversation(about, user.id);
      const next = this.#deps.resumePrompt(chosen.phone);
      const first = chosen.name ? chosen.name.split(/\s+/)[0] : null;
      const customerMessage = `Thanks for waiting${first ? `, ${first}` : ''} — I can carry on helping you here now.${next ? `\n\n${next}` : ''}`;
      return {
        action, conversationId: about, customerPhone: chosen.phone, customerMessage,
        staffMessage: `Done — I'm back with ${who} and picked up where we left off${next ? ` (asking: "${firstLine(next)}")` : ''}.`,
      };
    }

    if (action === 'take') {
      this.#deps.store.holdConversation(about, { reason: chosen.heldReason || 'taken by hand', actor: user.id, by: user.id });
      return { action, conversationId: about, staffMessage: `${who} is yours — I'll stay quiet with them and pass on anything they send. Tell me when to carry on.` };
    }

    // message_customer / ask_customer
    let message = reading.messageToCustomer;
    if (!message) return { action: 'clarify', conversationId: about, staffMessage: `What should I say to ${who}?` };
    const ownWords = reading.verbatim && containsWords(text, message);
    if (!ownWords) {
      const guard = guardReply(message, { ownerName: this.#deps.ownerName });
      if (!guard.ok) {
        return {
          action, conversationId: about,
          staffMessage: `I'd rather not write that myself (${guard.reason}). To send your own words exactly, reply *SAY ${chosen.phone} <message>*.`,
        };
      }
    }
    message = message.trim();
    // Talking to a customer through the shop takes the thread, as SAY always
    // has: otherwise the agent and the person answer the same message.
    this.#deps.store.holdConversation(about, { reason: chosen.heldReason || 'taken by hand', actor: user.id, by: user.id });
    return {
      action, conversationId: about, customerPhone: chosen.phone, customerMessage: message,
      staffMessage: `Sent to ${who}:\n"${message}"\n\nI'll pass on their answer. Say *carry on with ${chosen.name?.split(/\s+/)[0] ?? 'them'}* when you want me to take over again.`,
    };
  }

  /**
   * Which case a message means. The AI's suggestion is accepted only when the
   * message itself points there — it names the customer, their number, the
   * application's reference — or it is a reply to the last thing this person
   * was told about one case, or there is only one it could be. Otherwise null,
   * and the caller asks.
   */
  #resolve(suggested: string | null, text: string, candidates: StaffCase[], focus: StaffCase | null): StaffCase | null {
    const named = candidates.filter((entry) => mentions(text, entry));
    if (named.length === 1) return named[0]!;
    if (named.length > 1) return null;

    const pick = suggested ? candidates.find((entry) => entry.ref === suggested) ?? null : null;
    if (candidates.length === 1) return pick ?? candidates[0]!;
    if (focus && candidates.some((entry) => entry.ref === focus.ref) && (!pick || pick.ref === focus.ref)) {
      return candidates.find((entry) => entry.ref === focus.ref)!;
    }
    return null;
  }

  /**
   * The case this person's last message from the shop was about — if that
   * was the last thing the shop told them. Something sent since about
   * anything else means "the customer" no longer obviously means that one.
   */
  #focus(user: User, cases: StaffCase[]): StaffCase | null {
    const store = this.#deps.store;
    const aboutACase = store.lastStaffMessageAboutACase(user.id);
    const last = store.lastStaffMessageOut(user.id);
    if (!aboutACase || !last || aboutACase.id !== last.id) return null;
    return cases.find((entry) => entry.conversation.id === aboutACase.conversation_id) ?? null;
  }

  #decision(reading: StaffReading, user: User): string {
    if (!can(user, 'approvals.decide')) {
      return 'Pricing and approvals are Lukas\'s — I\'ve left that for him. You can still talk to the customer.';
    }
    const command = reading.decisionCommand;
    const readable = command && (parseOwnerReply(command).action !== 'help' || /^(accept|refuse|release|hold)\b/i.test(command));
    return readable
      ? `I don't make decisions from a sentence — so nothing has changed yet. If that's what you want, send exactly:\n\n*${command}*`
      : "I don't make decisions from a sentence, and I'm not sure which application or figure you mean. Send *APPROVE <ref> <amount>* or *DECLINE <ref> <reason>*.";
  }

  #summary(entry: StaffCase): string {
    const lines = [`*${entry.name ?? 'Customer'}* (${entry.phone})`];
    if (entry.item) lines.push(`Item: ${entry.item}`);
    lines.push(`Where it stands: ${this.#status(entry)}`);
    if (entry.lastFromCustomer) lines.push(`Last from them (${time(entry.lastFromCustomer.at)}): "${firstLine(entry.lastFromCustomer.body).slice(0, 160)}"`);
    const lastOut = [...this.#deps.store.messages(entry.conversation.id)].reverse().find((message) => message.direction === 'out');
    if (lastOut) lines.push(`Last from us: "${firstLine(lastOut.body).slice(0, 160)}"`);
    if (entry.heldReason) lines.push('', `Tell me *carry on with ${entry.name?.split(/\s+/)[0] ?? 'them'}* to hand them back, or what to ask them.`);
    return lines.join('\n');
  }

  #status(entry: StaffCase): string {
    const parts: string[] = [];
    if (entry.heldReason) {
      const holder = entry.heldBy ? this.#deps.store.user(entry.heldBy) : null;
      parts.push(`waiting on a person (${entry.heldReason.replace(/\.$/, '')})${holder ? ` — with ${holder.name.split(/\s+/)[0]}` : ' — nobody has it yet'}`);
    }
    if (entry.approvalRef) parts.push(`application ${entry.approvalRef} waiting for your decision`);
    if (entry.categoryQuestion) parts.push(`asking whether we take: ${entry.categoryQuestion}`);
    if (parts.length === 0) parts.push(STEP_WORDS[entry.step] ?? `at step ${entry.step}`);
    return parts.join('; ');
  }

  #who(entry: StaffCase): string {
    return entry.name ? `${entry.name.split(/\s+/)[0]} (${entry.phone})` : entry.phone;
  }

  #line(entry: StaffCase): string {
    const first = entry.name?.split(/\s+/)[0] ?? 'unnamed customer';
    const last = entry.lastFromCustomer ? ` — last said (${time(entry.lastFromCustomer.at)}): "${firstLine(entry.lastFromCustomer.body).slice(0, 120)}"` : '';
    return `${first} — ${entry.item ?? 'item not described yet'} — ${this.#status(entry)}${last}`;
  }

  #pendingLines(cases: StaffCase[]): string[] {
    return cases.flatMap((entry) => [
      ...(entry.approvalRef ? [`approval ${entry.approvalRef} for ${entry.ref}`] : []),
      ...(entry.categoryQuestion ? [`do we take "${entry.categoryQuestion}"? for ${entry.ref} (ACCEPT / REFUSE)`] : []),
    ]);
  }

  #handoverList(cases: StaffCase[]): string {
    const held = cases.filter((entry) => entry.heldReason);
    if (held.length === 0) return "Nobody is waiting on a person right now — I'm replying to everyone.";
    return `*Waiting on a person — ${held.length}*\n\n${held.map((entry) => `• ${this.#who(entry)} — ${this.#status(entry)}`).join('\n')}\n\n` +
      'Tell me *carry on with <name>* to hand one back, or ask me what is happening with one.';
  }

  #pendingList(cases: StaffCase[], user: User): string {
    const held = cases.filter((entry) => entry.heldReason);
    const approvals = cases.filter((entry) => entry.approvalRef);
    const questions = cases.filter((entry) => entry.categoryQuestion);
    if (held.length + approvals.length + questions.length === 0) return 'Nothing is waiting on you right now.';
    const parts: string[] = [];
    if (held.length) parts.push(`*Waiting on a person*\n${held.map((entry) => `• ${this.#who(entry)} — ${entry.heldReason}`).join('\n')}`);
    if (approvals.length && can(user, 'approvals.decide')) {
      parts.push(`*Applications to decide*\n${approvals.map((entry) => `• ${entry.approvalRef} — ${this.#who(entry)}: ${entry.item ?? 'item'}`).join('\n')}`);
    }
    if (questions.length && can(user, 'approvals.decide')) {
      parts.push(`*Do we take it?*\n${questions.map((entry) => `• ${this.#who(entry)}: ${entry.categoryQuestion}`).join('\n')}`);
    }
    return parts.join('\n\n');
  }

  #withCustomer(conversationId: string): (Conversation & { customer_name: string | null; customer_phone: string }) | null {
    const conversation = this.#deps.store.conversationById(conversationId);
    if (!conversation || conversation.status !== 'active') return null;
    const customer = this.#deps.store.customer(conversation.customer_id);
    return customer ? { ...conversation, customer_name: customer.name, customer_phone: customer.phone } : null;
  }
}

const STEP_WORDS: Record<string, string> = {
  name: 'just started — asking their name',
  category: 'choosing what kind of item',
  variant: 'choosing the type of item',
  questions: 'answering the screening questions',
  amount: 'about to say how much they hope to borrow',
  submitted: 'application sent for review',
  'asking-lukas': 'waiting to hear whether we take the item',
};

/**
 * Without the AI: the handful of things staff say most, in plain words.
 * Null when it is none of them — the caller then explains what it can do.
 */
export function readPlainWords(text: string): StaffReading | null {
  const t = text.toLowerCase().replace(/[’']/g, "'").trim();
  const base = { caseRef: null, messageToCustomer: null, verbatim: false, decisionCommand: null, bookCommand: null, replyToStaff: null, reasoning: 'plain-word rules' };
  if (/\b(pending|waiting|handovers?|hand-?overs?|who needs|what needs|outstanding|open cases)\b/.test(t)) {
    return { ...base, action: /\bhand-?overs?\b|\bwaiting on a person\b/.test(t) ? 'list_handovers' : 'list_pending' };
  }
  if (/\b(what'?s happening|what is happening|status|update on|where are we|how is .* going|what'?s going on)\b/.test(t)) {
    return { ...base, action: 'case_status' };
  }
  if (/\b(i'?ll (take|handle|call|deal)|leave (it|him|her|them) (to|with) me|i'?ve got (it|this)|let me (handle|take))\b/.test(t)) {
    return { ...base, action: 'take' };
  }
  if (/\b(you can (reply|continue|carry on|answer|respond|take over|talk)|go ahead|carry on|continue|resume|take over|back to you|hand(ed)? (it )?back|reply to (the )?(customer|him|her|them))\b/.test(t)) {
    return { ...base, action: 'resume' };
  }
  return null;
}

/** Does the message point at this customer by name, number or reference? */
function mentions(text: string, entry: StaffCase): boolean {
  const digits = text.replace(/\D/g, '');
  if (digits.length >= 7 && entry.phone.replace(/\D/g, '').endsWith(digits.slice(-7))) return true;
  if (entry.approvalRef && new RegExp(`\\b${entry.approvalRef}\\b`, 'i').test(text)) return true;
  const first = entry.name?.split(/\s+/)[0];
  if (first && first.length >= 3 && new RegExp(`\\b${escapeRegExp(first)}\\b`, 'i').test(text)) return true;
  return false;
}

/** True when `message` is the sender's own words, not something the AI added. */
function containsWords(text: string, message: string): boolean {
  const norm = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return norm(text).includes(norm(message));
}

function safeState(raw: string): { step?: string; itemId?: string | null; pendingItemText?: string | null; answers?: Record<string, { response: string }> } {
  try { return JSON.parse(raw); } catch { return {}; }
}

function firstLine(text: string): string {
  return text.split('\n').find((line) => line.trim()) ?? '';
}

function time(iso: string): string {
  return iso.slice(11, 16);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
