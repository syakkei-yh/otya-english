(() => {
  const isTopFrame = window === window.top;
  const ACTIVITY_THROTTLE_MS = 3000;
  let lastActivitySent = 0;
  let lastReportedKey = "";

  function isEgiuViewerUrl(urlStr) {
    try {
      const u = new URL(urlStr);
      if (!u.hostname.endsWith("cambridgeone.org")) return false;
      const pathLower = u.pathname.toLowerCase();
      return (
        pathLower.includes("egiu5e") ||
        pathLower.includes("egiu") ||
        (pathLower.includes("/studentbook/") && pathLower.includes("/view"))
      );
    } catch {
      return false;
    }
  }

  function extractPageNumber(urlStr) {
    try {
      const u = new URL(urlStr);
      const raw = u.searchParams.get("page");
      if (raw && /^\d+$/.test(raw)) {
        return parseInt(raw, 10);
      }
      const hashMatch = u.hash.match(/page[=/](\d+)/i);
      if (hashMatch) return parseInt(hashMatch[1], 10);
    } catch {}
    return null;
  }

  function parseUnitFromText(text) {
    if (!text) return null;
    // Match "Unit 12" or "UNIT 12" (avoid matching exercises like "12.1" alone)
    const m = text.match(/\bUnit\s+(\d{1,3})\b/i);
    if (m) {
      const n = parseInt(m[1], 10);
      if (n >= 1 && n <= 145) return n;
    }
    return null;
  }

  function detectUnitFromDom() {
    // 1. Check document title
    const fromTitle = parseUnitFromText(document.title);
    if (fromTitle) return { unit: fromTitle, hint: "title" };

    // 2. Check headings, headers, breadcrumbs, and aria-labels
    const selectors = [
      "h1",
      "h2",
      "h3",
      "[class*='unit' i]",
      "[class*='Unit']",
      "[class*='header' i]",
      "[class*='title' i]",
      "[aria-label*='Unit' i]",
      "[data-unit]",
      ".page-title",
      ".toc-active",
      ".active"
    ];

    for (const sel of selectors) {
      let nodes;
      try {
        nodes = document.querySelectorAll(sel);
      } catch {
        continue;
      }
      for (const el of nodes) {
        if (!el) continue;
        // Skip hidden elements
        const rect = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (rect && rect.width === 0 && rect.height === 0) continue;

        const attrUnit = el.getAttribute("data-unit") || el.getAttribute("aria-label") || "";
        const fromAttr = parseUnitFromText(attrUnit);
        if (fromAttr) return { unit: fromAttr, hint: `attr:${sel}` };

        const txt = (el.textContent || "").trim();
        if (txt.length > 0 && txt.length <= 160) {
          const fromEl = parseUnitFromText(txt);
          if (fromEl) return { unit: fromEl, hint: `el:${sel}` };
        }
      }
    }

    // 3. Scan top-most visible text nodes inside eBook frame (often inside iframe)
    if (!isTopFrame && document.body) {
      const bodyText = (document.body.innerText || "").slice(0, 800);
      const fromBody = parseUnitFromText(bodyText);
      if (fromBody) return { unit: fromBody, hint: "iframe_body" };
    }

    return { unit: null, hint: null };
  }

  function safeSendMessage(payload) {
    try {
      chrome.runtime.sendMessage(payload, () => {
        void chrome.runtime.lastError;
      });
    } catch {
      // Extension context may be invalidated after reload
    }
  }

  function reportContext(force = false) {
    const domResult = detectUnitFromDom();
    if (isTopFrame) {
      const url = location.href;
      const isEgiu = isEgiuViewerUrl(url);
      const page = extractPageNumber(url);
      const key = `${isEgiu}|${url}|${page}|${domResult.unit}`;
      if (!force && key === lastReportedKey) return;
      lastReportedKey = key;

      safeSendMessage({
        type: "PAGE_CONTEXT",
        isEgiu,
        url,
        page,
        detectedUnit: domResult.unit,
        domHint: domResult.hint,
        title: document.title
      });
    } else if (domResult.unit) {
      const key = `iframe|${domResult.unit}|${domResult.hint}`;
      if (!force && key === lastReportedKey) return;
      lastReportedKey = key;
      safeSendMessage({
        type: "IFRAME_UNIT_DETECTED",
        detectedUnit: domResult.unit,
        domHint: domResult.hint
      });
    }
  }

  function notifyActivity() {
    const now = Date.now();
    if (now - lastActivitySent < ACTIVITY_THROTTLE_MS) return;
    lastActivitySent = now;
    safeSendMessage({ type: "USER_ACTIVITY", ts: now });
  }

  // Activity listeners (work in both top frame and eBook iframes)
  ["mousemove", "mousedown", "keydown", "scroll", "wheel", "touchstart"].forEach((evt) => {
    window.addEventListener(evt, notifyActivity, { passive: true, capture: true });
  });

  // Watch SPA navigation & DOM updates
  if (isTopFrame) {
    const origPush = history.pushState;
    const origReplace = history.replaceState;
    history.pushState = function (...args) {
      const res = origPush.apply(this, args);
      setTimeout(() => reportContext(true), 250);
      return res;
    };
    history.replaceState = function (...args) {
      const res = origReplace.apply(this, args);
      setTimeout(() => reportContext(true), 250);
      return res;
    };
    window.addEventListener("popstate", () => setTimeout(() => reportContext(true), 250));
    window.addEventListener("hashchange", () => setTimeout(() => reportContext(true), 250));
  }

  let mutationTimer = null;
  const observer = new MutationObserver(() => {
    if (mutationTimer) return;
    mutationTimer = setTimeout(() => {
      mutationTimer = null;
      reportContext(false);
    }, 800);
  });

  if (document.body) {
    observer.observe(document.body, { childList: true, subtree: true });
  }

  // Periodic check for URL/DOM changes that bypass History hooks
  setInterval(() => reportContext(false), 2500);

  // Initial report
  reportContext(true);
  notifyActivity();
})();
