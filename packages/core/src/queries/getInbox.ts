import { getDb } from '../db.js';
import { getPendingReviews, PrItem } from '../integrations/github.js';
import { getRankedCommitments } from './rankedCommitments.js';
import {
  directedness,
  groupKey,
  laterReplyFromMe,
  loadIdentity,
  loadMessages,
  type ConversationKind,
  type SlackMessage,
} from '../commitments/detectors/slackMessages.js';

export interface GetInboxArgs {
  mentions_since?: string;
}

/**
 * A Slack conversation (DM, or channel thread) where someone else DMed or @mentioned me.
 * Built from captured Slack messages, not screen OCR: OCR matches my own name everywhere it's
 * rendered (browser profile, Slack sidebar, Claude's user menu), which buried real mentions.
 */
export interface InboxMention {
  channel: string | null;
  kind: ConversationKind;
  /** How it reached me: a DM, or an @mention / Activity-view row elsewhere. */
  via: 'dm' | 'mention';
  from: string[];
  message_count: number;
  latest: { who: string; text: string; sent_at: string };
  permalink: string | null;
  /** I posted after the latest one, in the place a reply would go. */
  replied: boolean;
}

export interface InboxResult {
  mentions: InboxMention[];
  pending_reviews: PrItem[];
  open_commitments: {
    id: number;
    source: string;
    source_ref: string;
    title: string;
    detail: string | null;
    detected_at: string;
    score: number;
  }[];
  summary: {
    total_mentions: number;
    total_prs: number;
    total_commitments: number;
  };
}

const MAX_MENTIONS = 20;
const EXCERPT_CHARS = 240;

function inboxMentions(since: number): InboxMention[] {
  const id = loadIdentity();
  const all = loadMessages(getDb(), since, id);
  const mine = all.filter((m) => m.fromMe);
  const myThreads = new Set(mine.map((m) => m.thread));

  const groups = new Map<string, { via: 'dm' | 'mention'; msgs: SlackMessage[] }>();
  for (const m of all) {
    const d = directedness(m, id, myThreads);
    if (d !== 'dm' && d !== 'mention') continue;
    const key = groupKey(m);
    const g = groups.get(key);
    if (g) g.msgs.push(m);
    else groups.set(key, { via: d, msgs: [m] });
  }

  return [...groups.values()]
    .map(({ via, msgs }) => {
      const last = msgs[msgs.length - 1];
      return {
        channel: last.channel,
        kind: last.kind,
        via,
        from: [...new Set(msgs.map((m) => m.who))],
        message_count: msgs.length,
        latest: {
          who: last.who,
          text: last.text.length > EXCERPT_CHARS ? last.text.slice(0, EXCERPT_CHARS) + '…' : last.text,
          sent_at: new Date(last.sentAt * 1000).toISOString(),
        },
        permalink: last.permalink,
        replied: laterReplyFromMe(last, mine) !== null,
      };
    })
    // Unanswered first, then newest.
    .sort((a, b) => Number(a.replied) - Number(b.replied) || b.latest.sent_at.localeCompare(a.latest.sent_at))
    .slice(0, MAX_MENTIONS);
}

export function getInbox(args: GetInboxArgs): InboxResult {
  // Default mentions_since to 48 hours ago
  const since = args.mentions_since
    ? Math.floor(new Date(args.mentions_since).getTime() / 1000)
    : Math.floor(Date.now() / 1000) - 48 * 3600;

  const mentions = inboxMentions(since);

  // gh unavailable or unauthenticated → getPendingReviews returns [].
  const pending_reviews = getPendingReviews();

  // Open commitments, ranked the same way todo_list ranks them (top items only;
  // todo_list has the full list and the low-confidence "maybe" tray).
  const { ranked, total_open } = getRankedCommitments();

  return {
    mentions,
    pending_reviews,
    open_commitments: ranked.map(f => ({
      id: f.id,
      source: f.source,
      source_ref: f.source_ref,
      title: f.title,
      detail: f.detail,
      detected_at: new Date(f.detected_at * 1000).toISOString(),
      score: f.score,
    })),
    summary: {
      total_mentions: mentions.length,
      total_prs: pending_reviews.length,
      total_commitments: total_open,
    },
  };
}
