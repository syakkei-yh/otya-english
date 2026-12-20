importScripts("egiu_units.js");

const NATIVE_HOST_NAME = "com.otya.egiu_tracker";
const BRIDGE_PORTS = [3210, 3211, 3212, 3213, 3214, 3215, 3000];
let cachedBridgePort = null;
const IDLE_TIMEOUT_MS = 180 * 1000; // 3 minutes
const FLUSH_INTERVAL_SEC = 60;
const STORAGE_KEY = "egiu_tracker_state_v1";

// Default EGIU 5th Ed eBook page offset: Unit 1 typically starts around page 10–12.
// Auto-calibrated immediately the first time the user confirms/selects a unit on any ?page=N.
const DEFAULT_UNIT1_START_PAGE = 10;

let state = {
  activeTabId: null,
  windowFocused: true,
  isEgiuTab: false,
  url: "",
  page: null,
  domUnit: null,
  domHint: null,
  manualUnit: null,
  manualUnitPage: null,
  unit1StartPage: DEFAULT_UNIT1_START_PAGE,
  pageOffsetCalibrated: false,
  lastActivityMs: Date.now(),
  lastTickMs: null,
  pendingSeconds: 0,
  pendingUnit: null,
  offlineQueue: [],
  cachedSummary: {
    today_seconds: 0,
    total_seconds: 0,
    completed_count: 0,
    in_progress_count: 0,
    review_count: 0,
    total_units: 145
  },
  hostConnected: false,
  lastHostError: null
};

let stateLoaded = false;

async function loadState() {
  if (stateLoaded) return;
  const res = await chrome.storage.local.get(STORAGE_KEY);
  if (res && res[STORAGE_KEY]) {
    state = { ...state, ...res[STORAGE_KEY] };
  }
  stateLoaded = true;
}

async function saveState() {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}

function isEgiuUrl(urlStr) {
  if (!urlStr) return false;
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

function extractPageFromUrl(urlStr) {
  if (!urlStr) return null;
  try {
    const u = new URL(urlStr);
    const raw = u.searchParams.get("page");
    if (raw && /^\d+$/.test(raw)) return parseInt(raw, 10);
  } catch {}
  return null;
}

function estimateUnitFromPage(page) {
  if (typeof page !== "number" || page < 1) return null;
  const start = typeof state.unit1StartPage === "number" ? state.unit1StartPage : DEFAULT_UNIT1_START_PAGE;
  if (page < start) return null;
  const unit = Math.floor((page - start) / 2) + 1;
  if (unit >= 1 && unit <= 145) return unit;
  return null;
}

function resolveCurrentUnit() {
  // 1. Manual override bound to the current page number
  if (
    state.manualUnit &&
    state.page !== null &&
    state.manualUnitPage === state.page
  ) {
    return { unit: state.manualUnit, source: "manual" };
  }
  // 2. DOM auto-detection (most accurate when text is exposed)
  if (state.domUnit) {
    return { unit: state.domUnit, source: "dom" };
  }
  // 3. Page number mapping (?page=N)
  if (state.page !== null) {
    const est = estimateUnitFromPage(state.page);
    if (est) {
      return {
        unit: est,
        source: state.pageOffsetCalibrated ? "page_calibrated" : "page_estimated"
      };
    }
  }
  // 4. Fallback to last manual unit if any
  if (state.manualUnit) {
    return { unit: state.manualUnit, source: "manual" };
  }
  return { unit: null, source: "none" };
}

function isCurrentlyActive(nowMs) {
  if (!state.isEgiuTab || !state.windowFocused) return false;
  return nowMs - state.lastActivityMs <= IDLE_TIMEOUT_MS;
}

async function sendViaLocalHttpBridge(payload) {
  const portsToTry = cachedBridgePort
    ? [cachedBridgePort, ...BRIDGE_PORTS.filter((p) => p !== cachedBridgePort)]
    : BRIDGE_PORTS;

  for (const port of portsToTry) {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1800);
      const res = await fetch(`http://127.0.0.1:${port}/api/egiu/bridge`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) continue;
      const response = await res.json();
      if (response && typeof response.ok === "boolean") {
        cachedBridgePort = port;
        state.hostConnected = Boolean(response.ok);
        state.lastHostError = response.ok ? null : (response.error || "Unknown error");
        if (response.summary) {
          state.cachedSummary = response.summary;
        }
        return response;
      }
    } catch {
      // Try next port
    }
  }
  return null;
}

async function sendNative(payload) {
  // Primary (cross-platform Win/Mac, no Python required): Otya English local HTTP bridge
  const httpResp = await sendViaLocalHttpBridge(payload);
  if (httpResp) {
    return httpResp;
  }

  // Legacy fallback: Native Messaging Host (for existing macOS setups when Otya English is closed)
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendNativeMessage(NATIVE_HOST_NAME, payload, (response) => {
        if (chrome.runtime.lastError) {
          state.hostConnected = false;
          state.lastHostError = "Otya English アプリを起動すると自動連携します";
          resolve({ ok: false, error: state.lastHostError });
          return;
        }
        state.hostConnected = Boolean(response && response.ok);
        state.lastHostError = response && response.ok ? null : (response && response.error) || "Unknown error";
        if (response && response.summary) {
          state.cachedSummary = response.summary;
        }
        resolve(response || { ok: false, error: "Empty response" });
      });
    } catch (err) {
      state.hostConnected = false;
      state.lastHostError = "Otya English アプリを起動すると自動連携します";
      resolve({ ok: false, error: String(err) });
    }
  });
}

async function drainOfflineQueue() {
  if (!state.offlineQueue.length) return;
  const remaining = [];
  for (const item of state.offlineQueue) {
    const resp = await sendNative(item);
    if (!resp.ok) {
      remaining.push(item);
      break;
    }
  }
  if (remaining.length < state.offlineQueue.length) {
    const sentCount = state.offlineQueue.length - remaining.length;
    state.offlineQueue = state.offlineQueue.slice(sentCount);
    await saveState();
  }
}

async function flushPendingSeconds(force = false) {
  const sec = Math.floor(state.pendingSeconds);
  if (sec <= 0) return;
  if (!force && sec < FLUSH_INTERVAL_SEC) return;

  const unit = state.pendingUnit;
  const unitInfo = unit ? getEgiuUnitInfo(unit) : null;
  state.pendingSeconds -= sec;

  const nowDate = new Date();
  const localDate = `${nowDate.getFullYear()}-${String(nowDate.getMonth() + 1).padStart(2, "0")}-${String(nowDate.getDate()).padStart(2, "0")}`;
  const payload = {
    action: "record_time",
    duration_sec: sec,
    unit_number: unit,
    unit_title: unitInfo ? unitInfo.title : "",
    local_date: localDate,
    recorded_at: nowDate.toISOString()
  };

  await drainOfflineQueue();
  const resp = await sendNative(payload);
  if (!resp.ok) {
    state.offlineQueue.push(payload);
    if (state.offlineQueue.length > 200) {
      state.offlineQueue = state.offlineQueue.slice(-200);
    }
  }
  await saveState();
  updateBadge();
}

function updateBadge() {
  const now = Date.now();
  if (!state.isEgiuTab) {
    chrome.action.setBadgeText({ text: "" });
    return;
  }
  const active = isCurrentlyActive(now);
  const { unit } = resolveCurrentUnit();
  const label = unit ? `U${unit}` : active ? "EG" : "||";
  chrome.action.setBadgeText({ text: label });
  chrome.action.setBadgeBackgroundColor({
    color: active ? "#5E7358" : "#8D8577"
  });
}

async function advanceClock() {
  await loadState();
  const now = Date.now();
  const active = isCurrentlyActive(now);

  if (active) {
    if (state.lastTickMs !== null) {
      const deltaSec = Math.min(120, Math.max(0, (now - state.lastTickMs) / 1000));
      const { unit } = resolveCurrentUnit();

      // If unit changed while accumulating, flush previous unit first
      if (state.pendingSeconds >= 5 && state.pendingUnit !== unit) {
        await flushPendingSeconds(true);
      }

      state.pendingUnit = unit;
      state.pendingSeconds += deltaSec;
      if (state.pendingSeconds >= FLUSH_INTERVAL_SEC) {
        await flushPendingSeconds(true);
      }
    }
    state.lastTickMs = now;
  } else {
    if (state.pendingSeconds >= 5) {
      await flushPendingSeconds(true);
    }
    state.lastTickMs = null;
  }

  updateBadge();
  await saveState();
}

async function refreshActiveTab() {
  await loadState();
  try {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    if (!tab) {
      state.isEgiuTab = false;
      state.activeTabId = null;
      await advanceClock();
      return;
    }

    const wasEgiu = state.isEgiuTab;
    const prevPage = state.page;
    const egiu = isEgiuUrl(tab.url || "");
    const page = extractPageFromUrl(tab.url || "");

    if (wasEgiu && !egiu) {
      await flushPendingSeconds(true);
    }

    state.activeTabId = tab.id;
    state.isEgiuTab = egiu;
    state.url = tab.url || "";
    if (page !== prevPage) {
      state.page = page;
      state.domUnit = null;
      state.domHint = null;
    }
    if (egiu) {
      state.lastActivityMs = Date.now();
    }
    await advanceClock();
  } catch {
    updateBadge();
  }
}

// Chrome lifecycle & listeners
chrome.runtime.onInstalled.addListener(async () => {
  await loadState();
  chrome.alarms.create("egiu_heartbeat", { periodInMinutes: 1 });
  await sendNative({ action: "ping" });
  await refreshActiveTab();
});

chrome.runtime.onStartup.addListener(async () => {
  await loadState();
  chrome.alarms.create("egiu_heartbeat", { periodInMinutes: 1 });
  await sendNative({ action: "ping" });
  await refreshActiveTab();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === "egiu_heartbeat") {
    await advanceClock();
  }
});

chrome.tabs.onActivated.addListener(async () => {
  await refreshActiveTab();
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  await loadState();
  if (tab.active && (changeInfo.url || changeInfo.status === "complete")) {
    await refreshActiveTab();
  }
});

chrome.windows.onFocusChanged.addListener(async (windowId) => {
  await loadState();
  state.windowFocused = windowId !== chrome.windows.WINDOW_ID_NONE;
  if (!state.windowFocused) {
    await flushPendingSeconds(true);
    state.lastTickMs = null;
  } else {
    state.lastActivityMs = Date.now();
    await refreshActiveTab();
  }
  updateBadge();
  await saveState();
});

chrome.idle.setDetectionInterval(180);
chrome.idle.onStateChanged.addListener(async (newState) => {
  await loadState();
  if (newState !== "active") {
    await flushPendingSeconds(true);
    state.lastTickMs = null;
  } else if (state.isEgiuTab && state.windowFocused) {
    state.lastActivityMs = Date.now();
    state.lastTickMs = Date.now();
  }
  updateBadge();
  await saveState();
});

// Fine-grained 5-second tick while SW is awake
setInterval(() => {
  advanceClock();
}, 5000);

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  (async () => {
    await loadState();

    if (msg.type === "PAGE_CONTEXT") {
      const isFromActive = !sender.tab || sender.tab.active;
      if (isFromActive) {
        const pageChanged = msg.page !== state.page;
        state.isEgiuTab = Boolean(msg.isEgiu);
        state.url = msg.url || state.url;
        state.page = msg.page ?? null;
        if (msg.detectedUnit) {
          state.domUnit = msg.detectedUnit;
          state.domHint = msg.domHint || null;
          // Auto-calibrate page offset whenever DOM detection succeeds on a ?page=N
          if (state.page !== null) {
            state.unit1StartPage = state.page - (msg.detectedUnit - 1) * 2;
            state.pageOffsetCalibrated = true;
          }
        } else if (pageChanged) {
          state.domUnit = null;
          state.domHint = null;
        }
        await advanceClock();
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === "IFRAME_UNIT_DETECTED") {
      if (sender.tab && sender.tab.active && msg.detectedUnit) {
        state.domUnit = msg.detectedUnit;
        state.domHint = msg.domHint || "iframe";
        if (state.page !== null) {
          state.unit1StartPage = state.page - (msg.detectedUnit - 1) * 2;
          state.pageOffsetCalibrated = true;
        }
        await advanceClock();
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === "USER_ACTIVITY") {
      if (sender.tab && sender.tab.active && state.isEgiuTab) {
        state.lastActivityMs = msg.ts || Date.now();
        if (state.lastTickMs === null && state.windowFocused) {
          state.lastTickMs = Date.now();
        }
        updateBadge();
      }
      sendResponse({ ok: true });
      return;
    }

    if (msg.type === "POPUP_GET_STATE") {
      await refreshActiveTab();
      await drainOfflineQueue();
      const resolved = resolveCurrentUnit();
      const resp = await sendNative({
        action: "get_state",
        unit_number: resolved.unit
      });
      await saveState();
      sendResponse({
        ok: resp.ok,
        hostConnected: state.hostConnected,
        lastHostError: state.lastHostError,
        isEgiuTab: state.isEgiuTab,
        isTracking: isCurrentlyActive(Date.now()),
        url: state.url,
        page: state.page,
        resolvedUnit: resolved.unit,
        resolutionSource: resolved.source,
        domHint: state.domHint,
        unit1StartPage: state.unit1StartPage,
        pageOffsetCalibrated: state.pageOffsetCalibrated,
        pendingSeconds: Math.floor(state.pendingSeconds),
        offlineQueueLength: state.offlineQueue.length,
        unitState: resp.unit || null,
        summary: resp.summary || state.cachedSummary
      });
      return;
    }

    if (msg.type === "POPUP_SET_UNIT") {
      const unitNum = Number(msg.unitNumber);
      if (unitNum >= 1 && unitNum <= 145) {
        if (state.pendingSeconds >= 5 && state.pendingUnit !== unitNum) {
          await flushPendingSeconds(true);
        }
        state.manualUnit = unitNum;
        state.manualUnitPage = state.page;
        if (msg.calibratePage && state.page !== null) {
          state.unit1StartPage = state.page - (unitNum - 1) * 2;
          state.pageOffsetCalibrated = true;
        }
        await saveState();
        updateBadge();
        const resp = await sendNative({ action: "get_state", unit_number: unitNum });
        sendResponse({ ok: resp.ok, unitState: resp.unit, summary: resp.summary || state.cachedSummary });
        return;
      }
      sendResponse({ ok: false, error: "Invalid unit" });
      return;
    }

    if (msg.type === "POPUP_UPDATE_UNIT") {
      await flushPendingSeconds(true);
      const resp = await sendNative({
        action: "update_unit",
        ...msg.payload
      });
      await saveState();
      sendResponse(resp);
      return;
    }

    if (msg.type === "POPUP_PING_HOST") {
      await drainOfflineQueue();
      const resp = await sendNative({ action: "ping" });
      await saveState();
      sendResponse(resp);
      return;
    }

    sendResponse({ ok: false, error: "Unknown message type" });
  })();
  return true;
});
