/**
 * GraphQL response interceptor, injected into the MAIN world.
 *
 * X's web client fetches tweet data from its own GraphQL endpoints. Observing
 * those responses yields structured data (thread membership, reply targets,
 * retweet relationships, media manifest) without inferring anything from the
 * rendered DOM.
 *
 * Only the `operationName` segment of the URL is matched. The `queryId` segment
 * is read for diagnostics only and never used to identify a request, because X
 * rotates it regularly (TweetDetail has had at least five distinct values) and
 * pinning it would make the extension break on a schedule.
 */

import {
  WATCHED_OPERATIONS,
  GRAPHQL_MESSAGE_SOURCE,
  GRAPHQL_PAYLOAD_TYPE,
  GRAPHQL_BRIDGE_READY_TYPE,
} from './operations.ts';

// Legacy `responsive-web` hits `/i/api/graphql/<queryId>/<Op>` on x.com;
// the newer `x-web` client hits `https://api.x.com/graphql/<queryId>/<Op>` directly.
const GRAPHQL_URL_PATTERN =
  /(?:\/i\/api\/graphql|https?:\/\/api\.(?:x|twitter)\.com\/graphql)\/([^/?#]+)\/([A-Za-z0-9_]+)/;

/**
 * Cap on responses held before the isolated content bridge attaches.
 *
 * `graphql-hook.js` runs at `document_start` while `content.js` runs at
 * `document_idle`, so initial `TweetDetail` / timeline responses can finish
 * before the bridge starts listening. Buffering a small FIFO ring lets the
 * bridge replay them once ready without retaining bodies for the whole session.
 */
const MAX_BUFFERED_PAYLOADS = 16;
const bufferedPayloads: GraphQLPayload[] = [];
let bridgeReady = false;

interface GraphQLPayload {
  source: typeof GRAPHQL_MESSAGE_SOURCE;
  type: typeof GRAPHQL_PAYLOAD_TYPE;
  operationName: string;
  queryId: string;
  /** The response body, as text -- this is what X itself received. */
  body: string;
  status: number;
  observedAt: number;
}

function extractRequestInfo(url: string): { operationName: string; queryId: string } | null {
  if (typeof url !== 'string' || !url.includes('/graphql/')) return null;

  const pathMatch = GRAPHQL_URL_PATTERN.exec(url);
  if (!pathMatch) return null;

  const queryId = pathMatch[1] || '';
  const operationName = pathMatch[2];
  if (WATCHED_OPERATIONS[operationName] !== true) return null;

  return { operationName, queryId };
}

function send(payload: GraphQLPayload): void {
  try {
    // The payload is all primitives, so the structured clone `postMessage`
    // performs crosses the world boundary as it is. It used to be
    // `JSON.stringify`d first, which walked the whole response body twice --
    // once to escape it into a string, once in the receiver to parse it back --
    // for a body that is already a string.
    window.postMessage(payload, window.location.origin);
  } catch {
    // A response that cannot be cloned is simply not usable; the DOM channel
    // remains available.
  }
}

function post(payload: GraphQLPayload): void {
  if (!bridgeReady) {
    bufferedPayloads.push(payload);
    while (bufferedPayloads.length > MAX_BUFFERED_PAYLOADS) {
      bufferedPayloads.shift();
    }
  }
  send(payload);
}

function installBridgeReadyListener(): void {
  if ((window as unknown as { __ptcBridgeReadyHooked?: boolean }).__ptcBridgeReadyHooked) return;
  window.addEventListener('message', (event: MessageEvent) => {
    if (event.origin !== window.location.origin) return;
    if (event.source && event.source !== window) return;
    if (typeof event.data !== 'object' || event.data === null) return;
    const msg = event.data as { source?: string; type?: string };
    if (msg.source !== GRAPHQL_MESSAGE_SOURCE || msg.type !== GRAPHQL_BRIDGE_READY_TYPE) return;

    bridgeReady = true;
    const pending = bufferedPayloads.splice(0);
    for (const payload of pending) {
      send(payload);
    }
  });
  (window as unknown as { __ptcBridgeReadyHooked?: boolean }).__ptcBridgeReadyHooked = true;
}

function installXhrHook(): void {
  const proto = XMLHttpRequest.prototype;
  if ((proto as unknown as { __ptcHooked?: boolean }).__ptcHooked) return;

  const originalOpen = proto.open;
  proto.open = function patchedOpen(
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ): void {
    const info = extractRequestInfo(typeof url === 'string' ? url : url.toString());
    if (info) {
      this.addEventListener('load', () => {
        const status = this.status;
        const body = status === 200 ? this.responseText : '';
        post({
          source: GRAPHQL_MESSAGE_SOURCE,
          type: GRAPHQL_PAYLOAD_TYPE,
          operationName: info.operationName,
          queryId: info.queryId,
          body,
          status,
          observedAt: Date.now(),
        });
      });
    }
    // Forward only the arguments the caller actually supplied. Passing an
    // explicit `undefined` for the optional `async` parameter is coerced to
    // false, which silently turns the page's requests synchronous and makes X
    // throw when it later sets `xhr.timeout`.
    return originalOpen.apply(this, [method, url, ...rest] as Parameters<typeof originalOpen>);
  } as typeof proto.open;

  (proto as unknown as { __ptcHooked?: boolean }).__ptcHooked = true;
}

function installFetchHook(): void {
  if ((window.fetch as unknown as { __ptcHooked?: boolean }).__ptcHooked) return;

  const originalFetch = window.fetch.bind(window);
  window.fetch = async function patchedFetch(
    input: RequestInfo | URL,
    init?: RequestInit
  ): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const info = extractRequestInfo(url);
    // Call through with exactly the arguments received, so an absent init
    // stays absent rather than becoming an explicit undefined.
    const callThrough = () => (init === undefined
      ? originalFetch(input)
      : originalFetch(input, init));

    if (!info) return callThrough();

    const response = await callThrough();

    // The page is awaiting this call, so nothing here may sit between the
    // response arriving and it being handed back. Reading the body used to be
    // awaited before the return, which made X wait for this hook to finish
    // parsing a multi-megabyte timeline payload before its own promise resolved.
    //
    // The clone is taken synchronously -- it has to be, since the page starts
    // consuming the body the moment it has the response -- and only then is the
    // response returned. The read continues on its own afterwards.
    //
    // That does mean posts can now land in completion order rather than response
    // order, and the bridge keeps whichever arrived last. It is harmless for the
    // case that matters: a superseded request is aborted by X's own navigation,
    // which rejects this read and posts nothing at all, and the bridge's stale
    // body is already the documented path -- the detail parse reports a miss for
    // a tweet the body lacks and the caller routes to the DOM channel. X's own
    // client sends these over XHR besides, whose handler posts at body arrival
    // and is not affected by any of this.
    const clone = response.status === 200 ? response.clone() : null;
    if (clone) {
      void clone
        .text()
        .then((body) => {
          post({
            source: GRAPHQL_MESSAGE_SOURCE,
            type: GRAPHQL_PAYLOAD_TYPE,
            operationName: info.operationName,
            queryId: info.queryId,
            body,
            status: response.status,
            observedAt: Date.now(),
          });
        })
        .catch(() => {
          // An unreadable body is not an error worth surfacing; the DOM channel
          // covers the gap.
        });
    }
    return response;
  } as typeof window.fetch;

  (window.fetch as unknown as { __ptcHooked?: boolean }).__ptcHooked = true;
}

try {
  installBridgeReadyListener();
  installXhrHook();
  installFetchHook();
} catch (error) {
  console.warn('[Post-to-Card] GraphQL hook could not be installed:', error);
}
