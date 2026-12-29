/**
 * GraphQL payload fixtures.
 *
 * Shapes are taken from the current TweetDetail response structure, with the
 * identifiers shortened. They exist to pin the parser's field mapping, not to
 * simulate X's full response.
 */

/** A conversation module holding three tweets from one author. */
export const TWEET_DETAIL_THREAD_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-1003',
              sortIndex: '3',
              content: {
                itemContent: {
                  __typename: 'TimelineTweet',
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '1003',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'ada_builds', name: 'Ada Nakamura' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/ada.jpg',
                            is_blue_verified: true
                          }
                        }
                      },
                      note_tweet: {
                        note_tweet_results: { result: { text: 'Third post, long form body.' } }
                      },
                      legacy: {
                        full_text: 'Third post…',
                        created_at: 'Mon Dec 22 19:38:26 +0000 2025',
                        conversation_id_str: '1000',
                        reply_count: 31,
                        retweet_count: 1100,
                        favorite_count: 9400,
                        bookmark_count: 203,
                        extended_entities: {
                          media: [
                            {
                              type: 'photo',
                              media_url_https: 'https://pbs.twimg.com/media/one.jpg',
                              original_info: { width: 800, height: 500 },
                              ext_alt_text: 'a chart'
                            }
                          ]
                        }
                      },
                      views: { count: '377000' }
                    }
                  }
                }
              }
            },
            {
              // A conversation module: X puts the posts on the entry itself
              // and nests each one an extra level down under `item`.
              entryType: 'TimelineTimelineModule',
              entryId: 'conversationthread-1000',
              sortIndex: '2',
              items: [
                {
                  entryId: 'tweet-1002',
                  item: {
                    clientEventInfo: { component: 'ConversationThread', element: 'Tweet' },
                    itemContent: {
                      itemType: 'TimelineTweet',
                      tweetDisplayType: 'Tweet',
                      tweet_results: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: '1002',
                          core: {
                            user_results: {
                              result: {
                                legacy: { screen_name: 'ada_builds', name: 'Ada Nakamura' },
                                profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/ada.jpg'
                              }
                            }
                          },
                          legacy: {
                            full_text: 'Second post',
                            created_at: 'Mon Dec 22 19:30:00 +0000 2025',
                            conversation_id_str: '1000'
                          }
                        }
                      }
                    }
                  }
                }
              ]
            },
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-1001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '1001',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'ada_builds', name: 'Ada Nakamura' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/ada.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'First post',
                        created_at: 'Mon Dec 22 19:20:00 +0000 2025',
                        conversation_id_str: '1000'
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/** A single tweet carrying a quoted post. */
export const TWEET_DETAIL_QUOTE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-2001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '2001',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'erin', name: 'Erin' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/2/erin.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'look at this',
                        created_at: 'Mon Dec 22 19:00:00 +0000 2025',
                        is_quote_status: true
                      },
                      quoted_status_result: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: '1999',
                          core: {
                            user_results: {
                              result: {
                                legacy: { screen_name: 'grace', name: 'Grace' },
                                profile_image_url_https: 'https://pbs.twimg.com/profile_images/3/grace.jpg'
                              }
                            }
                          },
                          legacy: {
                            full_text: 'The most damaging phrase...',
                            created_at: 'Mon Dec 22 18:00:00 +0000 2025'
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/** A tweet quoting a post that itself quotes a third. */
export const TWEET_DETAIL_NESTED_QUOTE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-4001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '4001',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'gkev1n', name: 'gKev1n' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/gkev.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: '这把赚大发了',
                        created_at: 'Mon Dec 22 19:20:00 +0000 2025'
                      },
                      quoted_status_result: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: '4002',
                          core: {
                            user_results: {
                              result: {
                                legacy: { screen_name: 'devindevelopers', name: 'Devin Developers' },
                                profile_image_url_https: 'https://pbs.twimg.com/profile_images/2/devin.jpg'
                              }
                            }
                          },
                          legacy: {
                            full_text: 'Gemini 4 Argon 现已在 Devin Desktop 和 Devin CLI 中提供。',
                            created_at: 'Mon Dec 22 19:00:00 +0000 2025'
                          },
                          quoted_status_result: {
                            result: {
                              __typename: 'Tweet',
                              rest_id: '4003',
                              core: {
                                user_results: {
                                  result: {
                                    legacy: { screen_name: 'cognition', name: 'Cognition' },
                                    profile_image_url_https: 'https://pbs.twimg.com/profile_images/3/cog.jpg'
                                  }
                                }
                              },
                              legacy: {
                                full_text: 'Gemini 4 Argon is now available in Devin Desktop and CLI.',
                                created_at: 'Mon Dec 22 18:00:00 +0000 2025',
                                extended_entities: {
                                  media: [{
                                    type: 'photo',
                                    media_url_https: 'https://pbs.twimg.com/media/chart.png',
                                    original_info: { width: 800, height: 400 }
                                  }]
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/** A tweet whose quote chain the payload truncates at depth 1.
 *
 * Mirrors the real `TweetDetail` shape for a quote of a quote: the outer
 * `quoted_status_result` carries no further `quoted_status_result` of its own,
 * so the parser cannot produce the innermost level. The DOM still renders it
 * (`NESTED_QUOTE_PREVIEW_HTML`), which is what the resolver backfill is for.
 */
export const TWEET_DETAIL_SHALLOW_QUOTE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-2110105649778700290',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '2110105649778700290',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'GKev1n', name: 'gKev1n' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/gkev.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: '这把赚大发了',
                        created_at: 'Tue Oct 14 04:29:25 +0000 2026'
                      },
                      quoted_status_result: {
                        result: {
                          __typename: 'Tweet',
                          rest_id: '2110043905010053185',
                          core: {
                            user_results: {
                              result: {
                                legacy: { screen_name: 'devindevelopers', name: 'Devin Developers' },
                                profile_image_url_https: 'https://pbs.twimg.com/profile_images/2/devin.jpg'
                              }
                            }
                          },
                          legacy: {
                            full_text: 'Gemini 4 Argon is now available in Devin Desktop and CLI.',
                            created_at: 'Tue Oct 14 00:24:04 +0000 2026',
                            is_quote_status: true
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});
/** A retweet: the visible body belongs to the nested original. */
export const TWEET_DETAIL_RETWEET_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-3001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '3001',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'alice', name: 'Alice' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/4/alice.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'RT @bob: original words',
                        created_at: 'Mon Dec 22 19:00:00 +0000 2025',
                        retweeted_status_result: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '2999',
                            core: {
                              user_results: {
                                result: {
                                  legacy: { screen_name: 'bob', name: 'Bob' },
                                  profile_image_url_https: 'https://pbs.twimg.com/profile_images/5/bob.jpg'
                                }
                              }
                            },
                            legacy: {
                              full_text: 'original words',
                              created_at: 'Mon Dec 22 18:00:00 +0000 2025',
                              extended_entities: {
                                media: [
                                  {
                                    type: 'animated_gif',
                                    media_url_https: 'https://pbs.twimg.com/tweet_video_thumb/gif.jpg',
                                    original_info: { width: 600, height: 400 },
                                    video_info: {
                                      duration_millis: 4000,
                                      variants: [
                                        { content_type: 'video/mp4', bitrate: 832000, url: 'https://video.twimg.com/gif.mp4' }
                                      ]
                                    }
                                  }
                                ]
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/** A retweet of a quote post: both original timestamp and nested quote belong to the original. */
export const TWEET_DETAIL_RETWEET_QUOTE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-3101',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '3101',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'alice', name: 'Alice' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/4/alice.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'RT @bob: worth reading this',
                        created_at: 'Sun Dec 27 03:00:00 +0000 2026',
                        retweeted_status_result: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '3099',
                            core: {
                              user_results: {
                                result: {
                                  legacy: { screen_name: 'bob', name: 'Bob' },
                                  profile_image_url_https: 'https://pbs.twimg.com/profile_images/5/bob.jpg'
                                }
                              }
                            },
                            legacy: {
                              full_text: 'worth reading this',
                              created_at: 'Mon Jan 15 09:30:00 +0000 2024',
                              is_quote_status: true
                            },
                            quoted_status_result: {
                              result: {
                                __typename: 'Tweet',
                                rest_id: '3050',
                                core: {
                                  user_results: {
                                    result: {
                                      legacy: { screen_name: 'carol_quoted', name: 'Carol' },
                                      profile_image_url_https: 'https://pbs.twimg.com/profile_images/6/carol.jpg'
                                    }
                                  }
                                },
                                legacy: {
                                  full_text: 'Primary source note.',
                                  created_at: 'Sun Jan 14 12:00:00 +0000 2024'
                                }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/** A retweet whose nested original quotes a deleted post (tombstone). */
export const TWEET_DETAIL_RETWEET_QUOTE_TOMBSTONE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-3201',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '3201',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'alice', name: 'Alice' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/4/alice.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'RT @bob: quoting a deleted post',
                        created_at: 'Mon Dec 22 19:00:00 +0000 2025',
                        retweeted_status_result: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '3199',
                            core: {
                              user_results: {
                                result: {
                                  legacy: { screen_name: 'bob', name: 'Bob' },
                                  profile_image_url_https: 'https://pbs.twimg.com/profile_images/5/bob.jpg'
                                }
                              }
                            },
                            legacy: {
                              full_text: 'quoting a deleted post',
                              created_at: 'Mon Dec 22 17:00:00 +0000 2025',
                              is_quote_status: true
                            },
                            quoted_status_result: {
                              result: {
                                __typename: 'TweetTombstone',
                                tombstone: { text: { text: 'This Post was deleted.' } }
                              }
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/** A retweet whose nested original omits created_at, falling back to the outer timestamp. */
export const TWEET_DETAIL_RETWEET_NO_INNER_DATE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-3301',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '3301',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'alice', name: 'Alice' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/4/alice.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'RT @bob: undated original',
                        created_at: 'Mon Dec 22 19:00:00 +0000 2025',
                        retweeted_status_result: {
                          result: {
                            __typename: 'Tweet',
                            rest_id: '3299',
                            core: {
                              user_results: {
                                result: {
                                  legacy: { screen_name: 'bob', name: 'Bob' },
                                  profile_image_url_https: 'https://pbs.twimg.com/profile_images/5/bob.jpg'
                                }
                              }
                            },
                            legacy: {
                              full_text: 'undated original'
                            }
                          }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/** A tweet that was deleted. */
export const TWEET_DETAIL_TOMBSTONE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-4001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'TweetTombstone',
                      tombstone: { text: { text: 'This Post was deleted.' } }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/**
 * A tweet quoting a post that no longer exists.
 *
 * X still sends `quoted_status_result`, but its `result` is a tombstone rather
 * than a `Tweet`. That is not the same as quoting nobody: the DOM channel draws
 * a tombstone box here, so a parser that returns `undefined` makes the two
 * channels disagree about the same post.
 */
export const TWEET_DETAIL_QUOTE_TOMBSTONE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-4101',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '4101',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'erin', name: 'Erin' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/2/erin.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'and it is gone',
                        created_at: 'Mon Dec 22 19:00:00 +0000 2025',
                        is_quote_status: true
                      },
                      quoted_status_result: {
                        result: {
                          __typename: 'TweetTombstone',
                          tombstone: { text: { text: 'This Post was deleted.' } }
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/**
 * A tweet whose author uses the newer user shape.
 *
 * X moved the user object's profile fields out of `legacy`: the avatar now
 * lives at `avatar.image_url` while `name`/`screen_name` live in `core`. The
 * older `profile_image_url_https` field is absent here on purpose, so a parser
 * that only reads the legacy path drops the avatar to a placeholder.
 */
export const TWEET_DETAIL_NEW_USER_SHAPE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-7001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '7001',
                      core: {
                        user_results: {
                          result: {
                            core: { screen_name: 'mkdir_demo', name: 'Mark' },
                            avatar: {
                              image_url: 'https://pbs.twimg.com/profile_images/1000000000000000121/mark_normal.jpg'
                            },
                            is_blue_verified: true
                          }
                        }
                      },
                      legacy: {
                        full_text: 'new shape',
                        created_at: 'Wed Oct 01 14:24:00 +0000 2026'
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/**
 * A long-form post carrying an X article.
 *
 * Transcribed from a real `TweetResultByRestId` response captured on 2026-10-09
 * (`docs/observed-dom-2026-10-09.md`). Three details are load-bearing:
 *
 *   - `title` carries a trailing space (`"A Field Guide to Print-Grade Cards "`), which X really
 *     sends and which would otherwise print as a phantom gap on the card;
 *   - the cover's dimensions are the only source of its ratio, since the article
 *     entity carries no aspect ratio of its own;
 *   - the body's last entity expands to `/i/article/<id>`, a link X does not
 *     render, so a card built from this payload used to grow an `x.com/i/article`
 *     tail the DOM channel never showed.
 */
export const TWEET_DETAIL_ARTICLE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-900000000000000001',
              sortIndex: '1',
              content: {
                itemContent: {
                  __typename: 'TimelineTweet',
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '900000000000000001',
                      core: {
                        user_results: {
                          result: {
                            core: { screen_name: 'ada_builds', name: 'Ada Nakamura' },
                            avatar: { image_url: 'https://pbs.twimg.com/profile_images/1000000000000000001/ada_normal.jpg' },
                            is_blue_verified: true
                          }
                        }
                      },
                      article: {
                        article_results: {
                          id: 'QXJ0aWNsZUVudGl0eVJlc3VsdHM6MjEwODMwMTUwNDU2MjI2MjAxNg==',
                          result: {
                            __typename: 'ArticleEntity',
                            id: 'QXJ0aWNsZUVudGl0eToyMTA4MzAxNTA0NTYyMjYyMDE2',
                            rest_id: '2108301504562262016',
                            title: 'A Field Guide to Print-Grade Cards ',
                            preview_text: 'This is a write-up for everyone who asked how the videos were assembled.\n \nThe rest of the piece walks through the render passes and the presets',
                            cover_media_results: {
                              id: 'QXBpTWVkaWFSZXN1bHRzOgwABQoAAR1CMYAp1hABCgACAAAAABcfxyYAAA==',
                              result: {
                                __typename: 'ApiMedia',
                                media_info: {
                                  __typename: 'ApiImage',
                                  original_img_url: 'https://pbs.twimg.com/media/1000000000000000002.jpg',
                                  original_img_width: 1344,
                                  original_img_height: 538
                                }
                              }
                            }
                          }
                        }
                      },
                      legacy: {
                        full_text: 'Here is the promised write-up, it walks through how I assembled the launch video, how I structured the work, and the shortcuts I picked up along the way. https://t.co/ArticleDemo',
                        created_at: 'Thu Oct 08 21:19:52 +0000 2026',
                        entities: {
                          urls: [
                            {
                              url: 'https://t.co/ArticleDemo',
                              expanded_url: 'https://x.com/i/article/2108301504562262016',
                              display_url: 'x.com/i/article/2108…',
                              indices: [154, 178]
                            }
                          ]
                        }
                      },
                      views: { count: '15947' }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/** A cursor entry that must not be mistaken for a tweet. */
export const TWEET_DETAIL_CURSOR_ONLY_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            { entryType: 'TimelineTimelineCursor', entryId: 'conversationthread-1000-cursor-showmore-1000' }
          ]
        }
      ]
    }
  }
});

/** A visibility-restricted tweet wrapped in TweetWithVisibilityResults. */
export const TWEET_DETAIL_VISIBILITY_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-5001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'TweetWithVisibilityResults',
                      tweet: {
                        __typename: 'Tweet',
                        rest_id: '5001',
                        core: {
                          user_results: {
                            result: {
                              legacy: { screen_name: 'hidden', name: 'Hidden' },
                              profile_image_url_https: 'https://pbs.twimg.com/profile_images/6/h.jpg'
                            }
                          }
                        },
                        legacy: { full_text: 'limited', created_at: 'Mon Dec 22 19:00:00 +0000 2025' }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/**
 * A `TweetResultByRestId` body: one post under `data.tweet.result`, no
 * instruction list.
 *
 * The tweet itself is the visibility-wrapped one above, because that union is
 * exactly what this operation returns for a restricted post; the envelope is
 * the part that differs from every other fixture here.
 */
export const TWEET_RESULT_BY_REST_ID_JSON = JSON.stringify({
  data: {
    tweet: {
      result: {
        __typename: 'TweetWithVisibilityResults',
        tweet: {
          __typename: 'Tweet',
          rest_id: '6001',
          core: {
            user_results: {
              result: {
                legacy: { screen_name: 'rest', name: 'Rest Id' },
                profile_image_url_https: 'https://pbs.twimg.com/profile_images/6/r.jpg'
              }
            }
          },
          legacy: { full_text: 'single post', created_at: 'Mon Dec 22 19:00:00 +0000 2025' }
        }
      }
    }
  }
});

/**
 * A body ending in an emoji, where `display_text_range` is counted in code
 * points. Measured 2026-12-10 on `2130885483890721241`: the real body is 126
 * code points / 127 UTF-16 units and the range ends at 126. Slicing the raw
 * string at 126 cut the surrogate pair in half and the card drew `�`.
 */
export const TWEET_RESULT_EMOJI_RANGE_JSON = JSON.stringify({
  data: {
    tweet: {
      result: {
        __typename: 'Tweet',
        rest_id: '2130885483890721241',
        core: {
          user_results: {
            result: {
              legacy: { screen_name: 'lll63llI', name: '63' },
              profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/63.jpg'
            }
          }
        },
        legacy: {
          full_text: 'Thank you 😉',
          display_text_range: [0, 11],
          created_at: 'Wed Dec 10 04:41:03 +0000 2026'
        }
      }
    }
  }
});

/**
 * A post whose body carries entities. The offsets are real, so the parser's
 * index walking and URL display rewriting can be pinned.
 *
 * body: "See https://t.co/abc123 and #build by @ada_builds ($NVDA)"
 *         0123456789...           ^4..23  ^28..34   ^38..49    ^51..56
 */
export const TWEET_DETAIL_ENTITIES_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-9001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '9001',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'ada_builds', name: 'Ada Nakamura' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/ada.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'See https://t.co/abc123 and #build by @ada_builds ($NVDA)',
                        created_at: 'Mon Dec 22 19:00:00 +0000 2025',
                        entities: {
                          hashtags: [{ text: 'build', indices: [28, 34] }],
                          symbols: [{ text: 'NVDA', indices: [51, 56] }],
                          user_mentions: [{ screen_name: 'ada_builds', indices: [38, 49] }],
                          urls: [
                            {
                              url: 'https://t.co/abc123',
                              expanded_url: 'https://github.com/post-to-card',
                              display_url: 'github.com/post-to-card',
                              indices: [4, 23]
                            }
                          ]
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/**
 * A post with media, where X appends the media permalink to the body.
 *
 * `legacy.full_text` ends with the permalink's `t.co` URL and
 * `display_text_range` states where the author's text actually stops. The URL is
 * not listed in `entities.urls`, so the range is the only signal that it is not
 * the author's words; the DOM channel instead renders the tail as a bare
 * `pic.twitter.com` link and already drops it.
 */
export const TWEET_DETAIL_MEDIA_PERMALINK_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-8001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '8001',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'typeset_demo', name: '排版样张' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/1000000000000000004/typeset_normal.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: '怪不得新版导出能把整条长串压进一张长图..... https://t.co/PostExportDemo',
                        display_text_range: [0, 24],
                        created_at: 'Fri Oct 09 07:27:00 +0000 2026',
                        entities: {},
                        extended_entities: {
                          media: [
                            {
                              type: 'photo',
                              media_url_https: 'https://pbs.twimg.com/media/chat.jpg',
                              original_info: { width: 1200, height: 900 },
                              ext_alt_text: '聊天记录'
                            }
                          ]
                        },
                        favorite_count: 152
                      },
                      views: { count: '81200' }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/**
 * A media post that also carries an author link inside the display range.
 *
 * The tail strip is per `display_text_range`, not "drop the last URL": the
 * author's own `t.co` (indices inside the range, expanded to a live site) must
 * survive while the appended media permalink after the range is dropped. This is
 * the boundary the plain media fixture cannot state, since its `entities` is
 * empty.
 */
export const TWEET_DETAIL_MEDIA_WITH_LINK_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-8002',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '8002',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'ada_builds', name: 'Ada Nakamura' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/1/ada.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'See https://t.co/abc123 https://t.co/MEDIAPERM',
                        display_text_range: [0, 23],
                        created_at: 'Fri Oct 09 07:27:00 +0000 2026',
                        entities: {
                          urls: [
                            {
                              url: 'https://t.co/abc123',
                              expanded_url: 'https://example.com/post',
                              display_url: 'example.com/post',
                              indices: [4, 23]
                            }
                          ]
                        },
                        extended_entities: {
                          media: [
                            {
                              type: 'photo',
                              media_url_https: 'https://pbs.twimg.com/media/chat.jpg',
                              original_info: { width: 1200, height: 900 },
                              ext_alt_text: '聊天记录'
                            }
                          ]
                        },
                        favorite_count: 9
                      },
                      views: { count: '1000' }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});

/**
 * One home-timeline page holding three posts by one author, the second and third
 * of which answer the one before them.
 *
 * The nesting follows the timeline's own shape (`data.home.home_timeline_urt`),
 * which is deliberately not the `TweetDetail` shape above: the reply linkage is
 * read by shape, not by path, and this fixture is what holds that promise.
 *
 * The reply fields are the ones `docs/detection-audit.md` measured X threading
 * by — `in_reply_to_status_id_str` naming the previous post, with
 * `in_reply_to_screen_name` naming its author. Only the fields under test are
 * present. The ids line up with `FEED_SELF_THREAD_HTML`
 * (`tests/fixtures/thread.ts`), so a click in that feed resolves against
 * this payload.
 */
export const HOME_TIMELINE_SELF_THREAD_JSON = JSON.stringify({
  data: {
    home: {
      home_timeline_urt: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              timelineTweet('tweet-9001', '3', {
                id: '9001',
                text: 'Part 1: The problem with state machines',
              }),
              timelineTweet('tweet-9002', '2', {
                id: '9002',
                text: 'Part 2: Designing pure transitions',
                repliesTo: { id: '9001', handle: 'alice' },
              }),
              timelineTweet('tweet-9004', '1', {
                id: '9004',
                text: 'Part 3: Conclusion & summary',
                repliesTo: { id: '9002', handle: 'alice' },
              }),
            ],
          },
        ],
      },
    },
  },
});

/**
 * One home-timeline page holding two consecutive posts by one author where the
 * second does *not* answer the first.
 *
 * This is the shape a profile timeline is full of, and the one the fix must not
 * touch: on a real profile page 10 of 11 adjacent same-author pairs are plain
 * consecutive posts, not continuations. The payload is present, it simply names
 * someone else, which must fall through to the DOM signals rather than merge.
 */
export const HOME_TIMELINE_UNLINKED_PAIR_JSON = JSON.stringify({
  data: {
    home: {
      home_timeline_urt: {
        instructions: [
          {
            type: 'TimelineAddEntries',
            entries: [
              timelineTweet('tweet-9001', '2', {
                id: '9001',
                text: 'Part 1: The problem with state machines',
              }),
              timelineTweet('tweet-9002', '1', {
                id: '9002',
                text: 'Part 2: Designing pure transitions',
                repliesTo: { id: '8888', handle: 'someone_else' },
              }),
            ],
          },
        ],
      },
    },
  },
});

/** One timeline entry, in the shape a list view returns it. */
function timelineTweet(
  entryId: string,
  sortIndex: string,
  post: { id: string; text: string; repliesTo?: { id: string; handle: string } }
) {
  return {
    entryType: 'TimelineTimelineItem',
    entryId,
    sortIndex,
    content: {
      itemContent: {
        __typename: 'TimelineTweet',
        tweet_results: {
          result: {
            __typename: 'Tweet',
            rest_id: post.id,
            legacy: {
              id_str: post.id,
              full_text: post.text,
              created_at: 'Sat Aug 01 10:00:00 +0000 2026',
              conversation_id_str: '9001',
              ...(post.repliesTo
                ? {
                    in_reply_to_status_id_str: post.repliesTo.id,
                    in_reply_to_screen_name: post.repliesTo.handle,
                  }
                : {}),
            },
          },
        },
      },
    },
  };
}

/**
 * A post carrying an external link card (summary_large_image, e.g. df-demo.example).
 *
 * Media is in `tweet.card.legacy.binding_values` rather than `extended_entities.media`.
 */
export const TWEET_DETAIL_CARD_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-9001',
              sortIndex: '1',
              content: {
                itemContent: {
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '9001',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'df_demo', name: 'Demo Foundry' },
                            avatar: { image_url: 'https://pbs.twimg.com/profile_images/1000000000000000122/df_demo.jpg' }
                          }
                        }
                      },
                      card: {
                        rest_id: 'https://t.co/xyz123',
                        legacy: {
                          name: 'summary_large_image',
                          url: 'https://t.co/xyz123',
                          binding_values: [
                            {
                              key: 'photo_image_full_size_original',
                              value: {
                                type: 'IMAGE',
                                image_value: {
                                  url: 'https://pbs.twimg.com/card_img/123/switch2?format=jpg&name=orig',
                                  width: 1280,
                                  height: 720
                                }
                              }
                            },
                            {
                              key: 'photo_image_full_size_alt_text',
                              value: {
                                type: 'STRING',
                                string_value: "Review: Dragon's Dogma 2 On Switch 2"
                              }
                            },
                            {
                              key: 'title',
                              value: {
                                type: 'STRING',
                                string_value: "Review: Dragon's Dogma 2 On Switch 2: The First \"Impossible Port\" for the New Generation?"
                              }
                            },
                            {
                              key: 'vanity_url',
                              value: {
                                type: 'STRING',
                                string_value: 'df-demo.example'
                              }
                            }
                          ]
                        }
                      },
                      legacy: {
                        full_text: "Review: Dragon's Dogma 2 On Switch 2: The First \"Impossible Port\" for the New Generation? https://t.co/xyz123",
                        created_at: 'Mon Oct 12 15:00:00 +0000 2026',
                        display_text_range: [0, 89],
                        favorite_count: 368,
                        retweet_count: 19,
                        reply_count: 25
                      },
                      views: { count: '47900' }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});


/**
 * A post carrying a community note.
 *
 * Shape taken from a live response captured 2026-11-06. `subtitle.text` is the
 * note's source-language body; `shorttitle`/`footer` are X's localized status
 * and `callToAction` its rating control, all present here so the parser can be
 * shown to keep only the first.
 */
export const TWEET_DETAIL_COMMUNITY_NOTE_JSON = JSON.stringify({
  data: {
    threaded_conversation_with_injections_v2: {
      instructions: [
        {
          type: 'TimelineAddEntries',
          entries: [
            {
              entryType: 'TimelineTimelineItem',
              entryId: 'tweet-7001',
              sortIndex: '0',
              content: {
                itemContent: {
                  __typename: 'TimelineTweet',
                  tweet_results: {
                    result: {
                      __typename: 'Tweet',
                      rest_id: '7001',
                      core: {
                        user_results: {
                          result: {
                            legacy: { screen_name: 'note_writer', name: 'Note Writer' },
                            profile_image_url_https: 'https://pbs.twimg.com/profile_images/7/n.jpg'
                          }
                        }
                      },
                      legacy: {
                        full_text: 'the post body',
                        created_at: 'Thu Nov 05 19:55:20 +0000 2026'
                      },
                      birdwatch_pivot: {
                        shorttitle: 'Readers added context',
                        title: 'Readers added context',
                        footer: { text: 'Ratings are being collected', entities: [] },
                        callToAction: {
                          title: 'Rate',
                          prompt: 'Do you find this helpful?',
                          destinationUrl: 'https://twitter.com/i/birdwatch/n/9001'
                        },
                        note: {
                          rest_id: '9001',
                          language: 'en',
                          is_community_note_translatable: true
                        },
                        subtitle: {
                          text: 'The claimed size increase is due to a Steam bug.\n\nhttps://example.com/source',
                          entities: []
                        }
                      }
                    }
                  }
                }
              }
            }
          ]
        }
      ]
    }
  }
});
