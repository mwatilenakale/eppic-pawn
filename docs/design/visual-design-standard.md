# The website design standard

**Status: owner-approved, 6 December 2026.**
**Reference implementation: [`eppic-approved-motion.html`](eppic-approved-motion.html).**

That file is the standard. It is kept in the repository permanently and with
its own history (branch `design/approved-motion`, commit `8eb7ef1`). When this
document and that file disagree, the file wins; when the site and the file
disagree, the file wins. It is not inspiration, a mood board or a starting
point — it is the thing the site is measured against.

Open it in a browser before changing anything visual. It has four tabs and
each one is a page of the site.

---

## 1. What was approved

| Tab | Page | Headline | Sub-line | Mark |
|---|---|---|---|---|
| Home | `/` | Unlock your value. | Pawn. Shop. Discover. | A chess pawn in a breathing ring |
| Assessment | `/apply` | Discover your estimate. | Intelligent product assessment | A handset under a sweeping scan line |
| Shop | `/shop` | Find your next favourite. | Quality pre-owned items | Two product cards, one picked out in gold |
| Collection | `/collection` | We come to you. | Convenient item collection | A van arriving on a ground line |

**The stage is for entry pages, not every page.** A page somebody *arrives*
on gets one — `/`, `/apply`, `/shop`, `/collection`, `/visit` (which reuses
the van). A page somebody is already mid-task on does not: the estimate, the
sign-up, the email step and the private application all lead with their own
content, because a decorative header above a figure or a form is in the way.

| Page | Stage | Headline |
|---|---|---|
| `/visit` | Yes, the van | Visit our store. / We come to you. |
| Estimate, sign-up, `/application/*` | No | Their own `<h1>`, their own subject |

**One `<h1>` per page.** Asserted by test. Where there is a stage, the stage
is the `h1` and anything below it is an `h2`; where there is not, the page's
own heading is the `h1`.

The headlines and sub-lines are the approved copy and are used verbatim. On
the landing page the previous headline, *"What is your stuff worth?"*, was
kept directly below the stage as an `<h2>` — it does work the brand line does
not, and nothing was gained by throwing it away.

## 2. The palette

Defined once, in `whatsapp-agent/src/web/theme.ts`, as custom properties.
**Nothing downstream writes a raw hex**, including the illustrations: the SVGs
reference `var(--accent-gold)` and friends, and a test fails the build if a
six-digit hex appears anywhere below `</style>`.

| Token | Value | What it is |
|---|---|---|
| `--accent-gold` | `#f5aa24` | The brand gold |
| `--accent-gold-ring` | `#f5aa2455` | The landing ring's stroke |
| `--accent-gold-deep` | `#c78a28` | The van's shaded flank |
| `--stage-glow` / `--stage-edge` | `#2b2114` / `#101010` | The radial glow, centre and edge |
| `--illus-body` | `#222222` | Device bodies, card fills |
| `--illus-edge` | `#555555` | Unselected card strokes, the ground line |
| `--illus-screen` | `#302619` | The handset's screen |
| `--illus-tyre` / `--illus-rim` | `#111111` / `#777777` | Wheels |

**The gold is `#f5aa24`.** The theme previously used `#f5a623` — three units
of red and one of green away, invisible side by side, and still wrong. Where
the two disagreed the approved file won, and the test that pinned the old
value was updated to the new one rather than the other way round.

## 3. The stage

The page header on all four pages. One element, `.stage`:

- 230px tall on a phone, 280px from 768px up
- `radial-gradient(ellipse at center, var(--stage-glow), var(--stage-edge) 65%)`
  — the glow is painted on the stage itself, not a blurred layer behind it, so
  it costs one paint and no extra compositing
- `1px solid var(--border-stage)`, `border-radius: var(--radius-md)` (12px)
- `overflow: hidden`, so a mark that animates past the edge is clipped rather
  than widening the page
- the art sits in a fixed 150×110 box, which is what holds the reference's
  proportions at every screen width

The headline inside it is a real `<h1 class="stage-title">`, where the
reference used a styled `<div>`. A page needs one heading for a screen reader
and for search; the size and weight are unchanged.

## 4. The motion

Five keyframes, at the reference's own timings and easings. Copied, not
re-derived:

| Selector | Animation | Where |
|---|---|---|
| `.hero` | `emerge 1.2s ease both` | Landing — the mark rises once and stays |
| `.ring` | `pulse 3s infinite` | Landing — the ring breathes, 0.85→1.25 scale, 0.3→1 opacity |
| `.scan` | `scan 2.5s ease-in-out infinite` | Assessment — top 15px→95px→15px |
| `.cardmove` | `float 3s ease-in-out infinite` | Shop — 8px of vertical drift |
| `.parcel` | `arrive 2.8s ease-in-out infinite` | Collection — in from −35px, holds 45–75%, out to +20px |

Everything that moves is `transform` or `opacity` — except the scan line,
which animates `top` because that is what the reference does and it is a
2px element inside a clipped 110px box.

**`@keyframes pulse` belongs to the ring.** The theme had its own `pulse` for
the error banner's warning icon; two keyframes of one name in one stylesheet
is not an error the browser reports — the later definition silently wins for
both. That one is now `banner-pulse`.

**Reduced motion is not an afterthought.** Under
`@media (prefers-reduced-motion: reduce)` every animation is stopped —
verified in a real browser on all four pages, zero elements still moving. The
scan line therefore carries a static `top`, so that stopping it leaves the
line somewhere on the item rather than wherever the flex row happened to put
it with `top: auto`.

## 5. Illustrations

All in `whatsapp-agent/src/web/illustrations.ts`. Inline SVG, no files, no
sprite sheet, no icon font, no network request.

**No emoji.** The category row used to be 🚗 📱 💻 📺 🎮, which meant five
pictures drawn by Apple, Google or Microsoft depending on the visitor's
phone — in their colours, never the shop's gold, and different for everybody.
They are now five line drawings in the same hand as the four marks above. A
test fails the build if any emoji appears on a public page.

Anything new is drawn in this style: 36×36 viewBox, `fill: none`,
`stroke: currentColor`, `stroke-width: 2`, round caps and joins, colour
inherited from the parent so hover and theming work for free.

## 6. Loading and layout

- **Nothing is fetched.** No images, no fonts, no external scripts, no
  iframes, no `@import`, no reference to any outside origin. One HTML document
  with its CSS inlined, and it renders complete. Asserted by test on every
  public page.
  - The one exception is *inline* script: the questions page carries a few
    lines that disable the submit button and show "working out your
    preliminary estimate" while the valuation runs. It is part of the
    document and costs no round trip. The test forbids `<script src=`, not
    `<script`.
- **No horizontal scroll at 390px.** Checked in a real browser, not inferred.
- Touch targets are at least 48px; inputs are 16px so iOS does not zoom on
  focus; zoom is not disabled.
- `:focus-visible` is a 2px gold outline, everywhere.

## 7. Where each thing lives

| File | Holds |
|---|---|
| `docs/design/eppic-approved-motion.html` | The approved reference. Do not edit it to match the site. |
| `whatsapp-agent/src/web/theme.ts` | Every token, the stage, the keyframes, component CSS |
| `whatsapp-agent/src/web/illustrations.ts` | Every drawing, and `heroStage()` |
| `whatsapp-agent/src/web/pages.ts` | The public pages |
| `whatsapp-agent/test/website.test.ts` | The assertions that keep all of the above true |

## 8. What this standard does not license

The look is approved; the rules are not changed by it. In particular:

- **No figure on any page is an offer.** The estimate stays labelled an
  estimate and carries the neutral disclaimer. A prettier page does not make
  a number binding — the owner still approves every one.
- **The shop lists only what may lawfully be sold.** Forfeited, past grace,
  unpaid, authorised by the owner, and photographed. The filter is in
  `sellableItems()`, not in the page.
- **Every fee shown comes from `docs/playbook.md`.** The collection page reads
  its fee and its size ceiling from the document at runtime and throws if they
  are missing. No figure is typed into a page.
