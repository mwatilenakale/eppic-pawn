# Applying the method by domain

The stages are the same everywhere. What you map, what the "states" are, and
what usually goes wrong differ. Read the section that matches the request; a
real project often needs two (an app *and* the campaign that fills it).

## Contents

1. Software, apps and websites
2. Conversational agents (WhatsApp, chat, voice)
3. Business plans and operations
4. Marketing campaigns
5. When domains meet

---

## 1. Software, apps and websites

**States are** screens, records and statuses: `draft → submitted → awaiting
approval → approved → collected`. Map the record's lifecycle, not just the
screens — a screen is where a person sees a state, not the state itself.

**Map:**

- Every entry point (direct link, search, ad, message, QR code, returning
  user). Each should land somewhere that makes sense for where they came from.
- One route per outcome. Two pages that both produce a valuation will drift
  apart and confuse people about which is real.
- Each actor's view: customer, staff, owner. A process with three actors and
  pages for only one of them is missing pages.
- Handoffs between people and systems: who is notified, how, and what they can
  do from the notification.
- Every page or message ends with one clear next action.
- Errors and empty states as first-class states: no results, upload failed,
  session expired, payment declined.

**Check the build against the map**, screen by screen: does a page exist for
every state an actor must act in? Does every label make sense to someone who
has never seen the system? ("Quote" means a price to one person and a citation
to another.)

**Speed is part of the process.** Measure time to first byte, page weight and
the slowest interaction (often an AI or third-party call). A 15-second wait
with no feedback is a step where people leave. Show progress, do slow work
after responding, or make it faster.

**Planning:** walking skeleton first — one thin path from entry to outcome,
working in production, before polishing any stage. Acceptance tests come from
the branches in Stage 3. Decision records for data model, hosting, storage,
and anything else hard to reverse.

**Delivery health:** if the team ships often, DORA's four keys (deployment
frequency, lead time for changes, change failure rate, time to restore) tell
you whether delivery itself is the bottleneck.

---

## 2. Conversational agents (WhatsApp, chat, voice)

A conversation is a process where the customer can type anything at any
moment. Map it as states with expected replies *and* unexpected ones.

**For every state, list:**

- What we just asked, and the replies we expect.
- What people actually send instead: a question back, a price question, a
  photo, a voice note, "hello?", an unrelated topic, a different item, abuse.
- How each reply is answered **and** moved one step toward the goal. Answer the
  question they asked, then return to the step.
- Silence: when do we follow up, how many times, and when does the
  conversation close? Every reminder respects quiet hours and channel rules.
- Handover: when does a human take over, how does the customer know, and how
  does it hand back?

**Language.** Customers see customer words only. Internal checklist wording
("signed out", "MDM", "proof of ownership") must be rewritten before it is
sent. One question per message, or a short numbered list at most. Never ask
again for something they already told you — read the history first.

**Understanding replies.** Interpret what the customer means, not whether it
matches a keyword. A regex that decides meaning from a phrase list will break
on the first customer who says it differently. Where a model interprets, the
model returns a structured answer that the code checks.

**Order of questions.** Ask only what is needed for the next decision. Before
a price, ask only what changes the price. Checks that matter only if the
customer accepts belong after they accept — and count them: moving eleven
questions to later is still eleven questions.

**Channel rules.** Platforms limit when you may message (WhatsApp's 24-hour
customer-service window; paid templates outside it), what you may send, and
how many people a test number can reach. These are constraints in Stage 0.

**Media.** Photos and voice notes are answers too. Decide what is read from
them, what is kept, for how long, and what is deleted — and put a real cost
on reading them.

---

## 3. Business plans and operations

**States are** the stages of value creation: lead → enquiry → assessment →
offer → contract → service delivered → paid → repeat or referral. For
operations: request → triage → work → check → hand over → follow up.

**Frame:** Lean Canvas — problem, customer segment, unique value, solution,
channels, revenue, costs, key metrics, unfair advantage. Then list the
assumptions and rank them by how fatal being wrong would be. Test the riskiest
one first and cheaply.

**Map:**

- The customer journey from first hearing about you to coming back.
- The money: when cash goes out, when it comes in, what is at risk between.
- The people: who does each step, how many hours it takes, and what happens
  when they are away. In small businesses the owner is usually the bottleneck;
  the plan must make their decisions faster without taking them away.
- Regulation and contracts as protected gates.

**Numbers:** unit economics per transaction (revenue, direct cost, margin,
time), capacity per week at the bottleneck, break-even volume, and the
assumptions each number rests on. Label each as fact, estimate or assumption.

**Stress-test:** pre-mortem ("the business failed in year one — why?"), the
cash-flow gap in a bad month, the loss if the riskiest assumption is wrong.

**Plan:** milestones that each prove an assumption, with the decision that
follows each result. A funder-facing plan has its own required format; this
skill produces the process and evidence that plan stands on.

---

## 4. Marketing campaigns

**Frame with SOSTAC** (PR Smith): **S**ituation — where are we now;
**O**bjectives — measurable, with a deadline; **S**trategy — who we target and
how we position; **T**actics — channels and content; **A**ction — who does
what when; **C**ontrol — how we measure and adjust.

**Map the funnel as states**, using RACE (Dave Chaffey: Reach, Act, Convert,
Engage) or AARRR (Dave McClure: Acquisition, Activation, Retention, Referral,
Revenue) to name them. For each state: the message, the channel, the call to
action, what happens next, and the count you will measure.

**The campaign ends where the process starts.** A campaign that drives
enquiries into a process that cannot handle them wastes the spend. Check:
where does each ad, post or flyer land? Who answers, how fast, outside
business hours? Can the bottleneck absorb the volume you are buying?

**Measure:** one north-star conversion (usually the business outcome, not
clicks), cost per state (cost per enquiry, per visit, per deal), and the time
from first touch to outcome. Decide before launch what result means stop,
change, or scale.

**Stress-test:** what if it works ten times better than planned (capacity)?
What if it attracts the wrong customers (offers you must decline)? What
claims does the copy make that the business cannot keep?

---

## 5. When domains meet

Most real projects cross all three: a business process, the software that
runs it, and the campaign that feeds it. Map one journey across all of them,
from the first ad a customer sees to the money coming back, and mark which
domain owns each stage. The gaps are almost always at the boundaries — the ad
promises something the website does not explain, the website collects
something the staff cannot see, the staff agree something the system does not
record.
