/**
 * What the conversation AI hands back for one customer message.
 *
 * It is a *reading* of the message, not a decision. The intake state machine
 * (`intake/agent.ts`) stays the only thing that moves an application along:
 * it takes these facts, checks each one against the playbook's own question
 * plan, applies the ones that fit, and throws the rest away. Nothing here can
 * submit an application, approve anything, or put a figure in front of a
 * customer — the reply text passes the guard in `guard.ts` first, and is used
 * only when it asks for the same next thing the state machine would have.
 */

export type TurnIntent =
  | 'greeting'
  | 'item_info'
  | 'answer'
  | 'question'
  | 'price_question'
  | 'smalltalk'
  | 'correction'
  | 'frustration'
  | 'other';

/**
 * How the item in this message relates to the one already in the
 * application. A different item must never be merged into the old one:
 * that is how a Golf 7 was submitted to Lukas as a Polo Vivo.
 */
export type ItemChange = 'none' | 'correction' | 'replace' | 'additional' | 'unclear';

export type PersonReason = 'asked-for-a-person' | 'existing-loan' | 'ownership' | 'negotiating' | 'frustrated';

export type Confirmation = 'yes' | 'no' | 'unsure';

export interface ExtractedAnswer {
  questionId: string;
  answer: Confirmation;
  /** The customer's own words that gave the answer, for the transcript. */
  customerWords: string;
}

export interface PhotoReading {
  /** One of the photo kinds the agent offered, `extra`, `unrelated` or `document`. */
  kind: string;
  /** What the picture shows, in a sentence. Kept in the transcript. */
  shows: string;
}

export interface Understanding {
  intent: TurnIntent;
  /** Only when the customer stated their own name. */
  customerName: string | null;
  /** A category slug from the playbook, `other` for something off the list, or null. */
  category: string | null;
  variant: string | null;
  /**
   * The whole item as described so far, consolidated across messages:
   * "Toyota Hilux 2016 2.4 GD-6 double cab, 182,000 km, minor scratches".
   * This is what keeps a car the same car from one message to the next.
   */
  itemDescription: string | null;
  answers: ExtractedAnswer[];
  /**
   * Photo kinds they said they do not have, or cannot send now — "I don't
   * have the VIN photo" names the VIN plate, whatever was asked last.
   */
  declinedPhotoKinds: string[];
  photo: PhotoReading | null;
  /** What they say they hope to borrow, in whole NAD. Theirs, never ours. */
  requestedAmountNad: number | null;
  itemChange: ItemChange;
  /** Only when a person genuinely has to take over — never for ordinary business. */
  needsPerson: { reason: PersonReason; why: string } | null;
  /** The reply to send, or null if the guard refused it. */
  reply: string | null;
  /** The step the reply ends by asking about — see `IntakeAgent.stepKey`. */
  replyAsks: string;
  /** One or two sentences on why. Stored for diagnosis, never sent. */
  reasoning: string;
  /** Set when the guard refused the drafted reply. */
  replyRejected?: string;
}

/** What the agent returns about where the reply came from. */
export interface ReplyProvenance {
  source: 'ai' | 'script';
  /** Empty when the AI reply was used. */
  reason: string;
}
