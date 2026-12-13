/**
 * Reads `docs/playbook.md` — the single source of truth for every business
 * rule (root CLAUDE.md). Rates, terms, screening questions and collections
 * logic are parsed out of that document at runtime; nothing here restates a
 * number from it.
 *
 * When the document changes shape and a rule can no longer be found, the
 * loader throws. That is deliberate: a missing rate must stop the agent, not
 * silently become a default.
 */

import { readFileSync } from 'node:fs';
import {
  amountCents,
  bullets,
  days,
  labelledBlocks,
  namedSubsection,
  percent,
  percents,
  plain,
  section,
  tableRows,
} from './markdown.ts';

/** Section numbers in playbook.md that this loader depends on. */
const SECTIONS = {
  categories: 2,
  loanSizing: 3,
  rates: 4,
  requirements: 5,
  screening: 6,
  collections: 8,
  records: 9,
} as const;

/** Rate-table rows the rest of the system looks up by name. */
export const RATE_STANDARD = 'standard';
export const RATE_LARGE_LOAN = 'large-loan';
export const RATE_REFERRAL = 'referral';
export const RATE_FRIEND_CAPITAL = 'friend-capital';
export const RATE_FAVOR = 'favor';

export interface Category {
  /** Stable key used in code and storage, e.g. `phones`. */
  slug: string;
  /** Label as written in the playbook, e.g. `Phones (iPhone and Android)`. */
  label: string;
  /**
   * What a customer might actually type for this category, from the
   * `recognise:` list in section 2 — "Samsung Galaxy", "bakkie", "PS5".
   *
   * Empty is legal: a category with no list is matched on its own name only.
   */
  recognise: string[];
}

/**
 * What the AI may spend (section 9). Money in micro-dollars, integers, for
 * the same reason loans are in cents: a cap kept in floating point is a cap
 * that drifts.
 */
export interface AiBudget {
  dailyMicroUsd: number;
  monthlyMicroUsd: number;
  /** The burst guard. A daily cap alone lets a loop spend it in a minute. */
  callsPerHour: number;
  routineModel: string;
  carefulModel: string;
}

export interface RateRule {
  id: string;
  /** The scenario cell, verbatim. */
  scenario: string;
  /** Percentage for the full term; null when the playbook says "negotiated". */
  ratePct: number | null;
  termDays: number | null;
  /** Threshold read from the scenario cell, e.g. `Loan >= N$15,000`. */
  minAmountCents: number | null;
  /** Cap read from the split cell, e.g. the favour loan's `capped at N$500`. */
  capAmountCents: number | null;
  /** The split cell, verbatim. */
  split: string;
  referrerSharePct: number | null;
  ownerSharePct: number | null;
}

export interface ChecklistItem {
  /** Unique within its category, e.g. `phones-3`. */
  id: string;
  text: string;
  /** `playbook` (section 6) or `fraud` (architecture section 2.3). */
  source: 'playbook' | 'fraud';
  /** Set when the playbook marks the rule `[decide]` — proposed, not policy. */
  provisional: boolean;
}

export interface Playbook {
  website: {
    homeAssistance: string;
    resetSafety: string;
    /** Sent and shown once a preliminary offer is accepted (section 12, Lukas's wording). */
    acceptedOffer: string;
    /** The same, for a vehicle: the office only, and the physical documents to bring. */
    acceptedOfferVehicle: string;
    /** The header's words to a customer outside Windhoek. */
    outsideWindhoek: string;
    /** The owner-review wait on the value check page, in minutes (section 12). */
    reviewWait: { askPhoneAfterMinutes: number; explainAfterMinutes: number };
  };
  /**
   * Box and charger (section 3, "Box and charger"), off the estimated market
   * value: percentages, and for a laptop's charger the price of a new one. Zero is a rule too: a phone without its charger
   * loses nothing.
   */
  accessories: {
    missingBoxPhonesPct: number;
    missingChargerPhonesPct: number;
    /**
     * What a replacement laptop charger costs, by kind of laptop. The first
     * kind with a word in the item's description applies; the last has no
     * words and covers every other laptop.
     */
    laptopChargers: { label: string; cents: number; words: string[] }[];
  };
  path: string;
  /** The number customers are told to message, from the document's header. */
  whatsapp: string;
  /**
   * What a customer is told to call the person who decides — "the manager".
   *
   * Never the owner's name. He is named to himself, to staff and in the
   * records; customers read the role. From the document's header, so changing
   * the wording there changes every customer-facing message.
   */
  ownerLabel: string;
  categories: Category[];
  /** Which variant a brand implies, keyed by variant (section 2). */
  variantHints: Record<string, string[]>;
  loanSizing: {
    /** Which of the market estimates to start from, verbatim from section 3. */
    basis: string;
    discountFactor: number;
    divisor: number;
    /** Human-readable formula, for approval messages. */
    formula: string;
    /** How much more than the pawn loan an outright purchase pays, as a percentage. */
    buyNowMarkupPct: number;
    /** Below this the shop declines: the handling costs the same either way. */
    minimumLoanCents: number;
  };
  /** Days an override by Lukas is reused before it expires (section 3). */
  adjustmentMemoryDays: number;
  /** How recent a figure Lukas verified must be to start a WhatsApp suggestion (section 3). */
  whatsappVerifiedDays: number;
  /** What the AI may spend, and which model does which job (section 9). */
  aiBudget: AiBudget;
  rates: RateRule[];
  grace: { defaultDays: number; flexibleUpToDays: number };
  partialPaymentCompounds: boolean;
  collections: {
    marginThresholdPct: number;
    /**
     * Section 8 step 3: what is owed, plus the next month's interest, must be
     * at or below this percentage of the item's current market value for an
     * extension to be allowed at all.
     */
    extensionCeilingPct: number;
    /**
     * Section 8 step 2: days before the due date a reminder goes out. One
     * message, that many days out.
     */
    reminderDaysBeforeDue: number;
    /**
     * Section 8 step 2: a final notice on the last day of grace — "pay today,
     * or from tomorrow the item is up for sale".
     *
     * On the last day rather than after it, because a warning the customer can
     * still act on is worth something and one they cannot is just bad news.
     */
    finalNoticeOnLastGraceDay: boolean;
    /**
     * Whether the system keeps chasing once grace has gone. False: by then the
     * customer has had a reminder and a final warning and there is nothing
     * left to tell them.
     */
    chaseAfterGrace: boolean;
  };
  /**
   * Fetching an item from the customer instead of them bringing it in
   * (section 9, "Collecting an item from a customer").
   *
   * Lukas, 6 December 2026: the shop has no truck, so this is whatever fits
   * in a car. The fee and the ceiling are his figures and are read from the
   * document, never restated here — the website quotes this and nothing else.
   */
  collectionService: {
    /** What the journey costs the customer, agreed before anyone sets off. */
    feeCents: number;
    /** The biggest thing that can be fetched, in the document's own words. */
    largestItem: string;
    /** Vehicles are not collected. Stated in the document, read, not assumed. */
    vehiclesExcluded: boolean;
  };
  /**
   * Days of silence after which an enquiry has ended and its photos are
   * deleted, unless the item has a signed contract ("What we keep from an
   * enquiry", Lukas, 10 December 2026). Null when the document states no
   * number: then nothing is deleted, because deleting is the irreversible
   * direction.
   */
  enquiryPhotoDays: number | null;
  /**
   * Where the shop is and when it is open — the header, beside the WhatsApp
   * number (Lukas, 10 December 2026). What a customer is offered as a visit
   * time, and where they are told to come, is read from here.
   */
  shop: Shop;
  /** Documents the customer brings in (section 5). */
  requirements: string[];
  /**
   * Things they must be able to confirm but do not hand over (section 5).
   * Kept apart from the documents because "bring this with you" and "this
   * must be true of your item" are different instructions.
   */
  declarations: string[];
  /**
   * Above this market value a signed declaration is not enough — the
   * original receipt or a settlement letter is required (section 5).
   */
  proofOfPurchaseAboveCents: number;
  /**
   * The statement a customer signs on the website for an item under the
   * threshold above (section 5, "The on-screen ownership declaration").
   */
  onScreenDeclaration: string;
  /** Screening bullets per category slug (section 6). */
  screening: Map<string, ChecklistItem[]>;
  /**
   * Named detail photos per category slug (section 6, "Detail photos").
   *
   * One photo of the item is not a pre-screen. These are the pictures the
   * shop has to *have* rather than tick — the back of the TV with its serial,
   * a screenshot of a phone's battery health — and each one is asked for by
   * name so it arrives under a known kind instead of being filed as whatever
   * photo question happened to be pending.
   */
  detailPhotos: Map<string, DetailPhoto[]>;
  /**
   * How to find out, for a customer who answered "not sure" (section 6,
   * "How to check"). Keyed by the phrase to look for in the question.
   *
   * Ordered, because the first matching phrase wins and some are substrings
   * of others. Empty when the document says nothing, which is the behaviour
   * before any of this existed: no hint, and the question still gets asked.
   */
  howToCheck: { phrase: string; advice: string }[];
}

/** A picture the customer is asked for by name (section 6). */
export interface DetailPhoto {
  /** Stored as `item_photos.kind`, so it must stay stable once in use. */
  kind: string;
  /** What the customer is asked to send, in the document's words. */
  ask: string;
  /** Marked `[decide]` in the document — inferred, not yet Lukas's word. */
  provisional: boolean;
}

export function loadPlaybook(path: string): Playbook {
  const markdown = readFileSync(path, 'utf8');
  const need = (n: number, what: string): string => {
    const body = section(markdown, n);
    if (!body) throw new PlaybookError(path, `section ${n} (${what}) not found`);
    return body;
  };

  const categories = readCategories(path, need(SECTIONS.categories, 'what we accept'));
  const screening = readScreening(need(SECTIONS.screening, 'item screening checklists'));

  for (const category of categories) {
    if (!screening.has(category.slug)) {
      throw new PlaybookError(path, `section ${SECTIONS.screening} has no checklist for ${category.label}`);
    }
  }

  return {
    path,
    website: readWebsitePolicy(path, need(12, 'website journey'), markdown),
    accessories: readAccessories(path, need(SECTIONS.loanSizing, 'loan sizing')),
    whatsapp: readBusinessNumber(path, markdown),
    ownerLabel: readOwnerLabel(path, markdown),
    categories,
    variantHints: readVariantHints(need(SECTIONS.categories, 'what we accept')),
    loanSizing: readLoanSizing(path, need(SECTIONS.loanSizing, 'loan sizing')),
    adjustmentMemoryDays: readAdjustmentMemoryDays(path, need(SECTIONS.loanSizing, 'loan sizing')),
    whatsappVerifiedDays: readWhatsappVerifiedDays(path, need(SECTIONS.loanSizing, 'loan sizing')),
    onScreenDeclaration: readOnScreenDeclaration(path, need(SECTIONS.requirements, 'requirements')),
    aiBudget: readAiBudget(path, need(SECTIONS.records, 'records')),
    rates: readRates(path, need(SECTIONS.rates, 'interest rates & terms')),
    ...readGraceAndPartials(path, need(SECTIONS.rates, 'interest rates & terms')),
    collections: readCollections(path, need(SECTIONS.collections, 'default & collections')),
    collectionService: readCollectionService(path, markdown),
    enquiryPhotoDays: readEnquiryPhotoDays(markdown),
    shop: readShop(path, markdown),
    ...readRequirements(path, need(SECTIONS.requirements, 'requirements')),
    screening,
    detailPhotos: readDetailPhotos(path, need(SECTIONS.screening, 'item screening checklists')),
    howToCheck: readHowToCheck(path, need(SECTIONS.screening, 'item screening checklists')),
  };
}

/** Opening and closing time on one day, `HH:MM` in Windhoek time. */
export interface OpeningHours { open: string; close: string }

export interface Shop {
  address: string;
  /** By weekday, 0 = Sunday. Null when the shop is closed that day. */
  hours: (OpeningHours | null)[];
  /** Days the shop is shut although the weekday says open (the header's holiday table). */
  holidays: { date: string; name: string }[];
}

const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/**
 * The header's address line, opening-hours table and public-holiday table.
 *
 * Hours rows read "Monday to Friday | 08:00 – 17:00", "Saturday | 09:00 –
 * 15:00", "Sunday | Closed". A day no row names is closed — offering a
 * customer a time the document never said is open is the failure to avoid.
 * Holiday rows are "2026-12-25 | Christmas Day"; the table may be absent, in
 * which case no holiday is known (and the diagnostics page says so).
 */
function readShop(path: string, markdown: string): Shop {
  const header = markdown.slice(0, /^## /m.exec(markdown)?.index ?? markdown.length);
  const address = /^\*{0,2}Address:\s*(.+?)\.?\*{0,2}\s*$/im.exec(header)?.[1]?.replace(/\*+$/, '').trim();
  if (!address) throw new PlaybookError(path, 'the header gives no "Address:" line');

  const hoursBlock = /opening hours/i.exec(header);
  if (!hoursBlock) throw new PlaybookError(path, 'the header gives no opening hours');
  const hours: (OpeningHours | null)[] = WEEKDAYS.map(() => null);
  for (const [days = '', open = ''] of tableRows(header.slice(hoursBlock.index))) {
    const span = plain(days).toLowerCase();
    const range = /^(\w+)\s+to\s+(\w+)$/.exec(span);
    const from = WEEKDAYS.indexOf(range ? range[1]! : span);
    const to = range ? WEEKDAYS.indexOf(range[2]!) : from;
    if (from < 0 || to < 0) continue; // "Public holidays | Closed" — handled by the holiday table
    const times = /(\d{1,2}):(\d{2})\s*[–-]\s*(\d{1,2}):(\d{2})/.exec(open);
    for (let day = from; day <= to; day += 1) {
      hours[day] = times ? { open: `${times[1]!.padStart(2, '0')}:${times[2]}`, close: `${times[3]!.padStart(2, '0')}:${times[4]}` } : null;
    }
  }
  if (hours.every((day) => day === null)) throw new PlaybookError(path, 'the opening hours table opens on no day');

  const holidays: Shop['holidays'] = [];
  const holidayBlock = /^\|\s*Date\s*\|\s*Public holiday/im.exec(header);
  if (holidayBlock) {
    for (const [date = '', name = ''] of tableRows(header.slice(holidayBlock.index))) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(plain(date))) holidays.push({ date: plain(date), name: plain(name) });
    }
  }
  return { address, hours, holidays };
}

function readWebsitePolicy(path: string, body: string, markdown: string): Playbook['website'] {
  const read = (label: string): string => {
    const match = new RegExp(`^- ${label}: ([^\\n]+(?:\\n  [^\\n]+)*)`, 'm').exec(body);
    if (!match) throw new PlaybookError(path, `website journey missing ${label}`);
    return match[1]!.replace(/\n  /g, ' ').trim();
  };
  // "ask for … after **3 minutes**; after **5 minutes** explain …"
  const wait = plain(read('Owner review wait'));
  const ask = /after\s+(\d+)\s+minutes?/i.exec(wait);
  const explain = /after\s+(\d+)\s+minutes?\s+explain/i.exec(wait);
  if (!ask || !explain || Number(explain[1]) < Number(ask[1])) {
    throw new PlaybookError(path, 'website journey: "Owner review wait" must give the minutes before asking for WhatsApp, then before explaining (e.g. after 3 minutes … after 5 minutes explain)');
  }
  const header = markdown.slice(0, /^## /m.exec(markdown)?.index ?? markdown.length);
  const outside = /Customers elsewhere are told:\s*\*?"([^"]+)"/.exec(header)?.[1]?.replace(/\s+/g, ' ').trim();
  if (!outside) throw new PlaybookError(path, 'the header does not say what a customer outside Windhoek is told (Customers elsewhere are told: "…")');
  return {
    homeAssistance: read('Home assistance'),
    resetSafety: read('Reset safety'),
    acceptedOffer: read('Accepted offer'),
    acceptedOfferVehicle: read('Accepted offer, vehicles'),
    outsideWindhoek: outside,
    reviewWait: { askPhoneAfterMinutes: Number(ask[1]), explainAfterMinutes: Number(explain[1]) },
  };
}

/**
 * Section 3, "Box and charger": "Missing box (phones): **3%** off …". Every
 * line is required, including the phone charger's "no deduction" — a rule the
 * document does not state is not one the code may assume.
 */
function readAccessories(path: string, block: string): Playbook['accessories'] {
  const start = /^### Box and charger/im.exec(block);
  if (!start) throw new PlaybookError(path, `section ${SECTIONS.loanSizing} has no "Box and charger" subsection`);
  const sub = block.slice(start.index + 4);
  const lines = sub.slice(0, /^### /m.exec(sub)?.index ?? sub.length).split('\n').map(plain);
  const pct = (pattern: RegExp, what: string): number => {
    const line = lines.find((entry) => pattern.test(entry));
    if (!line) throw new PlaybookError(path, `"Box and charger" does not say what a ${what} costs`);
    if (/no deduction/i.test(line)) return 0;
    const value = /(\d+(?:\.\d+)?)\s*%/.exec(line);
    if (!value) throw new PlaybookError(path, `"Box and charger": no percentage for a ${what}`);
    return Number(value[1]);
  };
  // "- Missing charger (MacBooks): **N$2,000** off … Recognised by: macbook."
  const charger = (label: string, recognised: boolean) => {
    const bullet = new RegExp(`^- Missing charger \\(${label}\\): ([^\\n]+(?:\\n  [^\\n]+)*)`, 'im').exec(sub)?.[1];
    const text = plain((bullet ?? '').replace(/\n  /g, ' '));
    const amount = /N\$\s?([\d,]+(?:\.\d{1,2})?)/.exec(text)?.[1];
    if (!amount) throw new PlaybookError(path, `"Box and charger" gives no replacement price in N$ for a missing charger (${label})`);
    const words = /Recognised by:\s*([^.]+)/i.exec(text)?.[1]?.split(',').map((word) => word.trim().toLowerCase()).filter(Boolean) ?? [];
    if (recognised && words.length === 0) throw new PlaybookError(path, `"Box and charger" does not say how ${label} are recognised (Recognised by: …)`);
    return { label, cents: Math.round(Number(amount.replace(/,/g, '')) * 100), words };
  };
  return {
    missingBoxPhonesPct: pct(/^-?\s*Missing box \(phones\)/i, 'missing phone box'),
    missingChargerPhonesPct: pct(/^-?\s*Missing charger \(phones\)/i, 'missing phone charger'),
    laptopChargers: [charger('MacBooks', true), charger('gaming laptops', true), charger('other laptops', false)],
  };
}

/**
 * How customers are told to refer to whoever decides.
 *
 * Parsed rather than hard-coded for the same reason as the phone number: the
 * shop's own words about itself belong in the shop's own document, and a copy
 * of them in thirty string literals goes stale silently.
 */
function readOwnerLabel(path: string, markdown: string): string {
  const match = /Customers are told\s*\*{0,2}"([^"]{2,40})"/i.exec(markdown);
  if (!match) {
    throw new PlaybookError(
      path,
      'the header does not say what customers call the decision-maker (expected a line like: Customers are told "the manager", never a name)',
    );
  }
  return match[1]!.trim();
}

/**
 * The number on the contract, on the website and on the flyer. It lives in the
 * playbook's header line ("Windhoek. WhatsApp: 081-555-0100.") rather than in
 * code, because changing the shop's number should mean editing one document —
 * not hunting through pages, agreements and links for a copy that went stale.
 */
function readBusinessNumber(path: string, markdown: string): string {
  // Mid-sentence in the header: "Windhoek. WhatsApp: 081-555-0100. Run solo…"
  const match = /WhatsApp:\s*(\+?[\d\s()-]{7,})/i.exec(markdown);
  if (!match) {
    throw new PlaybookError(path, 'the header does not give the business WhatsApp number (expected a line like "WhatsApp: 081-555-0100")');
  }
  return match[1]!.trim().replace(/[.,]$/, '');
}

/** Everything up to the first `###` heading — the rules, without the commentary. */
function untilSubsection(block: string): string {
  const heading = /^###\s/m.exec(block);
  return heading ? block.slice(0, heading.index) : block;
}

/**
 * Section 5 holds three different kinds of thing, and the document says which
 * is which: documents to bring, statements to confirm, and the policy line.
 * Mixing them put "proof of purchase required above N$5,000" on the website
 * under "bring with you", which is neither true nor useful.
 */
function readRequirements(
  path: string,
  block: string,
): Pick<Playbook, 'requirements' | 'declarations' | 'proofOfPurchaseAboveCents'> {
  const [documentPart = '', confirmPart = ''] = block.split(/^.*must also be able to confirm.*$/im, 2);

  // Both lists stop at the first `###` subsection.
  //
  // Everything under one is commentary — why the rule is what it is, what
  // Lukas may waive, a worked example — and it is written as prose with
  // bullets like anything else. Without this cut, an explanatory bullet
  // becomes a rule: two lines explaining the waiver policy were asked of real
  // customers as "Can you confirm: Lukas's end: he can approve around it?".
  const requirements = bullets(untilSubsection(documentPart)).map(plain);
  if (requirements.length === 0) {
    throw new PlaybookError(path, `section ${SECTIONS.requirements} lists no documents to bring`);
  }

  return {
    requirements,
    declarations: bullets(untilSubsection(confirmPart)).map(plain),
    proofOfPurchaseAboveCents: readProofThreshold(path, block),
  };
}

/**
 * Where a declaration stops being enough. Below it the loss is bounded and
 * the friction is not worth it; above it the shop wants the actual receipt.
 */
function readProofThreshold(path: string, block: string): number {
  const match = /proof of purchase required above\s*N\$\s?([\d,]+(?:\.\d+)?)/i.exec(plain(block));
  if (!match) {
    throw new PlaybookError(path, `section ${SECTIONS.requirements} does not say above what value proof of purchase is required`);
  }
  return Math.round(Number(match[1]!.replace(/,/g, '')) * 100);
}

/**
 * The "How to check" hints out of section 6.
 *
 * Lukas, 30 October 2026: a customer who is not sure should be told where to
 * look before the shop treats the question as unanswerable. Each bullet is
 * `phrase: what to tell them`, and the phrase is matched against the question
 * text so rewording a question keeps its hint.
 *
 * Absent means no hints, not an error: a missing hint leaves the question
 * exactly as it was asked before, whereas a missing *rule* would be a gap the
 * shop cannot operate with. A malformed bullet inside the subsection does
 * throw, because that is a typo rather than a decision.
 */
function readHowToCheck(path: string, block: string): { phrase: string; advice: string }[] {
  const heading = /^####\s+How to check.*$/im.exec(block);
  if (!heading) return [];

  const after = block.slice(heading.index + heading[0].length);
  const next = /^#{1,4}\s/m.exec(after);
  const body = next ? after.slice(0, next.index) : after;

  const hints: { phrase: string; advice: string }[] = [];
  for (const bullet of bullets(body)) {
    const text = plain(bullet);
    const match = /^([^:]{2,60}?)\s*:\s*(.+)$/is.exec(text);
    if (!match) {
      throw new PlaybookError(
        path,
        `section ${SECTIONS.screening} "How to check" line "${text.slice(0, 50)}" is not written as "phrase: what to tell them"`,
      );
    }
    hints.push({ phrase: match[1]!.toLowerCase().trim(), advice: match[2]!.replace(/\s+/g, ' ').trim() });
  }
  return hints;
}

export class PlaybookError extends Error {
  constructor(path: string, detail: string) {
    super(`Cannot read business rules from ${path}: ${detail}. Fix the document — rules are never defaulted in code.`);
    this.name = 'PlaybookError';
  }
}

/** `Phones (iPhone and Android)` -> `phones`. */
export function slugify(label: string): string {
  return plain(label)
    .replace(/\(.*?\)/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
}

/**
 * `Variant hints — android: Samsung Galaxy, Nokia, …` from section 2.
 *
 * Which kind of phone a brand implies, so the agent does not ask the owner of
 * a Nokia whether it is an iPhone. Keyed by variant, because the variant names
 * are unique across categories and this stays correct if another category
 * ever gains variants.
 */
function readVariantHints(block: string): Record<string, string[]> {
  const hints: Record<string, string[]> = {};
  for (const line of bullets(block).map(plain)) {
    const match = /^variant hints?\s*[—-]\s*([a-z0-9-]+)\s*:\s*(.*)$/i.exec(line);
    if (!match) continue;
    hints[match[1]!.toLowerCase()] = match[2]!
      .split(',')
      .map((term) => term.replace(/\s+/g, ' ').trim().toLowerCase())
      .filter(Boolean);
  }
  return hints;
}

function readCategories(path: string, block: string): Category[] {
  const categories = bullets(block)
    .map(plain)
    .filter((line) => !/^storage\b/i.test(line))
    .filter((line) => !/^variant hints?\b/i.test(line))
    .map((line) => {
      // `Phones (iPhone and Android) — recognise: Samsung Galaxy, Nokia, …`
      const split = /^(.*?)\s+[—-]\s*recognise:\s*(.*)$/is.exec(line);
      const label = (split ? split[1]! : line).trim();
      const recognise = split
        ? split[2]!
            .split(',')
            .map((term) => term.replace(/\s+/g, ' ').trim())
            .filter(Boolean)
        : [];
      return { slug: slugify(label), label, recognise };
    });

  if (categories.length === 0) {
    throw new PlaybookError(path, `section ${SECTIONS.categories} lists no accepted categories`);
  }
  return categories;
}

function readLoanSizing(path: string, block: string): Playbook['loanSizing'] {
  const steps = block.split('\n').map(plain);
  const find = (pattern: RegExp): number | null => {
    for (const step of steps) {
      const match = pattern.exec(step);
      // Thousands separators are normal in the document: N$1,000.
      if (match) return Number(match[1]!.replace(/,/g, ''));
    }
    return null;
  };

  const discountFactor = find(/multiply by\s+(\d+(?:\.\d+)?)/i);
  const divisor = find(/divide (?:that )?by\s+(\d+(?:\.\d+)?)/i);
  const buyNowMarkupPct = find(/buy-now price:\s*the pawn loan plus\s+(\d+(?:\.\d+)?)\s*%/i);
  const minimumLoan = find(/minimum loan:\s*N\$\s?([\d,]+(?:\.\d+)?)/i);
  const basisLine = steps.find((step) => /take the\s+\*?\*?(lowest|highest|average)/i.test(step));
  const basis = /lowest/i.test(basisLine ?? '') ? 'lowest' : /highest/i.test(basisLine ?? '') ? 'highest' : 'average';

  if (discountFactor === null || divisor === null || !basisLine) {
    throw new PlaybookError(path, `section ${SECTIONS.loanSizing} does not state the loan-sizing formula`);
  }
  if (buyNowMarkupPct === null) {
    throw new PlaybookError(path, `section ${SECTIONS.loanSizing} does not state the buy-now price`);
  }
  if (minimumLoan === null) {
    throw new PlaybookError(path, `section ${SECTIONS.loanSizing} does not state the minimum loan`);
  }

  return {
    basis,
    discountFactor,
    divisor,
    buyNowMarkupPct,
    minimumLoanCents: Math.round(minimumLoan * 100),
    formula: `${basis} market estimate x ${discountFactor} / ${divisor}`,
  };
}

/**
 * How long Lukas's override outlives the item it was made for. His correction
 * beats the estimate; a fortnight later it is just an old price.
 */
function readAdjustmentMemoryDays(path: string, block: string): number {
  const line = block.split('\n').map(plain).find((step) => /remember|reuse/i.test(step) && /\bdays?\b/i.test(step));
  const match = line ? /(\d+)\s*days?/i.exec(line) : null;
  if (!match) {
    throw new PlaybookError(path, `section ${SECTIONS.loanSizing} does not say how long an adjusted price is reused`);
  }
  return Number(match[1]);
}

/** "- WhatsApp suggestions: start from a figure verified in the last **30 days**." */
function readWhatsappVerifiedDays(path: string, block: string): number {
  const match = /^- WhatsApp suggestions:.*?(\d+)\s*days/im.exec(block);
  if (!match) {
    throw new PlaybookError(path, `section ${SECTIONS.loanSizing} does not say how recent a verified figure must be for a WhatsApp suggestion`);
  }
  return Number(match[1]);
}

/** The statement itself, word for word, so what is signed is what the document says. */
function readOnScreenDeclaration(path: string, block: string): string {
  const match = /^- On-screen declaration: ([^\n]+(?:\n  [^\n]+)*)/m.exec(block);
  if (!match) throw new PlaybookError(path, `section ${SECTIONS.requirements} does not give the wording of the on-screen declaration`);
  return plain(match[1]!.replace(/\n  /g, ' ')).trim();
}

/**
 * What the AI is allowed to spend (section 9).
 *
 * Read from the playbook rather than hard-coded for the same reason as every
 * other limit: Lukas changes his own ceilings. Parsed out of the table so the
 * numbers he reads are the numbers in force.
 *
 * Money is held in micro-dollars — integers — for the same reason loan
 * amounts are held in cents. A budget compared with floating point would
 * drift, and the one number that must never quietly creep is a spending cap.
 */
/**
 * The collection service: a fee and a size ceiling, both Lukas's.
 *
 * Found by the subsection's title rather than by walking section 9, because
 * section 9 holds two tables already and a third would be matched by accident.
 * Missing values throw, like every other rule here — a website that quotes a
 * made-up call-out fee is worse than a website with no collection page.
 */
function readCollectionService(path: string, markdown: string): Playbook['collectionService'] {
  const block = namedSubsection(markdown, /collecting an item/i);
  if (!block) {
    throw new PlaybookError(
      path,
      'there is no "Collecting an item from a customer" subsection, so the collection fee cannot be read',
    );
  }

  const rows = tableRows(block).map((cells) => cells.map(plain));
  const cell = (pattern: RegExp): string | null =>
    rows.find((cells) => pattern.test(cells[0] ?? ''))?.[1]?.trim() ?? null;

  const feeCents = amountCents(cell(/collection fee/i) ?? '');
  if (feeCents === null) {
    throw new PlaybookError(path, 'the collection subsection does not state the collection fee');
  }

  const largestItem = cell(/largest item|size limit|biggest/i);
  if (!largestItem) {
    throw new PlaybookError(path, 'the collection subsection does not state the largest collectable item');
  }

  return {
    feeCents,
    largestItem,
    vehiclesExcluded: /vehicles? (cannot|can not|are not|may not)/i.test(block),
  };
}

/** "An enquiry ends after **14 days** of silence", in "What we keep from an enquiry". */
function readEnquiryPhotoDays(markdown: string): number | null {
  const block = namedSubsection(markdown, /what we keep from an enquiry/i);
  const match = block ? /enquiry ends after\s+\**(\d+)\s*days?\**\s+of silence/i.exec(plain(block)) : null;
  const days = match ? Number(match[1]) : null;
  return days !== null && days >= 1 && days <= 3650 ? days : null;
}

function readAiBudget(path: string, block: string): AiBudget {
  const rows = tableRows(block).map((cells) => cells.map(plain));
  const find = (pattern: RegExp): string | null =>
    rows.find((cells) => pattern.test(cells[0] ?? ''))?.[1]?.trim() ?? null;

  const money = (label: string, pattern: RegExp): number => {
    const raw = find(pattern);
    const match = raw ? /(?:US\$|\$|USD)?\s*([\d.,]+)/i.exec(raw) : null;
    if (!match) {
      throw new PlaybookError(path, `section ${SECTIONS.records} does not say the AI's ${label}`);
    }
    const dollars = Number(match[1]!.replace(/,/g, ''));
    if (!Number.isFinite(dollars) || dollars < 0) {
      throw new PlaybookError(path, `the AI's ${label} in section ${SECTIONS.records} is not a number`);
    }
    return Math.round(dollars * 1_000_000);
  };

  const callsPerHour = (() => {
    const raw = find(/questions? per hour|calls? per hour/i);
    const match = raw ? /(\d+)/.exec(raw) : null;
    if (!match) {
      throw new PlaybookError(path, `section ${SECTIONS.records} does not say how many AI questions per hour`);
    }
    return Number(match[1]);
  })();

  const model = (label: string, pattern: RegExp): string => {
    const raw = find(pattern);
    if (!raw) throw new PlaybookError(path, `section ${SECTIONS.records} does not name the ${label} model`);
    return raw;
  };

  return {
    dailyMicroUsd: money('spend per day', /spend per day|daily spend/i),
    monthlyMicroUsd: money('spend per month', /spend per month|monthly spend/i),
    callsPerHour,
    routineModel: model('routine', /routine model/i),
    carefulModel: model('careful', /careful model/i),
  };
}

function readRates(path: string, block: string): RateRule[] {
  const rows = tableRows(block);
  if (rows.length === 0) throw new PlaybookError(path, `section ${SECTIONS.rates} has no rate table`);

  const rates = rows.map((cells) => {
    const [scenario = '', rate = '', term = '', split = ''] = cells.map(plain);
    const shares = percents(split);
    return {
      id: classifyRate(scenario),
      scenario,
      ratePct: percent(rate),
      termDays: days(term),
      minAmountCents: /(>=|≥|\b(?:over|above|from|at least)\b)/i.test(scenario) ? amountCents(scenario) : null,
      capAmountCents: /capp?ed/i.test(split) ? amountCents(split) : null,
      split,
      referrerSharePct: /referrer/i.test(split) ? (shares[0] ?? null) : null,
      ownerSharePct: /referrer/i.test(split) ? (shares[1] ?? null) : (shares[0] ?? null),
    } satisfies RateRule;
  });

  const standard = rates.find((rule) => rule.id === RATE_STANDARD);
  if (!standard || standard.ratePct === null || standard.termDays === null) {
    throw new PlaybookError(path, `section ${SECTIONS.rates} has no usable standard rate row`);
  }
  return rates;
}

/** Maps a rate-table scenario cell onto the id the rest of the code uses. */
function classifyRate(scenario: string): string {
  if (/referral/i.test(scenario)) return RATE_REFERRAL;
  if (/friend[- ]capital/i.test(scenario)) return RATE_FRIEND_CAPITAL;
  if (/favou?r/i.test(scenario)) return RATE_FAVOR;
  if (/loan/i.test(scenario) && /N\$/.test(scenario)) return RATE_LARGE_LOAN;
  if (/standard/i.test(scenario)) return RATE_STANDARD;
  return slugify(scenario);
}

function readGraceAndPartials(
  path: string,
  block: string,
): Pick<Playbook, 'grace' | 'partialPaymentCompounds'> {
  const lines = bullets(block).map(plain);
  const graceLine = lines.find((line) => /grace period/i.test(line));
  const defaultDays = graceLine ? days(graceLine) : null;
  if (defaultDays === null) {
    throw new PlaybookError(path, `section ${SECTIONS.rates} does not state the grace period`);
  }

  // "flexible up to about a week on request"
  const extension = /about\s+a\s+week/i.test(graceLine!) ? 7 : (days(graceLine!.split(',').slice(1).join(',')) ?? defaultDays);
  const partialLine = lines.find((line) => /partial payment/i.test(line)) ?? '';

  return {
    grace: { defaultDays, flexibleUpToDays: Math.max(defaultDays, extension) },
    partialPaymentCompounds: /compound/i.test(partialLine) || /folds into principal/i.test(partialLine),
  };
}

function readCollections(path: string, block: string): Playbook['collections'] {
  const marginLine = block.split('\n').map(plain).find((line) => /margin/i.test(line) && /%/.test(line));
  const marginThresholdPct = marginLine ? percent(marginLine) : null;
  if (marginThresholdPct === null) {
    throw new PlaybookError(path, `section ${SECTIONS.collections} does not state the margin threshold`);
  }
  // Section 8 step 3, the 75% line. Deliberately a separate read from the
  // margin threshold: the two tests measure against different bases and can
  // disagree, and the document says so.
  const ceilingLine = block
    .split('\n')
    .map(plain)
    .find((line) => /at or below/i.test(line) && /%/.test(line) && /market value/i.test(line));
  const extensionCeilingPct = ceilingLine ? percent(ceilingLine) : null;
  if (extensionCeilingPct === null) {
    throw new PlaybookError(
      path,
      `section ${SECTIONS.collections} does not state the extension ceiling (expected a line like "at or below 75% of current market value")`,
    );
  }

  // Section 8 step 2, the outreach cadence. Lukas's decision, 25 October
  // 2026; before that the document said "direct outreach" and never said when,
  // which is a rule nobody should be inventing in a transport.
  const reminderLine = block
    .split('\n')
    .map(plain)
    .find((line) => /reminder before the due date/i.test(line));
  const reminderDaysBeforeDue = reminderLine ? dayCount(reminderLine) : null;
  if (reminderDaysBeforeDue === null) {
    throw new PlaybookError(
      path,
      `section ${SECTIONS.collections} does not say how many days before the due date a reminder goes out`,
    );
  }

  // The final warning, and the absence of chasing after it. Both read rather
  // than assumed: "nothing after grace" is a decision, and somebody who later
  // thinks more chasing is better should have to edit the document to get it.
  const lines = block.split('\n').map(plain);
  const finalNotice = lines.find((line) => /final notice/i.test(line) && /grace/i.test(line));
  const afterGrace = lines.find((line) => /after grace runs out/i.test(line));

  if (!finalNotice) {
    throw new PlaybookError(
      path,
      `section ${SECTIONS.collections} does not say when the final notice goes out (expected a line like "Final notice on the last day of grace")`,
    );
  }
  if (!afterGrace) {
    throw new PlaybookError(path, `section ${SECTIONS.collections} does not say what happens after grace runs out`);
  }

  return {
    marginThresholdPct,
    extensionCeilingPct,
    reminderDaysBeforeDue,
    finalNoticeOnLastGraceDay: /last day of grace/i.test(finalNotice),
    chaseAfterGrace: !/nothing after/i.test(afterGrace),
  };
}

/** `Reminder before the due date: 3 days.` -> 3 */
function dayCount(line: string): number | null {
  const match = /(\d+)\s*days?/i.exec(line);
  return match ? Number(match[1]) : null;
}

function readScreening(block: string): Map<string, ChecklistItem[]> {
  const screening = new Map<string, ChecklistItem[]>();

  // Section 6 introduces each category with a bold heading on its own line;
  // bullets underneath belong to it, even when a bullet itself starts bold
  // (e.g. the consoles `**[decide, draft proposed]**` item).
  //
  // Cut at the first `###`, the same as section 5. The detail-photo
  // subsection is written in exactly this shape — a bold category heading
  // with bullets under it — so without the cut every "send a screenshot of
  // the battery health screen" would also become a screening check, which
  // means a worksheet line for the hire and a yes/no question for the
  // customer about a photo they had already sent.
  for (const { label, body } of labelledBlocks(untilSubsection(block), { inlineBullets: false })) {
    const slug = slugify(label);
    const items = bullets(body).map(plain).map((text, index) => ({
      id: `${slug}-${index + 1}`,
      text,
      source: 'playbook' as const,
      provisional: /\[decide/i.test(text),
    }));
    if (items.length > 0) screening.set(slug, items);
  }

  return screening;
}

/**
 * The detail photos, out of section 6's `### Detail photos` subsection.
 *
 * Each bullet is `kind: what to ask the customer`. The kind is stored on the
 * photo row, so it is read from the document rather than derived from the
 * text — the wording of an ask will be reworded, and a reworded ask must not
 * silently become a different kind and leave the old pictures orphaned.
 *
 * Returns an empty map when the subsection is absent. That is deliberate and
 * is the one place in this file that does not throw: the rest of section 6 is
 * a rule the shop cannot operate without, whereas no detail photos simply
 * means the intake asks what it asked before. A malformed *bullet* inside the
 * subsection does throw, because that is a typo in a rule rather than its
 * absence.
 */
function readDetailPhotos(path: string, block: string): Map<string, DetailPhoto[]> {
  const photos = new Map<string, DetailPhoto[]>();
  const heading = /^###\s+Detail photos.*$/im.exec(block);
  if (!heading) return photos;

  // From that heading to the next `###`, or the end of the section.
  const after = block.slice(heading.index + heading[0].length);
  const next = /^###\s/m.exec(after);
  const body = next ? after.slice(0, next.index) : after;

  for (const { label, body: lines } of labelledBlocks(body, { inlineBullets: false })) {
    const slug = slugify(label);
    const entries: DetailPhoto[] = [];
    for (const bullet of bullets(lines)) {
      const text = plain(bullet);
      // A `[decide]` note addressed to Lukas, not a photo to ask for.
      if (/^\*{0,2}\[decide/i.test(text)) continue;
      const match = /^([a-z][a-z0-9-]*)\s*:\s*(.+)$/is.exec(text);
      if (!match) {
        throw new PlaybookError(
          path,
          `section ${SECTIONS.screening} detail photo "${text.slice(0, 60)}" is not written as "kind: what to ask"`,
        );
      }
      entries.push({
        kind: match[1]!.toLowerCase(),
        ask: match[2]!.replace(/\s+/g, ' ').trim(),
        provisional: /\[decide/i.test(text),
      });
    }
    if (entries.length > 0) photos.set(slug, entries);
  }

  return photos;
}
