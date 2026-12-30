/**
 * Live copy timing in the signed-in Chrome, driven by ego-browser.
 *
 *   ego-browser nodejs < dev/verify-live-copy.mjs
 *
 * Why this exists: the CDP benchmark (`.tmp/bench-copy.mjs`) loads a fresh
 * profile and the built dist itself, so it never proves what the user's own
 * Chrome runs. That Chrome has an unpacked extension whose bundle is cached at
 * load: after `npm run build`, the post-to-card card in chrome://extensions has
 * to be reloaded (or the browser restarted) before x.com runs the new code.
 *
 * This script does the whole loop in one go:
 *   1. chrome://extensions → developer mode on → PostPress enabled
 *   2. x.com (already signed in) → open the card of the post with the most images
 *   3. trusted mouse click on the copy button (page.mouse.click, native CDP
 *      input) → cold timing → second click → warm timing.
 *      The click MUST be trusted: a `btn.click()` from page.evaluate is not a
 *      user gesture, so clipboard.write is refused and the export falls back to
 *      a download. The window's foreground state does not matter — ego runs in
 *      the background and document.hasFocus() is false, yet the write still
 *      succeeds. No focus emulation is needed.
 *   4. report whether the live card's <img> was ever rewritten to a data: URL
 *      (the pre-optimization code did that; the current code copies first)
 */

const SPACE = `postpress-live-copy-${Date.now()}`;
const task = await createTaskSpace(SPACE);
const page = task.page("p1");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const out = {};

// --- 1. extension present + enabled --------------------------------------------
await page.goto("chrome://extensions/");
await page.waitForTimeout(1200);

const extState = await page.evaluate(() => {
  const mgr = document.querySelector("extensions-manager");
  const sr = mgr && mgr.shadowRoot;
  if (!sr) return { error: "no extensions-manager shadow root" };
  const toolbar = sr.querySelector("extensions-toolbar");
  const devToggle = toolbar && toolbar.shadowRoot && toolbar.shadowRoot.querySelector("#devMode");
  if (devToggle && !devToggle.checked) devToggle.click();
  const list = sr.querySelector("extensions-item-list");
  const items = list ? Array.from(list.shadowRoot.querySelectorAll("extensions-item")) : [];
  const pp = items.find((it) => /postpress/i.test(it.id || "")) ||
    items.find((it) => /postpress/i.test((it.shadowRoot && it.shadowRoot.textContent) || ""));
  if (!pp) return { found: false, count: items.length };
  const r = pp.shadowRoot;
  const toggle = r.querySelector("#enableToggle");
  const wasEnabled = toggle ? toggle.checked : null;
  if (toggle && !toggle.checked) toggle.click();
  return { found: true, id: pp.id, wasEnabled, enabled: true, devMode: true };
});
out.extension = extState;

// --- 2. x.com: open the card of the post with the most images ------------------
await page.goto("https://x.com/home");
await page.waitForTimeout(5000);

const opened = await page.evaluate(() => {
  const triggers = Array.from(document.querySelectorAll('[data-post-to-card-btn="true"]'));
  let best = null;
  let bestCount = 0;
  for (const b of triggers) {
    const a = b.closest("article");
    if (!a) continue;
    const n = a.querySelectorAll("img").length;
    if (n > bestCount) { bestCount = n; best = b; }
  }
  if (best) best.click();
  return { triggers: triggers.length, clicked: !!best, images: bestCount };
});
out.opened = opened;
await page.waitForTimeout(3000);

// --- 3. cold + warm timing with a trusted click --------------------------------
// No focus emulation: ego runs in the background, document.hasFocus() is false,
// and a trusted click still reaches clipboard.write. The click method is what
// matters here, not window focus.
async function measureCopy(label) {
  const target = await page.evaluate(() => {
    const c = document.querySelector("post-to-card-container");
    const root = c && c.shadowRoot;
    const btn = root && root.querySelector(".btn-primary");
    if (!btn) return { error: "no copy button" };
    const rect = btn.getBoundingClientRect();
    const holder = { log: [], t0: 0, sawDataSrc: false, sawSwap: false, iv: 0 };
    window.__copyProbe = holder;
    const start = () => {
      holder.t0 = performance.now();
      holder.iv = setInterval(() => {
        const s = root.querySelector(".status-message");
        const cls = btn.className.replace("btn-primary", "").trim();
        const rec = {
          dt: Math.round(performance.now() - holder.t0),
          cls,
          msg: s ? s.innerText.trim().slice(0, 60) : "",
        };
        const L = holder.log;
        if (!L.length || L[L.length - 1].cls !== rec.cls || L[L.length - 1].msg !== rec.msg) L.push(rec);
        const tgt = root.querySelector("#post-to-card-export-target");
        if (tgt) {
          tgt.querySelectorAll("img").forEach((i) => {
            if (i.src.startsWith("data:")) holder.sawDataSrc = true;
            if (i.hasAttribute("data-export-swap")) holder.sawSwap = true;
          });
        }
      }, 4);
    };
    btn.addEventListener("click", () => { if (!holder.t0) start(); }, { once: true });
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2, text: btn.innerText.trim() };
  });
  if (target.error) return target;

  await page.mouse.click(target.x, target.y);
  await page.waitForTimeout(9000);
  const res = await page.evaluate(() => {
    const h = window.__copyProbe;
    if (h.iv) clearInterval(h.iv);
    const flash = h.log.find((e) => e.cls.includes("flashing"));
    return { log: h.log, done: flash ? flash.dt : null, sawDataSrc: h.sawDataSrc, sawSwap: h.sawSwap };
  });
  return { label, button: target.text, ...res };
}

out.cold = await measureCopy("cold");

// the card stays open; click again for the warm pass
out.warm = await measureCopy("warm");

console.log(JSON.stringify(out, null, 2));
await task.finish({ keep: [] });
