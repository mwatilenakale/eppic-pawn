/**
 * Turns the rule documents into an intake question plan.
 *
 * No screening content lives here — every question's text comes from
 * `docs/playbook.md` section 6 or `docs/architecture.md` section 2.3. What this
 * module decides is only *how* a check is collected:
 *
 *   - some checks a customer can answer or photograph remotely (playbook
 *     section 7: "as much of the checklist happens before the customer walks
 *     in");
 *   - some can only be confirmed with the item in hand — a mechanic's
 *     inspection, a 20-30 minute console load test, a reset done in front of
 *     staff. Those are not asked over WhatsApp. They go to Lukas as the
 *     in-person verification list, which is exactly what playbook section 7
 *     asks for: "tell whoever does the in-person check exactly what to verify".
 */

import type { ChecklistItem, Rules } from '../playbook/index.ts';
import { exampleFor, questionsForCustomers } from '../web/ask-a-customer.ts';
import { CHARGER_QUESTION } from '../valuator/condition.ts';

/** The charger question's id. The website asks it on the value check instead. */
export const CHARGER = 'charger';

const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);

export type QuestionKind = 'text' | 'confirm' | 'photo';

export interface Question {
  id: string;
  kind: QuestionKind;
  /** What the customer is asked, verbatim. */
  ask: string;
  /** For photo questions: what the picture is of. */
  photoKind?: string;
  source: 'item' | 'playbook' | 'fraud' | 'documents';
  /** Intake continues without it, but it is listed as missing to Lukas. */
  optional: boolean;
  /**
   * Not needed if this photo has already arrived.
   *
   * Playbook section 5: the police declaration is the *fallback* for somebody
   * who cannot prove they own the thing, not a second document on top of the
   * receipt. Asking a customer holding the original invoice to also go to a
   * police station is friction for nothing.
   */
  unlessPhoto?: string;
  /** Asked before the figure, or once the customer has accepted it — see `QuestionPhase`. */
  phase?: QuestionPhase;
  /**
   * The internal checks one plain question stands for (`questionsForCustomers`).
   * "Have all accounts been removed…?" covers iCloud signed out, Find My off,
   * Activation Lock and the MDM profile: one question to a customer, four
   * lines on the worksheet. The website writes its answer against each id.
   */
  covers?: string[];
  /** Those checks' own wording, for matching the playbook's how-to-check hints. */
  about?: string[];
}

export interface QuestionPlan {
  /** Null for a one-off Lukas accepted outside the five categories. */
  categorySlug: string | null;
  variant: string | null;
  questions: Question[];
  /** Checks deferred to the in-person visit, with their source text. */
  inPersonChecks: ChecklistItem[];
}

/** Checks that cannot honestly be confirmed over chat. */
const IN_PERSON_ONLY = [
  /verified by staff/i,
  /watch(ing)? for/i,
  /in front of staff/i,
  /supervised|test drive/i,
  /load test|stress test|20-30 minute|demanding game/i,
  /mechanic/i,
  /diagnostic mode/i,
  /full hardware test|colour test|color test|full-screen/i,
  /keys controlled/i,
  /start-from-cold|start from cold/i,
  /checked against known fraud patterns/i,
  /controller drift/i,
  /network ban|through normal use/i,
  /inspected by/i,
];

/**
 * "Is anyone else still in control of this?" — asked remotely **and**
 * re-checked with the item in hand.
 *
 * Every other check sits on one side of the line. These sit on both, and they
 * are the ones that cost money when they do not.
 *
 * A lock is the one kind of answer a customer can get wrong in their own
 * favour and have it stay invisible until the shop tries to sell the thing.
 * That is the Spectra case in playbook section 5 — a financed S25 Ultra,
 * bricked remotely weeks after handover — and it is why the shop's own list
 * in architecture section 2.3 names Activation Lock, FRP, Knox Guard, device
 * administrators and the "managed by your organisation" notice separately: a
 * third party holding the device is the whole risk.
 *
 * Both halves earn their place. Asked remotely, a "no, it is still on an
 * account" ends the conversation before the customer has been made to
 * photograph their ID, and playbook section 7 wants as much settled as
 * possible before anyone walks in. Checked again in the shop, because that
 * same section calls the visit "confirmation, not data collection" — and
 * confirmation was the missing half: the answer was collected and believed.
 *
 * The line this draws is control state, not which document the check came
 * from. A measurement or a recording — BIOS serial, battery health, drive
 * health, IMEI recorded, model verified inside settings — is staff-only,
 * because a customer cannot answer it and a "yes" to it means nothing.
 */
const CONTROLLED_BY_SOMEBODY_ELSE = [
  /unlock(ed)?|bios[- ]lock/i,
  /signed out|sign[- ]?out/i,
  /account(s)? removed|login removed|profile removed|removed\b.*account/i,
  /activation lock|factory reset protection|frp\b/i,
  /bypass(ed)?/i,
  /passwords?\b.*removed|removed\b.*passwords?/i,
  /under finance|still on an account|paid off|settlement letter/i,
  // Enrolment locks: a third party can reclaim or brick the device.
  /knox guard|device administrator|managed by your organisation/i,
  /mdm|school-management|organisation enrolment|find my/i,
  /factory reset/i,
];

function alsoCheckedInPerson(text: string): boolean {
  return CONTROLLED_BY_SOMEBODY_ELSE.some((pattern) => pattern.test(text));
}

/** Checks best answered with a picture, and what the picture should show. */
const PHOTO_CHECKS: { pattern: RegExp; photoKind: string; ask: string }[] = [
  { pattern: /box present|^box$/i, photoKind: 'box', ask: 'Please send a photo of the box (or reply "no box" if you do not have it).' },
  { pattern: /car papers|registration/i, photoKind: 'ownership', ask: 'Please send a photo of the car papers / registration in your name.' },
];

/**
 * Documents playbook section 5 requires on every loan, and how to collect them.
 * Order matters: "police declaration of ownership" must be recognised as the
 * police document, not as ordinary proof of ownership.
 */
const DOCUMENT_REQUESTS: { pattern: RegExp; photoKind: string; ask: string; unlessPhoto?: string }[] = [
  {
    pattern: /police declaration/i,
    photoKind: 'police-declaration',
    ask: 'Please send a photo of the police declaration of ownership.',
    // The fallback, not a second document: skipped entirely once proof of
    // ownership is in (playbook section 5).
    unlessPhoto: 'ownership',
  },
  { pattern: /copy of id|^id\b/i, photoKind: 'id', ask: 'Please send a photo of your ID.' },
  {
    pattern: /proof of ownership|declaration of ownership/i,
    photoKind: 'ownership',
    ask:
      'Please send a photo of your proof that the item is yours: the receipt, invoice, proof of payment, ' +
      'or the box if the serial matches.\n\nIf you do not have any of those, say so and I will ask for a police declaration instead.',
  },
];

/**
 * A document the playbook names that nothing above knows by name.
 *
 * This used to `continue` — a requirement with no hand-written entry in
 * `DOCUMENT_REQUESTS` was skipped. The effect was the worst kind of quiet:
 * Lukas adds "Proof of address" to playbook section 5, it appears on the
 * agreement under "what the customer provides", the dashboard does not chase
 * it because no question exists to be outstanding, and the agent never asks.
 * A term the shop promises and never collects.
 *
 * Found on 24 November 2026 when he asked how he would add a document, which
 * is a question a non-programmer should be able to answer by editing his own
 * document. Now he can: a new line in section 5 is asked for, stored under
 * its own photo kind, chased on the dashboard, and listed at the release gate
 * like any other.
 *
 * The named entries above still win, because they carry wording this cannot
 * derive — the police declaration's "say so and I will ask instead", and the
 * fact that it is skipped once proof of ownership is in.
 */
function askFor(requirement: string): { photoKind: string; ask: string; unlessPhoto?: string } {
  // "Proof of address: a utility bill, under three months old" keys on
  // "proof-of-address", so the kind stays stable if he rewords the
  // explanation after the colon (a dash, as the playbook used before 23
  // December 2026, still works). Photos already stored keep matching.
  const [name = requirement] = requirement.split(/\s[—–]\s|:\s/);
  const spoken = requirement.charAt(0).toLowerCase() + requirement.slice(1);
  return {
    photoKind: slug(name) || 'document',
    ask: `Please send a photo of your ${spoken.replace(/[.\s]+$/, '')}.`,
  };
}

/** Collected at handover, not during chat — the contract is generated later. */
const NOT_COLLECTED_REMOTELY = /signed agreement/i;

/**
 * The slug for an item outside the five categories that Lukas accepted as a
 * one-off — a smartwatch, a camera (playbook section 2, "Something else").
 *
 * A reserved value rather than null, so `items.category_slug` stays NOT NULL
 * and a one-off is something you can search the book for later.
 */
export const OTHER = 'other';

export function buildQuestionPlan(
  rules: Rules,
  categorySlug: string | null,
  variant: string | null = null,
): QuestionPlan {
  const oneOff = !categorySlug || categorySlug === OTHER;
  const category = oneOff ? null : rules.categories.find((entry) => entry.slug === categorySlug);

  // There is no category checklist for something the shop has not taken
  // before, so a one-off gets the documents every loan needs and Lukas
  // inspects it himself. A slug that was given but is not a category is still
  // a programming error.
  if (!oneOff && !category) throw new Error(`Not an accepted category: ${categorySlug}`);

  const questions: Question[] = [
    {
      id: 'item-description',
      kind: 'text',
      // The website's own words for each category (`exampleFor`), so a car is
      // not asked for its "storage/size" and both channels ask alike.
      ask: `Tell me exactly what you have. ${lowerFirst(exampleFor(category?.slug).hint)}`,
      source: 'item',
      optional: false,
    },
    {
      id: 'photo-item',
      kind: 'photo',
      photoKind: 'item',
      ask: 'Please send a clear photo of the item itself.',
      source: 'item',
      optional: false,
    },
  ];

  // The named detail pictures, straight after the general photo and before
  // any document (playbook section 6, "Detail photos").
  //
  // Asked by name because the agent cannot tell what a picture is of. Before
  // this, a customer who sent four pictures of a TV had the second one — the
  // back label with the model and serial on it — filed as the *box* photo,
  // because the next pending photo question happened to be the box, and the
  // third and fourth came back as `item` while the agent re-asked the same
  // confirmation question each time. Nothing was lost and everything was
  // mislabelled, which is worse: the approval message and the "ready for the
  // office" list both count photos by kind, so an item with no box photo
  // looked complete.
  //
  // Ordered before the documents on purpose. These are about the item and
  // the customer is still holding it; the ID and the receipt are a different
  // errand, and asking for the hard ones first means a customer who gives up
  // has at least given the shop the item details.
  for (const photo of category ? rules.detailPhotosFor(category.slug) : []) {
    // Every item photo and specification comes before the figure: they are
    // what the preliminary offer is made from (playbook section 6; Lukas,
    // 11 December 2026). A marker left on one changes nothing.
    const { text } = priceMark(photo.ask);
    questions.push({
      id: `photo-${photo.kind}`,
      kind: 'photo',
      photoKind: photo.kind,
      ask: `Please send ${text}`,
      source: 'playbook',
      optional: false,
      phase: 'price',
    });
  }

  // Yes or No, as on the website (playbook section 3, "Box and charger"),
  // wherever a missing charger changes the figure. A phone's does not.
  const { laptopChargers, missingChargerPhonesPct } = rules.playbook.accessories;
  if ((category?.slug === 'laptops' && laptopChargers.length > 0) || (category?.slug === 'phones' && missingChargerPhonesPct > 0)) {
    questions.push({
      id: CHARGER,
      kind: 'confirm',
      ask: `${CHARGER_QUESTION}\n\nReply *yes* or *no*.`,
      source: 'playbook',
      optional: false,
      covers: [CHARGER],
      phase: 'price',
    });
  }

  const inPersonChecks: ChecklistItem[] = [];

  // What a customer could be asked to confirm, gathered first and put into
  // plain words together below — one question per thing, not one per line.
  const confirms: { check: ChecklistItem; beforePrice: boolean }[] = [];

  const checklist = category ? rules.checklistFor(category.slug, variant) : [];
  for (const clause of checklist.flatMap(classifyClauses)) {
    const { text, beforePrice } = priceMark(clause.check.text);
    const check = { ...clause.check, text };
    const inPerson = clause.inPerson;
    // Architecture section 2.3 is the shop's own verification list, not a
    // questionnaire. It says so in its own words — "model and storage
    // verified inside settings (**not just asked**)" — and playbook section 7
    // puts the same division the other way round: the pre-screen narrows
    // things down, and the in-person visit is "confirmation, not data
    // collection".
    //
    // Until now every clause of it that no phrase in `IN_PERSON_ONLY`
    // happened to match became a mandatory yes/no to the customer, which
    // produced a laptop intake that asked, in order: "Can you confirm: BIOS
    // serial?", "Can you confirm: battery health?", "Can you confirm: drive
    // health?", "Can you confirm: restart + battery-only test?". A customer
    // cannot answer those, a "yes" to them means nothing, and they were the
    // reason a laptop worksheet had one line on it while the bench checks sat
    // in the chat.
    // Both sides of the line: asked now, confirmed again with the item in
    // hand. Tested before the staff-only rule below, so a lock the shop's own
    // list names — Activation Lock, Knox Guard, a device administrator — is
    // still put to the customer early, where a "no" ends it cheaply.
    const bothSides = alsoCheckedInPerson(check.text);
    if (inPerson || (check.source === 'fraud' && !bothSides)) {
      inPersonChecks.push(check);
      continue;
    }
    if (bothSides) inPersonChecks.push(check);
    if (DOCUMENT_REQUESTS.some((request) => request.pattern.test(check.text))) {
      continue; // asked once in the documents block below
    }
    if (NOT_COLLECTED_REMOTELY.test(check.text)) {
      continue; // signed at handover, once the contract exists
    }

    const photoCheck = PHOTO_CHECKS.find((entry) => entry.pattern.test(check.text));
    if (photoCheck) {
      if (questions.some((question) => question.photoKind === photoCheck.photoKind)) continue;
      questions.push({
        id: check.id,
        kind: 'photo',
        photoKind: photoCheck.photoKind,
        ask: photoCheck.ask,
        source: check.source,
        optional: true,
        // Car papers are proof of ownership, a document: after, whatever the line
        // says. A phone's box changes the figure (section 3), so it is asked
        // before there is one.
        phase: (beforePrice && photoCheck.photoKind !== 'ownership') ||
          (photoCheck.photoKind === 'box' && category?.slug === 'phones' && rules.playbook.accessories.missingBoxPhonesPct > 0) ? 'price' : 'after',
      });
      continue;
    }

    // The two documents overlap ("Must be a Smart TV" / "Smart TV only") — ask
    // once rather than twice.
    if (confirms.some((previous) => saysTheSameThing(previous.check.text, check.text))) continue;
    confirms.push({ check, beforePrice });
  }

  // Playbook section 5's "must also be able to confirm" lines. A "no, it is
  // still on an account" should end the conversation before the customer has
  // been made to photograph their ID.
  for (const declaration of rules.playbook.declarations) {
    const { text, beforePrice } = priceMark(declaration);
    const id = `declaration-${slug(text)}`;
    if (confirms.some((previous) => previous.check.id === id)) continue;
    confirms.push({ check: { id, text: stripLeadIn(text), source: 'playbook', provisional: false }, beforePrice });
  }

  // The same plain-question layer the website uses (`questionsForCustomers`),
  // so the two channels ask the same things in the same words — Lukas,
  // 11 December 2026. Checklist wording is the shop's: "Can you confirm:
  // Activation Lock removed?", "Find My iPhone off?", "Apple ID signed out?"
  // were three questions to a customer about one thing. Now each topic is
  // asked once, in plain words, and the checks it covers ride along with it.
  const byId = new Map(confirms.map((entry) => [entry.check.id, entry]));
  const plainly = questionsForCustomers(confirms.map(({ check }) => ({ id: check.id, text: check.text, mustHave: true })));
  for (const asked of plainly) {
    const covered = asked.covers.map((id) => byId.get(id)!);
    questions.push({
      id: asked.id,
      kind: 'confirm',
      ask: `${asked.ask}\n\nReply *yes*, *no*, or *not sure*.`,
      // Only wholly-architecture topics count as `fraud`; anything that is
      // partly Lukas's own checklist is his.
      source: covered.every((entry) => entry.check.source === 'fraud') ? 'fraud' : 'playbook',
      optional: !asked.mustHave,
      covers: asked.covers,
      about: covered.map((entry) => entry.check.text),
      // Before the price when the playbook marks any line it stands for.
      phase: covered.some((entry) => entry.beforePrice) ? 'price' : 'after',
    });
  }
  // What cannot be put to a customer in plain words is not asked at all — a
  // "test call for speakers" or a "Face ID check" is something staff do with
  // the phone in hand. It goes on the worksheet instead, never dropped.
  const coveredIds = new Set(plainly.flatMap((asked) => asked.covers));
  for (const { check } of confirms) {
    if (!coveredIds.has(check.id) && !check.id.startsWith('declaration-')) inPersonChecks.push(check);
  }

  for (const requirement of rules.playbook.requirements) {
    if (NOT_COLLECTED_REMOTELY.test(requirement)) continue;

    const request = DOCUMENT_REQUESTS.find((entry) => entry.pattern.test(requirement)) ?? askFor(requirement);
    if (questions.some((question) => question.photoKind === request.photoKind)) continue;

    // Clear photos of the ID are enough for ordinary items; a vehicle needs
    // a certified copy as well (playbook section 5, 11 December 2026).
    const vehicle = request.photoKind === 'id' && category?.slug === 'cars';
    questions.push({
      id: `document-${request.photoKind}`,
      kind: 'photo',
      photoKind: request.photoKind,
      ask: vehicle ? `${request.ask}\n\nFor a vehicle we also need a certified copy of your ID. Please bring it when we check the vehicle.` : request.ask,
      source: 'documents',
      optional: false,
      ...(request.unlessPhoto ? { unlessPhoto: request.unlessPhoto } : {}),
    });
  }

  // The fallback comes after what it stands in for, whatever order the
  // document list happens to be in. A customer asked for the police
  // declaration before being asked for a receipt has been sent to a police
  // station for nothing.
  questions.sort((a, b) => Number(Boolean(a.unlessPhoto)) - Number(Boolean(b.unlessPhoto)));
  for (const question of questions) question.phase ??= standingPhase(question);

  return { categorySlug, variant, questions, inPersonChecks: oneLineEach(inPersonChecks) };
}

/**
 * Price first, then the rest — Lukas, 10 December 2026 (process spec
 * `docs/processes/01-enquiry-to-visit.md`, step C).
 *
 * Which questions come before the figure is the playbook's to say, line by
 * line: a check, a detail photo or a declaration marked `[before the price]`
 * is asked before it; everything else once the customer has accepted the
 * figure, still on WhatsApp and still before the visit. Nothing is dropped.
 * A plain question that stands for several lines is asked before the price
 * when any of them is marked. Lukas, 11 December 2026: *"Which questions come
 * before the price belongs in the playbook, marked per line."*
 */
export type QuestionPhase = 'price' | 'after';

/** The playbook's per-line marker. */
const BEFORE_THE_PRICE = /\s*\[before the price\]/i;

/** A playbook line without its marker, and whether it had one. */
function priceMark(text: string): { text: string; beforePrice: boolean } {
  return { text: text.replace(BEFORE_THE_PRICE, '').replace(/\s+([,;.?])/g, '$1').trim(), beforePrice: BEFORE_THE_PRICE.test(text) };
}

/**
 * The questions that are not a playbook line, so carry no marker:
 *
 *   - the description is what is priced, so it always comes first;
 *   - the documents come after — playbook section 5: "Certification is
 *     required only once the customer chooses Pawn or Sell outright, never
 *     for an anonymous preliminary estimate";
 *   - the photo of the item itself comes first, with the detail photos:
 *     "Ask for item photos and specifications first … Do not request ID
 *     simply to provide an estimate" (Lukas, 11 December 2026).
 */
function standingPhase(question: Question): QuestionPhase {
  return question.id === 'item-description' || question.source === 'item' ? 'price' : 'after';
}

/** The questions for one phase. A plan from before phases existed counts as all `price`. */
export function inPhase(question: Question, phase: QuestionPhase): boolean {
  return (question.phase ?? 'price') === phase;
}

/**
 * Where the two documents cover the same ground, they say so.
 *
 * Architecture section 2.3 writes "20-30 minute load test (already in the
 * playbook)" and "Smart TV only (per playbook)" — an explicit pointer at
 * Lukas's own checklist, not a second check. The remote questions have
 * deduplicated on wording for a while; the worksheet did not, so a console
 * sheet asked for the 20-30 minute load test twice and a TV sheet asked
 * twice whether the account had been removed. Asking the same thing twice on
 * a form somebody signs teaches them that the form is not to be read.
 */
const CROSS_REFERENCE = /\((?:already )?(?:in|per) the playbook\)|\(per playbook\)/i;

function oneLineEach(checks: ChecklistItem[]): ChecklistItem[] {
  const kept: ChecklistItem[] = [];
  for (const check of checks) {
    if (CROSS_REFERENCE.test(check.text) && kept.length > 0) continue;
    // Same wording, allowing for the documents' different phrasings —
    // "account/login removed" and "Account removed".
    if (kept.some((previous) => saysTheSameThing(previous.text, check.text))) continue;
    kept.push({ ...check, text: asATickBox(check.text) });
  }
  return kept;
}

/**
 * The check as a line somebody ticks.
 *
 * Drops the editorial marker Lukas writes on an unsettled rule — the console
 * line reached the worksheet as "[decide, draft proposed] — run a demanding
 * game…", and the page then appended "(proposed rule)" from the `provisional`
 * flag, so the inspector read the same caveat twice in two notations and the
 * instruction started four words in. The flag is the right way to carry it;
 * the raw marker is not.
 *
 * Unlike `stripLeadIn`, no question mark is added. A worksheet line is an
 * instruction with a pass/fail against it, not a question.
 */
function asATickBox(text: string): string {
  return priceMark(text).text.replace(/^\[[^\]]*\]\s*(—|-{1,2})?\s*/, '').trim();
}

function slug(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
}

function isInPersonOnly(text: string): boolean {
  return IN_PERSON_ONLY.some((pattern) => pattern.test(text));
}

/**
 * A clause that opens a list of things staff should look out for — "checked
 * against known fraud patterns —", "watching for", "for dead pixels". Everything
 * after it in that bullet is an example, not a separate check.
 */
const ENUMERATION_LEAD = /watch(ing)? for|fraud patterns|for dead pixels/i;

/** Clauses that continue the previous sentence rather than starting a new check. */
const CONTINUATION = /^(but|to|he|she|it|they|if|that|which|rather|so|though|although|since|because|as long as|unless|watching for)\b/i;

/**
 * Splits a bullet into clauses and decides which side of the remote/in-person
 * line each falls on.
 *
 * "Checked against known fraud patterns — fake Android-as-iPhone, cloned box,
 * mismatched serial" is one staff check with examples: "cloned box" is not a
 * question to put to a customer. So once a clause opens an enumeration, the
 * rest of that bullet goes to the in-person list with it — as does any clause
 * that is grammatically a continuation of a deferred one.
 */
function classifyClauses(check: ChecklistItem): { check: ChecklistItem; inPerson: boolean }[] {
  let enumerating = false;
  let previousWasInPerson = false;

  const classified: { check: ChecklistItem; inPerson: boolean }[] = [];
  for (const clause of splitIntoClauses(check)) {
    const previous = classified.at(-1);
    // Examples and dependent clauses are context for the preceding check,
    // not independently answerable tick boxes. Keep its id stable.
    if (previous && (enumerating || CONTINUATION.test(clause.text))) {
      previous.check = { ...previous.check, text: `${previous.check.text}, ${clause.text}` };
      enumerating ||= ENUMERATION_LEAD.test(clause.text);
      continue;
    }
    const inPerson: boolean =
      enumerating ||
      isInPersonOnly(clause.text) ||
      (previousWasInPerson && CONTINUATION.test(clause.text));

    enumerating = enumerating || ENUMERATION_LEAD.test(clause.text);
    previousWasInPerson = inPerson;
    classified.push({ check: clause, inPerson });
  }
  return classified;
}

/** Words that carry no meaning when comparing two checks for overlap. */
const NOISE_WORDS = new Set([
  'a', 'an', 'the', 'is', 'be', 'must', 'only', 'per', 'playbook', 'and', 'or', 'of', 'to', 'in', 'on',
  'it', 'its', 'check', 'checked', 'verify', 'verified', 'please', 'with', 'for', 'no', 'not',
]);

/** True when two checks are close enough that asking both is just repetition. */
function saysTheSameThing(left: string, right: string): boolean {
  const words = (text: string) =>
    new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((word) => word.length > 1 && !NOISE_WORDS.has(word)),
    );

  const a = words(left);
  const b = words(right);
  if (a.size === 0 || b.size === 0) return false;

  const shared = [...a].filter((word) => b.has(word)).length;
  return shared / (a.size + b.size - shared) >= 0.6;
}

/**
 * Both documents write a category's checks as one long bullet — "Box present?
 * iCloud/account signed out + bypassed, diagnostic mode to check all features,
 * test call for speakers, Face ID check". Asked whole, a customer can't answer
 * it, and one staff-only clause would defer the remote-answerable ones with it.
 *
 * So a bullet is split into its clauses on semicolons and commas, with
 * bracketed asides left intact ("full hardware test (display, cameras, …)"
 * stays one check rather than becoming eight fragments).
 */
/**
 * Stands in for a bracketed aside while the bullet is split.
 *
 * Written as an escape rather than as a literal control character in the
 * source. It used to be a raw NUL byte, which worked but made this file
 * "binary" to grep, `file` and anything else that sniffs for one — so a
 * search through the splitter silently returned "binary file matches" instead
 * of the line somebody was looking for.
 */
const MASK = '\u0000';

function splitIntoClauses(check: ChecklistItem): ChecklistItem[] {
  const asides: string[] = [];
  const masked = check.text.replace(/\([^)]*\)|\[[^\]]*\]/g, (aside) => {
    asides.push(aside);
    return `${MASK}${asides.length - 1}${MASK}`;
  });

  const clauses = masked
    .split(/[;,?]/)
    .map((clause) => clause.replace(new RegExp(`${MASK}(\\d+)${MASK}`, 'g'), (_, index: string) => asides[Number(index)]!).trim())
    .map((clause) => clause.replace(/^(and|then|plus)\s+/i, '').trim())
    // A clause that is nothing but a bracketed aside ("(still accepted without
    // one, priced significantly lower)") is context for staff, not a question.
    .filter((clause) => clause.length > 0 && !/^[([].*[)\]]$/.test(clause));

  if (clauses.length <= 1) return [check];

  return clauses.map((text, index) => ({
    ...check,
    id: `${check.id}.${index + 1}`,
    text,
  }));
}

/** Drops the `[decide, draft proposed]` style lead-in from a provisional rule. */
function stripLeadIn(text: string): string {
  const cleaned = text.replace(/^\[[^\]]*\]\s*(—|-)?\s*/, '').trim();
  return cleaned.endsWith('?') ? cleaned : `${cleaned.replace(/[.;]$/, '')}?`;
}

export type Confirmation = 'yes' | 'no' | 'unsure';

/** Reads a yes/no/not-sure answer the way a customer would actually type it. */
export function readConfirmation(text: string): Confirmation | null {
  const answer = text.trim().toLowerCase().replace(/[.!]+$/, '');
  if (/^(no box|not sure|unsure|dunno|don'?t know|do not know|maybe|idk)\b/.test(answer)) return 'unsure';
  if (/^(y|yes|yep|yeah|yebo|ja|correct|confirmed|affirmative|sure|ok|okay)\b/.test(answer)) return 'yes';
  if (/^(n|no|nope|nee|negative|not really)\b/.test(answer)) return 'no';
  return null;
}

/** An answer as the intake records it; only whether it was a "no" matters here. */
type AnswerLike = { confirmed?: boolean | null };

/**
 * Is this fallback needed yet?
 *
 * Only `unlessPhoto` is considered — whether the question has been *answered*
 * is the caller's business. Playbook section 5: "Police declaration of
 * ownership — only if there is no proof of ownership." So it is needed only
 * once the customer has **said** they have no proof — not while the proof is
 * simply not in yet, and never once it is. Lukas, 11 December 2026: *"Only
 * ask for a police declaration when there's no proof of ownership."* Until
 * then it is not asked, not listed as missing, and nobody chases it.
 */
function fallbackNeeded(plan: QuestionPlan, question: Question, photos: string[], answers: Record<string, unknown>): boolean {
  if (!question.unlessPhoto) return true;
  if (photos.includes(question.unlessPhoto)) return false;
  return plan.questions.some((other) =>
    other.photoKind === question.unlessPhoto && (answers[other.id] as AnswerLike | undefined)?.confirmed === false);
}

/**
 * The plan as it stands for this customer: a fallback appears only once what
 * it stands in for has been declined. `answers` is the intake's answers by
 * question id; without them, no fallback is live.
 */
export function liveQuestions(plan: QuestionPlan, photos: string[], answers: Record<string, unknown> = {}): Question[] {
  return plan.questions.filter((question) => fallbackNeeded(plan, question, photos, answers));
}

