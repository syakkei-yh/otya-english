let currentUnitNumber = 1;
let currentUnitState = null;
let currentPage = null;

const el = {
  statusPill: document.getElementById("statusPill"),
  todayTime: document.getElementById("todayTime"),
  todayKm: document.getElementById("todayKm"),
  completedRatio: document.getElementById("completedRatio"),
  progressFill: document.getElementById("progressFill"),
  hostWarning: document.getElementById("hostWarning"),
  hostErrorText: document.getElementById("hostErrorText"),
  sourceBadge: document.getElementById("sourceBadge"),
  unitSelect: document.getElementById("unitSelect"),
  unitSection: document.getElementById("unitSection"),
  unitTime: document.getElementById("unitTime"),
  statusSegment: document.getElementById("statusSegment"),
  completeBtn: document.getElementById("completeBtn"),
  reviewBtn: document.getElementById("reviewBtn"),
  roundsText: document.getElementById("roundsText"),
  calibrateBtn: document.getElementById("calibrateBtn"),
  noteInput: document.getElementById("noteInput"),
  saveNoteBtn: document.getElementById("saveNoteBtn"),
  saveNotice: document.getElementById("saveNotice"),
  dbgHost: document.getElementById("dbgHost"),
  dbgPage: document.getElementById("dbgPage"),
  dbgOffset: document.getElementById("dbgOffset"),
  dbgHint: document.getElementById("dbgHint"),
  dbgPending: document.getElementById("dbgPending"),
  pingBtn: document.getElementById("pingBtn")
};

function populateUnitSelect() {
  el.unitSelect.innerHTML = "";
  for (const sec of EGIU_SECTIONS) {
    const grp = document.createElement("optgroup");
    grp.label = `${sec.id}. ${sec.title}（${sec.titleJa}）`;
    for (const u of EGIU_UNITS) {
      if (u.s !== sec.id) continue;
      const opt = document.createElement("option");
      opt.value = String(u.n);
      opt.textContent = `Unit ${u.n}: ${u.title}`;
      grp.appendChild(opt);
    }
    el.unitSelect.appendChild(grp);
  }
}

function sourceLabel(src) {
  switch (src) {
    case "dom":
      return "DOM自動検出";
    case "page_calibrated":
      return "ページ自動追従";
    case "page_estimated":
      return "ページ推定";
    case "manual":
      return "手動選択";
    default:
      return "未検出";
  }
}

function renderSummary(summary, pendingSeconds = 0) {
  if (!summary) return;
  const todaySec = (summary.today_seconds || 0) + pendingSeconds;
  const todayMins = todaySec / 60;
  const km = Math.round(todayMins * 5.0);
  const completed = summary.completed_count || 0;
  const total = summary.total_units || 145;
  const pct = Math.min(100, (completed / total) * 100);

  el.todayTime.textContent = `${todayMins.toFixed(1)}分`;
  el.todayKm.textContent = `+${km} km`;
  el.completedRatio.textContent = `${completed} / ${total}`;
  el.progressFill.style.width = `${pct.toFixed(1)}%`;
}

function renderUnit(unitNumber, unitState) {
  currentUnitNumber = unitNumber;
  currentUnitState = unitState || {
    unit_number: unitNumber,
    status: "not_started",
    completion_count: 0,
    needs_review: false,
    note: "",
    total_seconds: 0
  };

  el.unitSelect.value = String(unitNumber);
  const info = getEgiuUnitInfo(unitNumber);
  if (info) {
    el.unitSection.textContent = `${info.sectionId}. ${info.sectionTitleJa}`;
  }
  const mins = (currentUnitState.total_seconds || 0) / 60;
  el.unitTime.textContent = mins >= 1 ? `累計 ${mins.toFixed(1)}分` : `累計 ${currentUnitState.total_seconds || 0}秒`;

  const buttons = el.statusSegment.querySelectorAll(".seg-btn");
  buttons.forEach((b) => {
    b.classList.toggle("active", b.dataset.status === currentUnitState.status);
  });

  const rounds = currentUnitState.completion_count || 0;
  el.roundsText.textContent = `完了回数: ${rounds}周`;
  el.completeBtn.textContent = rounds > 0 ? `もう1周完了 (+1)` : `完了（周回 +1）`;

  const review = Boolean(currentUnitState.needs_review);
  el.reviewBtn.classList.toggle("active-review", review);
  el.reviewBtn.textContent = review ? "要復習 ON" : "要復習";

  el.noteInput.value = currentUnitState.note || "";
}

function showNotice(text) {
  el.saveNotice.textContent = text;
  setTimeout(() => {
    if (el.saveNotice.textContent === text) el.saveNotice.textContent = "";
  }, 2000);
}

async function loadPopupState() {
  chrome.runtime.sendMessage({ type: "POPUP_GET_STATE" }, (res) => {
    if (!res) return;

    currentPage = res.page;
    if (res.isTracking) {
      el.statusPill.textContent = "計測中";
      el.statusPill.className = "pill pill-active";
    } else if (res.isEgiuTab) {
      el.statusPill.textContent = "一時停止";
      el.statusPill.className = "pill pill-paused";
    } else {
      el.statusPill.textContent = "EGIU外";
      el.statusPill.className = "pill pill-idle";
    }

    if (!res.hostConnected) {
      el.hostWarning.classList.remove("hidden");
      el.hostErrorText.textContent = res.lastHostError || "";
    } else {
      el.hostWarning.classList.add("hidden");
    }

    el.sourceBadge.textContent = sourceLabel(res.resolutionSource);
    renderSummary(res.summary, res.pendingSeconds || 0);

    const unitToShow = res.resolvedUnit || 1;
    renderUnit(unitToShow, res.unitState);

    el.calibrateBtn.classList.toggle("hidden", res.page === null);

    el.dbgHost.textContent = res.hostConnected ? "接続済" : `未接続 (${res.lastHostError || "-"})`;
    el.dbgPage.textContent = res.page !== null ? String(res.page) : "なし";
    el.dbgOffset.textContent = `${res.unit1StartPage}${res.pageOffsetCalibrated ? " (学習済)" : " (初期値)"}`;
    el.dbgHint.textContent = res.domHint || "なし";
    el.dbgPending.textContent = `${res.pendingSeconds || 0}秒 / キュー${res.offlineQueueLength || 0}件`;
  });
}

el.unitSelect.addEventListener("change", () => {
  const unitNumber = parseInt(el.unitSelect.value, 10);
  // Do NOT silently overwrite page calibration when inspecting/switching units;
  // use the explicit calibrateBtn ("このページ位置を記憶") for calibration.
  chrome.runtime.sendMessage(
    { type: "POPUP_SET_UNIT", unitNumber, calibratePage: false },
    (res) => {
      if (res && res.ok) {
        el.sourceBadge.textContent = "手動選択";
        renderUnit(unitNumber, res.unitState);
        renderSummary(res.summary);
      }
    }
  );
});

el.calibrateBtn.addEventListener("click", () => {
  const unitNumber = parseInt(el.unitSelect.value, 10);
  chrome.runtime.sendMessage(
    { type: "POPUP_SET_UNIT", unitNumber, calibratePage: true },
    (res) => {
      if (res && res.ok) {
        showNotice(`p.${currentPage} = Unit ${unitNumber} を記憶しました`);
        loadPopupState();
      }
    }
  );
});

el.statusSegment.addEventListener("click", (e) => {
  const btn = e.target.closest(".seg-btn");
  if (!btn) return;
  const status = btn.dataset.status;
  chrome.runtime.sendMessage(
    { type: "POPUP_UPDATE_UNIT", payload: { unit_number: currentUnitNumber, status } },
    (res) => {
      if (res && res.ok) {
        renderUnit(currentUnitNumber, res.unit);
        renderSummary(res.summary);
        showNotice("ステータスを更新しました");
      }
    }
  );
});

el.completeBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage(
    { type: "POPUP_UPDATE_UNIT", payload: { unit_number: currentUnitNumber, complete_round: true } },
    (res) => {
      if (res && res.ok) {
        renderUnit(currentUnitNumber, res.unit);
        renderSummary(res.summary);
        showNotice(`Unit ${currentUnitNumber} を完了記録しました！`);
      }
    }
  );
});

el.reviewBtn.addEventListener("click", () => {
  const nextReview = !(currentUnitState && currentUnitState.needs_review);
  chrome.runtime.sendMessage(
    { type: "POPUP_UPDATE_UNIT", payload: { unit_number: currentUnitNumber, needs_review: nextReview } },
    (res) => {
      if (res && res.ok) {
        renderUnit(currentUnitNumber, res.unit);
        renderSummary(res.summary);
        showNotice(nextReview ? "要復習に追加しました" : "要復習を解除しました");
      }
    }
  );
});

el.saveNoteBtn.addEventListener("click", () => {
  const note = el.noteInput.value;
  chrome.runtime.sendMessage(
    { type: "POPUP_UPDATE_UNIT", payload: { unit_number: currentUnitNumber, note } },
    (res) => {
      if (res && res.ok) {
        renderUnit(currentUnitNumber, res.unit);
        showNotice("メモを保存しました");
      }
    }
  );
});

el.pingBtn.addEventListener("click", () => {
  chrome.runtime.sendMessage({ type: "POPUP_PING_HOST" }, () => {
    loadPopupState();
  });
});

populateUnitSelect();
loadPopupState();
