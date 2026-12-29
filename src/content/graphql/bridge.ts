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
  indexGraphQLPayload,
  parseTweetDetailPayload,
  parseTweetNode,
  type GraphQLParseFailure,
  type Json,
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

interface DetailCacheEntry {
  /** Raw JSON body, released (`null`) as soon as this entry is parsed. */
  body: string | null;
  queryId: string;
  observedAt: number;
  parsed: boolean;
  ok: boolean;
  parseError?: string;
  payload?: unknown;
  replyLinks?: Map<string, ReplyLink>;
}

interface PendingPayload {
  operationName: string;
  /** Raw JSON body, cleared once indexed so raw strings and parsed trees do not double heap usage. */
  body: string;
  byteLength: number;
  detailEntry?: DetailCacheEntry;
}

/**
 * Only the newest payload per operation is worth keeping.
 *
 * Payloads are parsed lazily on the first lookup rather than inside
 * `handleMessage`, and the parsed root + reply linkage are retained together so
 * `lookupFromGraphQL` never runs a second `JSON.parse` on the same body.
 */
const cache = new Map<string, DetailCacheEntry>();

const MAX_REPLY_LINKS = 4000;
const replyLinks = new Map<string, ReplyLink>();

/**
 * Bounded queue of unparsed HTTP 200 GraphQL payloads buffered during passive
 * browsing. Flushed synchronously on the first lookup call.
 */
const MAX_PENDING_PAYLOADS = 6;
const MAX_PENDING_BYTES = 4 * 1024 * 1024;
const pendingQueue: PendingPayload[] = [];
let pendingBytes = 0;

/**
 * The newest timeline payload, kept for one purpose: a reply's answered post
 * often arrives in the same response without ever being rendered, and the DOM
 * channel cannot print what the page never showed. Only the newest timeline is
 * kept; its raw body is parsed once into `newestTimelineTweets` (`O(1)` lookup)
 * and individual `TweetData` results are cached in `newestTimelineParsedCache`.
 */
let newestTimelineAt = 0;
let newestTimelinePending: PendingPayload | null = null;
let newestTimelineTweets: Map<string, Json> | null = null;
const newestTimelineParsedCache = new Map<string, TweetData | null>();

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

/**
 * Indexes all buffered unparsed payloads synchronously and releases their raw
 * `body` strings so raw text and parsed objects do not double heap usage.
 */
function flushPendingPayloads(): void {
  if (pendingQueue.length === 0) return;

  const batch = pendingQueue.splice(0, pendingQueue.length);
  pendingBytes = 0;

  for (const entry of batch) {
    const rawBody = entry.body;
    entry.body = '';
    if (!rawBody) continue;

    const indexed = indexGraphQLPayload(rawBody);
    rememberReplyLinks(indexed.replyLinks);

    if (entry === newestTimelinePending) {
      newestTimelineTweets = indexed.tweetsById;
      newestTimelineParsedCache.clear();
      newestTimelinePending = null;
    }

    if (entry.detailEntry && cache.get(entry.operationName) === entry.detailEntry) {
      const detail = entry.detailEntry;
      detail.parsed = true;
      detail.ok = indexed.ok;
      detail.parseError = indexed.parseError;
      detail.payload = indexed.payload;
      detail.replyLinks = indexed.replyLinks;
      detail.body = null;
    }
  }
}

/** What X's payload said about this post, or undefined when it was never seen. */
export function lookupReplyLink(tweetId?: string): ReplyLink | undefined {
  flushPendingPayloads();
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
  flushPendingPayloads();
  if (newestTimelinePending) {
    const rawBody = newestTimelinePending.body;
    newestTimelinePending.body = '';
    newestTimelinePending = null;
    if (rawBody) {
      const indexed = indexGraphQLPayload(rawBody);
      rememberReplyLinks(indexed.replyLinks);
      newestTimelineTweets = indexed.tweetsById;
      newestTimelineParsedCache.clear();
    }
  }

  if (!tweetId || !newestTimelineTweets) return undefined;
  if (newestTimelineParsedCache.has(tweetId)) {
    return newestTimelineParsedCache.get(tweetId) ?? undefined;
  }

  const node = newestTimelineTweets.get(tweetId);
  if (!node) {
    newestTimelineParsedCache.set(tweetId, null);
    return undefined;
  }

  const parsed = parseTweetNode(node, tweetId);
  newestTimelineParsedCache.set(tweetId, parsed);
  return parsed ?? undefined;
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

  const observedAt = typeof payload.observedAt === 'number' ? payload.observedAt : Date.now();
  const pendingEntry: PendingPayload = {
    operationName: payload.operationName,
    body: payload.body,
    byteLength: payload.body.length,
  };

  // Defer JSON.parse and tree traversal until a lookup actually happens so
  // passive browsing never stalls the X.com main thread.
  pendingQueue.push(pendingEntry);
  pendingBytes += pendingEntry.byteLength;
  while (
    pendingQueue.length > MAX_PENDING_PAYLOADS ||
    (pendingQueue.length > 1 && pendingBytes > MAX_PENDING_BYTES)
  ) {
    const evicted = pendingQueue.shift()!;
    pendingBytes -= evicted.byteLength;
  }

  // A timeline body is kept (newest only) so a reply can bring the post it
  // answers even when the page never rendered that post.
  if (LINKAGE_OPERATIONS[payload.operationName] === true) {
    if (observedAt >= newestTimelineAt) {
      newestTimelineAt = observedAt;
      newestTimelinePending = pendingEntry;
      newestTimelineTweets = null;
      newestTimelineParsedCache.clear();
    }
  }

  // Only a conversation body is retained; everything else is indexed on flush
  // and dropped. The detail entry links back to `pendingEntry` so flushing
  // parses the body once and populates both reply linkage and the parsed root.
  if (DETAIL_OPERATIONS[payload.operationName] === true) {
    const existing = cache.get(payload.operationName);
    if (!existing || observedAt >= existing.observedAt) {
      const detailEntry: DetailCacheEntry = {
        body: payload.body,
        queryId: payload.queryId || '',
        observedAt,
        parsed: false,
        ok: false,
      };
      cache.set(payload.operationName, detailEntry);
      pendingEntry.detailEntry = detailEntry;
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
  flushPendingPayloads();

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

    if (!entry.parsed) {
      const rawBody = entry.body ?? '';
      entry.body = null;
      const indexed = indexGraphQLPayload(rawBody);
      rememberReplyLinks(indexed.replyLinks);
      entry.parsed = true;
      entry.ok = indexed.ok;
      entry.parseError = indexed.parseError;
      entry.payload = indexed.payload;
      entry.replyLinks = indexed.replyLinks;
    }

    const parsed: ParsedGraphQL = entry.ok
      ? parseTweetDetailPayload(
          entry.payload,
          operationName,
          entry.queryId,
          id,
          entry.replyLinks
        )
      : {
          thread: null,
          operationName,
          queryId: entry.queryId,
          failure: {
            reason: 'invalid-json',
            detail: entry.parseError,
          },
        };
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
