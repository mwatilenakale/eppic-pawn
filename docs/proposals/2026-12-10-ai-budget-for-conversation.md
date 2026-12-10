# Proposal: an AI budget that fits the conversation AI

**For Lukas to decide. Nothing here changes the playbook until he edits it.**
Written by Claude, 10 December 2026 (AGENTS.md rule 0: agents propose, Lukas changes).

## Why

Since the `claude/conversational-ai` branch, every customer message on WhatsApp is
read by the AI (one call per message, two for a voice note). These calls are counted
under the ceilings in playbook section 9, as the valuation's are.

The **40 questions per hour** ceiling was sized for valuations alone. A complete
phone application is about 15–20 customer messages, so two or three customers
chatting in the same hour reach it. When it is reached nothing breaks: the agent
falls back to the scripted replies until the hour passes. But the customer then
gets the stiff, scripted conversation this work was meant to replace.

## What the money looks like

On the routine model (gpt-5-mini) one conversation turn is roughly US$0.002.
A full application is about US$0.03–0.05. The existing US$2/day ceiling covers
about 1,000 messages a day, far more than the shop handles.

## Proposed change to the table in section 9

| Limit | Now | Proposed |
|---|---|---|
| Questions per hour | 40 | **300** |
| Spend per day | US$2.00 | unchanged |
| Spend per month | US$25.00 | unchanged |

300 an hour still stops a runaway loop within minutes, and the daily and monthly
money ceilings stay exactly where they are.
