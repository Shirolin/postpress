/**
 * GraphQL parsing tier.
 *
 * Pins the mapping from X's response shape onto this project's data model, and
 * pins the contract that an empty or unusable payload is reported as a miss so
 * the caller falls back to the DOM channel. X swallows failed GraphQL calls, so
 * a silently-empty result is the failure mode that matters most.
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { parseTweetDetailResponse, parseReplyLinkage, parseTweetById } from '../../src/content/graphql/parse.ts';
import { applyDomTranslation } from '../../src/content/graphql/bridge.ts';
import { createSuite } from '../env/harness.ts';
import type { ThreadData } from '../../src/types/tweet.ts';
import {
  TWEET_DETAIL_THREAD_JSON,
  TWEET_DETAIL_QUOTE_JSON,
  TWEET_DETAIL_RETWEET_JSON,
  TWEET_DETAIL_RETWEET_QUOTE_JSON,
  TWEET_DETAIL_RETWEET_QUOTE_TOMBSTONE_JSON,
  TWEET_DETAIL_RETWEET_NO_INNER_DATE_JSON,
  TWEET_DETAIL_TOMBSTONE_JSON,
  TWEET_DETAIL_QUOTE_TOMBSTONE_JSON,
  TWEET_DETAIL_CURSOR_ONLY_JSON,
  TWEET_DETAIL_VISIBILITY_JSON,
  TWEET_RESULT_BY_REST_ID_JSON,
  TWEET_DETAIL_NEW_USER_SHAPE_JSON,
  TWEET_DETAIL_ENTITIES_JSON,
  TWEET_DETAIL_MEDIA_PERMALINK_JSON,
  TWEET_DETAIL_MEDIA_WITH_LINK_JSON,
  HOME_TIMELINE_SELF_THREAD_JSON,
  TWEET_DETAIL_CARD_JSON,
  TWEET_DETAIL_NESTED_QUOTE_JSON,
  TWEET_DETAIL_COMMUNITY_NOTE_JSON,
  TWEET_RESULT_EMOJI_RANGE_JSON,
} from '../fixtures/graphql.ts';

const { test, run } = createSuite();

test('gql.1: a conversation yields every tweet and marks the thread', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'q1');
  assert.ok(parsed.thread, 'expected a thread');
  assert.equal(parsed.thread.tweets.length, 3, 'thread module entries must be merged with loose tweets');
  assert.equal(parsed.thread.isSingle, false);
  assert.equal(parsed.thread.author.handle, '@ada_builds');
});

test('gql.2: long-form body wins over the truncated legacy text', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'q1');
  const third = parsed.thread?.tweets.find((t) => t.id === '1003');
  assert.equal(third?.text, 'Third post, long form body.',
    'note_tweet carries the complete body and must take precedence');
});

test('gql.3: media requests the original resolution and records the aspect ratio', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'q1');
  const media = parsed.thread?.tweets.find((t) => t.id === '1003')?.media;
  assert.ok(media && media.length === 1, 'expected one media item');
  assert.equal(media![0].type, 'image');
  assert.match(media![0].url, /name=orig/, 'must request the highest available resolution');
  assert.match(media![0].url, /format=jpg/);
  assert.equal(media![0].aspectRatio, 1.6, 'aspect ratio must come from original_info');
  assert.equal(media![0].alt, 'a chart');
});

test('gql.4: the target tweet index is located by id', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'q1', '1001');
  const thread = parsed.thread;
  assert.ok(thread, 'expected a thread');
  // `targetTweetIndex` is optional on the type, so the lookup needs a value; the
  // assertion right after is what proves the index was the right one, and a
  // wrong one fails it loudly rather than silently reading tweet 0.
  const target = thread.tweets[thread.targetTweetIndex ?? 0];
  assert.equal(target?.id, '1001', 'target index must point at the requested tweet');
});

test('gql.5: a quoted post is extracted as structured data', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_QUOTE_JSON, 'TweetDetail', 'q1');
  const quote = parsed.thread?.tweets[0].quotePost;
  assert.ok(quote, 'expected a quote');
  assert.equal(quote!.author.handle, '@grace');
  assert.equal(quote!.text, 'The most damaging phrase...');
  assert.match(quote!.url || '', /status\/1999/);
});

test('gql.6: a retweet attributes the body to the original author', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_RETWEET_JSON, 'TweetDetail', 'q1');
  const tweet = parsed.thread?.tweets[0];
  assert.ok(tweet, 'expected a tweet');
  assert.equal(tweet!.author.handle, '@bob', 'the body belongs to the original author');
  assert.equal(tweet!.retweetedBy, '@alice', 'the reposting account must be recorded');
  assert.equal(tweet!.text, 'original words', 'the "RT @bob:" wrapper must not leak');
  assert.equal(tweet!.id, '2999', 'identity must follow the original post');
  assert.equal(
    tweet!.timestamp,
    '2025-12-22T18:00:00.000Z',
    'timestamp must come from the nested original rather than the outer reposter wrapper'
  );
});

test('gql.7: a retweet reads media from the nested original, not the outer object', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_RETWEET_JSON, 'TweetDetail', 'q1');
  const media = parsed.thread?.tweets[0].media;
  assert.ok(media && media.length === 1, 'expected the nested original media');
  assert.equal(media![0].type, 'gif', 'animated_gif must map to gif');
  assert.match(media![0].originalUrl || '', /gif\.mp4/, 'the mp4 variant must be captured');
  assert.equal(media![0].duration, '0:04', 'duration must be derived from duration_millis');
});

test('gql.8: a tombstone yields no thread rather than an empty card', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_TOMBSTONE_JSON, 'TweetDetail', 'q1');
  assert.equal(parsed.thread, null, 'a deleted post must not produce a card');
  assert.equal(parsed.failure?.reason, 'no-tweets',
    'the reason must be reported so the DOM channel takes over');
});

test('gql.9: paging cursors are not treated as tweets', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_CURSOR_ONLY_JSON, 'TweetDetail', 'q1');
  assert.equal(parsed.thread, null);
});

test('gql.10: a visibility-restricted tweet is unwrapped to its real payload', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_VISIBILITY_JSON, 'TweetDetail', 'q1');
  assert.ok(parsed.thread, 'expected the restricted tweet to be unwrapped');
  assert.equal(parsed.thread!.tweets[0].id, '5001');
  assert.equal(parsed.thread!.tweets[0].author.handle, '@hidden');
});

test('gql.11: malformed and empty bodies are reported as misses, never as success', () => {
  // Each body fails in its own way, and the reason is told apart so a caller
  // can tell a broken capture from a payload X has changed the shape of.
  const cases: Array<[string, string]> = [
    ['', 'invalid-json'],
    ['not json', 'invalid-json'],
    ['null', 'unexpected-shape'],
    ['{}', 'unexpected-shape'],
    ['{"data":{}}', 'no-tweets'],
  ];
  for (const [body, reason] of cases) {
    const parsed = parseTweetDetailResponse(body, 'TweetDetail', 'q1');
    assert.equal(parsed.thread, null, `body ${JSON.stringify(body)} must not yield a thread`);
    assert.equal(parsed.failure?.reason, reason,
      `body ${JSON.stringify(body)} must report why it did not answer`);
  }
});

test('gql.12: stats and view count are carried across', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'q1');
  const stats = parsed.thread?.tweets.find((t) => t.id === '1003')?.stats;
  assert.ok(stats, 'expected stats');
  assert.equal(stats!.replies, '31');
  assert.equal(stats!.reposts, '1100');
  assert.equal(stats!.likes, '9400');
  assert.equal(stats!.bookmarks, '203');
  assert.equal(stats!.views, '377000');
});

test('gql.13: the observed queryId is echoed for drift monitoring', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'zoF7_t363wZyzylk-BLfZQ');
  assert.equal(parsed.queryId, 'zoF7_t363wZyzylk-BLfZQ',
    'the current id is recorded only so a rotation shows up in diagnostics');
  assert.equal(parsed.operationName, 'TweetDetail');
});

test('gql.14: a cached payload that does not contain the target tweet is a miss', () => {
  // Regression guard for the stale-cache bug. Opening tweet A's detail view
  // caches its TweetDetail response; after navigating back to the timeline,
  // clicking any other tweet B re-queried that same cached payload. Falling
  // back to index 0 rendered A's card for B. A payload that does not contain
  // the requested id must be reported as a miss so the DOM channel answers.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'q1', '9999');
  assert.equal(parsed.thread, null, 'a payload missing the target tweet must not produce a card');
  assert.deepEqual(parsed.failure, { reason: 'target-absent', targetTweetId: '9999' },
    'the miss must name the post that was missing, so the caller falls back');
});

test('gql.15: the avatar is read from the newer user shape, not just legacy', () => {
  // Regression guard. X moved the user object's avatar to `avatar.image_url`
  // and dropped `legacy.profile_image_url_https`. Name and handle kept working
  // because they come from `core`, so the only visible symptom was the card
  // falling back to its placeholder avatar.
  //
  // The payload carries `_normal`, which is 48px, and the DOM channel upscales
  // it. This channel is the one content/index.ts prefers, so the assertion is
  // on the upscaled URL: reading the field and serving it at full size are two
  // separate mistakes, and only the first was caught before.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_NEW_USER_SHAPE_JSON, 'TweetDetail', 'q1');
  const author = parsed.thread?.tweets[0].author;
  assert.ok(author, 'expected an author');
  assert.equal(author!.name, 'Mark');
  assert.equal(author!.handle, '@mkdir_demo');
  assert.equal(
    author!.avatarUrl,
    'https://pbs.twimg.com/profile_images/1000000000000000121/mark_400x400.jpg',
    'the avatar must come from avatar.image_url when legacy is absent, at full size'
  );
});

test('gql.16: the XHR hook forwards only the arguments the caller supplied', async () => {
  // Regression guard. Forwarding an explicit undefined for open()'s optional
  // `async` parameter coerces it to false, which turned every X request
  // synchronous and made the page throw when it set xhr.timeout, leaving the
  // timeline unable to load. Verified against a live page.
  const source = fs.readFileSync(
    path.resolve(process.cwd(), 'src/content/graphql/hook.ts'),
    'utf8'
  );
  assert.ok(
    /originalOpen\.apply\(\s*this,\s*\[method, url, \.\.\.rest\]/.test(source),
    'open() must be forwarded with apply so omitted arguments stay omitted'
  );
  assert.ok(
    !/originalOpen\.call\(\s*this,\s*method/.test(source),
    'open() must not be forwarded with call, which would pass explicit undefineds'
  );
  assert.ok(
    /init === undefined\s*\?\s*originalFetch\(input\)/.test(source),
    'fetch must also omit init rather than passing an explicit undefined'
  );
});

test('gql.17: entities become styled tokens and URLs show their display form', () => {
  // The DOM channel already colours links, mentions, hashtags and cashtags; the
  // GraphQL channel used to hand back a plain string, so the same post looked
  // different depending on which channel answered.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_ENTITIES_JSON, 'TweetDetail', 'q1');
  const tokens = parsed.thread?.tweets[0].richTokens;
  assert.ok(tokens, 'a body with entities must produce rich tokens');

  assert.deepEqual(tokens, [
    { type: 'text', value: 'See ' },
    { type: 'link', value: 'github.com/post-to-card', href: 'https://github.com/post-to-card' },
    { type: 'text', value: ' and ' },
    { type: 'hashtag', value: '#build' },
    { type: 'text', value: ' by ' },
    { type: 'mention', value: '@ada_builds' },
    { type: 'text', value: ' (' },
    { type: 'cashtag', value: '$NVDA' },
    { type: 'text', value: ')' },
  ]);
});

test('gql.18: a body without entities keeps the plain string path', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'q1');
  const first = parsed.thread?.tweets.find((t) => t.id === '1001');
  assert.equal(first?.richTokens, undefined, 'no entities means no token array');
});

test('gql.19: a page translation wins over the GraphQL original body', () => {
  // X translates client-side, so the translated body and its notice live only in
  // the DOM while GraphQL carries the original body. Without this merge, opening
  // a card from the tweet detail page silently reverted to the original language.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_ENTITIES_JSON, 'TweetDetail', 'q1');
  const thread = parsed.thread!;
  const original = thread.tweets[0];

  const domThread: ThreadData = {
    author: original.author,
    isSingle: true,
    targetTweetIndex: 0,
    tweets: [
      {
        id: '9001',
        url: original.url,
        author: original.author,
        timestamp: original.timestamp,
        text: '看看 github.com/post-to-card 和 #build，来自 @ada_builds',
        richTokens: [
          { type: 'text', value: '看看 ' },
          { type: 'link', value: 'github.com/post-to-card' },
        ],
        translatedFrom: '翻译自 英语',
      },
    ],
  };

  applyDomTranslation(thread, domThread);

  assert.equal(thread.tweets[0].text, domThread.tweets[0].text, 'the visible translation must win');
  assert.equal(thread.tweets[0].translatedFrom, '翻译自 英语');
  assert.deepEqual(thread.tweets[0].richTokens, domThread.tweets[0].richTokens);
});

test('gql.20: an untranslated page leaves the GraphQL body untouched', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_ENTITIES_JSON, 'TweetDetail', 'q1');
  const thread = parsed.thread!;
  const originalText = thread.tweets[0].text;

  const domThread: ThreadData = {
    author: thread.author,
    isSingle: true,
    targetTweetIndex: 0,
    tweets: [
      {
        id: '9001',
        url: thread.tweets[0].url,
        author: thread.author,
        timestamp: thread.tweets[0].timestamp,
        text: 'a different DOM reading',
      },
    ],
  };

  applyDomTranslation(thread, domThread);

  assert.equal(thread.tweets[0].text, originalText, 'GraphQL stays authoritative without a translation');
  assert.equal(thread.tweets[0].translatedFrom, undefined);
});

test('gql.21: the media permalink X appends to full_text is dropped', () => {
  // X appends the media permalink's `t.co` URL to `legacy.full_text` and states
  // where the author's text really ends with `display_text_range`. The URL is
  // not in `entities.urls`, so the range is the only signal; without it the card
  // prints a bare `https://t.co/...` after the author's words. The DOM channel
  // already drops its `pic.twitter.com` form.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_MEDIA_PERMALINK_JSON, 'TweetDetail', 'q1');
  const tweet = parsed.thread?.tweets[0];
  assert.ok(tweet, 'expected a tweet');
  assert.equal(tweet!.text, '怪不得新版导出能把整条长串压进一张长图.....',
    'the text must stop at the display range');
  assert.doesNotMatch(tweet!.text, /t\.co/, 'the appended permalink must not be printed');
  assert.ok(tweet!.media && tweet!.media.length === 1, 'the media is still carried');
  assert.equal(tweet!.richTokens, undefined, 'the trimmed tail leaves no tokens behind');
});

test('gql.22: an author link inside the range survives the tail strip', () => {
  // The strip is per `display_text_range`, not "drop the last URL". The author's
  // own `t.co` sits inside the range and must stay -- in the token list as well
  // as the plain text -- while the media permalink after the range is dropped.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_MEDIA_WITH_LINK_JSON, 'TweetDetail', 'q1');
  const tweet = parsed.thread?.tweets[0];
  assert.ok(tweet, 'expected a tweet');
  assert.doesNotMatch(tweet!.text, /MEDIAPERM/, 'the appended permalink is dropped');
  assert.ok(tweet!.media && tweet!.media.length === 1, 'the media is carried');

  const link = (tweet!.richTokens || []).find((token) => token.type === 'link');
  assert.ok(link, 'the author link must remain as a token');
  assert.equal(link!.value, 'example.com/post', 'and keep its display form');
  assert.equal(link!.href, 'https://example.com/post');
});

test('gql.23: a list-view payload yields the reply linkage X threads by', () => {
  // A timeline page is not a conversation, so nothing here builds a card. What
  // it carries is which post each of its posts answers, and that is the only
  // proof of a thread a feed can offer.
  const links = parseReplyLinkage(HOME_TIMELINE_SELF_THREAD_JSON);

  assert.equal(links.get('9001')?.inReplyToId, undefined, 'the first post answers nothing');
  assert.equal(links.get('9002')?.inReplyToId, '9001', 'the second answers the first');
  assert.equal(links.get('9004')?.inReplyToId, '9002', 'the third answers the second');
  assert.equal(links.size, 3, 'every post in the page is indexed');
});

test('gql.24: the linkage is read by shape, not by path', () => {
  // The same fields sit in a TweetDetail conversation under a different root,
  // including inside a thread module. All three must be found either way, since
  // the walk looks for `legacy`, not for a route to it.
  const links = parseReplyLinkage(TWEET_DETAIL_THREAD_JSON);

  assert.equal(links.size, 3, 'a conversation indexes its posts too');
  assert.ok(links.has('1001') && links.has('1002') && links.has('1003'));
});

test('gql.25: an unusable payload yields no linkage instead of throwing', () => {
  // A body this parser cannot read must leave the DOM channel exactly where it
  // was, so an empty index is the answer, never an error.
  for (const body of ['', 'not json', '{}', 'null', '[]']) {
    assert.equal(parseReplyLinkage(body).size, 0, `body ${JSON.stringify(body)} must yield nothing`);
  }
});

test('gql.26: a user object is not indexed as a post', () => {
  // X ships a `legacy` on user objects too, and on a real payload it carries an
  // id, so "any object with a legacy and an id" would index every author and
  // spend the linkage budget on entries that can never prove a thread. A post's
  // own `legacy` is the one that carries the body.
  const body = JSON.stringify({
    data: {
      user_results: {
        result: { rest_id: '44196397', legacy: { id_str: '44196397', screen_name: 'elonmusk' } },
      },
      tweet_results: {
        result: { rest_id: '9002', legacy: { id_str: '9002', full_text: 'a post', in_reply_to_status_id_str: '9001' } },
      },
    },
  });
  const links = parseReplyLinkage(body);

  assert.equal(links.size, 1, 'only the post is indexed');
  assert.equal(links.get('9002')?.inReplyToId, '9001');
  assert.equal(links.has('44196397'), false, 'the author object is not a post');
});

test('gql.27: multi-author conversation payload isolates ancestor branch for target reply', () => {
  const multiAuthorPayload = JSON.stringify({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryType: 'TimelineTimelineItem',
                entryId: 'tweet-7001',
                sortIndex: '10',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '7001',
                        core: {
                          user_results: {
                            result: {
                              legacy: { screen_name: 'bob', name: 'Bob' },
                              profile_image_url_https: 'https://pbs.twimg.com/bob.jpg',
                            },
                          },
                        },
                        legacy: {
                          id_str: '7001',
                          full_text: 'Root meme',
                        },
                      },
                    },
                  },
                },
              },
              {
                entryType: 'TimelineTimelineItem',
                entryId: 'tweet-7002',
                sortIndex: '9',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '7002',
                        core: {
                          user_results: {
                            result: {
                              legacy: { screen_name: 'alice', name: 'Alice' },
                              profile_image_url_https: 'https://pbs.twimg.com/alice.jpg',
                            },
                          },
                        },
                        legacy: {
                          id_str: '7002',
                          full_text: 'Haha from alice',
                          in_reply_to_status_id_str: '7001',
                        },
                      },
                    },
                  },
                },
              },
              {
                entryType: 'TimelineTimelineItem',
                entryId: 'tweet-7003',
                sortIndex: '8',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '7003',
                        core: {
                          user_results: {
                            result: {
                              legacy: { screen_name: 'lauren', name: 'Lauren' },
                              profile_image_url_https: 'https://pbs.twimg.com/lauren.jpg',
                            },
                          },
                        },
                        legacy: {
                          id_str: '7003',
                          full_text: 'Lauren comment',
                          in_reply_to_status_id_str: '7001',
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  });

  const parsed = parseTweetDetailResponse(multiAuthorPayload, 'TweetDetail', 'q_multi', '7003');
  assert.ok(parsed.thread, 'expected parsed thread');
  assert.equal(parsed.thread.isSingle, false);
  assert.equal(parsed.thread.tweets.length, 2, 'unrelated Alice reply must be excluded');
  assert.equal(parsed.thread.tweets[0].id, '7001');
  assert.equal(parsed.thread.tweets[0].author.handle, '@bob');
  assert.equal(parsed.thread.tweets[1].id, '7003');
  assert.equal(parsed.thread.tweets[1].author.handle, '@lauren');
  assert.equal(parsed.thread.targetTweetIndex, 1);
  assert.equal(parsed.thread.author.handle, '@lauren');
});

test('gql.28: external link card (summary_large_image) preview image is extracted as media', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_CARD_JSON, 'TweetDetail', 'q1');
  assert.ok(parsed.thread, 'expected parsed thread');
  const tweet = parsed.thread.tweets[0];
  assert.ok(tweet, 'expected tweet');
  assert.equal(tweet.author.handle, '@df_demo');
  assert.ok(tweet.media && tweet.media.length === 1, 'card preview image must be extracted as 1 media item');

  const media = tweet.media![0];
  assert.equal(media.type, 'image');
  assert.match(media.url, /name=orig/, 'must request highest available resolution');
  assert.equal(media.aspectRatio, 1.778, 'aspect ratio must be computed from card image dimensions');
  assert.equal(media.alt, "Review: Dragon's Dogma 2 On Switch 2");
});

test('gql.29: a quote of a quote is read as a second, nested level', () => {
  // Both channels carry the nesting; this one used to drop it, so the inner
  // author, body and media were missing from the card entirely.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_NESTED_QUOTE_JSON, 'TweetDetail', 'q1');
  const quote = parsed.thread?.tweets[0].quotePost;
  assert.ok(quote, 'expected a quote');
  assert.equal(quote!.text, 'Gemini 4 Argon 现已在 Devin Desktop 和 Devin CLI 中提供。');

  const inner = quote!.quotePost;
  assert.ok(inner, 'the inner quote must survive as its own level');
  assert.equal(inner!.author.handle, '@cognition');
  assert.equal(inner!.text, 'Gemini 4 Argon is now available in Devin Desktop and CLI.');
  assert.ok(inner!.media && inner!.media.length === 1, 'the inner quote keeps its own media');
  assert.equal(inner!.media![0].aspectRatio, 2, 'the inner media keeps its shape');
  // The outer quote's own media list stays its own: the inner picture is not
  // attributed to it, which is the failure the DOM channel had.
  assert.equal(quote!.media, undefined, "the inner quote's media is not the outer quote's");
});

test('gql.30: a chain deeper than the card prints is not extracted', () => {
  // The two-level bound is the card's print decision (`QUOTE_LEVELS`), not a
  // claim about X: no chain deeper than two has been sampled.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_NESTED_QUOTE_JSON, 'TweetDetail', 'q1');
  const inner = parsed.thread?.tweets[0].quotePost?.quotePost;
  assert.ok(inner, 'two levels are read');
  assert.equal(inner!.quotePost, undefined, 'and the third is not: the card prints two');
});

test('gql.31: a TweetResultByRestId body is read as a one-post thread', () => {
  // The operation is watched and cached by name, so a body it delivers has to
  // be usable. It carries no instruction list -- only `data.tweet.result` --
  // and before this branch existed every such payload reported "no tweets in
  // response" and the status page silently lost its GraphQL channel.
  const parsed = parseTweetDetailResponse(TWEET_RESULT_BY_REST_ID_JSON, 'TweetResultByRestId', 'q1');
  assert.ok(parsed.thread, `expected a thread, got ${parsed.failure?.reason}`);
  assert.equal(parsed.thread!.tweets.length, 1, 'this operation carries exactly the post it was asked for');
  assert.equal(parsed.thread!.isSingle, true);
  assert.equal(parsed.thread!.tweets[0].id, '6001');
  assert.equal(parsed.thread!.tweets[0].author.handle, '@rest');

  // And the target-id contract still holds: a different id is a miss, not a
  // card for whatever post the payload happened to hold.
  const miss = parseTweetDetailResponse(TWEET_RESULT_BY_REST_ID_JSON, 'TweetResultByRestId', 'q1', '6002');
  assert.equal(miss.thread, null);
});

test('gql.32: a quote of a deleted post is a tombstone, not the absence of a quote', () => {
  // `quoted_status_result` present with a tombstone result and no
  // `quoted_status_result` at all are different posts, and the DOM channel
  // answers them differently (`extractor.ts` `isUnavailableMarker` ->
  // `Card.tsx` tombstone branch). Collapsing both to `undefined` made the card
  // depend on which channel answered.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_QUOTE_TOMBSTONE_JSON, 'TweetDetail', 'q1');
  const quote = parsed.thread?.tweets[0].quotePost;
  assert.ok(quote, 'a quoted-but-deleted post still produces a quote level');
  assert.equal(quote!.isUnavailable, true);
  assert.equal(quote!.text, '', 'the tombstone carries no body to print');

  // The control: the same post without the field quotes nobody.
  const noQuote = parseTweetDetailResponse(TWEET_DETAIL_THREAD_JSON, 'TweetDetail', 'q1');
  assert.equal(noQuote.thread?.tweets[0].quotePost, undefined);
});

test('gql.33: a community note is read from the note body, not from X’s status or rating UI', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_COMMUNITY_NOTE_JSON, 'TweetDetail', 'q1');
  const note = parsed.thread?.tweets[0].communityNote;

  assert.equal(
    note,
    'The claimed size increase is due to a Steam bug.\n\nhttps://example.com/source',
    'the card prints the note’s own words'
  );
  assert.ok(!note!.includes('Readers added context'), 'the status header is not context');
  assert.ok(!note!.includes('Ratings are being collected'), 'the rating state is not context');
  assert.ok(!note!.includes('Do you find this helpful?'), 'the rating prompt is a control');

  // The control: a post with no pivot carries no note.
  const plain = parseTweetDetailResponse(TWEET_DETAIL_ENTITIES_JSON, 'TweetDetail', 'q1');
  assert.equal(plain.thread?.tweets[0].communityNote, undefined);
});

test('gql.34: the page’s rendered note wins even when the post body was not translated', () => {
  // X translates the post body and its community note independently. Gating the
  // merge on `translatedFrom` alone would keep the payload's source-language
  // note on a card whose note the reader saw translated.
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_COMMUNITY_NOTE_JSON, 'TweetDetail', 'q1');
  const thread = parsed.thread!;
  const originalBody = thread.tweets[0].text;

  const domThread: ThreadData = {
    author: thread.author,
    isSingle: true,
    targetTweetIndex: 0,
    tweets: [
      {
        id: thread.tweets[0].id,
        url: thread.tweets[0].url,
        author: thread.author,
        timestamp: thread.tweets[0].timestamp,
        text: 'the post body',
        communityNote: '机器翻译后的社区笔记',
      },
    ],
  };

  applyDomTranslation(thread, domThread);

  assert.equal(thread.tweets[0].communityNote, '机器翻译后的社区笔记');
  assert.equal(thread.tweets[0].text, originalBody, 'the body stays GraphQL’s when it was not translated');
});

test('gql.36: a quoted post’s community note is parsed from GraphQL and accepts DOM translation overlay', () => {
  const payload = JSON.stringify({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'tweet-2123922406821532053',
                sortIndex: '100',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '2123922406821532053',
                        core: {
                          user_results: {
                            result: {
                              legacy: {
                                name: 'An Average Gamer',
                                screen_name: 'AnAverageGamerX',
                                profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/a_normal.jpg',
                              },
                            },
                          },
                        },
                        legacy: {
                          id_str: '2123922406821532053',
                          full_text: 'Outer post body',
                          created_at: 'Fri Nov 21 07:32:00 +0000 2026',
                        },
                        quoted_status_result: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '2123880000000000001',
                            core: {
                              user_results: {
                                result: {
                                  legacy: {
                                    name: 'Gramiliki',
                                    screen_name: 'xgramiliki',
                                    profile_image_url_https: 'https://pbs.twimg.com/profile_images/2/b_normal.jpg',
                                  },
                                },
                              },
                            },
                            legacy: {
                              id_str: '2123880000000000001',
                              full_text: 'Quoted post body',
                              created_at: 'Fri Nov 21 04:48:00 +0000 2026',
                            },
                            birdwatch_pivot: {
                              title: 'Readers added context',
                              subtitle: {
                                text: 'GTAVI fanbase is currently review bombing Zelda.',
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  });

  const parsed = parseTweetDetailResponse(payload, 'TweetDetail', 'q1');
  const thread = parsed.thread!;
  assert.equal(thread.tweets[0].communityNote, undefined);
  assert.equal(
    thread.tweets[0].quotePost?.communityNote,
    'GTAVI fanbase is currently review bombing Zelda.'
  );

  // When the user saw the quoted post's note translated in the DOM (and the
  // outer tweet has neither translation nor note), the overlay still applies.
  const domThread: ThreadData = {
    author: thread.author,
    isSingle: true,
    targetTweetIndex: 0,
    tweets: [
      {
        id: thread.tweets[0].id,
        url: thread.tweets[0].url,
        author: thread.author,
        timestamp: thread.tweets[0].timestamp,
        text: 'Outer post body',
        quotePost: {
          author: thread.tweets[0].quotePost!.author,
          text: 'Quoted post body',
          communityNote: 'GTAVI 的粉丝群体目前正在对塞尔达进行评论轰炸。',
        },
      },
    ],
  };

  applyDomTranslation(thread, domThread);
  assert.equal(
    thread.tweets[0].quotePost?.communityNote,
    'GTAVI 的粉丝群体目前正在对塞尔达进行评论轰炸。'
  );
});

test('gql.35: all twenty media items X now allows reach the card', () => {
  // X raised a post's media ceiling from four to twenty on 2026-11-12. Both
  // `extended_entities.media` and `entities.media` carry the whole set; this
  // used to be sliced to the four the old grid had cells for.
  const payload = JSON.stringify({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'tweet-9401',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '9401',
                        core: {
                          user_results: {
                            result: { legacy: { screen_name: 'ada_builds', name: 'Ada Nakamura' } },
                          },
                        },
                        legacy: {
                          full_text: 'twenty pictures',
                          extended_entities: {
                            media: Array.from({ length: 20 }, (_, index) => ({
                              type: 'photo',
                              media_url_https: `https://pbs.twimg.com/media/twenty_${index}.jpg`,
                              original_info: { width: 1200, height: 1000 },
                            })),
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  });

  const parsed = parseTweetDetailResponse(payload, 'TweetDetail', 'q1');
  const media = parsed.thread?.tweets[0].media;
  assert.equal(media?.length, 20, 'the whole set must survive parsing');
  assert.match(media![19].url, /twenty_19\.jpg/, 'the last item is not dropped');
});

test('gql.36: a hollow tweet shell yields no thread so the resolver falls back to DOM', () => {
  // When X shifts `core`/`legacy` while `rest_id` and `avatar` survive, a
  // tweet carrying neither author identity nor own content must be rejected
  // instead of short-circuiting the DOM fallback with a blank card.
  const payload = JSON.stringify({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'tweet-9501',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '9501',
                        core: {
                          user_results: {
                            result: {
                              avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/a_normal.jpg' },
                            },
                          },
                        },
                        quoted_status_result: {
                          result: { __typename: 'TweetTombstone' },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  });

  const parsed = parseTweetDetailResponse(payload, 'TweetDetail', 'q1', '9501');
  assert.equal(parsed.thread, null, 'a hollow shell must not be treated as a valid thread');
  assert.equal(parsed.failure?.reason, 'no-tweets');
});

test('gql.37: empty handles are never treated as a single-author thread', () => {
  const makeEntry = (id: string, text: string, sortIndex: string) => ({
    entryId: `tweet-${id}`,
    sortIndex,
    content: {
      itemContent: {
        tweet_results: {
          result: {
            __typename: 'Tweet',
            rest_id: id,
            core: { user_results: { result: {} } },
            legacy: { full_text: text },
          },
        },
      },
    },
  });

  const payload = JSON.stringify({
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              makeEntry('9601', 'root post', '3'),
              makeEntry('9602', 'reply from someone else', '2'),
              makeEntry('9603', 'another unrelated reply', '1'),
            ],
          },
        ],
      },
    },
  });

  const parsed = parseTweetDetailResponse(payload, 'TweetDetail', 'q1', '9601');
  assert.ok(parsed.thread, 'a target post with own text is still usable');
  assert.deepEqual(
    parsed.thread!.tweets.map((t) => t.id),
    ['9601'],
    'unknown handles must not merge unrelated posts into one thread'
  );
  assert.equal(parsed.thread!.isSingle, true);
});

test('gql.38: early payloads captured before bridge attach are replayed on bridge ready', async () => {
  const scope = globalThis as Record<string, unknown>;
  const savedWindow = scope.window;
  const savedXhr = scope.XMLHttpRequest;

  const messageListeners: Array<(event: any) => void> = [];
  const posted: Array<{ data: any; origin: string }> = [];

  class FakeXhr {
    status = 200;
    responseText = '';
    private loadListeners: Array<() => void> = [];
    open(_method: string, _url: string) {}
    addEventListener(type: string, cb: () => void) {
      if (type === 'load') this.loadListeners.push(cb);
    }
    emitLoad() {
      for (const cb of this.loadListeners) cb();
    }
  }

  const fakeWindow = {
    location: { origin: 'https://x.com' },
    fetch: async () => ({ status: 200, clone: () => ({ text: async () => '{}' }) }),
    addEventListener(type: string, cb: (event: any) => void) {
      if (type === 'message') messageListeners.push(cb);
    },
    postMessage(data: any, origin: string) {
      posted.push({ data, origin });
      for (const cb of [...messageListeners]) {
        cb({ origin, source: fakeWindow, data });
      }
    },
  };

  scope.window = fakeWindow;
  scope.XMLHttpRequest = FakeXhr;

  try {
    await import('../../src/content/graphql/hook.ts');

    // Capture a TweetDetail payload before any bridge listener is attached.
    const xhr = new FakeXhr();
    xhr.open('GET', 'https://x.com/i/api/graphql/qid123/TweetDetail?variables={}');
    xhr.responseText = '{"data":{"early":true}}';
    xhr.emitLoad();

    assert.equal(
      posted.filter((m) => m.data?.type === 'post-to-card:graphql-payload').length,
      1,
      'initial capture posts once immediately'
    );

    // Bridge attaches later at document_idle and announces readiness.
    const replayed: any[] = [];
    fakeWindow.addEventListener('message', (event: any) => {
      if (event.data?.type === 'post-to-card:graphql-payload') {
        replayed.push(event.data);
      }
    });
    fakeWindow.postMessage(
      { source: 'post-to-card-graphql', type: 'post-to-card:graphql-bridge-ready' },
      'https://x.com'
    );

    assert.equal(replayed.length, 1, 'bridge receives the buffered early payload');
    assert.equal(replayed[0].operationName, 'TweetDetail');
    assert.equal(replayed[0].body, '{"data":{"early":true}}');

    // A second ready signal must not replay an already-drained buffer.
    fakeWindow.postMessage(
      { source: 'post-to-card-graphql', type: 'post-to-card:graphql-bridge-ready' },
      'https://x.com'
    );
    assert.equal(replayed.length, 1, 'buffer is cleared after replay');

    // `x-web` calls `https://api.x.com/graphql/<queryId>/<Op>` via `fetch`
    // without `/i/api/`; patchedFetch must intercept and forward it too.
    const xWebFetched: any[] = [];
    fakeWindow.addEventListener('message', (event: any) => {
      if (event.data?.operationName === 'TweetResultByRestId') {
        xWebFetched.push(event.data);
      }
    });
    await (fakeWindow.fetch as (url: string) => Promise<any>)(
      'https://api.x.com/graphql/KJx23lgF_dPw0AUrzzMXrg/TweetResultByRestId?variables={}'
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(xWebFetched.length, 1, 'api.x.com/graphql fetch must be intercepted');
    assert.equal(xWebFetched[0].queryId, 'KJx23lgF_dPw0AUrzzMXrg');
    assert.equal(xWebFetched[0].operationName, 'TweetResultByRestId');
  } finally {
    scope.window = savedWindow;
    scope.XMLHttpRequest = savedXhr;
  }
});

test('gql.39: parses api.x.com/graphql (x-web) details, counts, media_entities2, snake_case entries, and verification flags', () => {
  const payload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            __typename: 'TimelineAddEntries',
            entries: [
              {
                entry_id: 'cursor-top-1',
                sort_index: '999',
                content: { __typename: 'TimelineTimelineCursor', cursor_type: 'Top', value: 'x' },
              },
              {
                entry_id: 'tweet-2130461112986738901',
                sort_index: '2130548344013979648',
                content: {
                  __typename: 'TimelineTimelineItem',
                  content: {
                    __typename: 'TimelineTweet',
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '2130461112986738901',
                        core: {
                          user_results: {
                            result: {
                              __typename: 'User',
                              avatar: { image_url: 'https://pbs.twimg.com/profile_images/201/abc_normal.jpg' },
                              core: { name: '阿mi', screen_name: 'woshiamio' },
                              verification: { is_blue_verified: false },
                            },
                          },
                        },
                        counts: {
                          reply_count: 8,
                          retweet_count: 2,
                          favorite_count: 132,
                          bookmark_count: 1,
                        },
                        details: {
                          created_at_ms: 1796776486000,
                          display_text_range: [0, 12],
                          full_text: 'Hello #xweb! https://t.co/mediaTail',
                          hashtag_entities: [{ indices: [6, 11], text: 'xweb' }],
                          cashtag_entities: [],
                          in_reply_to_status_id_str: '2130461112986738000',
                        },
                        legacy: {
                          conversation_id_str: '2130461112986738000',
                          entities: {
                            media: [{ expanded_url: 'https://x.com/woshiamio/status/2130461112986738901/photo/1' }],
                          },
                          lang: 'zh',
                        },
                        media_entities2: [
                          {
                            __typename: 'ApiMediaEntity',
                            id_str: '2130461099275571200',
                            media_url_https: 'https://pbs.twimg.com/media/HZDrFQYb0AAyBpe.jpg',
                            original_info: { width: 1068, height: 1037 },
                            type: 'photo',
                          },
                        ],
                        mention_entities: [],
                        url_entities: [],
                        views: { count: '4064' },
                        quoted_status_result: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '2127826558102749355',
                            core: {
                              user_results: {
                                result: {
                                  __typename: 'User',
                                  avatar: { image_url: 'https://pbs.twimg.com/profile_images/205/grok_normal.jpg' },
                                  core: { name: 'Grok', screen_name: 'grok' },
                                  verification: { is_blue_verified: true, verified_type: 'Business' },
                                },
                              },
                            },
                            details: {
                              created_at_ms: 1796148359000,
                              display_text_range: [0, 15],
                              full_text: 'Give Grok Build',
                              hashtag_entities: [],
                              cashtag_entities: [],
                            },
                            legacy: { lang: 'en' },
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };

  const body = JSON.stringify(payload);
  const parsed = parseTweetDetailResponse(body, 'TweetDetail', 'qid-xweb', '2130461112986738901');
  assert.ok(parsed.thread, 'x-web GraphQL payload must produce a thread');
  const tweet = parsed.thread.tweets[0];
  assert.equal(tweet.author.handle, '@woshiamio');
  assert.equal(tweet.author.verified, false, 'verification.is_blue_verified: false must not report verified');
  assert.equal(tweet.text, 'Hello #xweb!');
  assert.equal(tweet.timestamp, new Date(1796776486000).toISOString());
  assert.equal(tweet.stats?.replies, '8');
  assert.equal(tweet.stats?.reposts, '2');
  assert.equal(tweet.stats?.likes, '132');
  assert.equal(tweet.stats?.bookmarks, '1');
  assert.equal(tweet.stats?.views, '4064');
  assert.equal(tweet.media?.length, 1, 'media_entities2 must supersede bare legacy.entities.media stubs');
  assert.match(tweet.media?.[0]?.url || '', /HZDrFQYb0AAyBpe/);
  assert.equal(tweet.quotePost?.author.handle, '@grok');
  assert.equal(tweet.quotePost?.author.verified, true);
  assert.equal(tweet.quotePost?.text, 'Give Grok Build');
  assert.equal(tweet.quotePost?.timestamp, new Date(1796148359000).toISOString());

  const links = parseReplyLinkage(body);
  assert.equal(
    links.get('2130461112986738901')?.inReplyToId,
    '2130461112986738000',
    'parseReplyLinkage must read reply linkage from x-web details.full_text tweets'
  );
});

test('gql.26: a range counted in code points keeps a trailing emoji whole', () => {
  const parsed = parseTweetDetailResponse(TWEET_RESULT_EMOJI_RANGE_JSON, 'TweetResultByRestId', 'q1');
  const text = parsed.thread?.tweets[0]?.text;
  assert.equal(text, 'Thank you 😉',
    'a range end stated in code points must not slice the emoji\'s surrogate pair');
});

test('gql.26a: entity ranges counted in code points stay aligned after astral emojis', () => {
  const cpRange = (text: string, needle: string): [number, number] => {
    const utf16Start = text.indexOf(needle);
    assert.ok(utf16Start >= 0, `needle ${needle} must exist in text`);
    const start = Array.from(text.slice(0, utf16Start)).length;
    const end = start + Array.from(needle).length;
    return [start, end];
  };

  const fullText = '🎉🚀 Launching #Postpress with @shirolin $X https://t.co/abc123XYZ and 🚀#dev';
  const payload = {
    data: {
      tweet: {
        result: {
          __typename: 'Tweet',
          rest_id: '26001',
          core: {
            user_results: {
              result: {
                __typename: 'User',
                core: { name: 'Ada', screen_name: 'ada_builds' },
                avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/ada_normal.jpg' },
              },
            },
          },
          legacy: {
            id_str: '26001',
            full_text: fullText,
            created_at: 'Fri Dec 11 08:00:00 +0000 2026',
            entities: {
              hashtags: [
                { text: 'Postpress', indices: cpRange(fullText, '#Postpress') },
                { text: 'dev', indices: cpRange(fullText, '#dev') },
              ],
              user_mentions: [
                { screen_name: 'shirolin', indices: cpRange(fullText, '@shirolin') },
              ],
              symbols: [
                { text: 'X', indices: cpRange(fullText, '$X') },
              ],
              urls: [
                {
                  url: 'https://t.co/abc123XYZ',
                  display_url: 'postpress.dev',
                  expanded_url: 'https://postpress.dev',
                  indices: cpRange(fullText, 'https://t.co/abc123XYZ'),
                },
              ],
            },
          },
        },
      },
    },
  };

  const parsed = parseTweetDetailResponse(JSON.stringify(payload), 'TweetResultByRestId', 'q-cp-entities');
  const tweet = parsed.thread?.tweets[0];
  assert.ok(tweet, 'expected parsed tweet');
  assert.deepEqual(tweet.richTokens, [
    { type: 'text', value: '🎉🚀 Launching ' },
    { type: 'hashtag', value: '#Postpress' },
    { type: 'text', value: ' with ' },
    { type: 'mention', value: '@shirolin' },
    { type: 'text', value: ' ' },
    { type: 'cashtag', value: '$X' },
    { type: 'text', value: ' ' },
    { type: 'link', value: 'postpress.dev', href: 'https://postpress.dev' },
    { type: 'text', value: ' and 🚀' },
    { type: 'hashtag', value: '#dev' },
  ]);
  for (const token of tweet.richTokens ?? []) {
    assert.equal(token.value.isWellFormed(), true, `token value must not contain lone surrogates: ${token.value}`);
  }

  // Single astral emoji immediately before an entity sits on an odd UTF-16
  // offset; code-point slicing must not split the surrogate pair into lone halves.
  const adjacentPayload = {
    data: {
      tweet: {
        result: {
          __typename: 'Tweet',
          rest_id: '26004',
          core: {
            user_results: {
              result: {
                __typename: 'User',
                core: { name: 'Ada', screen_name: 'ada_builds' },
                avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/ada_normal.jpg' },
              },
            },
          },
          legacy: {
            id_str: '26004',
            full_text: '🚀#dev',
            created_at: 'Fri Dec 11 08:00:00 +0000 2026',
            entities: {
              hashtags: [{ text: 'dev', indices: [1, 5] }],
            },
          },
        },
      },
    },
  };
  const adjacentParsed = parseTweetDetailResponse(JSON.stringify(adjacentPayload), 'TweetResultByRestId', 'q-cp-adj');
  const adjacentTokens = adjacentParsed.thread?.tweets[0]?.richTokens;
  assert.deepEqual(adjacentTokens, [
    { type: 'text', value: '🚀' },
    { type: 'hashtag', value: '#dev' },
  ]);
  for (const token of adjacentTokens ?? []) {
    assert.equal(token.value.isWellFormed(), true, `adjacent token must not contain lone surrogates: ${token.value}`);
  }
});

test('gql.26b: trailing article link after astral emojis is stripped by code points and malformed bounds are guarded', () => {
  const cpRange = (text: string, needle: string): [number, number] => {
    const utf16Start = text.indexOf(needle);
    assert.ok(utf16Start >= 0, `needle ${needle} must exist in text`);
    const start = Array.from(text.slice(0, utf16Start)).length;
    const end = start + Array.from(needle).length;
    return [start, end];
  };

  const makeArticlePayload = (fullText: string, indices: [number, number]) =>
    JSON.stringify({
      data: {
        tweet: {
          result: {
            __typename: 'Tweet',
            rest_id: '26002',
            core: {
              user_results: {
                result: {
                  __typename: 'User',
                  core: { name: 'Ada', screen_name: 'ada_builds' },
                  avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/ada_normal.jpg' },
                },
              },
            },
            article: {
              article_results: {
                result: {
                  __typename: 'ArticleEntity',
                  title: 'Notes on Unicode',
                },
              },
            },
            legacy: {
              id_str: '26002',
              full_text: fullText,
              created_at: 'Fri Dec 11 08:00:00 +0000 2026',
              entities: {
                urls: [
                  {
                    url: 'https://t.co/art123',
                    display_url: 'x.com/i/article/999',
                    expanded_url: 'https://x.com/i/article/999',
                    indices,
                  },
                ],
              },
            },
          },
        },
      },
    });

  const articleText = '🎉🚀 Deep dive https://t.co/art123';
  const validParsed = parseTweetDetailResponse(
    makeArticlePayload(articleText, cpRange(articleText, 'https://t.co/art123')),
    'TweetResultByRestId',
    'q-cp-article'
  );
  const validTweet = validParsed.thread?.tweets[0];
  assert.ok(validTweet, 'expected parsed article tweet');
  assert.equal(validTweet.text, '🎉🚀 Deep dive', 'trailing article t.co URL must be stripped by code-point indices');
  assert.deepEqual(validTweet.richTokens, [{ type: 'text', value: '🎉🚀 Deep dive ' }]);

  // Malformed negative start or inverted range must leave text unchanged and skip invalid richTokens.
  const cpLen = Array.from(articleText).length;
  const negStartParsed = parseTweetDetailResponse(
    makeArticlePayload(articleText, [-1, cpLen]),
    'TweetResultByRestId',
    'q-cp-article-neg'
  );
  assert.equal(negStartParsed.thread?.tweets[0]?.text, articleText);
  assert.equal(negStartParsed.thread?.tweets[0]?.richTokens, undefined);

  const emptyRangeParsed = parseTweetDetailResponse(
    makeArticlePayload(articleText, [cpLen, cpLen]),
    'TweetResultByRestId',
    'q-cp-article-empty'
  );
  assert.equal(emptyRangeParsed.thread?.tweets[0]?.text, articleText);
  assert.equal(emptyRangeParsed.thread?.tweets[0]?.richTokens, undefined);

  // Entity past a display_text_range-trimmed end must be skipped safely.
  const trimmedText = '🎉🚀 Hello https://t.co/media99';
  const trimmedEnd = Array.from('🎉🚀 Hello').length;
  const trimmedPayload = JSON.stringify({
    data: {
      tweet: {
        result: {
          __typename: 'Tweet',
          rest_id: '26003',
          core: {
            user_results: {
              result: {
                __typename: 'User',
                core: { name: 'Ada', screen_name: 'ada_builds' },
                avatar: { image_url: 'https://pbs.twimg.com/profile_images/1/ada_normal.jpg' },
              },
            },
          },
          legacy: {
            id_str: '26003',
            full_text: trimmedText,
            display_text_range: [0, trimmedEnd],
            created_at: 'Fri Dec 11 08:00:00 +0000 2026',
            entities: {
              urls: [
                {
                  url: 'https://t.co/media99',
                  display_url: 'pic.x.com/media99',
                  expanded_url: 'https://x.com/ada_builds/status/26003/photo/1',
                  indices: cpRange(trimmedText, 'https://t.co/media99'),
                },
              ],
            },
          },
        },
      },
    },
  });
  const trimmedParsed = parseTweetDetailResponse(trimmedPayload, 'TweetResultByRestId', 'q-cp-trimmed');
  assert.equal(trimmedParsed.thread?.tweets[0]?.text, '🎉🚀 Hello');
  assert.equal(trimmedParsed.thread?.tweets[0]?.richTokens, undefined);
});

test('gql.27: x-web reply_to_results.rest_id feeds reply linkage and multi-level detail chains', () => {
  // Observed 2026-12-14 on x-web (`api.x.com/graphql/`) for both HomeTimeline
  // and TweetDetail: `legacy` and `details` carry no `in_reply_to_status_id_str`;
  // the replied-to post id sits on `reply_to_results.rest_id`.
  const makeXWebTweet = (
    id: string,
    handle: string,
    name: string,
    text: string,
    replyToId?: string
  ) => ({
    __typename: 'Tweet',
    rest_id: id,
    core: {
      user_results: {
        result: {
          __typename: 'User',
          rest_id: `u-${handle}`,
          core: { name, screen_name: handle },
          avatar: { image_url: `https://pbs.twimg.com/profile_images/1/${handle}_normal.jpg` },
          verification: { is_blue_verified: false },
        },
      },
    },
    legacy: { conversation_id_str: '2132011992181256680', entities: {}, lang: 'en' },
    details: { created_at_ms: 1796776486000, full_text: text },
    ...(replyToId
      ? {
          reply_to_results: {
            __typename: 'TweetResults',
            id: `VHdlZXRSZXN1bHRzOj${replyToId}`,
            rest_id: replyToId,
          },
        }
      : {}),
  });

  const payload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'tweet-2132011992181256680',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: makeXWebTweet('2132011992181256680', 'alice', 'Alice', 'Root post'),
                    },
                  },
                },
              },
              {
                entryId: 'tweet-2132042710324498766',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: makeXWebTweet(
                        '2132042710324498766',
                        'bob',
                        'Bob',
                        'Middle reply',
                        '2132011992181256680'
                      ),
                    },
                  },
                },
              },
              {
                entryId: 'tweet-2132043675282874760',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: makeXWebTweet(
                        '2132043675282874760',
                        'carol',
                        'Carol',
                        'Leaf reply',
                        '2132042710324498766'
                      ),
                    },
                  },
                },
              },
              // A shallower duplicate of the middle reply without `reply_to_results`
              // must not wipe the linkage already parsed above.
              {
                entryId: 'tweet-dup',
                content: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        rest_id: '2132042710324498766',
                        details: { full_text: 'Middle reply' },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };

  const body = JSON.stringify(payload);
  const links = parseReplyLinkage(body);
  assert.equal(links.get('2132042710324498766')?.inReplyToId, '2132011992181256680');
  assert.equal(links.get('2132043675282874760')?.inReplyToId, '2132042710324498766');

  const parsed = parseTweetDetailResponse(body, 'TweetDetail', 'qid-xweb-reply', '2132043675282874760');
  assert.ok(parsed.thread, 'detail response must parse');
  assert.deepEqual(
    parsed.thread.tweets.map((t) => t.id),
    ['2132011992181256680', '2132042710324498766', '2132043675282874760'],
    'three-level reply chain must keep the middle reply instead of falling back to root + leaf only'
  );
  assert.equal(parsed.thread.targetTweetIndex, 2);
});

test('gql.28: TimelineAddToModule tweets are collected alongside TimelineAddEntries and can be targeted', () => {
  const makeTweet = (id: string, text: string, replyToId?: string) => ({
    __typename: 'Tweet',
    rest_id: id,
    core: {
      user_results: {
        result: {
          __typename: 'User',
          rest_id: 'u-ada',
          legacy: {
            name: 'Ada',
            screen_name: 'ada_builds',
            profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/ada_normal.jpg',
          },
        },
      },
    },
    legacy: {
      id_str: id,
      conversation_id_str: '2001',
      full_text: text,
      created_at: 'Mon Jan 01 00:00:00 +0000 2026',
      ...(replyToId ? { in_reply_to_status_id_str: replyToId } : {}),
    },
  });

  const payload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              {
                entryId: 'tweet-2001',
                sortIndex: '100',
                content: {
                  itemContent: {
                    tweet_results: { result: makeTweet('2001', 'Root post') },
                  },
                },
              },
            ],
          },
          {
            type: 'TimelineAddToModule',
            moduleEntryId: 'conversationthread-2001',
            moduleItems: [
              {
                entryId: 'conversationthread-2001-tweet-2001-dup',
                item: {
                  itemContent: {
                    tweet_results: { result: makeTweet('2001', 'Duplicate root post') },
                  },
                },
              },
              {
                entryId: 'conversationthread-2001-tweet-2002',
                item: {
                  itemContent: {
                    tweet_results: { result: makeTweet('2002', 'Second post from module', '2001') },
                  },
                },
              },
              {
                entryId: 'conversationthread-2001-cursor-showmore',
                item: {
                  itemContent: {
                    itemType: 'TimelineTimelineCursor',
                    cursorType: 'ShowMore',
                    value: 'cursor-next',
                  },
                },
              },
              {
                entryId: 'conversationthread-2001-tweet-2003',
                item: {
                  itemContent: {
                    tweet_results: { result: makeTweet('2003', 'Third post from module', '2002') },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };

  const body = JSON.stringify(payload);
  const parsed = parseTweetDetailResponse(body, 'TweetDetail', 'qid-add-to-module');
  assert.ok(parsed.thread, 'combined TimelineAddEntries + TimelineAddToModule payload must parse');
  assert.deepEqual(
    parsed.thread.tweets.map((t) => t.id),
    ['2001', '2002', '2003'],
    'must include lazily loaded module tweets in order while skipping duplicates and cursors'
  );

  const targeted = parseTweetDetailResponse(body, 'TweetDetail', 'qid-add-to-module', '2002');
  assert.ok(targeted.thread, 'targeting a tweet delivered in TimelineAddToModule must succeed');
  assert.equal(targeted.failure, undefined);
  assert.equal(targeted.thread.tweets[targeted.thread.targetTweetIndex ?? -1]?.id, '2002');
});

test('gql.29: standalone TimelineAddToModule response parses its tweets instead of returning no-tweets', () => {
  const payload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          {
            type: 'TimelineAddToModule',
            moduleEntryId: 'conversationthread-3001',
            moduleItems: [
              {
                entryId: 'conversationthread-3001-tweet-3002',
                item: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '3002',
                        core: {
                          user_results: {
                            result: {
                              __typename: 'User',
                              rest_id: 'u-ada',
                              legacy: {
                                name: 'Ada',
                                screen_name: 'ada_builds',
                                profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/ada_normal.jpg',
                              },
                            },
                          },
                        },
                        legacy: {
                          id_str: '3002',
                          full_text: 'Standalone module tweet',
                          created_at: 'Mon Jan 01 00:00:00 +0000 2026',
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };

  const parsed = parseTweetDetailResponse(
    JSON.stringify(payload),
    'TweetDetail',
    'qid-standalone-module',
    '3002'
  );
  assert.ok(parsed.thread, 'standalone TimelineAddToModule response must yield a thread');
  assert.equal(parsed.failure, undefined);
  assert.deepEqual(parsed.thread.tweets.map((t) => t.id), ['3002']);
  assert.equal(parsed.thread.targetTweetIndex, 0);
});

test('gql.30: malformed moduleItems values and non-object elements are ignored safely', () => {
  const payload = {
    data: {
      threaded_conversation_with_injections_v2: {
        instructions: [
          { type: 'TimelineAddToModule', moduleItems: null },
          { type: 'TimelineAddToModule', moduleItems: undefined },
          { type: 'TimelineAddToModule', moduleItems: { notAnArray: true } },
          { type: 'TimelineAddToModule', moduleItems: 'invalid' },
          {
            type: 'TimelineAddToModule',
            moduleItems: [
              null,
              'not-an-object',
              42,
              ['nested-array'],
              {
                entryId: 'conversationthread-4001-tweet-4001',
                item: {
                  itemContent: {
                    tweet_results: {
                      result: {
                        __typename: 'Tweet',
                        rest_id: '4001',
                        core: {
                          user_results: {
                            result: {
                              __typename: 'User',
                              rest_id: 'u-ada',
                              legacy: {
                                name: 'Ada',
                                screen_name: 'ada_builds',
                                profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/ada_normal.jpg',
                              },
                            },
                          },
                        },
                        legacy: {
                          id_str: '4001',
                          full_text: 'Valid tweet after malformed items',
                          created_at: 'Mon Jan 01 00:00:00 +0000 2026',
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        ],
      },
    },
  };

  const parsed = parseTweetDetailResponse(JSON.stringify(payload), 'TweetDetail', 'qid-malformed-module');
  assert.ok(parsed.thread, 'valid module tweet must still parse despite malformed moduleItems');
  assert.deepEqual(parsed.thread.tweets.map((t) => t.id), ['4001']);
});

test('gql.40: a retweet of a quote post preserves the nested original timestamp and quotePost', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_RETWEET_QUOTE_JSON, 'TweetDetail', 'q1');
  const tweet = parsed.thread?.tweets[0];
  assert.ok(tweet, 'expected a tweet');
  assert.equal(tweet!.author.handle, '@bob');
  assert.equal(tweet!.retweetedBy, '@alice');
  assert.equal(
    tweet!.timestamp,
    '2024-01-15T09:30:00.000Z',
    'timestamp must come from the nested original tweet, not the outer retweet wrapper'
  );
  const quote = tweet!.quotePost;
  assert.ok(quote, 'expected quotePost from the nested original tweet');
  assert.equal(quote!.author.handle, '@carol_quoted');
  assert.equal(quote!.text, 'Primary source note.');
  assert.equal(quote!.timestamp, '2024-01-14T12:00:00.000Z');
  assert.match(quote!.url || '', /carol_quoted\/status\/3050/);
});

test('gql.41: a retweet of a quote tombstone preserves the unavailable quote card', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_RETWEET_QUOTE_TOMBSTONE_JSON, 'TweetDetail', 'q1');
  const tweet = parsed.thread?.tweets[0];
  assert.ok(tweet, 'expected a tweet');
  assert.equal(tweet!.timestamp, '2025-12-22T17:00:00.000Z');
  const quote = tweet!.quotePost;
  assert.ok(quote, 'expected an unavailable quotePost tombstone from the nested original');
  assert.equal(quote!.isUnavailable, true);
  assert.equal(quote!.text, '');
});

test('gql.42: a retweet whose nested original omits created_at falls back to the outer timestamp', () => {
  const parsed = parseTweetDetailResponse(TWEET_DETAIL_RETWEET_NO_INNER_DATE_JSON, 'TweetDetail', 'q1');
  const tweet = parsed.thread?.tweets[0];
  assert.ok(tweet, 'expected a tweet');
  assert.equal(
    tweet!.timestamp,
    '2025-12-22T19:00:00.000Z',
    'missing nested created_at must fall back to the outer wrapper timestamp instead of blanking it'
  );
});

test('gql.43: pruned traversal produces identical reply linkage to unpruned walk across all fixtures', () => {
  // Reference unpruned DFS walker matching the pre-optimization traversal.
  function unprunedReplyLinkage(body: string): Map<string, { inReplyToId?: string }> {
    const found = new Map<string, { inReplyToId?: string }>();
    let payload: unknown;
    try {
      payload = JSON.parse(body);
    } catch {
      return found;
    }
    const stack: unknown[] = [payload];
    let visited = 0;
    while (stack.length > 0 && visited < 250_000) {
      const node = stack.pop();
      visited++;
      if (!node || typeof node !== 'object') continue;
      if (Array.isArray(node)) {
        for (const item of node) stack.push(item);
        continue;
      }
      const tweet = node as Record<string, unknown>;
      const legacy =
        typeof tweet.legacy === 'object' && tweet.legacy !== null && !Array.isArray(tweet.legacy)
          ? (tweet.legacy as Record<string, unknown>)
          : undefined;
      const details =
        typeof tweet.details === 'object' && tweet.details !== null && !Array.isArray(tweet.details)
          ? (tweet.details as Record<string, unknown>)
          : undefined;
      const hasPostText =
        (legacy && typeof legacy.full_text === 'string') ||
        (details && typeof details.full_text === 'string');
      if (hasPostText) {
        const id =
          (typeof tweet.rest_id === 'string' && tweet.rest_id) ||
          (typeof legacy?.id_str === 'string' && legacy.id_str) ||
          undefined;
        if (id) {
          const replyTo =
            typeof tweet.reply_to_results === 'object' &&
            tweet.reply_to_results !== null &&
            !Array.isArray(tweet.reply_to_results)
              ? (tweet.reply_to_results as Record<string, unknown>)
              : undefined;
          const replyToResult =
            replyTo &&
            typeof replyTo.result === 'object' &&
            replyTo.result !== null &&
            !Array.isArray(replyTo.result)
              ? (replyTo.result as Record<string, unknown>)
              : undefined;
          const inReplyToId =
            (typeof legacy?.in_reply_to_status_id_str === 'string' && legacy.in_reply_to_status_id_str) ||
            (typeof details?.in_reply_to_status_id_str === 'string' && details.in_reply_to_status_id_str) ||
            (typeof replyTo?.rest_id === 'string' && replyTo.rest_id) ||
            (typeof replyToResult?.rest_id === 'string' && replyToResult.rest_id) ||
            undefined;
          if (inReplyToId || !found.has(id)) {
            found.set(id, { inReplyToId });
          }
        }
      }
      for (const key in tweet) {
        if (Object.hasOwn(tweet, key)) stack.push(tweet[key]);
      }
    }
    return found;
  }

  const xWebBody = JSON.stringify({
    data: {
      home: {
        home_timeline_urt: {
          instructions: [
            {
              entries: [
                {
                  content: {
                    content: {
                      tweet_results: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: '31001',
                          details: { full_text: 'x-web root post' },
                          legacy: { lang: 'en' },
                        },
                      },
                    },
                  },
                },
                {
                  content: {
                    content: {
                      tweet_results: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: '31002',
                          details: { full_text: 'x-web reply post' },
                          reply_to_results: { rest_id: '31001' },
                          legacy: { lang: 'en' },
                        },
                      },
                    },
                  },
                },
              ],
            },
          ],
        },
      },
    },
  });

  const fixtures: Array<[string, string]> = [
    ['TWEET_DETAIL_THREAD_JSON', TWEET_DETAIL_THREAD_JSON],
    ['TWEET_DETAIL_QUOTE_JSON', TWEET_DETAIL_QUOTE_JSON],
    ['TWEET_DETAIL_RETWEET_JSON', TWEET_DETAIL_RETWEET_JSON],
    ['TWEET_DETAIL_RETWEET_QUOTE_JSON', TWEET_DETAIL_RETWEET_QUOTE_JSON],
    ['TWEET_DETAIL_RETWEET_QUOTE_TOMBSTONE_JSON', TWEET_DETAIL_RETWEET_QUOTE_TOMBSTONE_JSON],
    ['TWEET_DETAIL_RETWEET_NO_INNER_DATE_JSON', TWEET_DETAIL_RETWEET_NO_INNER_DATE_JSON],
    ['TWEET_DETAIL_TOMBSTONE_JSON', TWEET_DETAIL_TOMBSTONE_JSON],
    ['TWEET_DETAIL_QUOTE_TOMBSTONE_JSON', TWEET_DETAIL_QUOTE_TOMBSTONE_JSON],
    ['TWEET_DETAIL_CURSOR_ONLY_JSON', TWEET_DETAIL_CURSOR_ONLY_JSON],
    ['TWEET_DETAIL_VISIBILITY_JSON', TWEET_DETAIL_VISIBILITY_JSON],
    ['TWEET_RESULT_BY_REST_ID_JSON', TWEET_RESULT_BY_REST_ID_JSON],
    ['TWEET_DETAIL_NEW_USER_SHAPE_JSON', TWEET_DETAIL_NEW_USER_SHAPE_JSON],
    ['TWEET_DETAIL_ENTITIES_JSON', TWEET_DETAIL_ENTITIES_JSON],
    ['TWEET_DETAIL_MEDIA_PERMALINK_JSON', TWEET_DETAIL_MEDIA_PERMALINK_JSON],
    ['TWEET_DETAIL_MEDIA_WITH_LINK_JSON', TWEET_DETAIL_MEDIA_WITH_LINK_JSON],
    ['HOME_TIMELINE_SELF_THREAD_JSON', HOME_TIMELINE_SELF_THREAD_JSON],
    ['TWEET_DETAIL_CARD_JSON', TWEET_DETAIL_CARD_JSON],
    ['TWEET_DETAIL_NESTED_QUOTE_JSON', TWEET_DETAIL_NESTED_QUOTE_JSON],
    ['TWEET_DETAIL_COMMUNITY_NOTE_JSON', TWEET_DETAIL_COMMUNITY_NOTE_JSON],
    ['TWEET_RESULT_EMOJI_RANGE_JSON', TWEET_RESULT_EMOJI_RANGE_JSON],
    ['x-web details.full_text', xWebBody],
  ];

  for (const [name, body] of fixtures) {
    const expected = unprunedReplyLinkage(body);
    const actual = parseReplyLinkage(body);
    assert.deepEqual(
      Object.fromEntries(actual),
      Object.fromEntries(expected),
      `pruned traversal must match unpruned reply linkage for ${name}`
    );
  }
});

test('gql.44: parseTweetById retains its public contract for responsive-web, nested quotes/retweets, and invalid input', () => {
  const fromThread = parseTweetById(TWEET_DETAIL_THREAD_JSON, '1002');
  assert.ok(fromThread, 'must find tweet inside thread module');
  assert.equal(fromThread!.id, '1002');
  assert.equal(fromThread!.author.handle, '@ada_builds');

  const fromQuote = parseTweetById(TWEET_DETAIL_QUOTE_JSON, '1999');
  assert.ok(fromQuote, 'must find nested quoted tweet');
  assert.equal(fromQuote!.author.handle, '@grace');

  const fromRetweet = parseTweetById(TWEET_DETAIL_RETWEET_JSON, '2999');
  assert.ok(fromRetweet, 'must find nested retweeted original tweet');
  assert.equal(fromRetweet!.author.handle, '@bob');

  assert.equal(parseTweetById('not json', '1001'), null);
  assert.equal(parseTweetById(TWEET_DETAIL_THREAD_JSON, '999999'), null);
  assert.equal(parseTweetById('', '1001'), null);
});

export function runTierGraphQL() {
  return run();
}
