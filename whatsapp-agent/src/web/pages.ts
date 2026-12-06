/**
 * The public website (architecture step 6), on the Eppic design system.
 *
 * Four steps, as the design specifies: category, details, research, quote.
 *
 * What the quote screen shows changed on Lukas's instruction: the customer now
 * sees an **estimate**, not nothing. It is labelled as an estimate everywhere
 * it appears and carries the verification banner, because it is not an offer —
 * he still approves every figure, and that has not changed. See root CLAUDE.md.
 *
 * Loads nothing from anywhere else: no fonts, no scripts, no images. There is
 * nothing here worth stealing and nothing to leak.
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
import { whatsappLink, type PrecheckOutcome, type PrecheckQuote } from './precheck.ts';
import { exampleFor } from './ask-a-customer.ts';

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

const STEPS = ['Item', 'Details', 'Estimate', 'Quote'] as const;

/** "the manager" → "The manager", for a heading or the start of a sentence. */
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * `hero` is separate from `body` so the order comes out right: the brand, then
 * the progress. Folded into the body it rendered *below* the 1-2-3-4 bar,
 * which told a visitor how far through a form they were before showing them
 * whose form it is.
 */
function page(title: string, body: string, whatsapp: string, step?: number, hero = ''): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="Eppic Pawn Shop, Windhoek — cash against cars, phones, laptops, TVs and consoles.">
<meta name="color-scheme" content="dark">
<style>${THEME}</style>
</head>
<body><div class="container page-enter">
${siteNav()}
${hero}
${step ? stepBar(step) : ''}
${body}
<footer>${escapeHtml(BUSINESS.name)} t/a ${escapeHtml(BUSINESS.tradingAs)} · ${escapeHtml(BUSINESS.place)}<br>
WhatsApp ${escapeHtml(whatsapp)}<br>
<a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/data-deletion">Delete my data</a></footer>
</div></body>
</html>`;
}

/**
 * The three things the site does, on every page.
 *
 * Lukas asked for the shop to be prominent rather than buried, and a visitor
 * who came to browse stock should not have to work out that the valuation
 * form is somewhere else. Three links, no menu to open, no script.
 */
function siteNav(): string {
  return `<nav class="site-nav" aria-label="Main">
    <a href="/">Value an item</a>
    <a href="/shop">Shop</a>
    <a href="/collection">Collection</a>
  </nav>`;
}

/** 1 Item → 2 Details → 3 Estimate → 4 Quote. */
function stepBar(current: number): string {
  return `<div class="step-bar">${STEPS.map((label, index) => {
    const number = index + 1;
    const state = number < current ? 'completed' : number === current ? 'active' : 'pending';
    const connector = index > 0 ? `<div class="step-connector ${number <= current ? 'completed' : ''}"></div>` : '';
    return `${connector}<div class="step">
      <div class="step-number ${state}">${number < current ? '&check;' : number}</div>
      <span class="step-label ${state === 'active' ? 'active' : ''}">${label}</span>
    </div>`;
  }).join('')}</div>`;
}

export function landingPage(rules: Rules): string {
  const categories = rules.categories
    .map(
      (category) => `<li><a class="category-card" href="/apply?category=${encodeURIComponent(category.slug)}">
        ${iconFor(category.slug)}
        <span class="category-name">${escapeHtml(shortLabel(category.label))}</span>
      </a></li>`,
    )
    .join('');

  const requirements = rules.playbook.requirements.map((item) => `<li>${escapeHtml(item)}</li>`).join('');

  return page(`${BUSINESS.tradingAs} — cash against your item, in Windhoek`, `
    <header>
      <span class="label">${escapeHtml(BUSINESS.tradingAs)} &middot; ${escapeHtml(BUSINESS.place)}</span>
      <h2 style="margin-bottom:var(--space-3)">What is your stuff worth?</h2>
      <p class="lead">A free value check from a pawn shop in
      ${escapeHtml(BUSINESS.place.split(',')[0]!)}. See what your item is worth second-hand, what we would
      lend you against it, and what we would pay to buy it outright. No name or number needed.</p>
    </header>

    <div class="card">
      <h2>What do you have?</h2>
      <ul class="category-grid stagger-children" style="margin-top:var(--space-4)">${categories}</ul>
    </div>

    <div class="card">
      <h2>How it works</h2>
      <ul class="plain">
        <li>Tell us what the item is and answer a few questions.</li>
        <li>We work out an estimate from what the item is worth second-hand.</li>
        <li>${escapeHtml(capitalise(rules.playbook.ownerLabel))} checks it and confirms the final figure on WhatsApp.</li>
        <li>You bring the item in and we check it over.</li>
        <li>Once it is checked and accepted, you sign on your phone and take the cash.</li>
      </ul>
    </div>

    <div class="card">
      <h2>Bring with you</h2>
      <ul class="plain">${requirements}</ul>
    </div>

    <a class="btn btn-primary" href="/apply">Get my estimate</a>`,
    rules.playbook.whatsapp, 1, heroStage(PAWN_MARK, 'Unlock your value.', 'Pawn. Shop. Discover.'));
}

export function chooseCategoryPage(rules: Rules, error?: string): string {
  const categories = rules.categories
    .map(
      (category) => `<li><a class="category-card" href="/apply?category=${encodeURIComponent(category.slug)}">
        ${iconFor(category.slug)}
        <span class="category-name">${escapeHtml(shortLabel(category.label))}</span>
      </a></li>`,
    )
    .join('');

  return page('What do you have? — Eppic Pawn Shop', `
    <header><h1>What do you have?</h1></header>
    ${error ? `<div class="verification-banner" role="alert"><strong>${escapeHtml(error)}</strong></div>` : ''}
    <div class="card"><ul class="category-grid stagger-children">${categories}</ul></div>
    <p class="muted">These five are what we take as standard. Got something else?
    ${askAboutIt(rules.playbook.whatsapp, rules.playbook.ownerLabel)}</p>`,
    rules.playbook.whatsapp, 1, heroStage(PHONE_SCAN, 'Discover your estimate.', 'Intelligent product assessment'));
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
    and we'll ask ${escapeHtml(owner)} — we do take other things when they're worth it.`;
}

export function questionsPage(
  rules: Rules,
  category: { slug: string; label: string },
  variant: string | null,
  questions: Question[],
  options: { description?: string; error?: string; answers?: Record<string, string> } = {},
): string {
  const variants = rules.variantsFor(category.slug);

  if (variants.length > 1 && !variant) {
    const choices = variants
      .map(
        (group) => `<li><a class="category-card" href="/apply?category=${encodeURIComponent(category.slug)}&amp;variant=${encodeURIComponent(group.variant!)}">
          ${iconFor(category.slug)}
          <span class="category-name">${escapeHtml(group.label)}</span>
        </a></li>`,
      )
      .join('');

    return page(`${category.label} — Eppic Pawn Shop`, `
      <header><h2>${escapeHtml(shortLabel(category.label))}</h2></header>
      <div class="card">
        <h2>Which one is it?</h2>
        <ul class="category-grid stagger-children" style="margin-top:var(--space-4)">${choices}</ul>
      </div>`,
      rules.playbook.whatsapp, 1, heroStage(PHONE_SCAN, 'Discover your estimate.', 'Intelligent product assessment'));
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

  return page(`${category.label} — Eppic Pawn Shop`, `
    <header>
      <h2>${escapeHtml(shortLabel(category.label))}</h2>
      <p class="lead">Answer honestly — this is a check for you, not a test. Everything is confirmed in person anyway.</p>
    </header>

    ${options.error ? `<p class="verification-banner" role="alert">${escapeHtml(options.error)}</p>` : ''}
    <form method="post" action="/apply" class="card">
      <input type="hidden" name="category" value="${escapeHtml(category.slug)}">
      ${variant ? `<input type="hidden" name="variant" value="${escapeHtml(variant)}">` : ''}

      <div class="input-group">
        <label class="input-label" for="description">What is it, exactly?</label>
        <input class="input" type="text" id="description" name="description" maxlength="160"
               placeholder="${escapeHtml(exampleFor(category.slug).placeholder)}" autocomplete="off" value="${escapeHtml(options.description ?? '')}">
        <p class="muted" style="margin-top:var(--space-2)">${escapeHtml(exampleFor(category.slug).hint)}</p>
      </div>

      ${fields}
      <button class="btn btn-primary" type="submit">${ESTIMATE_BUTTON}</button>
    </form>

    <p class="muted">We don't ask for your name or number here, and nothing you enter is an application.</p>`,
    rules.playbook.whatsapp, 2, heroStage(PHONE_SCAN, 'Discover your estimate.', 'Intelligent product assessment'));
}

export function outcomePage(
  outcome: PrecheckOutcome,
  whatsapp: string,
  ownerLabel: string,
  precheckId?: string,
): string {
  const link = whatsappLink(whatsapp, outcome.whatsappText);

  if (outcome.status === 'not-accepted') {
    return page('We cannot take that — Eppic Pawn Shop', `
      <header><h1>${escapeHtml(outcome.headline)}</h1></header>
      <div class="verification-banner" role="alert">
        ${outcome.notes.map((note) => `<p>${escapeHtml(note)}</p>`).join('')}
      </div>
      <a class="btn btn-secondary" href="/apply">Check something else</a>`, whatsapp, 1);
  }

  return page('Your estimate — Eppic Pawn Shop', `
    <header>
      <h1>${escapeHtml(outcome.headline)}</h1>
    </header>

    ${outcome.quote?.belowMinimum ? tooSmallCard(outcome.quote) : outcome.quote ? quoteCard(outcome.quote) : noQuoteCard(ownerLabel)}

    ${outcome.quote?.belowMinimum ? '' : verificationBanner(ownerLabel)}

    ${/*
       * The choice sits directly under the figures, not at the foot of the
       * page. Everything below it — what to bring, what they were unsure
       * about, what gets checked in person — is useful and none of it should
       * stand between seeing a number and acting on it. Codex's website
       * audit, finding F: "the quote is too long before the next action."
       */ ''}
    ${chooseOrMessage(outcome, link, whatsapp, precheckId)}

    ${
      outcome.notes.length
        ? `<div class="card">
             <h2>Worth knowing first</h2>
             <ul class="plain">${outcome.notes.map((note) => `<li class="warn">${escapeHtml(note)}</li>`).join('')}</ul>
           </div>`
        : ''
    }

    <div class="card">
      <h2>Bring with you</h2>
      <ul class="plain">${outcome.bring.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul>
    </div>

    ${
      outcome.weWillCheck.length
        ? `<div class="card">
             <h2>You weren't sure about ${outcome.weWillCheck.length === 1 ? 'one thing' : `${outcome.weWillCheck.length} things`} — that's fine</h2>
             <p class="muted">Here is where to look, if you want to. If you still can't tell, bring the
             item anyway: we check ${outcome.weWillCheck.length === 1 ? 'it' : 'these'} ourselves when you come in. The estimate above stands,
             and ${escapeHtml(ownerLabel)} gives you the firm amount once ${outcome.weWillCheck.length === 1 ? 'that is' : 'those are'} checked.</p>
             <ul class="plain">${outcome.weWillCheck
               .map((entry) => `<li><strong>${escapeHtml(entry.question)}</strong>${
                 entry.howToCheck ? `<br><span class="muted">${escapeHtml(entry.howToCheck)}</span>` : ''
               }</li>`)
               .join('')}</ul>
           </div>`
        : ''
    }

    ${
      outcome.verifiedInPerson.length
        ? `<div class="card">
             <h2>Checked when you bring it in</h2>
             <ul class="plain">${outcome.verifiedInPerson.map((check) => `<li>${escapeHtml(check)}</li>`).join('')}</ul>
           </div>`
        : ''
    }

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
    whatsapp, 4);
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
 * With no figure to choose between — below the minimum, or no estimate at all
 * — there is nothing to decide, so it stays a plain WhatsApp link rather than
 * asking somebody to "choose" between one option and none.
 */
function chooseOrMessage(
  outcome: PrecheckOutcome,
  link: string,
  whatsapp: string,
  precheckId?: string,
): string {
  const quote = outcome.quote;
  if (!quote || quote.belowMinimum || !precheckId) {
    return `<a class="btn btn-primary" href="${escapeHtml(link)}">Continue on WhatsApp</a>
    <p class="muted" style="text-align:center;margin-top:var(--space-3)">or message ${escapeHtml(whatsapp)}</p>`;
  }

  const option = (value: string, label: string, note: string, amountCents: number, style: string) =>
    `<form method="post" action="/continue" style="margin:0">
      <input type="hidden" name="precheck" value="${escapeHtml(precheckId)}">
      <input type="hidden" name="option" value="${value}">
      <button class="btn ${style}" type="submit">${label} &mdash; ${escapeHtml(formatAmount(amountCents))}</button>
      <p class="muted" style="text-align:center;margin:var(--space-2) 0 var(--space-4)">${note}</p>
    </form>`;

  return `<div class="card" id="choose">
      <h2>Which would you like?</h2>
      <p class="muted" style="margin-bottom:var(--space-4)">Pick one to carry on. We will ask for your name and
      number on the next screen — nothing before that.</p>
      ${option('pawn', 'Pawn it, keep it', 'A loan against the item. Pay it back with interest and the item is yours again.', quote.loanCents, 'btn-primary')}
      ${option('sell', 'Sell it outright', 'More cash now, and the item becomes ours.', quote.buyNowCents, 'btn-success')}
    </div>
    <p class="muted" style="text-align:center">Not sure yet? <a href="${escapeHtml(link)}">Ask on WhatsApp</a>
    or message ${escapeHtml(whatsapp)}.</p>`;
}

/**
 * The sign-up, which exists only because somebody chose a figure.
 *
 * Two fields. Not Google: a Google account hands back an email address, and
 * every single thing this shop does afterwards happens on WhatsApp — the
 * approval, the questions, the photos, the reminders, the signing link. An
 * email is the one identifier the business cannot use.
 */
export function signUpPage(
  itemLabel: string,
  precheckId: string,
  option: 'pawn' | 'sell',
  amountCents: number,
  whatsapp: string,
  error?: string,
): string {
  const what = option === 'pawn' ? 'a loan against' : 'to sell';
  return page('Your details — Eppic Pawn Shop', `
    <header>
      <h1>Nearly there</h1>
      <p class="lead">You chose ${what} your ${escapeHtml(itemLabel)} at about
      ${escapeHtml(formatAmount(amountCents))}. We need two things to carry on.</p>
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
        <label class="input-label" for="phone">Your WhatsApp number</label>
        <input class="input" type="tel" id="phone" name="phone" required maxlength="24" autocomplete="tel"
               inputmode="tel" placeholder="081 123 4567">
        <p class="muted">This is where ${escapeHtml(whatsapp)} will reply to you. We do not call and we do
        not pass it on.</p>
      </div>

      <button class="btn btn-primary" type="submit">Continue &rarr;</button>
    </form>

    <p class="muted" style="text-align:center">No password, and no account to remember. Your number is how we
    find you again.</p>`,
    whatsapp, 4);
}

/** Chosen, details taken, and the last step is their own first message. */
export function leadThanksPage(
  name: string,
  option: 'pawn' | 'sell',
  amountCents: number,
  link: string,
  whatsapp: string,
  ownerLabel: string,
): string {
  return page('Thank you — Eppic Pawn Shop', `
    <header>
      <h1>Thanks, ${escapeHtml(name.split(/\s+/)[0] ?? name)}</h1>
      <p class="lead">We have your ${option === 'pawn' ? 'loan' : 'sale'} enquiry at about
      ${escapeHtml(formatAmount(amountCents))}, and ${escapeHtml(ownerLabel)} will see it.</p>
    </header>

    <div class="card">
      <h2>One more tap</h2>
      <p>Send us the message below and we can start straight away — we will ask for a few photos and the
      details of the item, then ${escapeHtml(ownerLabel)} confirms your figure.</p>
      <p class="muted">The amount above is still an estimate. Nobody has seen your item yet, and the firm
      figure comes after it has been checked at the shop.</p>
    </div>

    <a class="btn btn-primary" href="${escapeHtml(link)}">Open WhatsApp</a>
    <p class="muted" style="text-align:center;margin-top:var(--space-3)">or message ${escapeHtml(whatsapp)}
    yourself &mdash; we have your number either way.</p>`,
    whatsapp, 4);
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

  return page('Shop — Eppic Pawn Shop', `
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
export function collectionPage(rules: Rules): string {
  const service = rules.playbook.collectionService;
  const owner = rules.playbook.ownerLabel;
  const whatsapp = rules.playbook.whatsapp;
  const text = `Hello, I would like to ask about collection. I have an item at home and cannot bring it in.`;

  return page('Collection — Eppic Pawn Shop', `
    <div class="card card-highlight">
      <span class="label">Collection fee</span>
      <div class="price-display price-large price-accent" style="margin:var(--space-2) 0">
        ${escapeHtml(formatAmount(service.feeCents))}
      </div>
      <p class="muted">Agreed with you before anyone sets off — never asked for at your door.</p>
    </div>

    <div class="card">
      <h2>What we can fetch</h2>
      <ul class="plain">
        <li>${escapeHtml(service.largestItem)}</li>
        <li>Phones, laptops, consoles and smaller televisions are straightforward.</li>
        ${service.vehiclesExcluded ? '<li class="warn">Vehicles cannot be collected — you bring those in yourself.</li>' : ''}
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
    <a href="/">Get a free estimate first</a>.</p>`,
    whatsapp, undefined, heroStage(COLLECTION_VAN, 'We come to you.', 'Convenient item collection'));
}

/**
 * The figures. Every one of them is labelled an estimate, and the pawn loan is
 * marked as the better deal only in the sense the design intends — more cash
 * kept, since the item comes back.
 */
function quoteCard(quote: PrecheckQuote): string {
  return `<div class="card card-highlight">
    <span class="label">Estimated pawn loan</span>
    <div class="price-display price-large price-accent" style="margin:var(--space-2) 0 var(--space-6)">
      ${escapeHtml(formatAmount(quote.loanCents))}
    </div>

    <div class="price-row">
      <span class="label">Market value</span>
      <strong class="dim">${escapeHtml(formatAmount(quote.marketValueCents))}</strong>
    </div>
    <div class="price-row">
      <span class="label">Assessed value</span>
      <strong class="dim">${escapeHtml(formatAmount(quote.assessedValueCents))}</strong>
    </div>
    <div class="price-row">
      <span class="label">Pawn loan<span class="badge">Keep it</span></span>
      <strong class="price-accent">${escapeHtml(formatAmount(quote.loanCents))}</strong>
    </div>
    <div class="price-row">
      <span class="label">We buy it outright<span class="badge">Most cash</span></span>
      <strong class="price-success">${escapeHtml(formatAmount(quote.buyNowCents))}</strong>
    </div>

    <p class="muted" style="margin-top:var(--space-5)">
      Pawn it and you pay the loan back with interest and keep the item. Sell it outright and you get more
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
    <p class="muted" style="margin-top:var(--space-4)">If you have something worth more — a car,
      a laptop, a newer phone — we would be glad to look at that instead.</p>
  </div>`;
}

function noQuoteCard(ownerLabel: string): string {
  return `<div class="card">
    <h2>${escapeHtml(capitalise(ownerLabel))} will work out your figure</h2>
    <p class="lead" style="margin-top:var(--space-3)">We could not price this one automatically — send it over on
    WhatsApp with a photo and you will get a figure back.</p>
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
