/**
 * The three pages Meta requires before an app can be published: a privacy
 * policy, terms of service, and a route for customers to ask for their data
 * to be deleted.
 *
 * **Every factual claim here was checked against the code**, because a
 * privacy policy that describes a system the shop does not actually run is
 * worse than none: it is a published promise nobody is keeping. What was
 * verified, and what it changed:
 *
 *  - **What reaches the AI provider, exactly.** Since December 2026 the
 *    WhatsApp conversation is read by the AI (`brain/`): the text of the
 *    customer's messages, their first name if they gave it, photographs of
 *    the item, and voice notes for transcription. Withheld in code: phone
 *    numbers and any long number (ID numbers, IMEIs) are removed from the
 *    text by `brain/guard.ts` `redactForAi`; photographs taken when a
 *    document is being asked for (ID, proof of ownership, police
 *    declaration) and every PDF are never sent (`router.ts` `#understand`);
 *    signatures, loan and payment records are never sent. Requests carry
 *    `store: false`. The valuation (`valuator/prompt.ts`) still receives only
 *    the category, the description and the shop's own price corrections.
 *  - **There is no delete button, and this file does not pretend there is.**
 *    Nothing in the codebase deletes a customer: there is no `DELETE FROM`
 *    anywhere, and the ledger has triggers that abort deletion outright
 *    ("ledger entries cannot be deleted — post a reversing entry instead").
 *    So the deletion page describes a request handled by a person, with a
 *    real limit named, rather than an automated erasure that does not exist.
 *  - **The one thing deleted automatically is enquiry photographs**, since
 *    December 2026 (`store/retention.ts`, playbook section 9): the image
 *    files of an enquiry that went quiet for the playbook's number of days
 *    with no signed contract. Their records and the details read from them
 *    stay. The pages state the number only when the playbook gives one.
 *  - **ID photographs and signatures are encrypted at rest** with AES-256-GCM
 *    (`store/media.ts`), under a key held outside the database. Stated,
 *    because it is unusually good and it is true.
 *  - **A valuation is never final.** Enforced in code at two gates, so the
 *    terms can say it without qualification.
 *
 * These pages are public and unauthenticated by design — Meta's reviewer
 * fetches them with no credentials — so they contain no customer data and
 * nothing that identifies an individual.
 */

import { escapeHtml } from '../html.ts';
import { BUSINESS, businessAddress } from '../contract/document.ts';
import type { Rules } from '../playbook/index.ts';
import { THEME } from './theme.ts';
import { FAVICON, whatsappAnchor } from './pages.ts';

/** Where a customer or a regulator writes to. */
export const CONTACT_EMAIL = 'mwatileinvestments@gmail.com';

/**
 * The date these pages last changed in substance. Updated by hand, on
 * purpose: a policy page that silently claims to be current because it was
 * rendered today is a lie told by a template.
 */
export const LAST_UPDATED = '5 December 2026';

function legalPage(title: string, intro: string, body: string, whatsapp: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)} — ${escapeHtml(BUSINESS.tradingAs)}</title>
<meta name="description" content="${escapeHtml(title)} for ${escapeHtml(BUSINESS.tradingAs)}, ${escapeHtml(BUSINESS.place)}.">
<link rel="icon" href="${FAVICON}">
<meta name="color-scheme" content="dark">
<style>${THEME}
  .legal{max-width:46rem;margin:0 auto}
  .legal h2{margin-top:var(--space-7)}
  .legal h3{margin-top:var(--space-5);font-size:1rem;color:var(--accent-gold)}
  .legal p,.legal li{line-height:1.65;color:var(--text-secondary)}
  .legal li{margin:var(--space-2) 0}
  .legal a{color:var(--accent-gold)}
  .legal .meta{color:var(--text-muted);font-size:.875rem}
  .legal table{width:100%;border-collapse:collapse;margin:var(--space-4) 0}
  .legal th,.legal td{text-align:left;padding:var(--space-3);border-bottom:1px solid var(--border-subtle);
    vertical-align:top;font-size:.9375rem}
  .legal th{color:var(--text-primary);font-weight:600}
  .legal nav{display:flex;gap:var(--space-4);flex-wrap:wrap;margin-top:var(--space-6);
    padding-top:var(--space-5);border-top:1px solid var(--border-subtle)}
</style>
</head>
<body><div class="container legal">
  <header>
    <span class="label">${escapeHtml(BUSINESS.tradingAs)} &middot; ${escapeHtml(BUSINESS.place)}</span>
    <h1>${escapeHtml(title)}</h1>
    <p class="lead">${intro}</p>
    <p class="meta">Last updated ${escapeHtml(LAST_UPDATED)}</p>
  </header>
  ${body}
  <nav>
    <a href="/">Home</a>
    <a href="/privacy">Privacy</a>
    <a href="/terms">Terms</a>
    <a href="/data-deletion">Delete my data</a>
  </nav>
  <footer>${escapeHtml(BUSINESS.name)} t/a ${escapeHtml(BUSINESS.tradingAs)} &middot; ${escapeHtml(BUSINESS.place)}<br>
  WhatsApp ${whatsappAnchor(whatsapp)} &middot; <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a></footer>
</div></body>
</html>`;
}

/**
 * What happens to enquiry photographs — said only because the code does it
 * (`store/retention.ts`), with the number read from the playbook. With no
 * number there, nothing is deleted automatically, and the page says nothing
 * it cannot keep.
 */
function photoRetention(rules: Rules): string {
  const days = rules.playbook.enquiryPhotoDays;
  if (days === null) return '';
  return `<p><strong>Photographs and documents from an enquiry are deleted automatically.</strong>
    If ${days} days pass with no messages between us and no loan agreement has been signed,
    we delete the photographs and documents you sent for that enquiry, including any ID
    photograph. We keep only a note that they were sent, and the item details we read from
    them, such as the model, storage or battery health. If you sign a loan agreement, your ID
    and item photographs are kept with the loan record, as the law requires.</p>`;
}

export function privacyPage(rules: Rules): string {
  const whatsapp = rules.playbook.whatsapp;
  return legalPage(
    'Privacy Policy',
    `How ${escapeHtml(BUSINESS.tradingAs)} handles your information when you message us on WhatsApp or use our website.`,
    `
    <div class="card">
      <p>We are a pawnbroker in ${escapeHtml(BUSINESS.place)}. We lend money against items
      people bring in, and we buy items outright. To do that we have to know who you are and what
      the item is. This page says exactly what we collect, who else sees it, and what you can ask
      us to do about it.</p>
      <p>We are ${escapeHtml(BUSINESS.name)}, trading as ${escapeHtml(BUSINESS.tradingAs)}, and we
      are the ones responsible for the information described here. Write to
      <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a> about anything on this page.</p>
    </div>

    <h2>What we collect</h2>

    <table>
      <tr><th>Information</th><th>Why we have it</th></tr>
      <tr><td>Your WhatsApp phone number</td><td>It is how we reply to you, and how we recognise
        you next time. It arrives automatically when you message us.</td></tr>
      <tr><td>Your name</td><td>You tell us. It goes on the loan agreement.</td></tr>
      <tr><td>Your identity number and a photograph of your ID</td><td>Required before we can
        lend against an item. We have to be able to show who we dealt with.</td></tr>
      <tr><td>Photographs of your item</td><td>So the item can be assessed, and so there is a
        record of its condition when you handed it over.</td></tr>
      <tr><td>What you tell us about the item</td><td>Model, storage, battery health, damage,
        accessories, proof of ownership.</td></tr>
      <tr><td>Your messages to us</td><td>The conversation is kept so staff can pick up where the
        agent left off, and so there is a record of what was agreed.</td></tr>
      <tr><td>Your signature</td><td>Drawn on your phone when you sign the loan agreement.</td></tr>
      <tr><td>Your ownership declaration</td><td>If you sign one on our website: the name you
        typed, the date and time, and your phone number, as a record of what you declared.</td></tr>
      <tr><td>Loan and payment records</td><td>Amounts, dates, repayments, extensions. This is our
        accounting record.</td></tr>
    </table>

    <p>If you only use the website to check what an item is worth, you do not have to tell us who
    you are: no name, no ID. We record the category, your description of the item and the answers
    you give about its condition and accessories. Two things are optional:</p>
    <ul>
      <li><strong>Photographs of the item.</strong> A member of our team may look at them to check
      your figure, and they are sent to that person over WhatsApp.${rules.playbook.enquiryPhotoDays !== null ? ` Our own copies are deleted automatically after ${rules.playbook.enquiryPhotoDays} days, once your figure has been reviewed.` : ''}</li>
      <li><strong>Your WhatsApp number</strong>, if you ask us to send the result there. It is kept
      with that value check, and you can ask us to delete it.</li>
    </ul>
    <p>You are only asked for your name, number and email if you choose one of the figures and
    decide to go ahead.</p>

    <h2>WhatsApp</h2>

    <p>Our agent runs on the WhatsApp Business Platform, which is operated by Meta. When you
    message us, Meta carries that message and holds it on their systems under
    <a href="https://www.whatsapp.com/legal/privacy-policy">their own privacy policy</a>, which
    we do not control.</p>

    <p>Two things worth knowing:</p>
    <ul>
      <li>Messages between you and our business number are <strong>not</strong> protected by the
      end-to-end encryption of ordinary personal WhatsApp chats. A business number works
      differently, and we can read and store what you send us.</li>
      <li>Photographs you send on WhatsApp are downloaded to our own server and kept there. We do
      not rely on WhatsApp to store them for us.</li>
    </ul>

    <h2>AI-assisted valuations, and what the AI is told</h2>

    <p>We use an artificial-intelligence service for two things: to understand your WhatsApp
    messages so our assistant can reply sensibly, and to help estimate what an item is worth
    second-hand. It is worth being precise about what that service receives:</p>

    <ul>
      <li><strong>To understand your messages, it is sent</strong> the text of your WhatsApp
      conversation with us, your first name if you have told us it, photographs of the item
      you send us (for example the screen, the label or the dashboard), and your voice notes so
      they can be turned into text.</li>
      <li><strong>To estimate a value, it is sent</strong> the category of item and its
      description — for example "iPhone 13 Pro, 256GB, good condition, 89% battery health" — and
      recent prices our own shop has paid for similar items.</li>
      <li><strong>It is not sent</strong> your phone number, your identity number, your ID
      photograph or any other document we ask you for (proof of ownership, a police
      declaration), any PDF, your signature, or any of your loan or payment records. Long numbers
      such as ID numbers and IMEIs are removed from your messages before they are sent.</li>
      <li>We ask the provider not to keep these requests for its own use, and it is not
      allowed to use them to train its models.</li>
    </ul>

    <p>The AI's answer is a suggestion about market value and nothing more. It does not decide
    whether we accept your item, and it does not set the amount we lend — see our
    <a href="/terms">Terms of Service</a>.</p>

    <h2>Who else sees your information</h2>

    <table>
      <tr><th>Who</th><th>What they get</th></tr>
      <tr><td>Meta (WhatsApp Business Platform)</td><td>Your messages and your phone number,
        because they carry them.</td></tr>
      <tr><td>Our AI provider (currently OpenAI)</td><td>Your WhatsApp messages, first name,
        item photographs and voice notes, and your item's description, as set out above. Never
        your phone number, ID or other documents, signature or loan records.</td></tr>
      <tr><td>Our hosting provider</td><td>They run the server our system sits on, so the
        encrypted data is physically stored on their infrastructure.</td></tr>
      <tr><td>Our staff</td><td>One member of staff inspects items. They can see your record and
        your item. They cannot approve or change any amount of money.</td></tr>
    </table>

    <p>We do not sell your information. We do not share it for advertising. We do not pass it to
    anybody else unless the law requires it — for example a lawful request from the Namibian
    Police in relation to a stolen item, which is a normal part of pawnbroking.</p>

    <h2>How it is kept</h2>

    <ul>
      <li><strong>Your ID photograph and your signature are encrypted</strong> on our server using
      AES-256-GCM, with the key held separately from the database. Someone who obtained a copy of
      our database alone could not read them.</li>
      <li>Only authorised members of our team can reach the system, each through their own
      revocable link. There are no shared passwords.</li>
      <li>Every time somebody looks up a customer record or decides an amount, that is written to
      an audit log with their name against it.</li>
      <li>Our website pages load nothing from anywhere else — no advertising, no analytics, no
      tracking scripts, no third-party fonts. There are no cookies that follow you.</li>
    </ul>

    <p>We should be honest about the limit of all this: we are a small business, not a bank. We
    take the care described above seriously, but no system is guaranteed against every attack.</p>

    <h2>How long we keep it</h2>

    <p>Loan and payment records are our accounting records, and we keep them for as long as
    Namibian tax and company law requires us to — which is a matter of years, not months, and
    applies even after your loan is settled and your item returned.</p>

    ${photoRetention(rules)}

    <p>We keep our WhatsApp conversation with you as our record of what was said, including
    any details read from your photographs. You can ask us to delete it — see
    <a href="/data-deletion">Delete My Data</a>.</p>

    <h2>Your rights, and how to use them</h2>

    <p>You can ask us to show you what we hold about you, correct anything wrong, or delete what
    we are not legally required to keep. The <a href="/data-deletion">Delete My Data</a> page
    explains how, and is honest about what we cannot delete and why.</p>

    <h2>Children</h2>

    <p>We do not lend to anyone under 18 and we do not knowingly collect information about
    children. If you believe we hold information about a child, write to us and we will remove
    what we are not required to keep.</p>

    <h2>Changes to this policy</h2>

    <p>If we change how we handle information we will update this page and change the date at the
    top. We will not quietly broaden what we do with information we already hold.</p>

    <h2>Contact</h2>

    <div class="card">
      <p><strong>${escapeHtml(BUSINESS.name)}</strong> t/a ${escapeHtml(BUSINESS.tradingAs)}<br>
      ${escapeHtml(businessAddress(rules))}<br>
      Email: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a><br>
      WhatsApp: ${escapeHtml(whatsapp)}</p>
    </div>`,
    whatsapp,
  );
}

export function termsPage(rules: Rules): string {
  const whatsapp = rules.playbook.whatsapp;
  return legalPage(
    'Terms of Service',
    `The terms on which you use the ${escapeHtml(BUSINESS.tradingAs)} website and WhatsApp service.`,
    `
    <div class="card">
      <p>These terms cover the <em>website and the WhatsApp service</em> — the part where you ask
      what something is worth and send us details. The loan itself is governed by the written
      agreement you sign, not by this page. Where the two differ, the signed agreement wins.</p>
    </div>

    <h2>What this service does</h2>

    <p>${escapeHtml(BUSINESS.tradingAs)} is a pawnbroker in ${escapeHtml(BUSINESS.place)}. Through
    this service you can describe an item, send photographs, get an estimate of what we might
    lend or pay, and start an application. Nothing here completes a loan.</p>

    <h2>Every valuation is an estimate, not an offer</h2>

    <div class="card card-highlight">
      <p><strong>Any figure you see before you come into the shop is an estimate.</strong> It is
      produced partly by an automated system working from your own description of the item, it has
      not been checked by a person, and nobody has seen the item.</p>
      <p>An estimate is not an offer, does not bind us, and can change — up or down — once the
      item is in front of us.</p>
    </div>

    <p>How a figure actually becomes real:</p>

    <ol>
      <li>You describe the item. An estimate is produced and clearly labelled as one.</li>
      <li><strong>Our team reviews it.</strong> No amount is confirmed to you until we have. This
      is not a formality and there is no automatic approval — the system cannot complete a deal
      on its own, by design.</li>
      <li>You bring the item in and we examine it physically.</li>
      <li><strong>The amount can change after that examination</strong>, and we will tell you the
      new figure and why before you sign anything. You are free to decline and take your item
      home.</li>
      <li>Only once the item has been received and checked can the agreement be signed.</li>
    </ol>

    <p>Put plainly: the AI helps us form a view about market value. It does not decide whether we
    accept your item and it does not set what we pay. A person does, every time.</p>

    <h2>What we ask of you</h2>

    <ul>
      <li><strong>The item must be yours to pawn.</strong> You must be the owner, and able to show
      it. We will ask for proof of ownership, and where there is none, a police declaration.</li>
      <li>Describe the item honestly. An estimate based on a wrong description is worthless to
      both of us, and a serious misrepresentation will end the application.</li>
      <li>Do not send us somebody else's documents or photographs.</li>
      <li>Please do not send identity numbers, PINs or passwords in a free-text message. Where we
      need them we will ask for them specifically.</li>
      <li>You must be 18 or older.</li>
    </ul>

    <h2>What we may refuse</h2>

    <p>We can decline any item or application, and we do not have to give a reason — though we
    usually will. We will decline where ownership cannot be established, where an item appears to
    be stolen or still financed, where it cannot be resold safely, or where the amount involved is
    below the minimum we work with.</p>

    <p>If we have reason to think an item is stolen we may report it, which is both lawful and
    expected of a pawnbroker.</p>

    <h2>Availability</h2>

    <p>This is a small business running a small service. It can be unavailable, messages can be
    delayed, and automated replies can be wrong or stop entirely. If something matters, come into
    the shop or message us and wait for a person. Nothing here is an emergency service.</p>

    <h2>Our responsibility</h2>

    <p>We stand behind the agreements we sign and the items in our care. We cannot be responsible
    for losses arising from an estimate that turned out to be different from the final figure,
    since an estimate is labelled as one throughout, or for problems with WhatsApp or the internet,
    which are not ours to fix.</p>

    <h2>Your information</h2>

    <p>Set out in our <a href="/privacy">Privacy Policy</a>, including what the AI is and is not
    told. You can ask us to delete what we are not legally required to keep — see
    <a href="/data-deletion">Delete My Data</a>.</p>

    <h2>Governing law</h2>

    <p>These terms are governed by the laws of the Republic of Namibia.</p>

    <h2>Contact</h2>

    <div class="card">
      <p><strong>${escapeHtml(BUSINESS.name)}</strong> t/a ${escapeHtml(BUSINESS.tradingAs)}<br>
      ${escapeHtml(businessAddress(rules))}<br>
      Email: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a><br>
      WhatsApp: ${escapeHtml(whatsapp)}</p>
    </div>`,
    whatsapp,
  );
}

export function dataDeletionPage(rules: Rules): string {
  const whatsapp = rules.playbook.whatsapp;
  return legalPage(
    'Delete My Data',
    'How to ask us to delete your personal information, and what we are not allowed to delete.',
    `
    <div class="card">
      <p>You can ask us to delete the personal information we hold about you. This page tells you
      how, what happens next, and — because it would be dishonest not to — which records we
      cannot delete and why.</p>
    </div>

    <h2>How to ask</h2>

    <p>Two ways. Either is fine:</p>

    <div class="card">
      <h3>By email</h3>
      <p>Write to <a href="mailto:${CONTACT_EMAIL}?subject=Data%20deletion%20request">${CONTACT_EMAIL}</a>
      with the subject <strong>Data deletion request</strong>.</p>
      <p>Please include the phone number you messaged us from, so we can find your records. We may
      ask you one or two questions to confirm you are the person the records belong to — we are not
      going to delete somebody's records because an email asked us to.</p>
    </div>

    <div class="card">
      <h3>On WhatsApp</h3>
      <p>Message <strong>${escapeHtml(whatsapp)}</strong> and say you want your data deleted. It
      will reach our team.</p>
    </div>

    <h2>What happens</h2>

    <ol>
      <li>We confirm we have received your request, normally within a few working days.</li>
      <li>We check which of your records we are free to delete and which the law requires us to
      keep.</li>
      <li>We delete what we can, and <strong>tell you specifically what we have kept and why</strong>.</li>
    </ol>

    <p>To be straightforward with you: this is done by a person, not by a button on this page. We
    are a small shop and there is no automated deletion system. That means it takes a few days
    rather than seconds, and it also means a real person checks it rather than a script deleting
    the wrong records.</p>

    <h2>What we will delete</h2>

    <ul>
      <li>Your photographs of an item, where no loan went ahead.${rules.playbook.enquiryPhotoDays !== null ? ` These are deleted automatically ${rules.playbook.enquiryPhotoDays} days after our conversation goes quiet, so you may not need to ask.` : ''}</li>
      <li>Your ID photograph, where no loan went ahead.</li>
      <li>Your WhatsApp conversation with us.</li>
      <li>Enquiries and website valuation checks that did not become a transaction.</li>
      <li>Your name and contact details, where you have no active loan and no loan history we
      are required to keep.</li>
    </ul>

    <h2>What we cannot delete, and why</h2>

    <div class="card card-highlight">
      <p><strong>Records of completed loans.</strong> If we have lent you money, that transaction is
      part of our accounting records. Namibian tax and company law requires a business to keep its
      financial records for a period of years, and we are not permitted to delete them on request
      — any more than a bank could delete your account history because you asked.</p>
      <p>This covers the loan amount, the dates, the interest, the repayments, the item it was
      secured on, and the signed agreement itself.</p>
    </div>

    <p>Two further honest limits:</p>

    <ul>
      <li><strong>An active loan cannot be deleted.</strong> While your item is with us and the loan
      is outstanding, those records are the only proof of what we owe each other — including your
      right to get your item back. Deleting them would harm you more than us. Once the loan is
      settled, the accounting-retention rule above applies.</li>
      <li><strong>Messages already delivered through WhatsApp.</strong> Meta holds its own copy of
      messages on its own systems and under its own policy. We can delete our copy; we cannot
      delete theirs. To deal with that, use WhatsApp's own privacy controls.</li>
    </ul>

    <p>When the retention period for a loan record ends, we are no longer required to keep it.</p>

    <h2>Other things you can ask for</h2>

    <ul>
      <li><strong>A copy of what we hold.</strong> Ask, and we will put it together for you.</li>
      <li><strong>A correction.</strong> If we have your name, number or an item detail wrong, tell
      us and we will fix it. Where a correction affects an accounting record we add the correction
      rather than overwriting the original, so the history stays honest.</li>
      <li><strong>Stop messaging me.</strong> Say so and we will stop, apart from anything we are
      obliged to tell you about an active loan.</li>
    </ul>

    <h2>If you are not satisfied</h2>

    <p>Write to our team at <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a> and say so
    plainly. We would far rather sort it out directly.</p>

    <h2>Contact</h2>

    <div class="card">
      <p><strong>${escapeHtml(BUSINESS.name)}</strong> t/a ${escapeHtml(BUSINESS.tradingAs)}<br>
      ${escapeHtml(businessAddress(rules))}<br>
      Email: <a href="mailto:${CONTACT_EMAIL}">${CONTACT_EMAIL}</a><br>
      WhatsApp: ${escapeHtml(whatsapp)}</p>
    </div>`,
    whatsapp,
  );
}
