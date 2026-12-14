/**
 * Content-script side of the GraphQL channel.
 *
 * Receives responses forwarded by the MAIN-world hook, keeps the most recent
 * whole-conversation body per operation, and answers requests for the tweet
 * currently on screen. A miss is not an error: the caller falls back to the DOM
 * adapter.
 *
 * Every captured payload also feeds the reply-linkage index, which is the only
 * proof of a thread a list view can offer (the index lives in this file). That
 * read happens before the body is dropped, so only conversation bodies are
 * retained.
 */

import type { QuoteTweetData, ThreadData, TweetData } from '../../types/tweet.ts';
import {
  parseTweetDetailResponse,
  parseReplyLinkage,
  parseTweetById,
  type GraphQLParseFailure,
  type ParsedGraphQL,
} from './parse.ts';
import {
  DETAIL_OPERATIONS,
  LINKAGE_OPERATIONS,
  GRAPHQL_MESSAGE_SOURCE,
  GRAPHQL_PAYLOAD_TYPE,
  GRAPHQL_BRIDGE_READY_TYPE,
} from './operations.ts';

export interface ReplyLink {
  /** `legacy.in_reply_to_status_id_str`: the post this one answers, if any. */
  inReplyToId?: string;
}

/**
 * Only the newest payload per operation is worth keeping.
 *
 * The entry carries the reply linkage read from `body`. Every captured payload
 * is parsed for one anyway (see `handleMessage`), and the detail parse needs the
 * same map, so keeping the one that was already built saves parsing the same
 * body twice.
 */
const cache = new Map<
  string,
  { body: string; queryId: string; observedAt: number; replyLinks: Map<string, ReplyLink> }
>();

const MAX_REPLY_LINKS = 4000;
const replyLinks = new Map<string, ReplyLink>();

/**
 * The newest timeline body, kept for one purpose: a reply's answered post often
 * arrives in the same response without ever being rendered, and the DOM channel
 * cannot print what the page never showed. Only the newest body is kept — a feed
 * response is a few hundred kilobytes, and the post a feed click asks about is
 * always in the batch that produced it.
 */
let newestTimelineBody: string | null = null;
let newestTimelineAt = 0;

/** Records what a payload said. A re-seen id moves to the newest position. */
function rememberReplyLinks(parsed: Map<string, ReplyLink>): void {
  for (const [id, link] of parsed) {
    replyLinks.delete(id);
    replyLinks.set(id, link);
  }

  while (replyLinks.size > MAX_REPLY_LINKS) {
    const oldest = replyLinks.keys().next();
    if (oldest.done) break;
    replyLinks.delete(oldest.value);
  }
}

/** What X's payload said about this post, or undefined when it was never seen. */
export function lookupReplyLink(tweetId?: string): ReplyLink | undefined {
  return tweetId ? replyLinks.get(tweetId) : undefined;
}

/**
 * A post the newest timeline response carried but the page never rendered.
 *
 * `undefined` means "not in that body", which is not the same as "not a reply":
 * a post from an earlier batch, or one X chose not to return, exists only as its
 * own article, if at all.
 */
export function lookupTimelineTweet(tweetId?: string): TweetData | undefined {
  if (!tweetId || !newestTimelineBody) return undefined;
  return parseTweetById(newestTimelineBody, tweetId) ?? undefined;
}

let installCount = 0;

/** Id of the tweet the status page is currently showing, if any. */
function currentTweetIdFromUrl(): string | undefined {
  if (typeof window === 'undefined' || !window.location) return undefined;
  const match = /\/status\/(\d+)/.exec(window.location.pathname || '');
  return match ? match[1] : undefined;
}

function handleMessage(event: MessageEvent): void {
  if (event.origin !== window.location.origin) return;
  // The hook posts the payload object, so it arrives as plain data through the
  // structured clone. Anything of another shape on `window`'s message channel
  // belongs to the page, not to us.
  if (typeof event.data !== 'object' || event.data === null) return;

  const payload = event.data as {
    source?: string;
    type?: string;
    operationName?: string;
    queryId?: string;
    body?: string;
    status?: number;
    observedAt?: number;
  };

  if (payload.source !== GRAPHQL_MESSAGE_SOURCE || payload.type !== GRAPHQL_PAYLOAD_TYPE) return;
  if (!payload.operationName || !payload.body || payload.status !== 200) return;

  // Which post each post answers is the one fact that proves a thread in a list
  // view, and every payload states it, so this read is not gated on the list.
  const replyLinks = parseReplyLinkage(payload.body);
  rememberReplyLinks(replyLinks);

  // A timeline body is kept (newest only) so a reply can bring the post it
  // answers even when the page never rendered that post.
  if (LINKAGE_OPERATIONS[payload.operationName] === true) {
    const observedAt = typeof payload.observedAt === 'number' ? payload.observedAt : Date.now();
    if (observedAt >= newestTimelineAt) {
      newestTimelineAt = observedAt;
      newestTimelineBody = payload.body;
    }
  }

  // Only a conversation body is retained; everything else is read above and
  // dropped. The linkage read above is kept with it rather than thrown away,
  // because the detail parse wants exactly this map for exactly this body.
  if (DETAIL_OPERATIONS[payload.operationName] === true) {
    const observedAt = typeof payload.observedAt === 'number' ? payload.observedAt : Date.now();
    const existing = cache.get(payload.operationName);
    if (!existing || observedAt >= existing.observedAt) {
      cache.set(payload.operationName, {
        body: payload.body,
        queryId: payload.queryId || '',
        observedAt,
        replyLinks,
      });
    }
  }
}

/**
 * Starts listening for intercepted responses. Safe to call more than once.
 */
export function initGraphQLBridge(): void {
  if (installCount > 0) return;
  installCount++;
  window.addEventListener('message', handleMessage);
  // Signal the MAIN-world hook to replay any responses captured between
  // `document_start` and `document_idle`, before this listener attached.
  if (typeof window.postMessage === 'function') {
    window.postMessage(
      {
        source: GRAPHQL_MESSAGE_SOURCE,
        type: GRAPHQL_BRIDGE_READY_TYPE,
      },
      window.location.origin
    );
  }
}

export interface GraphQLLookup {
  thread: ThreadData | null;
  /** Which operation answered, for diagnostics. */
  operationName?: string;
  /** The rotated queryId observed at capture time, for drift monitoring. */
  queryId?: string;
  /**
   * Why the channel did not answer, when it did not.
   *
   * Kept rather than dropped because the caller is the only place that can say
   * "the GraphQL channel was tried and did not answer, and here is why". X
   * swallows a failed request silently, so an empty response is indistinguishable
   * from a rotated endpoint unless somebody says so — and the one record of it
   * is this.
   */
  failure?: GraphQLParseFailure;
}

/**
 * Attempts to satisfy the request from a captured GraphQL payload.
 *
 * A payload that is missing, unparseable, or yields no tweets returns null so
 * the caller can fall back rather than render an empty card. X swallows failed
 * GraphQL calls silently, so treating "no tweets" as success is exactly how a
 * rotated endpoint would go unnoticed.
 *
 * The reason each attempt failed is carried out rather than dropped, so a
 * caller that falls back can report what the channel said on its way out.
 */
export function lookupFromGraphQL(targetTweetId?: string): GraphQLLookup {
  const id = targetTweetId || currentTweetIdFromUrl();
  const operations = id ? Object.keys(DETAIL_OPERATIONS) : ['TweetDetail'];

  // The first failure is the one worth reporting: the operations are tried in
  // a fixed order, so the first is the most specific one, and a later attempt
  // that fails the same way adds nothing.
  let firstFailure: GraphQLParseFailure | undefined;
  let sawPayload = false;

  for (const operationName of operations) {
    const entry = cache.get(operationName);
    if (!entry) continue;
    sawPayload = true;

    const parsed: ParsedGraphQL = parseTweetDetailResponse(
      entry.body,
      operationName,
      entry.queryId,
      id,
      entry.replyLinks
    );
    if (parsed.thread) {
      return { thread: parsed.thread, operationName, queryId: entry.queryId };
    }
    if (parsed.failure && !firstFailure) {
      firstFailure = parsed.failure;
    }
  }

  // No payload at all is a different answer from a payload that would not
  // parse: the first means the channel never saw the request, the second
  // means it saw it and could not use it. A timeline click never asks for a
  // detail payload, so the first is the common case there and the second is
  // the one worth noticing.
  if (!sawPayload) {
    return { thread: null, failure: { reason: 'no-payload' } };
  }

  return { thread: null, failure: firstFailure };
}

/**
 * Folds the page's rendered form into a GraphQL result.
 *
 * X translates client-side, so the translated body, its "translated from"
 * notice and a translated community note exist only in the rendered DOM; the
 * GraphQL payload carries the source text. When GraphQL answers, copy what the
 * page actually showed over the target tweet so the card does not silently
 * revert to the original language.
 *
 * The note is copied whenever the DOM has one, not only when the post's body
 * was translated: a note can be translated on its own, and the note X rendered
 * is also the one whose shape the user saw. A DOM that has no note leaves the
 * payload's note in place.
 */
export function hasQuoteCommunityNote(quote: QuoteTweetData | undefined): boolean {
  let curr = quote;
  while (curr) {
    if (curr.communityNote) return true;
    curr = curr.quotePost;
  }
  return false;
}

function applyQuoteCommunityNotes(
  targetQuote: QuoteTweetData | undefined,
  domQuote: QuoteTweetData | undefined
): void {
  if (!targetQuote || targetQuote.isUnavailable || !domQuote) return;
  if (domQuote.communityNote) {
    targetQuote.communityNote = domQuote.communityNote;
  }
  applyQuoteCommunityNotes(targetQuote.quotePost, domQuote.quotePost);
}

export function applyDomTranslation(graphqlThread: ThreadData, domThread: ThreadData): void {
  const domTarget = domThread.tweets[domThread.targetTweetIndex ?? 0];
  if (
    !domTarget?.translatedFrom &&
    !domTarget?.communityNote &&
    !hasQuoteCommunityNote(domTarget?.quotePost)
  ) {
    return;
  }

  const target =
    graphqlThread.tweets.find((tweet) => tweet.id === domTarget.id) ??
    graphqlThread.tweets[graphqlThread.targetTweetIndex ?? 0];
  if (!target) return;

  if (domTarget.translatedFrom) {
    target.text = domTarget.text;
    target.richTokens = domTarget.richTokens;
    target.translatedFrom = domTarget.translatedFrom;
  }
  if (domTarget.communityNote) {
    target.communityNote = domTarget.communityNote;
  }
  applyQuoteCommunityNotes(target.quotePost, domTarget.quotePost);
}
