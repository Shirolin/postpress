/**
 * Tier Site: Landing page reveal lifecycle tests.
 *
 * Executes `site/app.js` inside an isolated VM sandbox with a minimal DOM mock
 * to verify that:
 *
 *   site.1  zero idle timers (`setInterval` / `setTimeout`) are scheduled
 *   site.2  `visibilitychange` reveals above-the-fold sections when a
 *           background tab becomes visible, and does no work when hidden
 *   site.3  `pageshow` and `load` trigger reveal for restored or late-laid-out
 *           sections
 *   site.4  revealed elements are dropped from tracking and all five listeners
 *           (`scroll`, `resize`, `pageshow`, `load`, `visibilitychange`) are
 *           detached once every element has `is-in`
 *   site.5  listener registration is skipped when no revealable elements exist
 *           or when all elements are already visible on initial load
 */

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { createSuite } from '../env/harness.ts';

const { test, run } = createSuite();

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const SITE_APP_PATH = join(__dirname, '..', '..', 'site', 'app.js');
const SITE_APP_SRC = readFileSync(SITE_APP_PATH, 'utf8');

interface MockRect {
  top: number;
  bottom: number;
}

class MockClassList {
  private readonly items = new Set<string>();

  add(name: string) {
    this.items.add(name);
  }

  contains(name: string): boolean {
    return this.items.has(name);
  }
}

class MockElement {
  readonly order: number;
  readonly selector: string;
  readonly classList = new MockClassList();
  readonly attributes = new Map<string, string>();
  readonly style: Record<string, string> = {};
  rect: MockRect;
  rectReads = 0;

  constructor(order: number, selector: string, rect: MockRect) {
    this.order = order;
    this.selector = selector;
    this.rect = rect;
  }

  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }

  compareDocumentPosition(other: MockElement): number {
    return this.order < other.order ? 4 : 2;
  }

  getBoundingClientRect(): MockRect {
    this.rectReads++;
    return this.rect;
  }
}

interface ListenerRegistry {
  addCalls: Array<{ type: string; fn: () => void }>;
  removeCalls: Array<{ type: string; fn: () => void }>;
  active: Map<string, Set<() => void>>;
  addEventListener: (type: string, fn: () => void) => void;
  removeEventListener: (type: string, fn: () => void) => void;
  dispatch: (type: string) => void;
  activeCount: (type?: string) => number;
}

function createListenerRegistry(): ListenerRegistry {
  const addCalls: Array<{ type: string; fn: () => void }> = [];
  const removeCalls: Array<{ type: string; fn: () => void }> = [];
  const active = new Map<string, Set<() => void>>();

  return {
    addCalls,
    removeCalls,
    active,
    addEventListener(type: string, fn: () => void) {
      addCalls.push({ type, fn });
      let set = active.get(type);
      if (!set) {
        set = new Set();
        active.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener(type: string, fn: () => void) {
      removeCalls.push({ type, fn });
      const set = active.get(type);
      if (set) {
        set.delete(fn);
        if (set.size === 0) active.delete(type);
      }
    },
    dispatch(type: string) {
      const listeners = [...(active.get(type) ?? [])];
      for (const fn of listeners) fn();
    },
    activeCount(type?: string): number {
      if (type !== undefined) return active.get(type)?.size ?? 0;
      let total = 0;
      for (const set of active.values()) total += set.size;
      return total;
    },
  };
}

interface HarnessOptions {
  rects: MockRect[];
  innerHeight?: number;
  visibilityState?: 'visible' | 'hidden';
  initialDataset?: Record<string, string>;
  i18n?: Record<string, unknown>;
  withMotionButton?: boolean;
  localStorageThrows?: boolean;
}

function mountSiteApp(options: HarnessOptions) {
  const elements = options.rects.map((rect, i) => new MockElement(i, '.faq-row', rect));
  const section = {
    querySelectorAll(selector: string) {
      return selector === '.faq-row' ? elements : [];
    },
  };

  const windowListeners = createListenerRegistry();
  const documentListeners = createListenerRegistry();
  const motionButtonListeners = createListenerRegistry();
  const motionButton = options.withMotionButton
    ? {
        textContent: '',
        attributes: new Map<string, string>(),
        setAttribute(name: string, value: string) {
          this.attributes.set(name, value);
        },
        getAttribute(name: string) {
          return this.attributes.get(name) ?? null;
        },
        addEventListener: motionButtonListeners.addEventListener,
        click() {
          motionButtonListeners.dispatch('click');
        },
      }
    : null;
  const i18nEl = options.i18n ? { textContent: JSON.stringify(options.i18n) } : null;
  const storage = new Map<string, string>();

  let setIntervalCalls = 0;
  let setTimeoutCalls = 0;

  const documentObj = {
    documentElement: {
      classList: new MockClassList(),
      dataset: { ...(options.initialDataset ?? {}) } as Record<string, string>,
    },
    visibilityState: options.visibilityState ?? 'visible',
    getElementById(id: string) {
      if (id === 'motion') return motionButton;
      if (id === 'pp-i18n') return i18nEl;
      return null;
    },
    querySelector() {
      return null;
    },
    querySelectorAll(selector: string) {
      if (selector === '.hero, .sec, .close') {
        return elements.length > 0 ? [section] : [];
      }
      return [];
    },
    addEventListener: documentListeners.addEventListener,
    removeEventListener: documentListeners.removeEventListener,
  };

  const windowObj = {
    innerHeight: options.innerHeight ?? 900,
    addEventListener: windowListeners.addEventListener,
    removeEventListener: windowListeners.removeEventListener,
  };

  const context = vm.createContext({
    document: documentObj,
    window: windowObj,
    location: { href: 'https://example.test/', search: '', hash: '' },
    localStorage: {
      getItem: (key: string) => {
        if (options.localStorageThrows) throw new Error('blocked');
        return storage.get(key) ?? null;
      },
      setItem: (key: string, value: string) => {
        if (options.localStorageThrows) throw new Error('blocked');
        storage.set(key, value);
      },
    },
    Node: { DOCUMENT_POSITION_FOLLOWING: 4 },
    setInterval: () => {
      setIntervalCalls++;
      return setIntervalCalls;
    },
    clearInterval: () => {},
    setTimeout: () => {
      setTimeoutCalls++;
      return setTimeoutCalls;
    },
    clearTimeout: () => {},
  });

  vm.runInContext(SITE_APP_SRC, context, { filename: SITE_APP_PATH });

  return {
    elements,
    documentObj,
    windowObj,
    windowListeners,
    documentListeners,
    motionButton,
    storage,
    getSetIntervalCalls: () => setIntervalCalls,
    getSetTimeoutCalls: () => setTimeoutCalls,
  };
}

test('site.1: no idle timers are scheduled when sections remain below the fold', () => {
  const env = mountSiteApp({
    innerHeight: 900,
    rects: [
      { top: 40, bottom: 200 },
      { top: 1400, bottom: 1600 },
      { top: 2400, bottom: 2600 },
    ],
  });

  assert.equal(env.getSetIntervalCalls(), 0, 'site/app.js must not register setInterval polling');
  assert.equal(env.getSetTimeoutCalls(), 0, 'site/app.js must not register idle setTimeout timers');
  assert.equal(env.elements[0].classList.contains('is-in'), true);
  assert.equal(env.elements[1].classList.contains('is-in'), false);
  assert.equal(env.elements[2].classList.contains('is-in'), false);
});

test('site.2: visibilitychange reveals above-the-fold sections when a background tab becomes visible', () => {
  const env = mountSiteApp({
    innerHeight: 0,
    visibilityState: 'hidden',
    rects: [
      { top: 40, bottom: 200 },
      { top: 1400, bottom: 1600 },
    ],
  });

  assert.equal(env.elements[0].classList.contains('is-in'), false);
  assert.equal(env.elements[1].classList.contains('is-in'), false);

  const readsBeforeHiddenEvent = env.elements[0].rectReads + env.elements[1].rectReads;
  env.documentListeners.dispatch('visibilitychange');
  assert.equal(
    env.elements[0].rectReads + env.elements[1].rectReads,
    readsBeforeHiddenEvent,
    'visibilitychange while hidden must not trigger layout reads'
  );

  env.documentObj.visibilityState = 'visible';
  env.windowObj.innerHeight = 900;
  env.documentListeners.dispatch('visibilitychange');

  assert.equal(env.elements[0].classList.contains('is-in'), true);
  assert.equal(env.elements[1].classList.contains('is-in'), false);
});

test('site.3: pageshow and load trigger reveal for restored or late-laid-out sections', () => {
  const env = mountSiteApp({
    innerHeight: 900,
    rects: [
      { top: 1200, bottom: 1400 },
      { top: 1800, bottom: 2000 },
    ],
  });

  assert.equal(env.elements[0].classList.contains('is-in'), false);
  assert.equal(env.elements[1].classList.contains('is-in'), false);

  env.elements[0].rect = { top: 100, bottom: 300 };
  env.windowListeners.dispatch('pageshow');
  assert.equal(env.elements[0].classList.contains('is-in'), true);
  assert.equal(env.elements[1].classList.contains('is-in'), false);

  env.elements[1].rect = { top: 200, bottom: 400 };
  env.windowListeners.dispatch('load');
  assert.equal(env.elements[1].classList.contains('is-in'), true);
});

test('site.4: revealed elements are not re-measured and all reveal listeners detach after completion', () => {
  const env = mountSiteApp({
    innerHeight: 900,
    rects: [
      { top: 40, bottom: 200 },
      { top: 1200, bottom: 1400 },
      { top: 2200, bottom: 2400 },
    ],
  });

  assert.equal(env.elements[0].classList.contains('is-in'), true);
  assert.equal(env.elements[0].rectReads, 1);
  assert.equal(env.windowListeners.activeCount('scroll'), 1);
  assert.equal(env.windowListeners.activeCount('resize'), 1);
  assert.equal(env.windowListeners.activeCount('pageshow'), 1);
  assert.equal(env.windowListeners.activeCount('load'), 1);
  assert.equal(env.documentListeners.activeCount('visibilitychange'), 1);

  env.elements[1].rect = { top: 300, bottom: 500 };
  env.windowListeners.dispatch('scroll');

  assert.equal(env.elements[1].classList.contains('is-in'), true);
  assert.equal(env.elements[0].rectReads, 1, 'already-revealed element must not be re-measured');
  assert.equal(env.windowListeners.activeCount(), 4, 'listeners stay active while elements remain');
  assert.equal(env.documentListeners.activeCount(), 1);

  const secondReadsAfterReveal = env.elements[1].rectReads;
  env.elements[2].rect = { top: 400, bottom: 600 };
  env.windowListeners.dispatch('resize');

  assert.equal(env.elements[2].classList.contains('is-in'), true);
  assert.equal(env.elements[1].rectReads, secondReadsAfterReveal);
  assert.equal(env.windowListeners.activeCount(), 0, 'all window reveal listeners must detach');
  assert.equal(env.documentListeners.activeCount(), 0, 'visibilitychange listener must detach');
});

test('site.5: listener registration is skipped when no revealable elements remain', () => {
  const emptyEnv = mountSiteApp({ innerHeight: 900, rects: [] });
  assert.equal(emptyEnv.windowListeners.addCalls.length, 0);
  assert.equal(emptyEnv.documentListeners.addCalls.length, 0);

  const allVisibleEnv = mountSiteApp({
    innerHeight: 900,
    rects: [
      { top: 20, bottom: 120 },
      { top: 150, bottom: 300 },
    ],
  });
  assert.equal(allVisibleEnv.elements[0].classList.contains('is-in'), true);
  assert.equal(allVisibleEnv.elements[1].classList.contains('is-in'), true);
  assert.equal(allVisibleEnv.windowListeners.addCalls.length, 0);
  assert.equal(allVisibleEnv.documentListeners.addCalls.length, 0);
});

test('site.6: #motion toggles data-motion="paused", aria-pressed, localized labels, and persists safely', () => {
  const i18n = {
    motionLabel: { pause: '暂停', resume: '播放' },
    motionAria: { pause: '暂停背景动效', resume: '播放背景动效' },
  };
  const env = mountSiteApp({
    innerHeight: 900,
    rects: [],
    withMotionButton: true,
    i18n,
  });

  assert.ok(env.motionButton);
  assert.equal(env.documentObj.documentElement.dataset.motion, undefined);
  assert.equal(env.motionButton.textContent, '暂停');
  assert.equal(env.motionButton.getAttribute('aria-pressed'), 'false');
  assert.equal(env.motionButton.getAttribute('aria-label'), '暂停背景动效');

  env.motionButton.click();
  assert.equal(env.documentObj.documentElement.dataset.motion, 'paused');
  assert.equal(env.storage.get('pp-motion'), 'paused');
  assert.equal(env.motionButton.textContent, '播放');
  assert.equal(env.motionButton.getAttribute('aria-pressed'), 'true');
  assert.equal(env.motionButton.getAttribute('aria-label'), '播放背景动效');

  env.motionButton.click();
  assert.equal(env.documentObj.documentElement.dataset.motion, undefined);
  assert.equal(env.storage.get('pp-motion'), 'running');
  assert.equal(env.motionButton.textContent, '暂停');
  assert.equal(env.motionButton.getAttribute('aria-pressed'), 'false');
  assert.equal(env.motionButton.getAttribute('aria-label'), '暂停背景动效');

  const restoredEnv = mountSiteApp({
    innerHeight: 900,
    rects: [],
    withMotionButton: true,
    initialDataset: { motion: 'paused' },
    localStorageThrows: true,
    i18n,
  });
  assert.ok(restoredEnv.motionButton);
  assert.equal(restoredEnv.motionButton.getAttribute('aria-pressed'), 'true');
  assert.equal(restoredEnv.motionButton.textContent, '播放');
  restoredEnv.motionButton.click();
  assert.equal(restoredEnv.documentObj.documentElement.dataset.motion, undefined);
  assert.equal(restoredEnv.motionButton.getAttribute('aria-pressed'), 'false');
});

export function runTierSite() {
  return run();
}
