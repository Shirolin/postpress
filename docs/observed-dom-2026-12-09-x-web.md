# 实测记录：登录态新版 `x-web`（XDS / Tailwind）DOM 与 GraphQL

> **状态：本次发现已落地并加回归测试。** 本文是一次性实测快照，不是待办清单。
> 采集日期：2026-12-09；客户端入口：`https://abs.twimg.com/x-web/x-web/entry-client-C1wkIXlJ.js`（`appVersion: be076993765b2f105ea31dcca6b46dd248afe67c`）。
> 回归用例锁在 `tests/tiers/tier2_boundaries.test.ts`（`Tier 2.94`–`2.98`）与 `tests/tiers/tier_graphql.test.ts`（`gql.38`–`gql.39`），夹具见 `tests/fixtures/x-web.ts`。

## 发生了什么

X 开始向登录态 Chrome 会话灰度推送新版 `x-web` 客户端（此前仅未登录页使用，见 `docs/observed-dom-2026-10-09.md`）。页面同时发生三处破坏性变化：

1. **GraphQL 端点迁移与 SSR**：旧版走 `https://x.com/i/api/graphql/<queryId>/<Op>`（XHR），新版客户端改走 **`https://api.x.com/graphql/<queryId>/<Op>`（`fetch`）**（实测见 `HomeTimeline`、`TweetResultByRestId`、`ArticleByTweetId`、`NotificationsTimeline`），直接打开推文详情页时甚至由 TanStack Start SSR 直出、**不发客户端 `TweetDetail` 请求**。旧 `hook.ts` 只匹配 `/i/api/graphql/`，导致 GraphQL 通道 100% 漏接。
2. **GraphQL 推文 Schema 迁移（`api.x.com/graphql/`）**：正文与时间从 `tweet.legacy` 迁至 `tweet.details.{full_text, display_text_range, created_at_ms, hashtag_entities, cashtag_entities}`，计数迁至 `tweet.counts`，媒体完整对象迁至 `tweet.media_entities2`（`legacy.entities.media` 仅保留 `{ expanded_url }` 占位），提及/外链迁至顶层 `mention_entities` / `url_entities`；时间线条目改用 snake_case（`entry_id`、`sort_index`、`content.content.tweet_results`）；用户 `verification` 字段对未认证账号也恒为 `{ is_blue_verified: false }`。
3. **推文 DOM 移除全部 `data-testid`**：整页仅剩 2 个侧栏/搜索 `data-testid`，`<article>` 内部 **`data-testid` 为 0**，且没有 `<time>` 标签。

## 实测结构（详情视频+回复框、图片、多图/10图轮播、文章预览、外链卡片、截断长帖、Grok 自动翻译、引用推文与不可用引用、转发与置顶、社区笔记）

| 要素 | 旧版 `responsive-web` | 新版 `x-web`（2026-12-09 实测） |
|---|---|---|
| 帖子容器 | `article[data-testid="tweet"]` | 裸 `<article>`（详情主帖内部还嵌有 `<form>` 回复框，含当前登录用户头像，必须排除 `<form>`） |
| 作者 | `div[data-testid="User-Name"]` | 页头中同 `href="/<handle>"` 的一组 `<a>`：`textContent === "@<handle>"` 为 handle，非 `@` 文本为昵称，内含 `img[src*="profile_images"]` 为头像；认证标为 `<use href="#icon-verified-...">` |
| 正文 | `div[data-testid="tweetText"]` | 未翻译：`div[dir="auto"][lang]`；**Grok 自动翻译后省略 `lang`**，保留 `div[dir="auto"].whitespace-pre-wrap.letterforms-chirp`（不可用引用提示无 `letterforms-chirp` 且为 `text-secondary`） |
| 翻译提示行 | 正文前兄弟含 `<button>` + 文本 `<span>` | 同位兄弟行，但首个非按钮 `<span>` 是空的 Grok SVG 容器，需跳过空 `<span>` 取 `"翻译自 英语"` |
| 截断「显示更多」 | `[data-testid="tweet-text-show-more-link"]` | 正文 `div[dir="auto"]` 内的 `<button type="button">` |
| 图片 / 多图轮播 | `div[data-testid="tweetPhoto"] img` | `a[data-engagement-action="media"] img`（带 `width`/`height`，实测 2 图与 10 图轮播均复用此节点） |
| 视频 | `videoPlayer` / `<video>` | `<video poster="...amplify_video_thumb...">` |
| 外链卡片图 | `[data-testid="card.wrapper"] img` | 无 `card.wrapper`，直接 `img[src*="card_img"]` |
| 文章预览卡 | `[data-testid="article-cover-image"]` | `<a href="/<user>/status/<id>">` 内包 `img[src*="/media/"]` + 标题 `div[dir="auto"]` |
| 引用推文 / 不可用引用 | `div[data-testid="quoteTweet"]` | 统一包裹在 **`[data-slot="embedded-tweet-frame"]`** 内：正常引用内嵌 `<article>`；不可用引用（如已屏蔽账号）无内嵌 `<article>`，仅有覆盖链接与提示文本 |
| 转发（Retweet） | 同 `<article>` 内 `[data-testid="socialContext"]` | **外层 `<article>`** 含 `<svg data-icon="icon-repost-fill">` + `<a href="/reposter">` 横幅，并**直接包裹一层内 `<article>`** 承载被转发推文（需解包，避免被误判为引用推文或拦截操作条注入） |
| 置顶（Pinned） | `[data-testid="socialContext"]` | 顶层横幅含 `<svg data-icon="icon-pin-fill">` + `<span>已置顶</span>`（无额外嵌套 `<article>`） |
| 社区笔记 | `div[data-testid="birdwatch-pivot"]` | 覆盖链接 `<a href="/i/birdwatch/n/<id>">` + 紧邻兄弟包装 `<div>`（头行含 `svg[data-icon="icon-people-crowd-fill"]`；中段含可选 Grok 翻译行与正文 `<div>`；底行含 `请进行评价` 的 `<a href="/i/birdwatch/...">`）；卡外还有一段 `join-birdwatch` 说明文字 |
| 互动统计 | `button[data-testid="reply\|retweet\|like\|bookmark"]` | `div[role="group"]` 仍在，内部改为 `[data-engagement-action="reply\|retweet\|like\|bookmark"]` + `a[href*="/analytics"]`（详情主帖的浏览数链接在 `role="group"` 外、紧邻时间） |
| 时间 | `time[datetime]` | 无 `<time>`；主帖与引用帖均用纯状态链接 `a[href$="/status/<id>"]`（不含 `<img>`）的文本表示时间（如 `11:56 · 2026年12月9日`、`4小时`、`12月8日`） |

## 实测踩到的坑

- **误把作者昵称当翻译提示**：时间线帖子在 `x-web` 里正文的前一个兄弟节点就是作者头部行，含 Grok / 更多 `<button>` 和作者昵称 `<span>`。已加守卫：含 `a[href^="/"]` 或头像 `img[src*="profile_images"]` 的兄弟行绝不是翻译提示。
- **Grok 自动翻译正文掉 `lang` 且首个 `<span>` 为空 SVG**：翻译后正文的 `div[dir="auto"]` 不再带 `lang` 属性，且翻译提示行里第一个非按钮 `<span>` 包着 `icon-logo-grok`（文本为空），导致正文被判空、翻译标签漏取。
- **嵌套 `<article>` 引用媒体全部丢失**：`extractQuoteTweet` 扫描 `quoteBox` 时，`isInsideNestedArticle` 一直向上越过 `quoteBox` 走到外层主帖 `<article>`，把引用自己的照片全部判成 `post: 'quote'` 丢弃。通过给 `TweetOwnership` 增加 `scope` 锚点彻底根治。
- **转发外包双层 `<article>`**：`x-web` 转发把被转推文放进外层 `<article>` 的直接子 `<article>`，导致 `isTopLevelActionBar` 拒注按钮、`findQuoteContainer` 误把整条转发当引用。已识别 `isXWebRepostWrapper` 统一解包并在 `social.ts` 归因 `retweetedBy`。
- **详情主帖内嵌 `<form>` 回复框**：回复框里带当前登录用户头像和链接，提取作者/媒体/时间/统计时必须跳过 `closest('form')`。

## 覆盖情况

- 以上全部高频与边缘场景均已采得真实 `x-web` 样本、合入提取器并加回归测试；若后续 X 在 `x-web` 引入新布局（如引用推文内独立社区笔记新包装），再按实测补样本即可。
