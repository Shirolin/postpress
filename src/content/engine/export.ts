/**
 * Export Engine: High-Resolution Rendering and Canvas CORS Protection.
 * 
 * Interacts with background service worker to convert twimg remote assets
 * into Base64 Data URLs before rasterization, preventing Canvas CORS contamination
 * (SecurityError on toBlob/toDataURL). Invokes modern-screenshot domToBlob at Retina
 * (scale: 2 or 3) resolution.
 */

import { domToBlob } from 'modern-screenshot';
import type { ExportFormat } from '../../types/card.ts';
import type { ExtensionResponse } from '../../types/messages.ts';
import { IMAGE_PROXY_BUDGET_MS } from '../../background/proxy.ts';
import { DEFAULT_AVATAR_SRC, EXPORT_SWAP_ATTR } from '../ui/imageFallback.ts';
import {
  defaultExportScale,
  fitScaleToCanvas,
  type ScaleFit,
} from './scale.ts';
import {
  extensionForMime,
  formatSpec,
  headLength,
  looksLikeImageHead,
} from './format.ts';

export const FALLBACK_PLACEHOLDER_DATA_URL =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100%" height="100%" fill="%23333333"/></svg>';

/** One `<img>` URL the proxy could not turn into a data URL. */
export interface ImageLoadFailure {
  /** The original remote address, never the placeholder that replaced it. */
  url: string;
  /** How many `<img>` elements in the card point at it. */
  occurrences: number;
}

export interface RenderReport {
  requestedScale: number;
  /** What the rasterizer actually used; below `requestedScale` when clamped. */
  appliedScale: number;
  scaleReduced: boolean;
  /** Zero when the card has not been laid out, as in a headless render. */
  cardWidth: number;
  cardHeight: number;
  imageFailures: ImageLoadFailure[];
  failedImageCount: number;
}

/**
 * What the panel knows about the export at the moment its button is pressed.
 *
 * Passed per call rather than bound to the export handler when the card opens:
 * the dialog's config is the only value the panel shows, and a copy taken at
 * open time gave the readout and the file two answers to one preference -- turn
 * the switch on, press copy, and the size under the buttons named pixels the
 * file did not have. A value the panel already holds needs no promise and no
 * second snapshot.
 */
export interface ExportRequestOptions {
  /**
   * `preferHighResolution` from the user's preferences.
   *
   * A value, not a read in progress: the click's activation is claimed before
   * the scale is decided (see `exportCard`), so nothing here has to wait for
   * storage, and nothing here can go stale while the dialog stays open.
   */
  preferHighResolution?: boolean;
  /**
   * The format a download is written as.
   *
   * Copy ignores it: the clipboard is handed one representation and only PNG is
   * accepted everywhere, so `exportCard` renders PNG for a copy whatever this
   * says. The filename is chosen by the caller from the same value, so the file
   * and its name cannot disagree.
   */
  format?: ExportFormat;
  /** Compression strength (0–1) for a lossy `format`; ignored for PNG. */
  quality?: number;
}

export interface RenderOptions extends ExportRequestOptions {
  scale?: number;
  backgroundColor?: string | null;
  filter?: (node: Node) => boolean;
  /**
   * Called once, after the card is measured and before it is rasterized.
   *
   * A callback rather than a return field because `renderCardToBlob`'s return
   * type is a public contract with tests and callers that only want the blob,
   * and because the details are needed on both the success and the failure
   * path -- an export that throws after clamping still changed the scale.
   * Throwing from it is swallowed: reporting must not be able to break an
   * export.
   */
  report?: (report: RenderReport) => void;
}

/**
 * One image's journey through the proxy, with the outcome kept separate from
 * the bytes.
 *
 * The exporter has to know *whether* a picture was fetched, and the canvas has
 * to be given *something* either way. Returning only the string conflated the
 * two: a failed fetch became a grey square, and the only way to notice later
 * was to compare the picture against the placeholder -- which is wrong as soon
 * as a tweet legitimately contains that grey square, and couples the report to
 * an implementation constant.
 */
export type ImageFetchResult =
  | { ok: true; src: string }
  | { ok: false; src: string };

/**
 * How many times one picture is asked for before it is given up on.
 *
 * The proxy is a message to the MV3 service worker, and that channel fails for
 * reasons that have nothing to do with the picture: the worker is evicted while
 * the fetches are still in flight, the extension is reloading, the port closes.
 * Every picture on the card shares the one worker, so a single eviction takes
 * the whole card grey at once -- which is what "5 张配图未能加载" on an otherwise
 * successful export was. The first ask is also what starts the worker, so a
 * second one usually finds it awake and answers.
 */
const IMAGE_FETCH_ATTEMPTS = 3;

/**
 * Waits before re-asking, growing with the attempt number.
 *
 * A worker that has just been torn down needs a moment before it is reachable
 * again; an immediate retry lands in the same closed port. Kept in the
 * hundreds of milliseconds because the user is watching this export finish.
 */
const IMAGE_FETCH_BACKOFF_MS = 200;

/** Waits before re-asking the worker. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Gives one picture whatever is left of the card's fetch budget, and no more.
 *
 * A picture that runs out of budget is drawn as the placeholder, like one the
 * proxy refused: the export finishes with a grey square the user can see and
 * retry, instead of a copy that never returns.
 */
async function withinBudget(
  fetch: Promise<ImageFetchResult>,
  startedAt: number
): Promise<ImageFetchResult> {
  const remaining = IMAGE_PROXY_BUDGET_MS - (Date.now() - startedAt);
  if (remaining <= 0) return { ok: false, src: FALLBACK_PLACEHOLDER_DATA_URL };

  let timer: ReturnType<typeof setTimeout> | null = null;
  const expired = new Promise<ImageFetchResult>((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, src: FALLBACK_PLACEHOLDER_DATA_URL }), remaining);
  });
  try {
    return await Promise.race([fetch, expired]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/** How long an image may spend decoding before the export stops waiting on it. */
const IMAGE_DECODE_TIMEOUT_MS = 3000;

/**
 * Decodes an image, giving up after `IMAGE_DECODE_TIMEOUT_MS`.
 *
 * A decode that never settles would hold the export on "Copying..." forever;
 * the timeout turns that into a picture the rasterizer draws as best it can.
 * Decode failures are already ignored by callers, so this never rejects.
 */
async function decodeImage(img: HTMLImageElement): Promise<void> {
  if (typeof img.decode !== 'function') return;
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      img.decode().catch(() => {}),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, IMAGE_DECODE_TIMEOUT_MS);
      }),
    ]);
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

/**
 * Requests the Background Service Worker to fetch and convert a remote image URL
 * into a Base64 Data URL, bypassing web-page CORS restrictions via MV3 host_permissions.
 *
 * A failure is re-asked only when a second ask could plausibly land differently:
 * a message that reached no worker, or an answer the proxy itself marked
 * retryable. An answer it did not mark -- a 404, a forbidden origin -- is final,
 * because re-asking a picture that is not there adds a round trip to every
 * genuinely missing one and delays the export the user is waiting on.
 */
export async function resolveImageForExport(
  url: string,
  /**
   * Whether to log why the last attempt failed. An idle warm-up turns this off:
   * it has nothing to tell the user, and its export still asks again (nothing
   * failed is ever cached).
   */
  warn = true
): Promise<ImageFetchResult> {
  if (!url) {
    return { ok: true, src: '' };
  }

  // Already a Data URL or Blob URL, no proxying required
  if (url.startsWith('data:') || url.startsWith('blob:')) {
    return { ok: true, src: url };
  }

  // Check if Chrome extension messaging is available
  if (
    typeof chrome === 'undefined' ||
    !chrome.runtime ||
    typeof chrome.runtime.sendMessage !== 'function'
  ) {
    return { ok: false, src: FALLBACK_PLACEHOLDER_DATA_URL };
  }

  for (let attempt = 1; ; attempt++) {
    // A response the proxy sent is a verdict on the picture, and only the proxy
    // saw enough to know whether the network might change its mind. Everything
    // else -- a throw, or the `undefined` Chrome hands back when no listener
    // answered -- is a lost message that reached no network at all.
    let retryable = true;
    let failure: unknown = 'no response';

    try {
      const response: ExtensionResponse | undefined = await chrome.runtime.sendMessage({
        type: 'FETCH_IMAGE_BASE64',
        url,
      });

      if (response && response.success) {
        if (typeof response.dataUrl === 'string') {
          return { ok: true, src: response.dataUrl };
        }
        // A success carrying no data URL learned nothing about the picture, so
        // it is a malformed answer rather than a verdict and stays retryable,
        // like a message that never arrived.
        failure = 'success response without a data URL';
      } else if (response) {
        retryable = response.retryable;
        failure = response.error;
      }
    } catch (err) {
      // A closed port or an unreachable worker arrives here.
      failure = err;
    }

    if (!retryable || attempt >= IMAGE_FETCH_ATTEMPTS) {
      if (warn) {
        console.warn(
          `[Post-to-Card] The background proxy could not deliver ${url} after ` +
          `${attempt} ${attempt === 1 ? 'attempt' : 'attempts'}:`,
          failure
        );
      }
      return { ok: false, src: FALLBACK_PLACEHOLDER_DATA_URL };
    }

    await delay(IMAGE_FETCH_BACKOFF_MS * attempt);
  }
}

/**
 * What the page already knows about one card's pictures, so a second export (or
 * the idle warm-up before the first) does not ask the service worker again.
 *
 * Keyed by the live card element in a `WeakMap`: a closed dialog or a replaced
 * card releases its entries with the node, and two cards never see each other's
 * answers. Only successful data URLs are stored; a failure is left out so the
 * export's own retry still gets a fresh ask. The bound keeps a long scroll
 * through many cards from pinning every picture in the page's memory forever.
 */
interface CardImageCache {
  values: Map<string, string>;
  inflight: Map<string, Promise<ImageFetchResult>>;
}

const CARD_IMAGE_CACHE_LIMIT = 64;
const cardImageCaches = new WeakMap<HTMLElement, CardImageCache>();

function cacheForCard(card: HTMLElement): CardImageCache {
  let cache = cardImageCaches.get(card);
  if (!cache) {
    cache = { values: new Map(), inflight: new Map() };
    cardImageCaches.set(card, cache);
  }
  return cache;
}

function rememberDataUrl(cache: CardImageCache, url: string, dataUrl: string): void {
  // Re-inserting moves the entry to the newest end, so the oldest picture is
  // the one evicted when the bound bites.
  cache.values.delete(url);
  cache.values.set(url, dataUrl);
  while (cache.values.size > CARD_IMAGE_CACHE_LIMIT) {
    const oldest = cache.values.keys().next().value;
    if (oldest === undefined) break;
    cache.values.delete(oldest);
  }
}

/**
 * Resolves one picture for a card through its page-side cache.
 *
 * A concurrent warm-up and export share the same in-flight ask, so pressing
 * copy while preheating neither duplicates the message nor waits for a second
 * one. Warm-up failures are silent (`warn: false`); the export's own call keeps
 * the warning.
 */
function resolveCardImage(
  card: HTMLElement,
  url: string,
  warn = true
): Promise<ImageFetchResult> {
  if (!url) return Promise.resolve({ ok: true, src: '' });
  if (url.startsWith('data:') || url.startsWith('blob:')) {
    return Promise.resolve({ ok: true, src: url });
  }

  const cache = cacheForCard(card);
  const cached = cache.values.get(url);
  if (cached !== undefined) {
    return Promise.resolve({ ok: true, src: cached });
  }
  const inflight = cache.inflight.get(url);
  if (inflight) return inflight;

  const request = resolveImageForExport(url, warn).then((result) => {
    if (result.ok) rememberDataUrl(cache, url, result.src);
    return result;
  });
  const settle = (): void => {
    if (cache.inflight.get(url) === request) cache.inflight.delete(url);
  };
  request.then(settle, settle);
  cache.inflight.set(url, request);
  return request;
}

export interface CardImagePreparation {
  /** Always safe to call, and safe to call after a partial preparation. */
  restore: () => void;
  /** One entry per distinct URL the proxy could not fetch. */
  failures: ImageLoadFailure[];
  /** `occurrences` summed: the number of visible pictures that will be grey. */
  failedImageCount: number;
}

/**
 * What a picture is left showing in the export once the proxy could not
 * deliver it.
 *
 * A media picture gets the neutral placeholder: the rasterizer has to draw
 * something in its box, and a missing picture is information the reader wants.
 * An avatar has a designed state of its own -- the silhouette the card renders
 * for an author with no picture -- and a dark grey square is not it.
 */
function failedImageSrc(img: HTMLImageElement): string {
  const className = img.getAttribute('class') || '';
  return /\bauthor-avatar-img\b|\bquote-avatar\b/.test(className)
    ? DEFAULT_AVATAR_SRC
    : FALLBACK_PLACEHOLDER_DATA_URL;
}

/**
 * The attributes a card uses to mark preview-only furniture -- the exclude
 * button, a picture's waiting block, the blurred stand-in inside it.
 *
 * Two spellings because the card emits html2canvas's convention and keeps the
 * older name working; the rasterizer's filter accepts both.
 */
const IGNORE_ATTRS = ['data-html2canvas-ignore', 'data-export-ignore'] as const;

function marksIgnored(node: Element): boolean {
  return IGNORE_ATTRS.some((attr) => node.getAttribute(attr) === 'true');
}

/**
 * Whether `node` sits inside an ignored node, looking only as far up as `root`.
 *
 * The bound matters: the preview shell around the card is marked as ignored
 * furniture, so an unbounded `closest()` would report every picture in the card
 * as ignored.
 */
function insideIgnoredNode(node: Element, root: Element): boolean {
  for (let current: Element | null = node; current && current !== root; current = current.parentElement) {
    if (marksIgnored(current)) return true;
  }
  return false;
}

/**
 * The card's own pictures: every `<img>` the rasterizer will draw.
 *
 * A node the rasterizer drops is not a picture on the card: preparing it would
 * spend a fetch on it and, when that fetch failed, count a grey square that
 * never reaches the PNG. That is exactly what the media placeholder's blurred
 * copy is -- a preview the export deliberately leaves out (`Card` mounts it
 * under `data-html2canvas-ignore`).
 *
 * The walk stops at the card: the preview shell *around* the card is marked
 * too (it is app furniture the rasterizer never receives), and `closest()`
 * would read that ancestor as if it marked the card's own pictures.
 */
function cardImageElements(cardElement: HTMLElement): HTMLImageElement[] {
  return Array.from(cardElement.querySelectorAll('img')).filter(
    (img) => !insideIgnoredNode(img, cardElement)
  );
}

/**
 * Traverses an element's subtree and temporarily substitutes remote image src
 * attributes with Base64 Data URLs so the HTML5 canvas remains origin-clean
 * during modern-screenshot export, reporting which ones could not be fetched.
 *
 * Both facts are needed, so both come back. The card is restored by the caller
 * in a `finally`; a preparation that fails part-way restores what it already
 * changed before rethrowing, so a thrown error never leaves data URLs on the
 * live card.
 *
 * `cacheOwner` is the live card whose page-side cache this preparation may read
 * and fill. The export engine prepares its off-screen copy and passes the live
 * card, so a warm-up or an earlier export is found under the element the preview
 * knows; a direct call defaults to `cardElement` itself.
 */
export async function prepareCardImages(
  cardElement: HTMLElement,
  cacheOwner: HTMLElement = cardElement
): Promise<CardImagePreparation> {
  const images = cardImageElements(cardElement);
  const originalSources: Array<{ img: HTMLImageElement; originalSrc: string }> = [];
  const pending: Array<{ img: HTMLImageElement; src: string }> = [];

  for (const img of images) {
    const currentSrc = img.src || img.getAttribute('src') || '';
    if (currentSrc && !currentSrc.startsWith('data:') && !currentSrc.startsWith('blob:')) {
      originalSources.push({ img, originalSrc: currentSrc });
      pending.push({ img, src: currentSrc });
    }
  }

  const restore = () => {
    for (const item of originalSources) {
      // One detached node must not strand the rest of the card on data URLs.
      try {
        item.img.src = item.originalSrc;
      } catch {
        // Nothing to restore on a node that can no longer take a src.
      }
      // Cleared after the src is back, so the card's own handlers see the
      // picture as its own again from the moment the restore lands. That order
      // is safe because every stand-in load has already been dispatched: the
      // caller only gets this disposer once `prepareCardImages` has awaited each
      // swapped image's `decode()`. The one path where it is not guaranteed is a
      // preparation that threw mid-swap -- and there the card is being torn down
      // anyway.
      item.img.removeAttribute(EXPORT_SWAP_ATTR);
    }
  };

  // One round trip per distinct URL, not per image. A thread card repeats the
  // same avatar on every post, so the same address was being asked for once per
  // post; the in-flight promise is shared instead -- and the whole card shares
  // one deadline, so a worker that never answers costs the export a placeholder
  // rather than a button that never comes back.
  const startedAt = Date.now();
  const byUrl = new Map<string, Promise<ImageFetchResult>>();
  const resolveSrc = async (src: string): Promise<ImageFetchResult> => {
    let inflight = byUrl.get(src);
    if (!inflight) {
      inflight = withinBudget(resolveCardImage(cacheOwner, src), startedAt);
      byUrl.set(src, inflight);
    }
    return inflight;
  };

  // Counted per `<img>`, not per URL: two pictures of the same avatar that both
  // failed are two grey squares on the card.
  const occurrencesByUrl = new Map<string, number>();
  for (const item of pending) {
    occurrencesByUrl.set(item.src, (occurrencesByUrl.get(item.src) ?? 0) + 1);
  }
  const failedUrls = new Set<string>();

  // Bounded rather than one `Promise.all` over every image: each fetch is a
  // message to the service worker, and a media-heavy card can carry a dozen.
  // Four at a time keeps the round trips overlapping without opening all of
  // them at once.
  const CONCURRENCY = 6;
  let next = 0;
  const fill = async (): Promise<void> => {
    while (next < pending.length) {
      const item = pending[next++];
      const result = await resolveSrc(item.src);
      if (!result.ok) failedUrls.add(item.src);
      // Marked before the write: the load this triggers is the stand-in
      // decoding, not the picture arriving, and the card must not take it for
      // an arrival (see `EXPORT_SWAP_ATTR`).
      item.img.setAttribute(EXPORT_SWAP_ATTR, 'true');
      item.img.src = result.ok ? result.src : failedImageSrc(item.img);
    }
  };

  try {
    await Promise.all(
      Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => fill())
    );

    // Wait for the swapped images to finish decoding. Only the ones this call
    // touched are waited on: an image already carrying a data URL was never
    // rewritten and has nothing to settle. `complete` alone is not the test --
    // a cloned image can report complete while the stand-in is still decoding,
    // and it was the rasterizer's single decode pass that used to cover that.
    await Promise.all(pending.map(async ({ img }) => decodeImage(img)));
  } catch (err) {
    restore();
    throw err;
  }

  const failures: ImageLoadFailure[] = Array.from(failedUrls, (url) => ({
    url,
    occurrences: occurrencesByUrl.get(url) ?? 1,
  }));

  return {
    restore,
    failures,
    failedImageCount: failures.reduce((sum, failure) => sum + failure.occurrences, 0),
  };
}

/** Resolves once the preview picture has loaded or failed, never rejecting. */
function settledImage(img: HTMLImageElement): Promise<void> {
  if (img.complete || typeof img.addEventListener !== 'function') return Promise.resolve();
  return new Promise((resolve) => {
    const done = (): void => {
      img.removeEventListener('load', done);
      img.removeEventListener('error', done);
      resolve();
    };
    img.addEventListener('load', done);
    img.addEventListener('error', done);
  });
}

/**
 * Fetches the card's remote pictures into the page-side cache ahead of the
 * click, while the panel sits idle.
 *
 * The preview `<img>` elements have already downloaded these pictures for
 * display, but the extension's proxy cache and the page know nothing about each
 * other: at click time every picture was fetched again through the service
 * worker, base64-encoded and shipped across the message channel. Doing that in
 * idle time moves the cost off the export; a failure is silent and nothing is
 * cached, so the export's own ask still runs and still reports it.
 *
 * Waits for the preview's pictures to settle first -- competing with them would
 * make the image the user is looking at arrive later -- and stops between
 * pictures once `shouldCancel` says the card is gone or changed. `requestIdleCallback`
 * is the caller's job; tests have no such API and skip warm-up entirely.
 */
export async function prefetchCardImages(
  cardElement: HTMLElement,
  shouldCancel: () => boolean = () => false
): Promise<void> {
  if (
    typeof chrome === 'undefined' ||
    !chrome.runtime ||
    typeof chrome.runtime.sendMessage !== 'function'
  ) {
    return;
  }

  const images = cardImageElements(cardElement);
  await Promise.all(images.map(settledImage));

  const urls = new Set<string>();
  for (const img of images) {
    if (shouldCancel()) return;
    const src = img.src || img.getAttribute('src') || '';
    if (src && !src.startsWith('data:') && !src.startsWith('blob:')) urls.add(src);
  }

  const pending = Array.from(urls);
  const CONCURRENCY = 6;
  let next = 0;
  const fill = async (): Promise<void> => {
    while (next < pending.length) {
      if (shouldCancel()) return;
      const url = pending[next++];
      await resolveCardImage(cardElement, url, false);
    }
  };
  await Promise.all(
    Array.from({ length: Math.min(CONCURRENCY, pending.length) }, () => fill())
  );
}

/**
 * Mounts a copy of the card beside the content it lives in, outside any zoomed
 * ancestor, and returns it with a disposer.
 *
 * The preview scales the card with `zoom` to fit a narrow window. The
 * rasterizer lays the card out at that scaled size, so the PNG came out shrunk
 * and its footer wrapped ("Post to / Card"). Clearing `zoom` on the live
 * ancestors was not dependable: the new size was not yet visible to layout
 * when the capture read it. A copy keeps the live preview untouched and is
 * captured at the card's own width. It stays in the same root, so the card's
 * stylesheet still applies.
 */
function mountUnzoomedCopy(card: HTMLElement): { copy: HTMLElement; dispose: () => void } {
  const root = card.getRootNode();
  const host: Node = root instanceof ShadowRoot ? root : document.body;
  // The copy itself carries no positioning: the rasterizer serializes its inline
  // style, so an offset there would push the picture out of its own frame. The
  // off-screen placement lives on a wrapper the rasterizer never sees.
  const wrapper = document.createElement('div');
  wrapper.setAttribute('aria-hidden', 'true');
  wrapper.style.cssText = 'position:fixed;left:-100000px;top:0;';
  const copy = card.cloneNode(true) as HTMLElement;
  copy.removeAttribute('id');
  wrapper.appendChild(copy);
  host.appendChild(wrapper);
  return { copy, dispose: () => wrapper.remove() };
}

/** How much bigger than the pixels the export draws a picture must be to resample it. */
const RESAMPLE_MIN_RATIO = 1.5;
const RESAMPLE_JPEG_QUALITY = 0.92;
/** Below this many characters a data URL is too small to be worth touching. */
const RESAMPLE_MIN_SRC_CHARS = 250_000;

/**
 * Rewrites the copy's raster images to the pixel size the export actually draws.
 *
 * X serves media at `name=orig` -- often 2-4x the pixels any export scale can
 * show. The rasterizer pays for those pixels twice: every data URL is embedded
 * in the SVG it decodes, and the canvas allocates the full source bitmap. A
 * picture only needs as many pixels as its laid-out box times the applied
 * scale, so anything meaningfully larger is downsampled once on the copy.
 *
 * Only data-URL raster pictures are touched (the rasterizer cannot read a
 * remote one without the proxy, and SVG is vector). Small payloads and images
 * whose decoded natural size is not meaningfully oversized are skipped without
 * decoding anything; a re-encode that ends up larger keeps the original. Only
 * the copy changes; the preview's own images are never rewritten.
 */
async function resampleCopyImages(copy: HTMLElement, scale: number): Promise<void> {
  if (!(scale > 0)) return;

  const resizedBySource = new Map<string, string>();

  for (const img of Array.from(copy.querySelectorAll('img'))) {
    try {
      const src = img.src || img.getAttribute('src') || '';
      if (src.length < RESAMPLE_MIN_SRC_CHARS) continue;
      const mime = rasterMimeOfDataUrl(src);
      if (!mime) continue;

      const naturalWidth = img.naturalWidth;
      const naturalHeight = img.naturalHeight;
      if (!(naturalWidth > 0) || !(naturalHeight > 0)) continue;

      const rect =
        typeof img.getBoundingClientRect === 'function'
          ? img.getBoundingClientRect()
          : null;
      const boxWidth = rect && rect.width > 0 ? rect.width : img.offsetWidth;
      const boxHeight = rect && rect.height > 0 ? rect.height : img.offsetHeight;
      if (!(boxWidth > 0) || !(boxHeight > 0)) continue;
      // The long side bounds both contain and cover: cover may crop, but never
      // needs more pixels along the long side than the box has.
      const targetMax = Math.max(boxWidth, boxHeight) * scale;
      if (!(targetMax > 0)) continue;

      const naturalMax = Math.max(naturalWidth, naturalHeight);
      if (!(naturalMax > targetMax * RESAMPLE_MIN_RATIO)) continue;

      const ratio = targetMax / naturalMax;
      const outWidth = Math.max(1, Math.round(naturalWidth * ratio));
      const outHeight = Math.max(1, Math.round(naturalHeight * ratio));
      const cacheKey = `${outWidth}x${outHeight}:${src}`;
      let resized = resizedBySource.get(cacheKey);
      if (resized === undefined) {
        const canvas = document.createElement('canvas');
        canvas.width = outWidth;
        canvas.height = outHeight;
        const context = canvas.getContext('2d');
        if (!context) continue;
        context.drawImage(img, 0, 0, outWidth, outHeight);
        resized = canvas.toDataURL(
          mime === 'image/jpeg' ? 'image/jpeg' : 'image/png',
          RESAMPLE_JPEG_QUALITY
        );
        resizedBySource.set(cacheKey, resized);
      }
      if (
        !resized.startsWith('data:image/') ||
        resized.length >= src.length
      ) {
        continue;
      }

      img.src = resized;
      // Continue after a decode failure; the rasterizer waits for its own load.
      await decodeImage(img);
    } catch {
      // Any failure leaves the original data URL in place; the export still
      // succeeds, just at the original cost.
    }
  }
}

function rasterMimeOfDataUrl(src: string): string | null {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(src);
  if (!match) return null;
  const mime = match[1].toLowerCase();
  return mime === 'image/svg+xml' ? null : mime;
}

/**
 * Measures the card and applies the canvas limit, logging when it bites.
 *
 * The arithmetic lives in `scale.ts` because the preview quotes the same
 * figure; this wrapper exists only to read the element and to warn, and the
 * warning stays here rather than in the pure function so the preview does not
 * log it on every render.
 */
function measureAndFit(card: HTMLElement, requested: number): ScaleFit {
  const width = card.offsetWidth;
  const height = card.offsetHeight;
  const fit = fitScaleToCanvas({ width, height }, requested);
  if (fit.impossible) {
    console.warn(
      `[Post-to-Card] Card measures ${width}x${height}; that is taller than the ` +
      `canvas edge limit, so no scale can export it.`
    );
  } else if (fit.reduced) {
    console.warn(
      `[Post-to-Card] Card measures ${width}x${height}; scale ${requested} would exceed the ` +
      `canvas limit, so the export uses ${fit.applied} instead.`
    );
  }
  return fit;
}

/**
 * Renders the target card DOM node to a high-resolution PNG Blob.
 * Ensures the canvas remains 100% origin-clean without SecurityError.
 *
 * Two rewrites keep the canvas origin-clean and they do different jobs. The src
 * attributes on the off-screen copy are replaced first, which is what covers the
 * pictures the card is made of. The `fetchFn` below then covers anything the
 * rasterizer discovers on its own -- a background it has to resolve -- which
 * the first pass never saw. A third implementation used to rewrite the TweetData
 * model instead of either; nothing reached it, because the card is rasterized
 * from the DOM.
 */
export async function renderCardToBlob(
  cardElement: HTMLElement,
  options: RenderOptions = {}
): Promise<Blob> {
  const render = beginCardRender(cardElement, options);
  // Nothing may be left unhandled when the caller stops caring; the render still
  // runs to its end, which is what tears the copy down and restores the card.
  ignoreRejection(render);
  return (await render).blob;
}

/**
 * What an export looks like the instant it is asked for.
 *
 * `blob` is the promise the clipboard holds, so the object itself resolves with
 * the measurement. Both settle the same tick, and the render is already under
 * way by then: the clipboard was claimed at the click, not here. That is why this
 * splits in two.
 */
export interface CardRender extends RenderReport {
  /** The picture. Rejects only when the export failed; never when it degraded. */
  blob: Promise<Blob>;
}

/**
 * Prepares and starts a render, resolving once the card has been measured.
 *
 * Rendering is dominated by fetching and encoding the pictures, so everything
 * the canvas will need runs ahead: the rasterization has started when this
 * returns.
 *
 * Everything that rewrites the card -- dropping ignored nodes, swapping remote
 * pictures for data URLs, waiting for their decode -- happens on the off-screen
 * copy, never on the preview. Preparing the live card meant the preview flashed
 * through stand-ins and reloaded its own pictures afterwards; it also gave the
 * rasterizer huge data-URL strings to copy.
 */
/**
 * The clean render of one card, kept so the same card in the same state is not
 * rasterized again.
 *
 * Keyed by the live card element in a `WeakMap`: a closed dialog or a replaced
 * card releases its entry with the node. Only clean renders are cached -- no
 * failed images, a rendered card box and no caller filter -- and the key covers
 * every input that changes the pixels, including the card's markup and box.
 */
interface CachedCardRender {
  key: string;
  blob: Blob;
  report: RenderReport;
}

const cleanRenderCache = new WeakMap<HTMLElement, CachedCardRender>();

/** Whether this export is eligible to be read from or written to the cache. */
function isCacheableRender(card: HTMLElement, options: RenderOptions): boolean {
  return (
    card.offsetWidth > 0 &&
    card.offsetHeight > 0 &&
    options.filter === undefined
  );
}

/** Everything that decides a render's pixels, as one comparable string. */
function renderCacheKey(card: HTMLElement, options: RenderOptions): string {
  return JSON.stringify([
    options.format ?? 'png',
    options.quality ?? null,
    options.scale ?? null,
    options.preferHighResolution ?? null,
    options.backgroundColor ?? null,
    card.offsetWidth,
    card.offsetHeight,
    card.outerHTML,
  ]);
}

export async function beginCardRender(
  cardElement: HTMLElement,
  options: RenderOptions = {}
): Promise<CardRender> {
  // A clean render of this exact card state is reusable: hand back the blob and
  // report without mounting a copy or asking the proxy again. The report
  // callback still runs, because the caller reads its copy of it.
  if (isCacheableRender(cardElement, options)) {
    const cached = cleanRenderCache.get(cardElement);
    if (cached && cached.key === renderCacheKey(cardElement, options)) {
      if (options.report) {
        try {
          options.report(cached.report);
        } catch {
          // Reporting is a courtesy; it may not break the export.
        }
      }
      return { ...cached.report, blob: Promise.resolve(cached.blob) };
    }
  }
  // The copy's lifetime lives inside the render, not in a `finally` around it:
  // a caller that hands the picture to the clipboard and returns would otherwise
  // tear the copy down before the rasterizer drew it.
  return mountAndRender(cardElement, options).measured;
}

function describeError(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/** The scale an export passes to the rasterizer, decided from one measurement. */
function scaleFor(
  copy: HTMLElement,
  options: RenderOptions
): { requested: number; fit: ScaleFit } {
  const requestedScale =
    options.scale ??
    defaultExportScale(
      { width: copy.offsetWidth, height: copy.offsetHeight },
      { preferHighResolution: options.preferHighResolution }
    );
  return { requested: requestedScale, fit: measureAndFit(copy, requestedScale) };
}

/**
 * The measurement, and the rasterization that starts the moment it is known.
 *
 * The object resolves with the picture already attached, so the clipboard can be
 * handed one promise instead of waiting seconds for a thread. A render that
 * fails resolves with the failure on that promise rather than rejecting twice.
 */
function mountAndRender(
  cardElement: HTMLElement,
  options: RenderOptions
): { measured: Promise<CardRender> } {
  let resolveObject: ((render: CardRender) => void) | null = null;
  let rejectObject: ((err: unknown) => void) | null = null;
  const resolved = (render: CardRender): void => {
    const done = resolveObject;
    resolveObject = null;
    rejectObject = null;
    done?.(render);
  };
  const rejected = (err: unknown): void => {
    const done = rejectObject;
    resolveObject = null;
    rejectObject = null;
    done?.(err);
  };
  let lastReport: RenderReport = {
    requestedScale: 0,
    appliedScale: 0,
    scaleReduced: false,
    cardWidth: 0,
    cardHeight: 0,
    imageFailures: [],
    failedImageCount: 0,
  };
  const measured = new Promise<CardRender>((resolve, reject) => {
    resolveObject = resolve;
    rejectObject = reject;
  });

  const run = (async (): Promise<Blob> => {
    let mounted: { copy: HTMLElement; dispose: () => void } | null = null;
    // The card's fetch budget starts with the export; the rasterizer's own
    // fetchFn below shares it with the preparation pass.
    const fetchStartedAt = Date.now();
    try {
      mounted = mountUnzoomedCopy(cardElement);
      const copy = mounted.copy;

      // Nodes the rasterizer would drop are dropped from the copy too. They are
      // preview-only overlays (the exclude button, a picture's waiting block and
      // its blurred stand-in), so removing them costs no layout, and it keeps
      // their sources out of the copy the rasterizer is handed.
      for (const ignored of Array.from(
        copy.querySelectorAll(IGNORE_ATTRS.map((attr) => `[${attr}="true"]`).join(', '))
      )) {
        ignored.remove();
      }

      // The pictures are swapped and decoded on the copy; the live card is never
      // rewritten, so the preview neither flashes nor reloads and there is
      // nothing to restore when the copy leaves. The live element is still the
      // cache's owner, so a warm-up or an earlier export is found under it.
      let preparation: CardImagePreparation;
      try {
        preparation = await prepareCardImages(copy, cardElement);
      } catch (err) {
        throw new ExportRenderError('rasterizer', describeError(err), err);
      }

      const { requested: scaleRequested, fit } = scaleFor(copy, options);
      const scale = fit.applied;
      const format = options.format ?? 'png';
      const spec = formatSpec(format);
      // A lossy format has no alpha channel, and an unpainted mat is exactly
      // what the canvas background used to carry. White is the answer that
      // reads as "nothing here" on every theme; leaving it null would encode
      // the transparent corners as black.
      const backgroundColor =
        options.backgroundColor !== undefined
          ? options.backgroundColor
          : spec.lossy
            ? '#ffffff'
            : null;

      // A card over the edge limit cannot be rasterized at any scale, and the
      // browser's own failure for it is a zero-byte blob. Refusing here says why,
      // and stops the UI from retrying a click that can never succeed.
      if (fit.impossible) {
        throw new ExportRenderError(
          'too-tall',
          'The card is taller than the largest canvas, so it cannot be exported at any scale.'
        );
      }

      const report: RenderReport = {
        requestedScale: scaleRequested,
        appliedScale: scale,
        scaleReduced: fit.reduced,
        cardWidth: copy.offsetWidth,
        cardHeight: copy.offsetHeight,
        imageFailures: preparation.failures,
        failedImageCount: preparation.failedImageCount,
      };
      lastReport = report;
      if (options.report) {
        try {
          options.report(report);
        } catch {
          // Reporting is a courtesy; it may not break the export.
        }
      }

      // Pictures are shrunk only after the applied scale is known: the target
      // size is the laid-out box times that scale.
      await resampleCopyImages(copy, scale);

      const filter = (node: Node): boolean => {
        if (node instanceof HTMLElement) {
          // `data-html2canvas-ignore` is the attribute the card actually emits
          // (the html2canvas convention). `data-export-ignore` is kept as an
          // alias so either spelling works.
          if (marksIgnored(node)) return false;
        }
        if (options.filter) {
          return options.filter(node);
        }
        return true;
      };

      const blob = await verifyRenderedBlob(
        await domToBlob(copy, {
          scale,
          type: spec.mime,
          // PNG ignores this, and handing it over anyway would suggest the
          // switch does something it does not.
          ...(spec.lossy && options.quality !== undefined ? { quality: options.quality } : {}),
          backgroundColor,
          features: {
            copyScrollbar: false,
            removeAbnormalAttributes: true,
            removeControlCharacter: true,
          },
          // The card draws with the system font stacks from `themes.ts`: its
          // stylesheet lives in a shadow root and declares no `@font-face`, so
          // the rasterizer's web-font scan can only read the host page's style
          // sheets and find nothing to embed. Turning it off skips that scan
          // (and any font fetch it might trigger) with no change to the pixels.
          font: false,
          filter,
          fetchFn: async (url: string) => {
            // The same rule the card's own pictures follow: a picture the proxy
            // could not deliver is drawn as the placeholder rather than left to
            // fail against the canvas. A blob URL is the rasterizer's to fetch,
            // and the proxy never sees one. The budget keeps a rasterizer-found
            // picture from holding the export open when the worker never answers.
            const result = await withinBudget(
              resolveCardImage(cardElement, url),
              fetchStartedAt
            );
            const src = result.ok ? result.src : FALLBACK_PLACEHOLDER_DATA_URL;
            return src.startsWith('data:') ? src : false;
          },
        }),
        format
      );
      if (report.failedImageCount === 0 && isCacheableRender(cardElement, options)) {
        cleanRenderCache.set(cardElement, {
          key: renderCacheKey(cardElement, options),
          blob,
          report,
        });
      }
      return blob;
    } catch (err) {
      // Everything else -- prepare, a too-tall card, the rasterizer -- settles
      // `measured` here, so a caller awaiting the measurement hears about it
      // instead of waiting for a promise nobody will resolve.
      rejected(err);
      throw err;
    } finally {
      // The copy is `position: fixed` and off-screen, so a copy that outlives
      // this call cannot shift anything the user sees. Nothing on the live card
      // was changed, so there is nothing to put back.
      mounted?.dispose();
    }
  })();

  // The picture joins the object as soon as it exists, so the clipboard holds one
  // promise whatever the render's timing. A failure rejects that promise -- once,
  // to the one caller that awaits it -- while the object itself resolves with the
  // measurement that was already taken.
  const published = new Promise<Blob>((resolve, reject) => {
    run.then(
      (picture) => {
        resolved({ ...lastReport, blob: published });
        resolve(picture);
      },
      (err) => {
        rejected(err);
        reject(err);
      }
    );
  });
  ignoreRejection(published);

  return { measured };
}

/**
 * Rejects when the rasterizer handed back something without a picture in it.
 *
 * An unallocatable canvas comes back as a Blob that is truthy but holds no
 * picture: empty at scale 1, and for PNG at every other scale `domToBlob` runs
 * the blob through its DPI pass, which rebuilds it from a 54-byte header written
 * over an empty source -- 54 bytes, `image/png`, and no PNG signature. The check
 * is the format's own container signature, so it covers all three formats and
 * still does not guess from the length: a real picture can be tiny, and a
 * decoded-but-empty one very rarely matches an encoder's magic bytes.
 */
async function verifyRenderedBlob(
  blob: Blob | null,
  format: ExportFormat
): Promise<Blob> {
  if (!blob) {
    throw new ExportRenderError('rasterizer', 'Screenshot engine produced an empty blob.');
  }
  const length = Math.min(blob.size, headLength(format));
  let head = new Uint8Array(0);
  if (length > 0) {
    head = new Uint8Array(await blob.slice(0, length).arrayBuffer());
  }
  if (!looksLikeImageHead(format, head)) {
    throw new ExportRenderError(
      'empty-blob',
      'Screenshot engine produced an empty image; the card is probably too tall for a canvas.'
    );
  }
  return blob;
}

export type ExportRenderErrorCode = 'empty-blob' | 'rasterizer' | 'too-tall';

/**
 * Distinguishes "the rasterizer did not give us a picture" from every other
 * failure, so the UI can say something actionable instead of printing the
 * engine's English sentence into a Chinese status line.
 */
export class ExportRenderError extends Error {
  // Assigned in the body rather than as a constructor parameter property:
  // Node's strip-only TypeScript loader does not support those.
  readonly code: ExportRenderErrorCode;

  /** The failure behind this one, when it wrapped another. */
  readonly cause?: unknown;

  constructor(code: ExportRenderErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'ExportRenderError';
    this.code = code;
    this.cause = cause;
  }
}

export type ExportAction = 'copy' | 'download';

export interface ExportResult {
  success: boolean;
  /** How the blob actually left the page, which is not always what was asked for. */
  method: 'clipboard' | 'download';
  filename: string;
  /** Why it did not work, when `success` is false. */
  error?: string;

  // Everything below is optional and was added so the UI can tell a clean
  // export from one that "succeeded" with grey squares or a reduced scale.
  // Absent on results produced by callers that only pass a blob.

  /** Distinct URLs the proxy failed to fetch, and how many `<img>` each covers. */
  degradedImages?: ImageLoadFailure[];
  /** Summed occurrences: the number of pictures that render as placeholders. */
  degradedImageCount?: number;
  requestedScale?: number;
  appliedScale?: number;
  /** True when the canvas limit forced `appliedScale` below `requestedScale`. */
  scaleReduced?: boolean;

  /** Present only when a copy was refused and the blob went to a download. */
  clipboardFailure?: ClipboardFailureReason;
  /** The underlying clipboard error, for logs and details. */
  clipboardError?: string;
}

export type ClipboardFailureReason =
  | 'unsupported'
  | 'permission'
  | 'unfocused-or-gesture'
  /** The card never produced a picture; the download is the file that failed. */
  | 'artwork'
  | 'other';

export interface ClipboardFailure {
  reason: ClipboardFailureReason;
  message: string;
}

/** Thrown when the environment has no image-capable clipboard at all. */
export class ClipboardUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ClipboardUnsupportedError';
  }
}

const UNFOCUSED_OR_GESTURE_PATTERNS = [
  'not focused',
  'document is not focused',
  'user gesture',
  'handling a user gesture',
  'transient activation',
  'user activation',
];
const PERMISSION_PATTERNS = ['permission denied', 'permissions policy', 'denied by the user'];

/**
 * Names why a clipboard write was refused, without guessing.
 *
 * The browser reports focus loss and an expired gesture with the same
 * `NotAllowedError`, so those two are one bucket; only a message that says
 * "permission" is called a permission problem. Everything else -- including a
 * bare `NotAllowedError`, which can come from any of the cases above -- stays
 * `other`, because a wrong specific claim is worse than a vague true one.
 * Never throws: it runs inside a catch handler.
 */
export function classifyClipboardFailure(err: unknown): ClipboardFailure {
  // Every property read is guarded: this runs inside a catch handler, and a
  // hostile getter throwing here would replace the original failure with a
  // second, unrelated one.
  let message = '';
  let name = '';
  try {
    if (err instanceof Error) {
      message = err.message;
      name = err.name;
    } else {
      message = String(err ?? '');
    }
  } catch {
    message = '';
  }

  const haystack = `${name} ${message}`.toLowerCase();

  if (err instanceof ClipboardUnsupportedError) {
    return { reason: 'unsupported', message };
  }
  if (UNFOCUSED_OR_GESTURE_PATTERNS.some((pattern) => haystack.includes(pattern))) {
    return { reason: 'unfocused-or-gesture', message };
  }
  if (PERMISSION_PATTERNS.some((pattern) => haystack.includes(pattern))) {
    return { reason: 'permission', message };
  }
  return { reason: 'other', message };
}

/**
 * Downloads a binary Blob as a file through a hidden anchor tag.
 *
 * The extension belongs to the filename the caller chose; this function never
 * encodes a format of its own, which is what let the name and the bytes drift
 * apart when the format became a preference.
 */
export function downloadBlob(blob: Blob, filename: string = 'post-to-card.png'): void {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    return;
  }

  const url = (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function')
    ? URL.createObjectURL(blob)
    : '';

  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';

  if (document.body) {
    document.body.appendChild(anchor);
  }

  if (typeof anchor.click === 'function') {
    anchor.click();
  }

  setTimeout(() => {
    if (anchor.parentNode) {
      anchor.parentNode.removeChild(anchor);
    }
    if (url && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(url);
    }
  }, 2000);
}

/**
 * Whether this environment can put an image on the clipboard at all.
 *
 * Checked before a render rather than after it: a browser without the API would
 * otherwise make the user wait for a picture it is only going to download.
 */
export function canUseImageClipboard(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.clipboard) &&
    typeof navigator.clipboard.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  );
}

/**
 * A picture on its way to a clipboard: whatever came of the render, and the
 * write that took it (or did not).
 *
 * The failure travels as data rather than only as a rejection. A rejection is
 * consumed the moment it is awaited, so a caller that asks for the refusal first
 * would open an already-settled promise -- and the reason the picture never
 * existed would reach the panel as the browser's complaint instead of the
 * card's. `failure` holds it, typed, whatever the order the two settle in.
 */
export interface ClipboardWriteHandle {
  /** Settles when the clipboard has the picture, or rejects with the refusal. */
  written: Promise<void>;
  picture: Promise<
    | { blob: Blob; failure: null }
    | { blob: null; failure: unknown }
  >;
}

/**
 * Starts the clipboard write now, with a picture that does not exist yet.
 *
 * This is the whole reason an export is split in two. Chromium grants
 * `clipboard.write` on transient activation, and the activation is gone long
 * before a thread has finished rasterizing -- which is why long exports used to
 * end in a download. Calling this synchronously from the click spends the
 * activation on the call itself; the promise is filled in behind it, which is
 * what a promise-valued `ClipboardItem` is for.
 *
 * The item carries exactly one representation, because Chromium and Firefox
 * both ignore or reject a write holding more than one. `image/png` as the key is
 * not a guess: the keys must be stated before the data exists, and the copy path
 * always renders PNG (`exportCard` decides that), whatever the download's format
 * preference says.
 *
 * Throws `ClipboardUnsupportedError` in this tick, before any item is built, so
 * a caller can decide to render for a download instead of for nothing.
 */
export function beginClipboardWrite(render: Promise<CardRender>): ClipboardWriteHandle {
  if (!canUseImageClipboard()) {
    throw new ClipboardUnsupportedError('Clipboard API is not supported in this environment.');
  }

  const picture = pictureOf(render);
  const item = new ClipboardItem({ 'image/png': conformForClipboard(picture) });
  const written = navigator.clipboard.write([item]);
  // A caller waits on both, but neither may go unobserved while it waits: an
  // unobserved rejection is the warning this path exists to keep out of the
  // console.
  ignoreRejection(written);
  return { written, picture };
}

/**
 * The picture, with a render's failure kept as a value.
 *
 * A rejected `ClipboardItem` field is the one way a copy can fail with nothing
 * to catch: the item is built at the click, the rejection may happen while the
 * clipboard is still holding it, and the caller only awaits `write()`. Conforming
 * to the promise arrives at a refusal, which falls back to a download like every
 * other one.
 */
function conformForClipboard(
  picture: ClipboardWriteHandle['picture']
): Promise<Blob> {
  // The picture's own failure is kept on `failure`, so the promise the clipboard
  // reads is a fresh rejection that only this closure hands out. Marking it
  // observed here is what keeps a card that never rendered from printing
  // "Unhandled promise rejection" while the panel reports it in words.
  const content = picture.then((settled) => {
    if (!settled.blob) throw settled.failure;
    return settled.blob;
  });
  ignoreRejection(content);
  return content;
}

/**
 * The render's picture as a value, never a rejection.
 *
 * The render's own failure is what the panel has to print -- "the screenshot
 * engine produced an empty image", not "the clipboard refused" -- so it travels
 * on `failure` rather than being consumed as a rejection the moment it is
 * awaited.
 */
function pictureOf(render: Promise<CardRender>): ClipboardWriteHandle['picture'] {
  const settled = render.then((started) =>
    started.blob.then(
      (blob) => ({ blob, failure: null }),
      (failure: unknown) => ({ blob: null, failure })
    )
  );
  ignoreRejection(settled);
  return settled;
}

/** Marks a promise as observed, for one whose failure is handled elsewhere. */
export function ignoreRejection(promise: Promise<unknown>): void {
  promise.catch(() => {});
}

/**
 * Carries out the requested action, falling back to a download when the
 * clipboard refuses for any reason (document unfocused, user gesture expired,
 * permission denied).
 *
 * Both failures are reported rather than thrown: falling back is the expected
 * path, not an error, and a caller that cannot tell the two apart will either
 * claim a copy that never happened or hide a download that did.
 */
export async function exportBlobWithFallback(
  blob: Blob,
  action: ExportAction = 'copy',
  customFilename?: string
): Promise<ExportResult> {
  const filename =
    customFilename || `post-to-card-${Date.now()}.${extensionForMime(blob.type)}`;

  if (action === 'download') {
    return deliverDownload(blob, filename, null);
  }

  // Attempt clipboard write first
  try {
    // A direct copy, not `beginClipboardWrite`: this function is handed bytes
    // that already exist, so there is nothing to claim the clipboard ahead of.
    if (!canUseImageClipboard()) {
      throw new ClipboardUnsupportedError('Clipboard API is not supported in this environment.');
    }
    // The key must name what the bytes are. `exportCard` never calls this with a
    // non-PNG blob for a copy, so the common path is unchanged; deriving the key
    // keeps a direct caller from handing the clipboard a JPEG labelled PNG,
    // which pastes as a corrupt image rather than failing where it can be seen.
    await navigator.clipboard.write([
      new ClipboardItem({ [blob.type || 'image/png']: blob }),
    ]);
    return { success: true, method: 'clipboard', filename };
  } catch (clipboardErr) {
    console.warn(
      '[Post-to-Card] Clipboard write failed; triggering graceful fallback to download:',
      clipboardErr
    );
    // The reason travels with the result, but it does not change the verdict:
    // the blob left the page, which is what `success` has always meant here.
    return deliverDownload(blob, filename, classifyClipboardFailure(clipboardErr));
  }
}

/** Puts the blob in the downloads folder, carrying whatever refused it first. */
function deliverDownload(
  blob: Blob,
  filename: string,
  refusal: ClipboardFailure | null
): ExportResult {
  const carried = refusal
    ? { clipboardFailure: refusal.reason, clipboardError: refusal.message }
    : {};
  try {
    downloadBlob(blob, filename);
    return { success: true, method: 'download', filename, ...carried };
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return { success: false, method: 'download', filename, error: errorMsg, ...carried };
  }
}

export interface ExportCardOptions extends ExportRequestOptions {
  /** Where the card should go. Defaults to the clipboard. */
  action?: ExportAction;
  /** Retina factor. Left unset, the card decides (see `defaultExportScale`). */
  scale?: number;
  /** Overrides the generated name. */
  filename?: string;
  /** Passed through to the rasterizer for the rare case that needs it. */
  render?: RenderOptions;
}

/** The result of an export. What happened, not what was asked for. */
export type ExportOutcome = ExportResult;

/**
 * Renders a card and hands the result to the clipboard or the downloads folder.
 *
 * Resolves rather than throws when the export did not work: a clipboard refusal
 * that ends in a download is a success, and both failures come back as
 * `success: false` with the reason attached. It throws only when the rasterizer
 * itself fails, which is a defect rather than an outcome.
 */
export async function exportCard(
  cardElement: HTMLElement,
  options: ExportCardOptions = {}
): Promise<ExportOutcome> {
  const { action = 'copy', scale, preferHighResolution, format, quality, filename, render } =
    options;
  // A copy is always PNG. The clipboard is handed one representation and only
  // PNG is accepted by every Chromium build, so the format preference is a
  // download preference; deciding it here rather than at the call site keeps
  // every caller's copy path identical.
  const renderFormat: ExportFormat = action === 'copy' ? 'png' : format ?? 'png';
  const name =
    filename || `post-to-card-${Date.now()}.${formatSpec(renderFormat).extension}`;

  let report: RenderReport | null = null;
  const renderOptions: RenderOptions = {
    ...(scale === undefined ? {} : { scale }),
    // Read where the picture is made, not here: see `RenderOptions.preferHighResolution`.
    ...(preferHighResolution === undefined ? {} : { preferHighResolution }),
    ...render,
    // After the spread, so neither a caller-supplied `render` nor a mistaken
    // call site can make a copy render into a format the clipboard refuses.
    format: renderFormat,
    ...(quality === undefined ? {} : { quality }),
    // After everything else, so a caller-supplied `render` cannot silently drop
    // the reporting this function is responsible for.
    report: (next) => {
      report = next;
    },
  };

  // Claim the clipboard inside this tick, before the seconds of rendering. A
  // browser without the API still asks for a copy and still gets one, through
  // the fallback below, which renders first and then says `unsupported`.
  let clip: ClipboardWriteHandle | null = null;
  if (action === 'copy' && canUseImageClipboard()) {
    const render = beginCardRender(cardElement, renderOptions);
    ignoreRejection(render);
    clip = beginClipboardWrite(render);
  }

  if (!clip) {
    const blob = await renderCardToBlob(cardElement, renderOptions);
    const result = await exportBlobWithFallback(blob, action, filename);
    return mergeReport(result, report);
  }

  // The two wait together, not one after the other: a clipboard that refuses
  // says so immediately, while the picture it refused is still seconds of
  // rendering away for a thread. A download cannot start without the bytes, but
  // waiting for the verdict before waiting for the bytes only made the panel sit
  // on "Copying..." in silence.
  const [refusal, picture] = await Promise.all([verdictOf(clip.written), clip.picture]);

  if (!picture.blob) {
    // A failed render is a defect, not a clipboard's opinion of one: this is the
    // one thing `exportCard` throws for. The render's own error is carried on
    // `failure`, so the panel prints the reason rather than the refusal it
    // happened to cause.
    throw picture.failure;
  }

  if (!refusal) {
    return mergeReport({ success: true, method: 'clipboard', filename: name }, report);
  }

  console.warn('[Post-to-Card] Clipboard write failed; falling back to a download:', refusal);
  return mergeReport(deliverDownload(picture.blob, name, classifyClipboardFailure(refusal)), report);
}

/** `null` when the clipboard took the picture; the refusal otherwise. */
function verdictOf(written: Promise<void>): Promise<unknown> {
  return written.then(
    () => null,
    (err: unknown) => err
  );
}

function mergeReport(result: ExportResult, report: RenderReport | null): ExportOutcome {
  if (!report) return result;
  const captured: RenderReport = report;
  return {
    ...result,
    degradedImages: captured.imageFailures,
    degradedImageCount: captured.failedImageCount,
    requestedScale: captured.requestedScale,
    appliedScale: captured.appliedScale,
    scaleReduced: captured.scaleReduced,
  };
}
