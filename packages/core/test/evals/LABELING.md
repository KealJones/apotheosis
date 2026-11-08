# Labeling Slack messages for the detector eval

The Slack detectors look for **open loops**: things that should come back to me later. This file
defines the labels so they stay consistent across labeling sessions.

This repo is public. Every example here is synthetic. Labels live in `slack-labels.json`, keyed by
`dedupe_hash` only, so no message text is ever committed. Label with `scripts/label-slack.mjs`,
which reads text from the local database at run time.

## Categories

### `promise`: something I committed to do or find out

Open until that conversation, or a later message from me to the same person or channel, shows a
result for that thing. Soft commitments count.

- "I'll look into why the build is slow."
- "Let me check with the team and get back to you."
- "will do" or "on it", but only as a reply to a specific ask.
- "Give me ten minutes to grab coffee and we can hop on a call."
- "Gonna start on the login ticket, cool?" (claiming a piece of work)

### `ask`: someone asked me for something

A review, an answer, a decision, access, a favor. Open until I reply with a result, not just an ack.
Applies to messages addressed to me (DMs, mentions, threads I'm in), not asks aimed at someone else
in a thread I happen to be in.

- "Have you checked whether this works on the staging site?"
- "Do you have thoughts on this approach?" (with a forwarded thread)
- "Can you give me access to the design file?"
- Not an ask: "@someone-else could you add some context here?" in a thread I'm in.

### `dropped`: someone was waiting on me and I never replied

A conversation where the last message is someone else's ask or question to me, and nothing from me
follows it. Bots and automated notices never count (e.g. "your PRs were labeled stale").

### `follow_up`: a soft reminder, not a to-do

Not a promise, but worth a nudge later if nothing happened: did I merge it, did we meet, did they
get back to me. Follow-ups are never shown as to-dos. They surface as hints in `/standup` and
`/today` ("you said you'd merge X, did you?").

- Things I announce and usually do right away: "Gonna merge this unless you object in a minute."
  "I'm going to approve those, same failures are on other PRs."
- Soft proposals with no firm commitment: "Maybe we can talk about it more once I'm in the office?"
- Offers that name a specific action: "Happy to reach out to the vendor and ask directly."
- Notes to self: "I should probably cut a ticket for this." "I need to delete that folder."
- Other people's promises to me, where I'm the one waiting: "I'll double check next week and let
  you know."

### `none`: no open loop

- Generic offers: "Happy to help with that." "Let me know if you need anything."
- Generic acks with no specific ask behind them: "sounds good", "nice".
- Availability notices: "Heading out to pick up my kid, back around 3:30."
- Regret or commentary about the past: "I should have just sent that to myself."
- Conditional agreement with no action from me: "If you'd rather, we can do that."
- My asks to other people: "Would you be OK reviewing two small tickets this week?"
- A need, not an action: "I'm going to need some proof from their side."

### `skip`: bad data

Use when the stored sender is wrong (the message was clearly written by the other person in the
conversation), the text is capture debris, or it can't be judged. Skipped messages are left out of
every set.

## Resolution

For the `resolution` set, each open loop (a `promise`, `ask`, or `follow_up`) is labeled with
whether it was resolved by the end of the captured data:

- `resolved`: a later message in the same conversation, or from me to the same person or channel,
  shows the result (the fix is up, the answer was given, the meeting happened).
- `open`: nothing shows a result. An ack ("thanks", "will do") doesn't resolve anything.

## Sets

| Set | How it was sampled | Labels |
|---|---|---|
| `promise` | My messages: prefilter survivors plus random others. Prompts were iterated on this set. | true or false |
| `promise_heldout` | 60 random-ish messages of mine, held out from tuning. Only 13 positives, too few to trust alone. | true or false |
| `promise_heldout_v2` | **Prefilter-enriched**, not a random sample: prefilter survivors plus messages the model scored 0.3 to 0.7. Frozen once labeled: never look at its errors while tuning prompts. | `promise`, `follow_up`, `none` |
| `inbound` | Messages addressed to me: prefilter survivors plus random others. | ask, question |
| `resolution` | Open loops from the sets above, with later replies checked. | `resolved` or `open` |

When scoring promise sets, only `promise` counts as positive. `follow_up` is tracked separately so
it can become its own detector later without relabeling.
