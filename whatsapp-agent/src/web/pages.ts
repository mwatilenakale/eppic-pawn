/**
 * The public website (architecture step 6), on the Eppic design system.
 *
 * Public journey: category, basic details, estimate, optional application.
 *
 * What the quote screen shows changed on Lukas's instruction: the customer now
 * sees an **estimate**, not nothing. It is labelled as an estimate everywhere
 * it appears and carries the verification banner, because it is not an offer —
 * he still approves every figure, and that has not changed. See root CLAUDE.md.
 *
 * No third-party fonts, scripts or images. The estimate form uses a small
 * inline submit indicator; private application access is handled separately.
 */

import { escapeHtml } from '../html.ts';
import { BUSINESS } from '../contract/document.ts';
import { formatAmount } from '../money.ts';
import type { Rules } from '../playbook/index.ts';
import type { Question } from '../intake/questions.ts';
import { THEME } from './theme.ts';
import {
  COLLECTION_VAN,
  PAWN_MARK,
  PHONE_SCAN,
  SHOP_CARDS,
  heroStage,
  iconFor,
} from './illustrations.ts';
import { whatsappChatLink, whatsappLink, type PrecheckOutcome, type PrecheckQuote } from './precheck.ts';
import { exampleFor } from './ask-a-customer.ts';
import { pawnShopJsonLd } from './search-engines.ts';
// The step bar's words: one list shared with WhatsApp.
import { STEPS } from '../steps.ts';

// "Estimate", not "Research": there is no retrieval step behind it. See the
// comment on the submit button below (Codex's website audit, finding D).
/**
 * The submit label.
 *
 * Deliberately not "Research market value". The valuator sends the
 * description to a model against a fixed schema; it retrieves no listings,
 * and the page shows no sources, comparables or dates that would back such a
 * claim. Codex's website audit, finding D.
 *
 * A TypeScript comment and not an HTML one, which is where this started: an
 * HTML comment is served to the browser, so the word stayed on the page and
 * the test that forbids it kept failing — correctly.
 */
const ESTIMATE_BUTTON = 'Work out an estimate &rarr;';

/** "the manager" → "The manager", for a heading or the start of a sentence. */
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * `hero` is separate from `body` so the order comes out right: the brand, then
 * the progress. Folded into the body it rendered *below* the 1-2-3-4 bar,
 * which told a visitor how far through a form they were before showing them
 * whose form it is.
 *
 * Exported because the application pages render their own bodies through it.
 */
/**
 * The stylesheet, with the bytes a browser does not need removed.
 *
 * `theme.ts` stays readable — it is the design system a person edits. What is
 * served drops its CSS comments (4,854 of 21,703 bytes before this) and the
 * formatting whitespace around punctuation. The space before `{` and after
 * `:` is kept deliberately: tests pin `--accent-gold: #f5aa24`, the five
 * `animation: …` lines and `@keyframes <name> ` exactly, and `.scan { … top:
 * 55px` for the reduced-motion resting place. Descendant and sibling spaces
 * (`* + *`, `.card form`, `label + .input`) are untouched — only whitespace
 * runs and spaces adjacent to `{ } ; , >` collapse, which CSS treats as free.
 *
 * Computed once: every page pays for the same sheet, and `page()` is called
 * per request.
 */
const THEME_SERVED = THEME
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\s+/g, ' ')
  .replace(/([{};,>]) /g, '$1')
  .replace(/ ([;,>])/g, '$1')
  .replace(/;}/g, '}')
  .trim();

const SITE_DESCRIPTION = 'Eppic Pawn Shop, Windhoek. Cash against cars, phones, laptops, TVs and consoles.';


/** The shop's WhatsApp number, from the playbook, as a tap-to-chat link. */
export function whatsappAnchor(number: string): string {
  return `<a href="${escapeHtml(whatsappChatLink(number))}">${escapeHtml(number)}</a>`;
}

/**
 * The footer's WhatsApp link opens the chat with a first message already
 * typed, so a customer only has to press send. It lands with the WhatsApp
 * agent, which has every check and the owner's approval behind it — the
 * website has no chatbot of its own (Lukas, 23 December 2026).
 */
export const FOOTER_WHATSAPP_TEXT = 'Hi, I have a question.';

function footerWhatsapp(number: string): string {
  return `<a href="${escapeHtml(whatsappLink(number, FOOTER_WHATSAPP_TEXT))}">${escapeHtml(number)}</a>`;
}

export function page(title: string, body: string, whatsapp: string, step?: number, hero = '', structuredData = ''): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}</title><meta name="description" content="${SITE_DESCRIPTION}"><link rel="icon" href="/favicon.svg"><meta name="color-scheme" content="dark">${structuredData}<style>${THEME_SERVED}</style></head><body><div class="container page-enter"><a class="site-brand" href="/">${escapeHtml(BUSINESS.tradingAs)}</a>${siteNav()}${hero}${step ? stepBar(step) : ''}${body}<footer>${escapeHtml(BUSINESS.name)} t/a ${escapeHtml(BUSINESS.tradingAs)} · ${escapeHtml(BUSINESS.place)}<br>WhatsApp ${footerWhatsapp(whatsapp)}<br><a href="/application/login">Return to application</a> · <a href="/questions">Common questions</a><br><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/data-deletion">Delete my data</a></footer></div></body></html>`;
}

/**
 * The three things the site does, on every page.
 *
 * Lukas asked for the shop to be prominent rather than buried, and a visitor
 * who came to browse stock should not have to work out that the valuation
 * form is somewhere else. Four links, no menu to open, no script: process
 * review blueprint Q6. A customer with an application gets back to it from
 * the top, not the footer; somebody deciding whether to come sees where and
 * when. Collection is on "Visit us", alongside the office.
 */
function siteNav(): string {
  return `<nav class="site-nav" aria-label="Main"><a href="/">Value an item</a><a href="/application/login">My item</a><a href="/visit">Visit us</a><a href="/shop">Shop</a></nav>`;
}

/** 1 Your item → 2 Its value → 3 Our team checks → 4 Final checks → 5 Cash. */
function stepBar(current: number): string {
  return `<div class="step-bar">${STEPS.map((label, index) => {
    const number = index + 1;
    const state = number < current ? 'completed' : number === current ? 'active' : 'pending';
    const connector = index > 0 ? `<div class="step-connector${number <= current ? ' completed' : ''}"></div>` : '';
    return `${connector}<div class="step"><div class="step-number ${state}">${number < current ? '&check;' : number}</div><span class="step-label${state === 'active' ? ' active' : ''}">${label}</span></div>`;
  }).join('')}</div>`;
}

/**
 * Page one is the value check (Lukas, 11 December 2026: "approximately 60%
 * of the page's content and visual emphasis"). The check comes first and
 * takes most of the page; the office and collection come last, smaller.
 */
/** One category card, shared by the landing and category pages. */
function categoryCard(category: Rules['categories'][number]): string {
  return `<li><a class="category-card" href="/value?category=${encodeURIComponent(category.slug)}">${iconFor(category.slug)}<span class="category-name">${escapeHtml(shortLabel(category.label))}</span></a></li>`;
}

/** "cars, phones, laptops, TVs and consoles", in the playbook's order, never typed here. */
function categoryList(rules: Rules): string {
  const names = rules.categories.map((category) => {
    const name = shortLabel(category.label);
    return /^[A-Z]{2}/.test(name) ? name : name.toLowerCase();
  });
  return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names.join('');
}

export function landingPage(rules: Rules, publicBaseUrl: string): string {
  const categories = rules.categories.map(categoryCard).join('');

  return page(`${BUSINESS.tradingAs} | What is your item worth?`, `
    <header>
      ${/* The stage above carries the page's h1: "What is your item worth?" */ ''}
      <span class="label">${escapeHtml(BUSINESS.tradingAs)} &middot; ${escapeHtml(BUSINESS.place)}</span>
      <p class="lead"><strong>Cash loans against ${escapeHtml(categoryList(rules))}, in ${escapeHtml(BUSINESS.place)}.</strong></p>
      <p class="lead">Check its estimated second-hand market value, what you could borrow against it,
      and our estimated purchase offer.</p>
      <a class="btn btn-primary" href="/value">Check my item’s value</a>
    </header>

    <div class="card card-highlight">
      <span class="label">Free value check</span>
      <h2>Choose your item</h2>
      <ul class="category-grid stagger-children" style="margin-top:var(--space-4)">${categories}</ul>
      <p class="muted" style="margin-top:var(--space-4)">No ID, documents or contact details are needed for an estimate.</p>
    </div>

    <div class="card">
      <h2>What you'll see</h2>
      <ul class="plain">
        <li><strong>Estimated current market value</strong>: what it's worth second-hand.</li>
        <li><strong>Estimated pawn loan</strong>: borrow against it, and keep it.</li>
        <li><strong>Estimated purchase offer</strong>: sell it to us for more cash now.</li>
      </ul>
      <p class="muted" style="margin-top:var(--space-4)">Where we haven't valued your item recently, ${escapeHtml(rules.playbook.ownerLabel)} checks the figure first,
      usually within minutes while we're open. Every figure is preliminary: the final amount follows the inspection and approval.</p>
      <a class="btn btn-primary" href="/value">Check my item’s value</a>
    </div>

    <div class="card">
      <h2>How it works</h2>
      <ul class="plain">
        <li>Check your item’s value. It's free, and you don't need ID or documents.</li>
        <li>Accept the preliminary offer, then add your ID and proof of ownership on this website.</li>
        <li>Bring the item in during opening hours, or we come to you within Windhoek. Staff check ownership and inspect it before ${escapeHtml(rules.playbook.ownerLabel)} approves the final amount.</li>
        <li>Once it is checked and approved, you sign on your phone and take the cash. That can be the same day if everything is complete.</li>
      </ul>
    </div>

    <div class="card">
      <h3>Come to our shop, or we can come to you.</h3>
      <p>${escapeHtml(rules.playbook.website.homeAssistance)}</p>
      ${officeDetails(rules)}
      <p class="muted">Walk in any time we're open. You don't need an appointment. Each step follows as soon as the one before is done, so it can all be finished the same day.</p>
      <a class="btn btn-secondary" href="/visit">Visit us</a><a class="btn btn-secondary" href="/collection">Collection in Windhoek</a>
    </div>`,
    rules.playbook.whatsapp, 1, heroStage(PAWN_MARK, 'What is your item worth?', 'Pawn. Shop. Discover.'),
    // The one public page a searcher lands on carries the shop's structured
    // data; every other page through `page()` leaves this empty.
    pawnShopJsonLd(rules, publicBaseUrl));
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/**
 * The office address and hours, read from the playbook header — never typed
 * here (Lukas, 11 December 2026: "Publish the correct office details").
 * Consecutive days with the same hours share a line: "Monday–Friday".
 */
export function officeDetails(rules: Rules): string {
  const { address, hours } = rules.playbook.shop;
  const order = [1, 2, 3, 4, 5, 6, 0];
  const lines: { from: number; to: number; text: string }[] = [];
  for (const day of order) {
    const today = hours[day];
    const text = today ? `${today.open}–${today.close}` : 'Closed';
    const last = lines.at(-1);
    if (last && last.text === text && order.indexOf(day) === order.indexOf(last.to) + 1) last.to = day;
    else lines.push({ from: day, to: day, text });
  }
  const rows = lines
    .filter((line) => line.text !== 'Closed')
    .map((line) => `<li>${line.from === line.to ? WEEKDAY_NAMES[line.from] : `${WEEKDAY_NAMES[line.from]}–${WEEKDAY_NAMES[line.to]}`}: ${escapeHtml(line.text)}</li>`);
  const closed = lines.filter((line) => line.text === 'Closed').map((line) => `${WEEKDAY_NAMES[line.from]}s`);
  // No map link here: the site references no other origin but WhatsApp's
  // (website tests). The WhatsApp confirmation carries one.
  return `<p><strong>${escapeHtml(address.replace(/, Windhoek$/, ''))}</strong>, Windhoek</p>` +
    `<ul class="plain">${rows.join('')}<li>Closed on ${[...closed, 'public holidays'].join(' and ')}.</li></ul>`;
}

export function visitPage(rules: Rules, home: boolean): string {
  // No <header><h1> of its own: the stage above carries the page's heading,
  // and two h1s saying the same words is a duplicate for a screen reader as
  // well as on the screen.
  return page('Visit or collection | Eppic Pawn Shop', `<div class="card"><h2>Come to our shop, or we can come to you.</h2><h3>Our shop</h3>${officeDetails(rules)}<p>Walk in any time we're open. You don't need an appointment.</p><h3>Collection</h3><p>${escapeHtml(rules.playbook.website.homeAssistance)}</p><p><a class="btn btn-secondary" href="tel:${escapeHtml(rules.playbook.whatsapp.replace(/[^+0-9]/g, ''))}">Call the shop: ${escapeHtml(rules.playbook.whatsapp)}</a> <a class="btn btn-secondary" href="${escapeHtml(whatsappChatLink(rules.playbook.whatsapp))}">Message us on WhatsApp</a></p><p class="muted">WhatsApp is optional.</p></div><div class="card"><h2>Continue on this website</h2><p>Check your item's value and accept the preliminary offer. Then bring the item to our shop, or ask us to collect it anywhere in Windhoek. You can choose this in your application. Asking does not mean we accept the item, the loan or the collection. Signing remains subject to receipt, inspection and release by ${escapeHtml(rules.playbook.ownerLabel)}.</p><a class="btn btn-primary" href="/value">Check my item’s value</a></div>
    <p class="muted" style="text-align:center">Want the fee and the size limit for collection?
    <a href="/collection">See the collection service</a>.</p>`,
    rules.playbook.whatsapp, undefined,
    heroStage(COLLECTION_VAN, home ? 'We come to you.' : 'Visit our store.',
      home ? 'Convenient item collection' : escapeHtml(BUSINESS.place)));
}

export function chooseCategoryPage(rules: Rules, error?: string): string {
  const categories = rules.categories.map(categoryCard).join('');

  return page('What do you have? | Eppic Pawn Shop', `
    <header><h1>What do you have?</h1></header>
    ${error ? `<div class="verification-banner" role="alert"><strong>${escapeHtml(error)}</strong></div>` : ''}
    <div class="card"><ul class="category-grid stagger-children">${categories}</ul></div>
    <p class="muted">These five are what we take as standard. Got something else?
    ${askAboutIt(rules.playbook.whatsapp, rules.playbook.ownerLabel)}</p>`,
    rules.playbook.whatsapp, 1, heroStage(PHONE_SCAN, 'Discover your estimate.', 'Intelligent product assessment', true));
}

/**
 * Something outside the five categories — playbook section 2, "Something
 * else".
 *
 * The website cannot ask Lukas itself: it has no name or number for whoever is
 * reading it, and his answer has nowhere to go back to. What it can do is stop
 * saying "we don't take that" — which is a decision the site has no business
 * making — and point them at the number where the agent will ask him.
 */
function askAboutIt(whatsapp: string, owner: string): string {
  const number = whatsapp.replace(/[^\d+]/g, '');
  return `<a href="https://wa.me/${encodeURIComponent(number.replace(/^\+/, ''))}">Message us on WhatsApp</a>
    and we'll ask ${escapeHtml(owner)}. We do take other things when they're worth it.`;
}

export function questionsPage(
  rules: Rules,
  category: { slug: string; label: string },
  variant: string | null,
  questions: Question[],
  options: { description?: string; error?: string; answers?: Record<string, string>; detailsAsked?: boolean } = {},
): string {
  const variants = rules.variantsFor(category.slug);
  const guidance: Record<string, string> = {
    cars: 'Tell us the make, exact model, year, mileage, transmission and general condition.',
    phones: 'Tell us the exact model, storage, condition, battery health if known, accessories and box.',
    laptops: 'Tell us the exact model, processor, RAM, storage, condition, charger and battery condition if known.',
    tvs: 'Tell us the exact model, screen size, TV type, condition, remote and box.',
    consoles: 'Tell us the exact console version, storage, disc or digital edition, condition, controllers and games.',
  };

  if (variants.length > 1 && !variant) {
    const choices = variants
      .map(
        (group) => `<li><a class="category-card" href="/apply?category=${encodeURIComponent(category.slug)}&amp;variant=${encodeURIComponent(group.variant!)}">
          ${iconFor(category.slug)}
          <span class="category-name">${escapeHtml(group.label)}</span>
        </a></li>`,
      )
      .join('');

    return page(`${category.label} | Eppic Pawn Shop`, `
      <header><h2>${escapeHtml(shortLabel(category.label))}</h2></header>
      <div class="card">
        <h2>Which one is it?</h2>
        <ul class="category-grid stagger-children" style="margin-top:var(--space-4)">${choices}</ul>
      </div>`,
      rules.playbook.whatsapp, 1, heroStage(PHONE_SCAN, 'Discover your estimate.', 'Intelligent product assessment', true));
  }

  const fields = questions
    .map(
      (question, index) => `
      <fieldset>
        <legend>${index + 1}. ${escapeHtml(shorten(question.ask))}</legend>
        <div class="choices">
          ${['yes', 'no', 'not sure']
            .map(
              // Whatever they already chose stays chosen, and **nothing is
              // chosen for them**.
              //
              // This used to pre-check "not sure" on a first visit, which made
              // every question the customer skipped arrive as an explicit
              // "not sure" — the shop being told the customer looked and could
              // not tell, when they had not read the question. Lukas, 6
              // December 2026: do not treat unanswered questions as explicitly
              // answered "not sure".
              //
              // Nothing is `required`, so the form still submits with
              // questions left blank. Those come back as `unanswered`, which
              // is checked in person exactly as "not sure" is — the difference
              // is only in what the shop is told it was told.
              //
              // Keeping the previous answer still matters: a customer sent
              // back to correct their description — "please add its storage
              // size" — used to get all eight answers reset, and re-submitting
              // recorded "not sure" against questions they had answered yes.
              (choice) => `<label><input type="radio" name="${escapeHtml(question.id)}" value="${choice}"${
                options.answers?.[question.id] === choice ? ' checked' : ''
              }><span>${choice}</span></label>`,
            )
            .join('')}
        </div>
      </fieldset>`,
    )
    .join('');

  return page(`${category.label} | Eppic Pawn Shop`, `
    <header>
      <h2>${escapeHtml(shortLabel(category.label))}</h2>
      <p class="lead">${escapeHtml(guidance[category.slug] ?? 'Tell us the model, specifications and general condition.')} Detailed checks come after you choose to continue.</p>
    </header>

    ${options.error ? `<p class="verification-banner" role="alert">${escapeHtml(options.error)}</p>` : ''}
    <form method="post" action="/apply" class="card" id="estimate-form">
      <input type="hidden" name="category" value="${escapeHtml(category.slug)}">
      ${variant ? `<input type="hidden" name="variant" value="${escapeHtml(variant)}">` : ''}
      ${options.detailsAsked ? '<input type="hidden" name="details_asked" value="1">' : ''}

      <div class="input-group">
        <label class="input-label" for="description">What is it, exactly?</label>
        <input class="input" type="text" id="description" name="description" maxlength="160"
               placeholder="${escapeHtml(exampleFor(category.slug).placeholder)}" aria-describedby="item-example" autocomplete="off" value="${escapeHtml(options.description ?? '')}" required>
        <p class="muted" id="item-example" style="margin-top:var(--space-2)">${escapeHtml(exampleFor(category.slug).hint)} The more exact, the closer the estimate.</p>
      </div>

      ${fields}
      <button class="btn btn-primary" type="submit">${ESTIMATE_BUTTON}</button><p id="estimate-loading" role="status" aria-live="polite" hidden>Working out your preliminary estimate… Please keep this page open.</p>
    </form>

    <p class="muted">We don't ask for your name or number here, and nothing you enter is an application.</p>`,
    rules.playbook.whatsapp, 1, heroStage(PHONE_SCAN, 'Discover your estimate.', 'Intelligent product assessment', true))
    .replace('</body>', `<script>document.getElementById('estimate-form')?.addEventListener('submit',function(){this.querySelector('button').disabled=true;this.setAttribute('aria-busy','true');document.getElementById('estimate-loading').hidden=false;});window.addEventListener('pageshow',function(){var f=document.getElementById('estimate-form');if(f){f.querySelector('button').disabled=false;f.removeAttribute('aria-busy');document.getElementById('estimate-loading').hidden=true;}});</script></body>`);
}

export function outcomePage(
  outcome: PrecheckOutcome,
  whatsapp: string,
  ownerLabel: string,
  precheckId?: string,
): string {
  const link = whatsappLink(whatsapp, outcome.whatsappText);

  if (outcome.status === 'not-accepted') {
    return page('We cannot take that | Eppic Pawn Shop', `
      <header><h1>${escapeHtml(outcome.headline)}</h1></header>
      <div class="verification-banner" role="alert">
        ${outcome.notes.map((note) => `<p>${escapeHtml(note)}</p>`).join('')}
      </div>
      <a class="btn btn-secondary" href="/value">Check something else</a>`, whatsapp, 1);
  }

  return page('Your estimate | Eppic Pawn Shop', `
    <header>
      <h1>${escapeHtml(outcome.headline)}</h1>
    </header>

    ${outcome.quote?.belowMinimum ? tooSmallCard(outcome.quote) : outcome.quote ? quoteCard(outcome.quote) : noQuoteCard(ownerLabel, Boolean(outcome.withheld))}

    ${outcome.quote?.belowMinimum ? '' : verificationBanner(ownerLabel)}

    ${/*
       * The choice sits directly under the figures, not at the foot of the
       * page. Everything below it — what to bring, what they were unsure
       * about, what gets checked in person — is useful and none of it should
       * stand between seeing a number and acting on it. Codex's website
       * audit, finding F: "the quote is too long before the next action."
       */ ''}
    ${chooseOrMessage(outcome, link, whatsapp, precheckId)}

    <div class="card"><h2>What happens next?</h2><p>Choose pawn or sell to upload documents and answer detailed checks on this website. Staff verify ownership and inspect the item before ${escapeHtml(ownerLabel)} approves a final amount.</p></div>

    ${/*
       * Somebody who read to the bottom needs an action there too, but not a
       * second copy of the same card — two identical "Which would you like?"
       * headings on one page read as a bug. A link back to the real one.
       */ ''}
    ${
      outcome.quote && !outcome.quote.belowMinimum && precheckId
        ? `<p class="muted" style="text-align:center"><a href="#choose">Choose an option above &uarr;</a></p>`
        : ''
    }`,
    whatsapp, 2);
}

/**
 * The choice, and why it is here rather than earlier.
 *
 * Lukas, 24 November 2026: *"Somebody must only sign up after they choose the
 * amounts. After the evaluator runs and gives numbers, after they choose the
 * number, then they must sign up to continue."*
 *
 * So nothing is asked of a visitor until they have seen both figures and
 * decided they want one. Until then the page takes nothing and gives
 * everything, which is the whole point of a lead-generation page.
 *
 * The minimum-loan rule remains enforced. An unpriced item can still enter
 * the website intake queue for manual pricing without inventing a figure.
 */
function chooseOrMessage(
  outcome: PrecheckOutcome,
  link: string,
  whatsapp: string,
  precheckId?: string,
): string {
  const quote = outcome.quote;
  if (quote?.belowMinimum || !precheckId) {
    return `<a class="btn btn-primary" href="${escapeHtml(link)}">Continue on WhatsApp</a>
    <p class="muted" style="text-align:center;margin-top:var(--space-3)">or message ${escapeHtml(whatsapp)}</p>`;
  }

  const option = (value: string, label: string, note: string, amountCents: number, style: string) =>
    `<form method="post" action="/continue" style="margin:0">
      <input type="hidden" name="precheck" value="${escapeHtml(precheckId)}">
      <input type="hidden" name="option" value="${value}">
      <button class="btn ${style}" type="submit">${label}</button>
      <p class="muted" style="text-align:center;margin:var(--space-2) 0 var(--space-4)">${note}</p>
    </form>`;

  return `<div class="card" id="choose">
      <h2>Which would you like?</h2>
      <p class="muted" style="margin-bottom:var(--space-4)">Pick one to carry on. We will ask for your name,
      phone number and email on the next screen, not before. WhatsApp is optional.</p>
      ${option('pawn', 'Pawn it, keep it', 'A loan against the item. Pay it back with interest and the item is yours again.', quote?.loanCents ?? 0, 'btn-primary')}
      ${option('sell', 'Sell it to us', 'More cash now, and the item becomes ours.', quote?.buyNowCents ?? 0, 'btn-success')}
    </div>
    <p class="muted" style="text-align:center">Not sure yet? <a href="${escapeHtml(link)}">Ask on WhatsApp</a>
    or message ${escapeHtml(whatsapp)}.</p>`;
}

/** Contact details are requested only after a visitor chooses to apply. */
export function signUpPage(
  itemLabel: string,
  precheckId: string,
  option: 'pawn' | 'sell',
  amountCents: number,
  whatsapp: string,
  error?: string,
  phone?: string,
): string {
  const what = option === 'pawn' ? 'a loan against' : 'to sell';
  return page('Your details | Eppic Pawn Shop', `
    <header>
      <h1>Nearly there</h1>
      <p class="lead">You chose ${what} your ${escapeHtml(itemLabel)} ${amountCents > 0 ? `at about ${escapeHtml(formatAmount(amountCents))}` : 'with pricing pending'}. Add your contact details to continue on this website. This is still an estimate.</p>
    </header>

    ${error ? `<div class="verification-banner" role="alert"><strong>${escapeHtml(error)}</strong></div>` : ''}

    <form method="post" action="/continue" class="card">
      <input type="hidden" name="precheck" value="${escapeHtml(precheckId)}">
      <input type="hidden" name="option" value="${option}">
      <input type="hidden" name="step" value="details">

      <div class="input-group">
        <label class="input-label" for="name">Your name</label>
        <input class="input" type="text" id="name" name="name" required maxlength="120" autocomplete="name">
      </div>

      <div class="input-group">
        <label class="input-label" for="phone">Your phone number</label>
        <input class="input" type="tel" id="phone" name="phone" required maxlength="24" autocomplete="tel"
               inputmode="tel" placeholder="081 123 4567"${phone ? ` value="${escapeHtml(phone)}"` : ''}>
        <p class="muted">WhatsApp is optional. Staff can contact you about this application.</p>
      </div>

      <div class="input-group"><label class="input-label" for="email">Your email</label><input class="input" type="email" id="email" name="email" required maxlength="254" autocomplete="email"></div><button class="btn btn-primary" type="submit">Continue on website &rarr;</button>
    </form>

    <p class="muted" style="text-align:center">Keep using this browser to return to your private application. Contact details alone do not grant access.</p>`,
    whatsapp, 3);
}

/**
 * The handoff, for when private applications are not available.
 *
 * Codex made the application flow fail closed without an email sender, which
 * is right — nobody should be invited to upload an identity document to an
 * address that cannot be verified. But *closed* was a 503: the customer saw
 * three figures, gave their name and number, and hit an error page. The shop
 * loses the lead and the person is left thinking the business is broken.
 *
 * The shop already has a way of doing this, and it is the way it has always
 * worked: carry on in WhatsApp. No documents are uploaded here, no private
 * page is opened, and no email is stored, because none of that can be
 * verified yet. What happens instead is what happened before the website
 * existed — the enquiry reaches the shop, and the manager answers it.
 *
 * Their email is deliberately not recorded on this path. It was collected
 * for a verification that is not going to happen, so keeping it would be
 * holding an address for no stated purpose.
 */
export function whatsappHandoffPage(
  name: string,
  option: 'pawn' | 'sell',
  amountCents: number,
  link: string,
  whatsapp: string,
  ownerLabel: string,
): string {
  const first = name.trim().split(/\s+/)[0] || name.trim();
  return page('Thank you | Eppic Pawn Shop', `
    <header>
      <h2>Thanks, ${escapeHtml(first)}</h2>
      <p class="lead">We have your ${option === 'pawn' ? 'loan' : 'sale'} enquiry at about
      ${escapeHtml(formatAmount(amountCents))}, and ${escapeHtml(ownerLabel)} will see it.</p>
    </header>

    <div class="card">
      <h2>One more tap</h2>
      <p>Send us the message below and we can start straight away. We will ask for a few photos and the
      details of the item, then ${escapeHtml(ownerLabel)} confirms your figure.</p>
      <p class="muted" style="margin-top:var(--space-3)">That amount is still an estimate. Nobody has seen
      your item yet, and the firm figure comes after it has been checked at the shop.</p>
    </div>

    <a class="btn btn-primary" href="${escapeHtml(link)}">Open WhatsApp</a>
    <p class="muted" style="text-align:center;margin-top:var(--space-3)">or message ${escapeHtml(whatsapp)}
    yourself &mdash; we have your number either way.</p>`,
    whatsapp, 3);
}

/**
 * The shop.
 *
 * What may appear here is decided in `book/sale.ts`, not in this file, and the
 * rule behind it is the playbook's: an item is stock only once the loan is
 * forfeited, grace has passed, it is unpaid, Lukas has said sell it, *and*
 * staff have photographed it. `sellableItems()` is the only query that returns
 * anything to this page, and it filters on the authorisation, not on the item.
 *
 * So an item somebody is still paying off cannot be listed by a mistake made
 * here: there is no code path in this function that could reach it. That is
 * deliberate — a customer finding their own television for sale while their
 * loan is current is the worst thing this website could do.
 *
 * The empty state is the normal one today and says so plainly rather than
 * pretending to be a shop that is briefly out of stock.
 */
export function shopPage(
  items: { description: string; priceCents: number | null; reference: string }[],
  whatsapp: string,
): string {
  const listings = items
    .map(
      (item) => `<li class="card" style="margin:0">
        <h3>${escapeHtml(item.description)}</h3>
        ${
          item.priceCents === null
            ? '<p class="muted">Ask us for the price.</p>'
            : `<p class="price-display price-medium price-accent">${escapeHtml(formatAmount(item.priceCents))}</p>`
        }
        <p class="muted">Reference ${escapeHtml(item.reference)}</p>
      </li>`,
    )
    .join('');

  return page('Shop | Eppic Pawn Shop', `
    ${
      items.length
        ? `<ul class="shop-grid">${listings}</ul>
           <p class="muted" style="text-align:center;margin-top:var(--space-6)">Seen something?
           Message ${escapeHtml(whatsapp)} with its reference and we will hold it for you.</p>`
        : `<div class="card">
             <h2>Nothing in the window today</h2>
             <p class="lead" style="margin-top:var(--space-3)">Stock here is items whose loans have run their
             course, and we only put something up once it has been photographed properly. When there is
             something worth showing, it will be on this page.</p>
             <p class="muted" style="margin-top:var(--space-4)">Looking for something in particular? Message
             ${escapeHtml(whatsapp)} and we will tell you if it comes in.</p>
           </div>
           <a class="btn btn-secondary" href="/">Value an item instead</a>`
    }`,
    whatsapp, undefined, heroStage(SHOP_CARDS, 'Find your next favourite.', 'Quality pre-owned items'));
}

/**
 * The collection service.
 *
 * Every figure on this page is read from `docs/playbook.md` — the fee, the
 * size ceiling and whether vehicles are excluded. None of them is written
 * here, so changing what a call-out costs means editing the playbook and
 * nothing else (root CLAUDE.md).
 *
 * It is careful about one thing in particular, because the playbook is:
 * collecting an item is not approving a loan. Somebody who has paid the fee
 * has bought a journey, not a decision, and the page says that in those
 * words before they book anything.
 */
/**
 * Common questions (Lukas, 23 December 2026: "a short Common questions
 * section" instead of a website chatbot). A page of its own, linked from the
 * homepage and every footer, because the homepage is held under a byte budget
 * (test/page-weight.test.ts).
 *
 * Every fact comes from the playbook: the categories, the documents, the
 * proof-of-purchase threshold, the hours and address, the collection fee.
 * Two things are deliberately absent. No interest rate or charge: whether
 * the shop's rates fall under the moneylender cap is the open question in
 * architecture section 0, and the agreement states every amount before
 * signing. No promised review time: the playbook says none is promised.
 */
export function commonQuestionsPage(rules: Rules): string {
  const { playbook } = rules;
  const owner = playbook.ownerLabel;
  const id = playbook.requirements.find((line) => /^ID\b/i.test(line));
  const threshold = formatAmount(playbook.proofOfPurchaseAboveCents).replace(/\.00$/, '');
  const service = playbook.collectionService;
  const qa = (question: string, answer: string) => `<div class="card"><h2>${question}</h2>${answer}</div>`;
  return page('Common questions | Eppic Pawn Shop', `
    <header><h1>Common questions</h1></header>
    ${qa('What do you take?', `<p>${escapeHtml(capitalise(categoryList(rules)))}.</p>
      <p>Something else? ${askAboutIt(playbook.whatsapp, owner)}</p>`)}
    ${qa('Is the figure on the website final?', `<p>No. Every figure is an estimate. The final amount follows the inspection at the shop and approval by ${escapeHtml(owner)}. Nothing is agreed until you sign.</p>`)}
    ${qa('What do I need to bring?', `<p>Nothing for an estimate: no ID, documents or contact details. Once you accept an offer, we ask for:</p>
      <ul class="plain">
        ${id ? `<li>Your ID: ${escapeHtml(id.replace(/^ID:\s*/i, '').replace(/\.?$/, '.'))}</li>` : ''}
        <li>Proof that the item is yours. For items worth ${escapeHtml(threshold)} or more, that has to be the original receipt, or a settlement letter if you bought it on credit.</li>
      </ul>`)}
    ${qa('When are you open, and where?', `${officeDetails(rules)}<p>Walk in any time we're open. You don't need an appointment.</p>`)}
    ${qa('How long does a check take?', `<p>If we've valued your item recently, you see the estimate straight away. If not, ${escapeHtml(owner)} checks the figure first, usually within minutes while we're open. Outside opening hours, it's checked once we open.</p>`)}
    ${qa('Can you collect my item?', `<p>Yes, anywhere in Windhoek, for a fee of ${escapeHtml(formatAmount(service.feeCents))}.${service.vehiclesExcluded ? " We can't collect vehicles." : ''} <a href="/collection">See the collection service</a>.</p>`)}
    ${qa('How does paying back work?', `<p>Your agreement shows what you pay back and by when, before you sign. Pay it at the shop by that date and take your item home.</p>`)}
    ${qa('Can I sell instead of pawning?', `<p>Yes. The value check shows an estimated purchase offer as well as a pawn loan.</p>`)}
    <a class="btn btn-primary" href="/value">Check my item’s value</a>`, playbook.whatsapp);
}

export function collectionPage(rules: Rules): string {
  const service = rules.playbook.collectionService;
  const owner = rules.playbook.ownerLabel;
  const whatsapp = rules.playbook.whatsapp;
  const text = `Hello, I would like to ask about collection. I have an item at home and cannot bring it in.`;

  return page('Collection | Eppic Pawn Shop', `
    <div class="card card-highlight">
      <span class="label">Collection fee</span>
      <div class="price-display price-large price-accent" style="margin:var(--space-2) 0">
        ${escapeHtml(formatAmount(service.feeCents))}
      </div>
      <p class="muted">Within Windhoek. Quoted and confirmed with you before booking. We never ask for it at your door.</p>
      <p class="muted">${escapeHtml(rules.playbook.website.outsideWindhoek)}</p>
    </div>

    <div class="card">
      <h2>What we can fetch</h2>
      <ul class="plain">
        <li>${escapeHtml(service.largestItem)}</li>
        <li>Phones, laptops, consoles and smaller televisions are straightforward.</li>
        ${service.vehiclesExcluded ? `<li class="warn">We can't collect vehicles. Please bring those in yourself.</li>` : ''}
      </ul>
      <p class="muted" style="margin-top:var(--space-4)">We have no truck, so this is what fits in a car. If
      you are not sure whether yours does, ask before you pay for anything.</p>
    </div>

    <div class="card">
      <h2>Collecting is not approving</h2>
      <p>Your item comes to the shop and is received, checked and valued exactly as it would be if you had
      carried it in. ${escapeHtml(capitalise(owner))} still decides, and still tells you directly.</p>
      <p class="muted" style="margin-top:var(--space-3)">Paying the fee buys the journey, not the loan. If the
      answer turns out to be no, we bring it back.</p>
    </div>

    <a class="btn btn-primary" href="${escapeHtml(whatsappLink(whatsapp, text))}">Ask about collection</a>
    <p class="muted" style="text-align:center;margin-top:var(--space-3)">or message ${escapeHtml(whatsapp)}</p>

    <p class="muted" style="text-align:center;margin-top:var(--space-6)">Not sure what it is worth yet?
    <a href="/">Get a free estimate first</a>, or <a href="/visit">come to the shop instead</a>.</p>`,
    whatsapp, undefined, heroStage(COLLECTION_VAN, 'We come to you.', 'Convenient item collection'));
}

/** Exactly three preliminary figures; assessed value stays internal. */
function quoteCard(quote: PrecheckQuote): string {
  return `<div class="card card-highlight">
    <span class="label">Estimated current market value</span>
    <div class="price-display price-large price-accent" style="margin:var(--space-2) 0 var(--space-6)">
      ${escapeHtml(formatAmount(quote.marketValueCents))}
    </div>
    <div class="price-row">
      <span class="label">Estimated pawn loan<span class="badge">Keep it</span></span>
      <strong class="price-accent">${escapeHtml(formatAmount(quote.loanCents))}</strong>
    </div>
    <div class="price-row">
      <span class="label">Estimated purchase offer<span class="badge">Most cash</span></span>
      <strong class="price-success">${escapeHtml(formatAmount(quote.buyNowCents))}</strong>
    </div>

    <p class="muted" style="margin-top:var(--space-5)">
      Pawn it and you pay the loan back with interest and keep the item. Sell it to us and you get more
      cash now, but the item is ours.
    </p>
  </div>`;
}

/**
 * Under the playbook's floor. Said plainly and without blaming the item —
 * the reason is the shop's handling cost, not the customer's phone.
 */
function tooSmallCard(quote: PrecheckQuote): string {
  return `<div class="card">
    <h2>This one is too small for us</h2>
    <p class="lead" style="margin-top:var(--space-3)">Your item comes out at about
      ${escapeHtml(formatAmount(quote.loanCents))}, and we don't take on loans under
      ${escapeHtml(formatAmount(quote.minimumLoanCents))}. A small loan is the same amount of work as a big
      one, so we would not be doing you any favours at that size.</p>
    <p class="muted" style="margin-top:var(--space-4)">If you have something worth more, like a car,
      a laptop or a newer phone, we would be glad to look at that instead.</p>
  </div>`;
}

function noQuoteCard(ownerLabel: string, withheld = false): string {
  // Withheld: the engine had a figure, but this kind of item has not yet
  // passed its accuracy test, or this item had too little recent evidence
  // (valuation roadmap, the public gate). Said plainly, without the figure.
  const why = withheld
    ? "For items like yours, a person sets the estimate. It's free, and you don't have to go ahead."
    : 'We could not price this one automatically.';
  return `<div class="card">
    <h2>${escapeHtml(capitalise(ownerLabel))} will work out your figure</h2>
    <p class="lead" style="margin-top:var(--space-3)">${why} Continue on this website to upload pictures and request a preliminary estimate. WhatsApp is optional.</p>
  </div>`;
}

/** Section 5H of the design. `role="alert"` per its accessibility section. */
/**
 * The disclaimer, in the owner's own words, 6 December 2026.
 *
 * It was a large red alert headed "This is an estimate, not an offer" that
 * went on to call the figure "an automated guess". Accurate, and the wrong
 * register: a customer reading it is being warned off a business they are
 * about to trust with their property. The obligation is to be clear that the
 * figure is preliminary and why, not to alarm.
 *
 * `role="status"` rather than `role="alert"` for the same reason — an alert
 * interrupts a screen reader, and this is standing information, not a
 * warning about something that just went wrong.
 *
 * What it must keep doing: say the figure is preliminary, say what it is based
 * on, and name the three things that can still change it. All three are real
 * gates in the system — ownership verification at intake, physical inspection
 * at the second gate, and the owner's approval at both.
 */
function verificationBanner(_ownerLabel: string): string {
  return `<div class="verification-banner verification-neutral" role="status">
    <p>Your preliminary estimate is based on the information you provided and the valuation data
    available to us. The final amount is subject to ownership verification, physical inspection
    and approval.</p>
  </div>`;
}

/** `Phones (iPhone and Android)` -> `Phones`, for a card that has to fit. */
function shortLabel(label: string): string {
  return label.replace(/\s*\(.*\)$/, '');
}

function shorten(ask: string): string {
  return ask.split('\n')[0]!.replace(/^Can you confirm:\s*/i, '').replace(/\?$/, '');
}
