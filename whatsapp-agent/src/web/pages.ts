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
import { THEME, iconFor } from './theme.ts';
import { whatsappLink, type PrecheckOutcome, type PrecheckQuote } from './precheck.ts';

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

export function page(title: string, body: string, whatsapp: string, step?: number): string {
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
${step ? stepBar(step) : ''}
${body}
<footer>${escapeHtml(BUSINESS.name)} t/a ${escapeHtml(BUSINESS.tradingAs)} · ${escapeHtml(BUSINESS.place)}<br>
WhatsApp ${escapeHtml(whatsapp)}<br>
<a href="/application/login">Return to application</a><br><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/data-deletion">Delete my data</a></footer>
</div></body>
</html>`;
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
        <span class="category-icon">${iconFor(category.slug)}</span>
        <span class="category-name">${escapeHtml(shortLabel(category.label))}</span>
      </a></li>`,
    )
    .join('');

  return page(`${BUSINESS.tradingAs} — cash against your item, in Windhoek`, `
    <header>
      <span class="label">${escapeHtml(BUSINESS.tradingAs)} &middot; ${escapeHtml(BUSINESS.place)}</span>
      <h1>What is your item worth?</h1>
      <p class="lead">Check its estimated second-hand market value, what you could borrow against it,
      and what we could offer to buy it outright. No name or number needed for an estimate.</p>
      <a class="btn btn-primary" href="/apply">Check my item’s value</a>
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
        <li>${escapeHtml(capitalise(rules.playbook.ownerLabel))} reviews a preliminary best-case estimate based on the available second-hand market data.</li>
        <li>Continue on this website, or choose WhatsApp if you prefer.</li><li>Bring the item in, or arrange a confirmed visit. Staff check ownership and inspect it before the manager approves the final amount.</li>
        <li>Once it is checked and accepted, you sign on your phone and take the cash.</li>
      </ul>
    </div>

    <div class="card">
      <h2>Visit us—or request assistance at home</h2><p class="lead">${escapeHtml(rules.playbook.website.homeAssistance)}</p><p>Contact us to confirm store directions, opening hours or a home visit. Address, coverage and appointment details are confirmed by staff.</p><a class="btn btn-secondary" href="/visit">Visit our store</a><a class="btn btn-secondary" href="/visit?type=home">Request a home visit or collection</a>
    </div>

    <a class="btn btn-primary" href="/apply">Get my estimate</a>`, rules.playbook.whatsapp, 1);
}

export function visitPage(rules: Rules, home: boolean): string {
  return page('Visit or collection — Eppic Pawn Shop', `<header><h1>${home ? 'Request assistance at home' : 'Visit our store'}</h1></header><div class="card"><p>${escapeHtml(rules.playbook.website.homeAssistance)}</p><p>Our business is in ${escapeHtml(BUSINESS.place)}. Please confirm the store address, opening hours and directions with staff before travelling. Service areas, appointment availability and collection arrangements must also be confirmed.</p><p><a href="tel:${escapeHtml(rules.playbook.whatsapp.replace(/[^+0-9]/g, ''))}">Call the shop: ${escapeHtml(rules.playbook.whatsapp)}</a>. WhatsApp is optional.</p></div><div class="card"><h2>Continue on this website</h2><p>Check your item's value, choose Pawn or Sell, then select a store visit or request home assistance in your private application. A request does not approve the item, loan, visit or collection. Signing remains subject to receipt, inspection and the manager's release.</p><a class="btn btn-primary" href="/apply">Check my item’s value</a></div>`,rules.playbook.whatsapp);
}

export function chooseCategoryPage(rules: Rules, error?: string): string {
  const categories = rules.categories
    .map(
      (category) => `<li><a class="category-card" href="/apply?category=${encodeURIComponent(category.slug)}">
        <span class="category-icon">${iconFor(category.slug)}</span>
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
    rules.playbook.whatsapp, 1);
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
  const examples: Record<string, string> = {
    cars: 'e.g. 2020 Toyota Corolla 1.6, automatic, 85,000 km, good condition',
    phones: 'e.g. iPhone 15, 128GB, box, 95% battery, no damage',
    laptops: 'e.g. Dell Latitude 5420, Core i5, 16GB RAM, 512GB SSD, good condition',
    tvs: 'e.g. Samsung 55-inch Smart TV, model AU7000, remote included',
    consoles: 'e.g. PS5 disc edition, 825GB, one controller, two games',
  };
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
          <span class="category-icon">${iconFor(category.slug)}</span>
          <span class="category-name">${escapeHtml(group.label)}</span>
        </a></li>`,
      )
      .join('');

    return page(`${category.label} — Eppic Pawn Shop`, `
      <header><h1>${escapeHtml(shortLabel(category.label))}</h1></header>
      <div class="card">
        <h2>Which one is it?</h2>
        <ul class="category-grid stagger-children" style="margin-top:var(--space-4)">${choices}</ul>
      </div>`, rules.playbook.whatsapp, 1);
  }

  const fields = questions
    .map(
      (question, index) => `
      <fieldset>
        <legend>${index + 1}. ${escapeHtml(shorten(question.ask))}</legend>
        <div class="choices">
          ${['yes', 'no', 'not sure']
            .map(
              // Whatever they already chose stays chosen. This used to check
              // "not sure" unconditionally, so a customer corrected on their
              // description — "please add its storage size" — got the form
              // back with all eight answers reset. Re-submitting then recorded
              // "not sure" against questions they had answered yes, which is
              // the shop being told something untrue about the item, not just
              // an annoyance. Falls back to "not sure" only when there is no
              // previous answer, which is the first visit.
              (choice) => `<label><input type="radio" name="${escapeHtml(question.id)}" value="${choice}"${
                choice === (options.answers?.[question.id] ?? 'not sure') ? ' checked' : ''
              }><span>${choice}</span></label>`,
            )
            .join('')}
        </div>
      </fieldset>`,
    )
    .join('');

  return page(`${category.label} — Eppic Pawn Shop`, `
    <header>
      <h1>${escapeHtml(shortLabel(category.label))}</h1>
      <p class="lead">${escapeHtml(guidance[category.slug] ?? 'Tell us the model, specifications and general condition.')} Detailed checks come after you choose to continue.</p>
    </header>

    ${options.error ? `<p class="verification-banner" role="alert">${escapeHtml(options.error)}</p>` : ''}
    <form method="post" action="/apply" class="card" id="estimate-form">
      <input type="hidden" name="category" value="${escapeHtml(category.slug)}">
      ${variant ? `<input type="hidden" name="variant" value="${escapeHtml(variant)}">` : ''}

      <div class="input-group">
        <label class="input-label" for="description">What is it, exactly?</label>
        <input class="input" type="text" id="description" name="description" maxlength="160"
               placeholder="${escapeHtml(examples[category.slug] ?? 'Make, model, specifications and condition')}" aria-describedby="item-example" autocomplete="off" value="${escapeHtml(options.description ?? '')}" required>
        <p class="muted" id="item-example" style="margin-top:var(--space-2)">${escapeHtml(examples[category.slug] ?? 'Include the exact model and condition.')}. The more exact, the closer the estimate.</p>
      </div>

      ${fields}
      <button class="btn btn-primary" type="submit">${ESTIMATE_BUTTON}</button><p id="estimate-loading" role="status" aria-live="polite" hidden>Working out your preliminary estimate… Please keep this page open.</p>
    </form>

    <p class="muted">We don't ask for your name or number here, and nothing you enter is an application.</p>`,
    rules.playbook.whatsapp, 2).replace('</body>', `<script>document.getElementById('estimate-form')?.addEventListener('submit',function(){this.querySelector('button').disabled=true;this.setAttribute('aria-busy','true');document.getElementById('estimate-loading').hidden=false;});window.addEventListener('pageshow',function(){var f=document.getElementById('estimate-form');if(f){f.querySelector('button').disabled=false;f.removeAttribute('aria-busy');document.getElementById('estimate-loading').hidden=true;}});</script></body>`);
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

    <div class="card"><h2>What happens next?</h2><p>Choose pawn or sell to upload documents and answer detailed checks on this website. Staff verify ownership and inspect the item before the manager approves a final amount.</p></div>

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
      phone number and email on the next screen — nothing before that. WhatsApp is optional.</p>
      ${option('pawn', 'Pawn it, keep it', 'A loan against the item. Pay it back with interest and the item is yours again.', quote?.loanCents ?? 0, 'btn-primary')}
      ${option('sell', 'Sell it outright', 'More cash now, and the item becomes ours.', quote?.buyNowCents ?? 0, 'btn-success')}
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
): string {
  const what = option === 'pawn' ? 'a loan against' : 'to sell';
  return page('Your details — Eppic Pawn Shop', `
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
               inputmode="tel" placeholder="081 123 4567">
        <p class="muted">WhatsApp is optional. Staff can contact you about this application.</p>
      </div>

      <div class="input-group"><label class="input-label" for="email">Your email</label><input class="input" type="email" id="email" name="email" required maxlength="254" autocomplete="email"></div><button class="btn btn-primary" type="submit">Continue on website &rarr;</button>
    </form>

    <p class="muted" style="text-align:center">Keep using this browser to return to your private application. Contact details alone do not grant access.</p>`,
    whatsapp, 4);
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
      <span class="label">Estimated outright purchase offer<span class="badge">Most cash</span></span>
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
    <p class="lead" style="margin-top:var(--space-3)">We could not price this one automatically. Continue on this website to upload pictures and request a preliminary estimate. WhatsApp is optional.</p>
  </div>`;
}

/** Section 5H of the design. `role="alert"` per its accessibility section. */
function verificationBanner(ownerLabel: string): string {
  return `<div class="verification-banner" role="alert">
    <span class="verification-icon" aria-hidden="true">&#9888;</span>
    <h2>This is an estimate, not an offer</h2>
    <p class="lead" style="margin-top:var(--space-2)">
      Every figure here is worked out from an automated guess at what the item is worth second-hand. It is
      not a checked selling price, and nobody has seen your item yet. ${escapeHtml(capitalise(ownerLabel))} confirms the final
      amount only after ownership checks, physical inspection and approval — it can go up or down. Earlier figures remain preliminary.
    </p>
  </div>`;
}

/** `Phones (iPhone and Android)` -> `Phones`, for a card that has to fit. */
function shortLabel(label: string): string {
  return label.replace(/\s*\(.*\)$/, '');
}

function shorten(ask: string): string {
  return ask.split('\n')[0]!.replace(/^Can you confirm:\s*/i, '').replace(/\?$/, '');
}
