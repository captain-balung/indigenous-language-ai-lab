import { DIALECTS, ETHNICITIES, dialectById } from "../../basic-learning/body-parts-practice/dialects.mjs";
import { ASR_MODELS, asrModelFor, auditAsrModels, SLOW_HINT_AFTER_MS } from "../../basic-learning/body-parts-speaking/asr.mjs";
import {
  convertToAsrWav, createRecorder, fetchLiveAsrDialects, supportsRecording, transcribe, translateToZh
} from "../../certification-mock/beginner-mock-exam/recorder.mjs";
import {
  BARGAIN_REJECT, BRIEF_PLACEHOLDER, BUDGET, ROUND_SIZE,
  addToCart, buildBrief, cartPieceCount, cartQtyOf, cartTotal, emptyCart, emptyUnlocks, giveFreeItem,
  hintForAttempts, isMeaningfulUtterance, judgeCheckout, judgeStallUtterance, linePieces, matchItemName,
  mentionsSelectedItem, pickRoundCatalog, pickVendorFallbackReply, priceLabel, priceQuote,
  removeFromCart, setCartQty, settleBargain, shoppingList, unlockDetail, unlockPrice
} from "./core.mjs";
import { wireInputMode } from "../../shared/input-mode.mjs";
import { formatGlottalDisplay } from "../../shared/symbol-keyboard.mjs";
import { judgeMarkSvg } from "../../shared/judge-mark.mjs";
import { createRecordingStore, mountSelfPlayback } from "../../shared/question-session.mjs";

const $ = (selector) => document.querySelector(selector);
const ui = {
  setup: $("#setup"), ethnicity: $("#ethnicity"), dialect: $("#dialect"), start: $("#start"),
  api: $("#api-status"), modelNote: $("#model-note"),
  scene: $("#scene"), label: $("#dialect-label"), phaseLabel: $("#phase-label"),
  backSetup: $("#back-setup"), budgetFill: $("#budget-fill"), budgetText: $("#budget-text"),
  scenarioText: $("#scenario-text"), missionText: $("#mission-text"), hintText: $("#hint-text"),
  productGrid: $("#product-grid"), vendorBoard: $("#vendor-board"), vendorSay: $("#vendor-say"),
  vendorThinking: $("#vendor-thinking"), vendorThinkingText: $("#vendor-thinking-text"),
  askDetail: $("#ask-detail"), toBuy: $("#to-buy"), toAsk: $("#to-ask"),
  speakPanel: $("#speak-panel"), turnTitle: $("#turn-title"), turnHint: $("#turn-hint"),
  replay: $("#replay"), audioState: $("#audio-state"), player: $("#player"),
  answer: $("#answer"), record: $("#record"), recordLabel: $("#record-label"),
  listenSelf: $("#listen-self"), selfPlayer: $("#self-player"), time: $("#record-time"),
  state: $("#record-state"), stateText: $("#record-state-text"), recordNote: $("#record-note"),
  submit: $("#submit"), retry: $("#retry"),
  submitBusy: $("#submit-busy"), submitBusyText: $("#submit-busy-text"),
  result: $("#result"),
  stuckHint: $("#stuck-hint"), stuckHintText: $("#stuck-hint-text"),
  stuckHintAnswer: $("#stuck-hint-answer"), forceQuote: $("#force-quote"),
  historyPanel: $("#history-panel"), historyToggle: $("#history-toggle"),
  historyClose: $("#history-close"), historyCount: $("#history-count"), historyList: $("#history-list"),
  cartPanel: $("#cart-panel"), targetChecklist: $("#target-checklist"),
  basketDropzone: $("#basket-dropzone"), basketItems: $("#basket-items"), basketDropHint: $("#basket-drop-hint"),
  cartList: $("#cart-list"), checkoutFeedback: $("#checkout-feedback"), cartTotal: $("#cart-total"), checkout: $("#checkout"),
  report: $("#report"), reportHeadline: $("#report-headline"), reportDetail: $("#report-detail"),
  reportMath: $("#report-math"),
  again: $("#again"), backSetupReport: $("#back-setup-report"),
  inputModeToggle: $("#input-mode-toggle"), inputType: $("#input-type"), inputVoice: $("#input-voice")
};

const STATES = {
  idle: ["●", "尚未錄音"],
  recording: ["◉", "錄音中…再按一次停止"],
  recorded: ["■", "錄音完成，正在送出"],
  converting: ["◐", "轉檔中…"],
  transcribing: ["◍", "辨識中，請稍候"],
  slow: ["◍", "辨識中，長句需要較久，請不要重新整理"],
  failed: ["△", "這次沒有送出"]
};

let selectedDialect = null;
let dialectPool = [];
let catalog = [];
let availableDialectIds = new Set();
let phase = "ask";
let selectedItemId = null;
let unlocks = emptyUnlocks();
let cart = emptyCart();
let pending = false;
let asrAudit = null;
let recorder = null;
let translationCodes = new Set(DIALECTS.map((item) => item.code));
let runEpoch = 0;
let inputMode = null;
let history = [];
let wrongCounts = new Map();
let recordingStore = createRecordingStore();
let selfPlayback = null;
let draggedItemId = null;

function setVendorBusy(active, vendorText = "老闆正在思考中…", inputText = "確認中，請稍候…") {
  const showTypingBusy = active && ui.submit && !ui.submit.hidden;
  ui.vendorBoard?.classList.toggle("is-thinking", Boolean(active));
  if (ui.vendorThinking) ui.vendorThinking.hidden = !active;
  if (ui.vendorThinkingText && vendorText) ui.vendorThinkingText.textContent = vendorText;
  if (ui.submitBusy) ui.submitBusy.hidden = !active || showTypingBusy;
  if (ui.submitBusyText && inputText) ui.submitBusyText.textContent = inputText;
  if (ui.submit) ui.submit.textContent = active ? inputText : "送出";
  if (ui.answer) ui.answer.disabled = Boolean(active);
}

function zhToggleButton(label = "顯示或隱藏中文翻譯") {
  return `<button type="button" class="zh-toggle" data-zh-toggle aria-expanded="false" aria-label="${label}">中</button>`;
}

function zhWrap(text, label) {
  return `${zhToggleButton(label)}<span class="zh-target" hidden>${escapeHtml(text)}</span>`;
}

function setVendorSayPlain(text) {
  if (ui.vendorSay) ui.vendorSay.textContent = text;
}

/** 攤主回覆只有中文、沒有族語句，直接顯示中文；有對錯語意時附上全站統一 ○／✕ SVG。 */
function setVendorReply(reply, ok = null) {
  if (!ui.vendorSay) return;
  if (ok === null) {
    ui.vendorSay.textContent = reply;
    return;
  }
  ui.vendorSay.innerHTML = `<span class="vendor-reply__row">${judgeMarkSvg(ok, 18)}<span>${escapeHtml(reply)}</span></span>`;
}

function setCheckoutFeedback(text, ok = null) {
  if (!ui.checkoutFeedback) return;
  ui.checkoutFeedback.hidden = false;
  if (ok === null) {
    ui.checkoutFeedback.textContent = text;
  } else {
    ui.checkoutFeedback.innerHTML = `<span class="checkout-feedback__row">${judgeMarkSvg(ok, 16)}<span>${escapeHtml(text)}</span></span>`;
  }
}

/** 已用族語提到所選貨品時，機器翻譯的錯誤品名不可蓋過正確貨名。 */
function alignReplyItemName(reply, { item, translation, itemMentioned }) {
  const name = item?.chineseText || "";
  const raw = String(translation ?? "").trim();
  const wrong = raw.replace(/[。.!！?？]+$/g, "");
  if (!reply || !name || !itemMentioned || !wrong || raw.includes(name)) return reply;
  return reply.split(raw).join(name).split(wrong).join(name);
}

function historyTranslationFor(translation, item, itemMentioned) {
  const raw = String(translation ?? "").trim();
  const name = item?.chineseText || "";
  if (!raw) return "";
  if (itemMentioned && name && !raw.includes(name)) return `${name}（已依所選貨品校正）`;
  return raw;
}

function clearCheckoutFeedback() {
  if (!ui.checkoutFeedback) return;
  ui.checkoutFeedback.hidden = true;
  ui.checkoutFeedback.textContent = "";
}

document.addEventListener("click", (event) => {
  const toggle = event.target.closest("[data-zh-toggle]");
  if (!toggle) return;
  const selector = toggle.dataset.zhTarget;
  const target = selector ? document.querySelector(selector) : toggle.nextElementSibling;
  if (!target) return;
  const open = target.hidden;
  target.hidden = !open;
  toggle.setAttribute("aria-expanded", String(open));
  toggle.classList.toggle("is-open", open);
});

function setHistoryOpen(open, { returnFocus = false } = {}) {
  if (!ui.historyPanel || !ui.historyToggle) return;
  const next = Boolean(open);
  ui.historyPanel.hidden = !next;
  ui.historyToggle.setAttribute("aria-expanded", String(next));
  if (!next && returnFocus) ui.historyToggle.focus({ preventScroll: true });
}

function setState(key, override) {
  const [icon, text] = STATES[key] || STATES.idle;
  ui.state.dataset.state = key;
  ui.state.querySelector(".record-state__icon").textContent = icon;
  ui.stateText.textContent = override || text;
}

function clock(seconds) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

function reduced() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function selectedItem() {
  return catalog.find((item) => item.id === selectedItemId) || null;
}

async function init() {
  ui.ethnicity.insertAdjacentHTML(
    "beforeend",
    ETHNICITIES.map((name) => `<option value="${name}">${name}</option>`).join("")
  );
  applyBrief(BRIEF_PLACEHOLDER);

  selfPlayback = mountSelfPlayback({
    container: ui.inputVoice,
    button: ui.listenSelf,
    audioEl: ui.selfPlayer,
    onBeforePlay: () => stopAudio()
  });

  recorder = createRecorder({
    onState(state, blob) {
      if (state === "recording") {
        selfPlayback?.setBusy(true);
        ui.record.classList.add("is-recording");
        ui.recordLabel.textContent = "停止錄音";
        setState("recording");
        return;
      }
      if (state === "recorded") {
        ui.record.classList.remove("is-recording");
        ui.record.disabled = true;
        ui.recordLabel.textContent = "再錄一次";
        const saved = recordingStore.set("latest", blob);
        selfPlayback?.setSource(saved?.url || null);
        selfPlayback?.setBusy(true);
        setState("recorded");
        updateSubmit();
        runFlow();
        return;
      }
      if (blob) return;
      ui.record.classList.remove("is-recording");
      ui.recordLabel.textContent = recordingStore.get("latest") ? "再錄一次" : "開始錄音";
      setState("idle");
      updateSubmit();
    },
    onTick(seconds) { ui.time.textContent = clock(seconds); }
  });

  inputMode = wireInputMode({
    root: ui.speakPanel,
    toggle: ui.inputModeToggle,
    typePanel: ui.inputType,
    voicePanel: ui.inputVoice,
    onModeChange(mode) {
      if (mode === "type") {
        selfPlayback?.stop();
        clearRecording();
      } else {
        const savedRec = recordingStore.get("latest");
        selfPlayback?.setSource(savedRec?.url || null);
        ui.recordLabel.textContent = savedRec ? "再錄一次" : "開始錄音";
      }
      updateSubmit();
      if (mode === "type") ui.answer.focus();
      else ui.record.focus();
    }
  });

  await Promise.all([verifyServices(), loadDatasetIndex()]);
  if (!supportsRecording()) {
    ui.record.disabled = true;
    setState("failed", "這個瀏覽器不支援錄音，請切換為打字");
  }
}

async function loadDatasetIndex() {
  try {
    const response = await fetch("/data/market-helper/dataset.json");
    if (!response.ok) throw new Error("索引載入失敗");
    const dataset = await response.json();
    availableDialectIds = new Set((dataset.dialects || []).map((row) => Number(row.id)));
  } catch {
    availableDialectIds = new Set(DIALECTS.map((row) => row.id));
  }
}

async function verifyServices() {
  const issues = [];
  try {
    const ids = await fetchLiveAsrDialects();
    if (!ids) throw new Error();
    asrAudit = auditAsrModels(ASR_MODELS, ids);
    if (!asrAudit.consistent) issues.push(`語音辨識部分族別暫不可用（${asrAudit.unavailable.length} 個）`);
  } catch {
    asrAudit = null;
    issues.push("語音辨識即時清單暫時無法取得");
  }
  try {
    const response = await fetch("https://ai3.iformosa.com.tw/formosan_ai/api.php?action=translate_languages", {
      signal: AbortSignal.timeout(12000)
    });
    const body = await response.json();
    if (!response.ok || body.ok !== true || !Array.isArray(body.data?.language_codes)) throw new Error();
    translationCodes = new Set(body.data.language_codes);
  } catch {
    issues.push("翻譯即時清單暫時無法取得");
  }
  const healthy = issues.length === 0;
  ui.api.textContent = healthy ? "● 服務正常" : `● ${issues.join("；")}`;
  ui.api.dataset.state = healthy ? "ok" : "fallback";
  updateStart();
}

function asrStateFor(ethnicity) {
  const model = asrModelFor(ethnicity);
  if (!model) return { model: null, usable: false, reason: "這個語言別沒有對應的語音辨識模型" };
  const blocked = asrAudit?.unavailable.some((item) => item.model === model);
  return { model, usable: !blocked, reason: blocked ? "服務目前沒有提供這個族別的模型" : null };
}

function updateModelNote() {
  const ethnicity = ui.ethnicity.value;
  if (!ethnicity) { ui.modelNote.textContent = ""; return; }
  const { model, usable, reason } = asrStateFor(ethnicity);
  const dialectName = selectedDialect?.name || "所選語言別";
  ui.modelNote.textContent = usable
    ? ""
    : `${ethnicity}目前無法使用語音辨識：${reason}。仍可打字作答。`;
}

function updateStart() {
  ui.start.disabled = !selectedDialect || dialectPool.length < ROUND_SIZE;
}

function applyBrief(brief) {
  ui.scenarioText.textContent = brief.scenario;
  ui.missionText.textContent = brief.mission || "";
  ui.missionText.hidden = !brief.mission;
  ui.hintText.textContent = brief.hint;
  ui.hintText.hidden = !brief.hint;
}

function wrongKey(currentPhase, item) {
  return `${currentPhase}:${item?.id || ""}`;
}

function renderStuckHint() {
  const item = selectedItem();
  const count = item ? (wrongCounts.get(wrongKey(phase, item)) || 0) : 0;
  const hint = hintForAttempts({ phase, item, wrongCount: count });
  if (!hint) {
    ui.stuckHint.hidden = true;
    ui.stuckHintAnswer.hidden = true;
    ui.forceQuote.hidden = true;
    return;
  }
  ui.stuckHint.hidden = false;
  ui.stuckHintText.textContent = hint.message;
  if (hint.indigenousAnswer) {
    ui.stuckHintAnswer.hidden = false;
    ui.stuckHintAnswer.textContent = formatGlottalDisplay(hint.indigenousAnswer);
  } else {
    ui.stuckHintAnswer.hidden = true;
    ui.stuckHintAnswer.textContent = "";
  }
  ui.forceQuote.hidden = !hint.canForceUnlockQuote;
}

function renderHistory() {
  if (ui.historyCount) {
    ui.historyCount.textContent = String(history.length);
    ui.historyCount.hidden = history.length === 0;
  }
  if (!history.length) {
    ui.historyList.innerHTML = "<li class=\"history-empty\">還沒有輸入紀錄，選好貨品試著問價或購買吧。</li>";
    return;
  }
  ui.historyList.innerHTML = [...history].reverse().map((entry) => {
    const phaseText = entry.phase === "ask" ? "問價" : "購買";
    const zhParts = [];
    if (entry.translation) {
      zhParts.push(`<p class="history-item__zh">翻譯中文：${escapeHtml(entry.translation)}</p>`);
    }
    if (entry.vendorReply) {
      zhParts.push(`<p class="history-item__vendor">攤主：${escapeHtml(entry.vendorReply)}</p>`);
    }
    const zhBlock = zhParts.length ? `<div class="history-item__zhblock">${zhParts.join("")}</div>` : "";
    return `<li class="history-item" data-ok="${entry.ok ? "true" : "false"}">
      <div class="history-item__meta">
        <span class="history-item__tag">${phaseText}</span>
        <span>${escapeHtml(entry.itemName)}</span>
        <span>${escapeHtml(entry.inputKind)}</span>
      </div>
      <p class="history-item__indigenous">${escapeHtml(formatGlottalDisplay(entry.indigenous))}</p>
      ${zhBlock}
    </li>`;
  }).join("");
}

function recordTurnHistory({ phase: turnPhase, item, inputKind, indigenous, translation, vendorReply, ok }) {
  history.push({
    phase: turnPhase,
    itemName: item?.chineseText || "",
    inputKind,
    indigenous,
    translation,
    vendorReply,
    ok: Boolean(ok),
  });
  renderHistory();
}

function dealRound() {
  catalog = pickRoundCatalog(dialectPool, { count: ROUND_SIZE });
  selectedItemId = null;
  unlocks = emptyUnlocks();
  cart = emptyCart();
  history = [];
  wrongCounts.clear();
  phase = "ask";
  pending = false;
  clearRecording();
  ui.answer.value = "";
  ui.result.hidden = true;
  ui.retry.hidden = true;
  setVendorBusy(false);
  setHistoryOpen(false);
  clearCheckoutFeedback();
  applyBrief(buildBrief(catalog));
  setVendorSayPlain("您好，請問想看哪一種？");
  renderPhase();
  renderProducts();
  renderCart();
  renderHistory();
  renderStuckHint();
  updateBudget();
  updateSpeakPanel();
}

function resetProgress() {
  runEpoch += 1;
  ui.report.hidden = true;
  dealRound();
}

function clearRecording({ keepStored = false } = {}) {
  if (!keepStored) {
    recordingStore.clearAll();
    selfPlayback?.setSource(null);
  }
  recorder?.clear();
  ui.time.textContent = "00:00";
  updateSubmit();
}

function updateSubmit() {
  // 語音：停錄即自動送出，送出鈕只服務打字模式。
  if (inputMode?.mode() === "voice") {
    ui.submit.hidden = true;
    ui.submit.disabled = true;
    if (ui.answer) ui.answer.disabled = pending;
    return;
  }
  ui.submit.hidden = false;
  ui.submit.disabled = pending || !selectedItemId || !ui.answer.value.trim();
  if (ui.answer) ui.answer.disabled = pending;
}

ui.ethnicity.addEventListener("change", () => {
  dialectPool = [];
  catalog = [];
  selectedDialect = null;
  const choices = DIALECTS.filter((item) => item.ethnicity === ui.ethnicity.value)
    .filter((item) => !availableDialectIds.size || availableDialectIds.has(item.id));
  ui.dialect.innerHTML = `<option value="">請選擇語言別</option>${choices.map((item) => `<option value="${item.id}">${item.name}</option>`).join("")}`;
  ui.dialect.disabled = !choices.length;
  updateModelNote();
  updateStart();
});

ui.dialect.addEventListener("change", async () => {
  dialectPool = [];
  catalog = [];
  selectedDialect = dialectById(ui.dialect.value);
  updateModelNote();
  await loadPool();
});

async function loadPool() {
  const dialect = selectedDialect;
  if (!dialect) return;
  ui.start.disabled = true;
  ui.api.textContent = "正在載入貨品詞…";
  try {
    const response = await fetch(`/data/market-helper/dialects/${dialect.id}.json`);
    if (!response.ok) throw new Error("這個語言別目前沒有植物詞表");
    const shard = await response.json();
    if (selectedDialect !== dialect) return;
    dialectPool = Array.isArray(shard.items) ? shard.items : [];
    if (dialectPool.length < ROUND_SIZE) throw new Error("可賣貨品不足");
    ui.api.textContent = `● 服務正常（已載入 ${dialectPool.length} 種品項）`;
    ui.api.dataset.state = "ok";
  } catch (error) {
    if (selectedDialect !== dialect) return;
    dialectPool = [];
    ui.api.textContent = `貨品詞無法載入：${error.message}`;
    ui.api.dataset.state = "error";
  }
  updateStart();
}

ui.start.addEventListener("click", () => {
  if (dialectPool.length < ROUND_SIZE) return;
  ui.setup.hidden = true;
  ui.scene.hidden = false;
  ui.label.textContent = `${selectedDialect.ethnicity} · ${selectedDialect.name}`;
  resetProgress();
  ui.scene.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
});

function backToSetup() {
  runEpoch += 1;
  pending = false;
  setHistoryOpen(false);
  ui.scene.hidden = true;
  ui.report.hidden = true;
  ui.setup.hidden = false;
  stopAudio();
  selfPlayback?.stop();
  clearRecording();
  ui.setup.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
}

ui.backSetup.addEventListener("click", backToSetup);
ui.backSetupReport.addEventListener("click", backToSetup);

ui.again.addEventListener("click", () => {
  ui.report.hidden = true;
  ui.scene.hidden = false;
  resetProgress();
});

function renderPhase() {
  const asking = phase === "ask";
  ui.phaseLabel.textContent = asking ? "問價" : "購買";
  ui.speakPanel.hidden = !asking;
  ui.cartPanel.hidden = asking;
  ui.toBuy.hidden = asking ? unlocks.asked.size < catalog.length : true;
  ui.toAsk.hidden = asking;
  ui.checkout.disabled = asking || cartPieceCount(cart) === 0 || pending;
  updateDetailButton();
}

function updateDetailButton() {
  const item = selectedItem();
  const canAsk = Boolean(
    phase === "ask"
    && item
    && item.reveal?.detail
    && unlocks.asked.has(item.id)
    && !unlocks.detailAsked.has(item.id)
  );
  ui.askDetail.hidden = !canAsk;
}

function renderProducts() {
  const buying = phase === "buy";
  ui.productGrid.innerHTML = catalog.map((item) => {
    const label = priceLabel(item, unlocks);
    const selected = !buying && item.id === selectedItemId ? " is-selected" : "";
    const known = priceQuote(item, unlocks) ? " is-known" : "";
    const img = item.imageUrl
      ? `<img class="product-card__img" src="${escapeHtml(item.imageUrl)}" alt="" width="96" height="96" loading="lazy" referrerpolicy="no-referrer">`
      : `<span class="product-card__art" aria-hidden="true"></span>`;
    const dragCue = buying
      ? `<span class="product-card__drag-cue">拖進籃子 / ＋1</span>`
      : "";
    return `<button type="button" class="product-card${selected}${known}" data-id="${escapeHtml(item.id)}"${buying ? ' draggable="true"' : ""} role="listitem">
      ${img}
      <strong>${escapeHtml(item.chineseText)}</strong>
      <span class="product-card__price">${escapeHtml(label || "點我問價")}</span>
      ${dragCue}
    </button>`;
  }).join("");
}

function addOneToBasket(itemId) {
  const item = catalog.find((row) => row.id === itemId);
  if (!item || phase !== "buy") return;
  cart = addToCart(catalog, cart, item.id, 1);
  clearCheckoutFeedback();
  const count = cartQtyOf(cart, item.id);
  setVendorReply(`${item.chineseText}放進籃子囉，目前 ${count} ${item.unit}！`);
  renderCart();
  updateBudget();
}

ui.productGrid.addEventListener("click", (event) => {
  const button = event.target.closest("[data-id]");
  if (!button) return;
  if (phase === "buy") {
    addOneToBasket(button.dataset.id);
    return;
  }
  selectedItemId = button.dataset.id;
  ui.result.hidden = true;
  ui.retry.hidden = true;
  ui.answer.value = "";
  clearRecording();
  renderProducts();
  updateSpeakPanel();
  updateDetailButton();
  renderStuckHint();
});

ui.productGrid.addEventListener("dragstart", (event) => {
  if (phase !== "buy") { event.preventDefault(); return; }
  const card = event.target.closest("[data-id]");
  if (!card) return;
  draggedItemId = card.dataset.id;
  card.classList.add("is-dragging");
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = "copy";
    event.dataTransfer.setData("text/plain", draggedItemId);
  }
});

ui.productGrid.addEventListener("dragend", () => {
  draggedItemId = null;
  for (const el of ui.productGrid.querySelectorAll(".is-dragging")) el.classList.remove("is-dragging");
  ui.basketDropzone?.classList.remove("is-drag-over");
});

ui.basketDropzone?.addEventListener("dragover", (event) => {
  if (phase !== "buy") return;
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
  ui.basketDropzone.classList.add("is-drag-over");
});

ui.basketDropzone?.addEventListener("dragleave", (event) => {
  if (!ui.basketDropzone.contains(event.relatedTarget)) {
    ui.basketDropzone.classList.remove("is-drag-over");
  }
});

ui.basketDropzone?.addEventListener("drop", (event) => {
  if (phase !== "buy") return;
  event.preventDefault();
  ui.basketDropzone.classList.remove("is-drag-over");
  const id = draggedItemId || event.dataTransfer?.getData("text/plain");
  draggedItemId = null;
  if (id) addOneToBasket(id);
});

ui.historyToggle?.addEventListener("click", () => {
  setHistoryOpen(ui.historyPanel?.hidden);
});

ui.historyClose?.addEventListener("click", () => {
  setHistoryOpen(false, { returnFocus: true });
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && ui.historyPanel && !ui.historyPanel.hidden) {
    setHistoryOpen(false, { returnFocus: true });
  }
});

document.addEventListener("pointerdown", (event) => {
  if (!ui.historyPanel || ui.historyPanel.hidden) return;
  if (!ui.historyPanel.contains(event.target) && !ui.historyToggle?.contains(event.target)) {
    setHistoryOpen(false);
  }
});

function updateSpeakPanel() {
  const item = selectedItem();
  const canRecord = supportsRecording() && selectedDialect && asrStateFor(selectedDialect.ethnicity).usable;
  ui.record.disabled = !canRecord || !item;
  if (!item) {
    ui.turnTitle.textContent = phase === "ask" ? "問價錢" : "放入籃子";
    ui.turnHint.hidden = false;
    ui.turnHint.textContent = "先點一種貨。";
    ui.replay.disabled = true;
    setAudioState("idle", "選貨後可聽");
    updateSubmit();
    return;
  }
  if (phase === "ask") {
    ui.turnTitle.textContent = `問「${item.chineseText}」多少錢`;
    ui.turnHint.hidden = true;
    ui.turnHint.textContent = "";
  } else {
    ui.turnTitle.textContent = `說出「${item.chineseText}」`;
    ui.turnHint.hidden = false;
    ui.turnHint.textContent = "放進籃子。";
  }
  ui.replay.disabled = !item.audioUrl;
  setAudioState(item.audioUrl ? "idle" : "failed", item.audioUrl ? "想聽再按播放" : "沒有音檔");
  updateSubmit();
}

function updateBudget() {
  const spent = cartTotal(catalog, cart);
  const pct = Math.min(100, Math.round((spent / BUDGET) * 100));
  ui.budgetFill.style.width = `${pct}%`;
  ui.budgetFill.classList.toggle("is-warn", spent > BUDGET * 0.7 && spent <= BUDGET);
  ui.budgetFill.classList.toggle("is-over", spent > BUDGET);
  ui.budgetText.textContent = spent > BUDGET
    ? `${spent} / ${BUDGET} 元（超支）`
    : `${spent} / ${BUDGET} 元`;
}

function renderCart() {
  const list = shoppingList(catalog);
  if (ui.targetChecklist) {
    ui.targetChecklist.innerHTML = list.map((row) => {
      const have = cartQtyOf(cart, row.itemId);
      const match = have === row.qty ? "exact" : have > row.qty ? "over" : "few";
      const mark = match === "exact" ? " ✓" : "";
      return `<li class="target-checklist__item" data-match="${match}">${escapeHtml(row.chineseText)}：${have} / ${row.qty} ${escapeHtml(row.unit)}${mark}</li>`;
    }).join("");
  }
  if (ui.basketItems) {
    if (!cart.length) {
      ui.basketItems.innerHTML = "";
    } else {
      ui.basketItems.innerHTML = cart.map((line) => {
        const item = catalog.find((row) => row.id === line.itemId);
        const name = item?.chineseText || line.itemId;
        const count = linePieces(line);
        const thumb = item?.imageUrl
          ? `<img src="${escapeHtml(item.imageUrl)}" alt="" referrerpolicy="no-referrer">`
          : "";
        return `<span class="basket-chip" data-basket-id="${escapeHtml(line.itemId)}">
          ${thumb}
          <span>${escapeHtml(name)} × ${count}</span>
          <button type="button" class="basket-chip__btn" data-basket-dec="${escapeHtml(line.itemId)}" aria-label="減少一個${escapeHtml(name)}">−</button>
          <button type="button" class="basket-chip__btn" data-basket-inc="${escapeHtml(line.itemId)}" aria-label="增加一個${escapeHtml(name)}">+</button>
          <button type="button" class="basket-chip__btn" data-basket-del="${escapeHtml(line.itemId)}" aria-label="拿出${escapeHtml(name)}">×</button>
        </span>`;
      }).join("");
    }
  }
  if (ui.basketDropHint) {
    ui.basketDropHint.textContent = cart.length
      ? "點 − / + 調整數量"
      : "把商品放進菜籃";
  }
  if (!cart.length) {
    ui.cartList.innerHTML = "<li class=\"cart-empty\">籃子還是空的</li>";
  } else {
    ui.cartList.innerHTML = cart.map((line) => {
      const item = catalog.find((row) => row.id === line.itemId);
      const name = item?.chineseText || line.itemId;
      const unit = item?.unit || "個";
      const count = linePieces(line);
      return `<li><span>${escapeHtml(name)} × ${count} ${unit}</span></li>`;
    }).join("");
  }
  ui.cartTotal.textContent = `合計 ${cartTotal(catalog, cart)} 元`;
  ui.checkout.disabled = phase !== "buy" || cartPieceCount(cart) === 0 || pending;
}

ui.basketItems?.addEventListener("click", (event) => {
  if (phase !== "buy" || pending) return;
  const inc = event.target.closest("[data-basket-inc]");
  if (inc) { addOneToBasket(inc.dataset.basketInc); return; }
  const dec = event.target.closest("[data-basket-dec]");
  if (dec) {
    const id = dec.dataset.basketDec;
    const line = cart.find((row) => row.itemId === id);
    if (!line) return;
    if (line.qty > 0) cart = setCartQty(catalog, cart, id, line.qty - 1);
    else cart = removeFromCart(cart, id);
    clearCheckoutFeedback();
    renderCart();
    updateBudget();
    return;
  }
  const del = event.target.closest("[data-basket-del]");
  if (del) {
    cart = removeFromCart(cart, del.dataset.basketDel);
    clearCheckoutFeedback();
    renderCart();
    updateBudget();
  }
});

ui.toBuy.addEventListener("click", () => {
  phase = "buy";
  ui.scenarioText.textContent = "請依右側清單把商品放進菜籃並送出結帳（別超支）。";
  setVendorSayPlain("好的，請選購需要的商品吧！");
  clearRecording();
  clearCheckoutFeedback();
  renderPhase();
  renderProducts();
  updateSpeakPanel();
  renderCart();
  renderStuckHint();
});

ui.toAsk.addEventListener("click", () => {
  phase = "ask";
  applyBrief();
  setVendorSayPlain("您好，請問想看哪一種？");
  clearRecording();
  clearCheckoutFeedback();
  renderPhase();
  renderProducts();
  updateSpeakPanel();
  renderStuckHint();
});

ui.askDetail.addEventListener("click", () => {
  const item = selectedItem();
  if (!item?.reveal?.detail) return;
  unlocks = unlockDetail(unlocks, item.id);
  setVendorReply(priceQuote(item, unlocks));
  updateDetailButton();
  renderProducts();
});

function stopAudio() {
  ui.player.pause();
  ui.player.removeAttribute("src");
  ui.player.load();
}

function setAudioState(state, text) {
  ui.audioState.dataset.state = state;
  ui.audioState.textContent = text;
}

ui.replay.addEventListener("click", () => {
  const item = selectedItem();
  if (!item?.audioUrl) return;
  selfPlayback?.stop();
  ui.player.src = item.audioUrl;
  setAudioState("playing", "播放中…");
  const play = ui.player.play();
  if (play && typeof play.catch === "function") {
    play.catch(() => setAudioState("failed", "無法播放，請再試一次"));
  }
});

ui.player.addEventListener("ended", () => setAudioState("ended", "播放結束"));
ui.player.addEventListener("error", () => setAudioState("failed", "音檔載入失敗"));

ui.record.addEventListener("click", async () => {
  if (recorder.recording) { recorder.stop(); return; }
  ui.player.pause();
  selfPlayback?.stop();
  if (ui.audioState.dataset.state === "playing") setAudioState("ended", "已停止播放");
  try {
    await recorder.start();
    ui.recordNote.textContent = "";
  } catch (error) {
    const denied = error?.name === "NotAllowedError";
    setState("failed", denied ? "沒有麥克風權限" : "找不到可用的麥克風");
    ui.recordNote.textContent = denied
      ? "瀏覽器沒有給這個頁面麥克風權限。可切換為打字，或在網址列允許麥克風後再錄。"
      : "找不到可用的麥克風。可切換為打字。";
  }
});

ui.forceQuote.addEventListener("click", () => {
  const item = selectedItem();
  if (!item || phase !== "ask" || pending) return;
  unlocks = unlockPrice(unlocks, item.id);
  wrongCounts.set(wrongKey("ask", item), 0);
  const quote = priceQuote(item, unlocks);
  const reply = `${item.chineseText}嘛，算你實在價：${quote}`;
  const next = catalog.find((row) => !unlocks.asked.has(row.id));
  if (next) selectedItemId = next.id;
  setVendorReply(reply);
  recordTurnHistory({
    phase: "ask",
    item,
    inputKind: "提示協助",
    indigenous: "（請攤主直接報價）",
    translation: "請直接報價",
    vendorReply: reply,
    ok: true,
  });
  finishSpoken(runEpoch, { keepSelf: false });
});

ui.answer.addEventListener("input", updateSubmit);
ui.submit.addEventListener("click", () => { runFlow(); });
ui.retry.addEventListener("click", () => { runFlow(); });

async function translateAnswer(text) {
  if (!selectedDialect) throw new Error("尚未選語言別");
  const timeoutGuard = new Promise((_, reject) => setTimeout(() => reject(new Error("判定逾時，請重試")), 15000));
  return Promise.race([translateToZh(text, selectedDialect.code), timeoutGuard]);
}

function dropped(epoch) {
  return epoch !== runEpoch;
}

let flight = null;
let flightEpoch = -1;

function runFlow() {
  if (flight && flightEpoch === runEpoch) return flight;
  const epoch = runEpoch;
  flightEpoch = epoch;
  flight = Promise.resolve().then(() => submitTurn(epoch)).finally(() => {
    if (flightEpoch === epoch) flight = null;
  });
  return flight;
}

async function submitTurn(epoch) {
  const item = selectedItem();
  const typed = inputMode?.mode() === "type" ? ui.answer.value.trim() : "";
  const voiceBlob = inputMode?.mode() === "voice" ? (recordingStore.get("latest")?.blob ?? recorder?.blob) : null;
  const useVoice = Boolean(voiceBlob);
  if (pending || !item || (!typed && !useVoice) || dropped(epoch)) return;
  const turnPhase = phase;
  const inputKind = typed ? "打字" : "語音辨識";
  pending = true;
  ui.submit.disabled = true;
  ui.retry.disabled = true;
  ui.record.disabled = true;
  selfPlayback?.setBusy(true);
  setVendorBusy(true, "老闆正在聽你說…", typed ? "確認中，請稍候…" : "轉檔中，請稍候…");

  let indigenous = typed;
  if (!indigenous) {
    let wav;
    setState("converting");
    try {
      wav = await convertToAsrWav(voiceBlob);
    } catch (error) {
      if (dropped(epoch)) return;
      setState("failed", "轉檔失敗，沒有送出");
      showSpeakResult("undetermined", `無法把這段錄音轉成辨識需要的格式（${error.message}），因此沒有送出任何資料。`);
      finishFlow(epoch, { keepState: true });
      return;
    }
    if (dropped(epoch)) return;
    setState("transcribing");
    setVendorBusy(true, "老闆正在聽你說…", "辨識中，請稍候…");
    const slowHint = setTimeout(() => { if (epoch === runEpoch) { setState("slow"); setVendorBusy(true, "老闆正在仔細聽…", "辨識中，長句需要較久，請稍候…"); } }, SLOW_HINT_AFTER_MS);
    try {
      indigenous = await transcribe(wav, selectedDialect.ethnicity);
      if (dropped(epoch)) return;
    } catch (error) {
      if (dropped(epoch)) return;
      setState("failed", "這次沒有辨識成功");
      showSpeakResult("undetermined", `目前無法辨識（${error.message}），請稍後再試。`);
      ui.retry.hidden = false;
      finishFlow(epoch, { keepState: true });
      return;
    } finally {
      clearTimeout(slowHint);
    }
  }

  if (dropped(epoch)) return;
  if (!isMeaningfulUtterance(indigenous)) {
    setState("failed", "沒有聽到清楚的聲音，請再說一次");
    setVendorReply("拍謝，剛剛沒有聽到你說話喔，可以再說一次嗎？");
    showSpeakResult("undetermined", "沒有偵測到有效的族語內容，請靠近麥克風再說一次。");
    finishFlow(epoch, { keepState: true });
    return;
  }

  const itemMentioned = mentionsSelectedItem(indigenous, item);

  if (turnPhase !== "ask") {
    const named = matchItemName({ answer: indigenous, translation: "", item, ethnicity: selectedDialect.ethnicity });
    if (named.ok || itemMentioned) {
      wrongCounts.set(wrongKey(turnPhase, item), 0);
      placeInCart(epoch, item, { inputKind, indigenous, translation: item.chineseText });
      return;
    }
  }

  setState("transcribing", "語意判別中，請稍候");
  setVendorBusy(true, "老闆正在思考中…", "確認中，請稍候…");
  let translation = "";
  try {
    translation = await translateAnswer(indigenous);
    if (dropped(epoch)) return;
  } catch (error) {
    if (dropped(epoch)) return;
    setState("failed", "這次沒有翻譯成功");
    showSpeakResult("undetermined", `目前無法完成判定（${error.message}），請稍後再試。`);
    ui.retry.hidden = false;
    finishFlow(epoch, { keepState: true });
    return;
  }

  if (!isMeaningfulUtterance(translation) && !itemMentioned) {
    setState("failed", "沒有辨識出完整意思，請再說一次");
    setVendorReply("拍謝，剛剛沒聽清楚你說什麼，可以再說一次嗎？");
    showSpeakResult("undetermined", "沒有偵測到有效語意，請再說一次。");
    finishFlow(epoch, { keepState: true });
    return;
  }

  if (turnPhase !== "ask") {
    const named = matchItemName({ answer: indigenous, translation, item, ethnicity: selectedDialect.ethnicity });
    if (dropped(epoch)) return;
    if (named.ok || itemMentioned) {
      wrongCounts.set(wrongKey(turnPhase, item), 0);
      placeInCart(epoch, item, { inputKind, indigenous, translation: named.ok ? translation : item.chineseText });
      return;
    }
  }

  const key = wrongKey(turnPhase, item);
  const currentWrong = wrongCounts.get(key) || 0;
  const authoritativePrice = priceQuote(item, unlocks) || item.reveal?.base || "";
  const judged = await judgeStallUtterance({
    translation,
    itemChinese: item.chineseText,
    phase: turnPhase,
    priceText: authoritativePrice,
    itemMentioned,
    budgetLeft: Math.max(0, BUDGET - cartTotal(catalog, cart)),
    boughtCount: cartPieceCount(cart),
    wrongCount: currentWrong,
  });
  const historyTranslation = historyTranslationFor(translation, item, itemMentioned);
  const alignedReply = alignReplyItemName(judged.reply, { item, translation, itemMentioned });
  if (dropped(epoch)) return;
  if (judged.reason !== "ok") {
    const why = judged.error ? `（${judged.error}）` : "";
    showSpeakResult("undetermined", `目前無法完成判定${why}，請稍後再試。`);
    ui.retry.hidden = false;
    finishFlow(epoch, { keepState: true });
    return;
  }

  if (judged.intent === "price" && turnPhase === "ask") {
    wrongCounts.set(key, 0);
    unlocks = unlockPrice(unlocks, item.id);
    const quote = priceQuote(item, unlocks);
    const next = catalog.find((row) => !unlocks.asked.has(row.id));
    if (next) selectedItemId = next.id;
    const reply = alignedReply ? `${alignedReply}（${item.chineseText}：${quote}）` : `${item.chineseText}：${quote}`;
    setVendorReply(reply, true);
    recordTurnHistory({ phase: turnPhase, item, inputKind, indigenous, translation: historyTranslation, vendorReply: reply, ok: true });
    finishSpoken(epoch, { keepSelf: useVoice });
    return;
  }
  if (judged.intent === "price") {
    wrongCounts.set(key, 0);
    const quote = priceQuote(item, unlocks);
    const reply = alignedReply ? `${alignedReply}（${item.chineseText}：${quote}）` : `${item.chineseText}：${quote}`;
    setVendorReply(reply, true);
    recordTurnHistory({ phase: turnPhase, item, inputKind, indigenous, translation: historyTranslation, vendorReply: reply, ok: true });
    finishSpoken(epoch, { keepSelf: useVoice });
    return;
  }
  if (judged.intent === "bargain") {
    wrongCounts.set(key, 0);
    const { outcome, fresh } = settleBargain(item);
    if (outcome === "extra" && fresh) cart = giveFreeItem(catalog, cart, item.id);
    let reply;
    if (outcome === "off") {
      reply = alignedReply && fresh
        ? `${alignedReply} 這項現在算八折！`
        : pickVendorFallbackReply({ kind: "bargain-off", item, seed: history.length });
    } else if (outcome === "extra") {
      reply = alignedReply && fresh
        ? `${alignedReply} 多給你一個！`
        : pickVendorFallbackReply({ kind: "bargain-extra", item, seed: history.length });
    } else {
      reply = alignedReply ? `${alignedReply} 不過${BARGAIN_REJECT}` : BARGAIN_REJECT;
    }
    setVendorReply(reply, true);
    recordTurnHistory({ phase: turnPhase, item, inputKind, indigenous, translation: historyTranslation, vendorReply: reply, ok: true });
    finishSpoken(epoch, { keepSelf: useVoice });
    return;
  }

  wrongCounts.set(key, currentWrong + 1);
  const retryReply = alignedReply || "聽不懂，再說一次。";
  setVendorReply(retryReply, false);
  recordTurnHistory({
    phase: turnPhase,
    item,
    inputKind,
    indigenous,
    translation: historyTranslation,
    vendorReply: retryReply,
    ok: false,
  });
  finishSpoken(epoch, { keepSelf: useVoice });
}

function placeInCart(epoch, item, { inputKind = "語音辨識", indigenous = item.indigenousText, translation = item.chineseText } = {}) {
  cart = addToCart(catalog, cart, item.id, 1);
  const reply = pickVendorFallbackReply({ kind: "cart", item, qty: 1, unit: item.unit, seed: history.length });
  setVendorReply(reply);
  recordTurnHistory({ phase: "buy", item, inputKind, indigenous, translation, vendorReply: reply, ok: true });
  finishSpoken(epoch, { keepSelf: inputKind !== "打字" });
}

function finishSpoken(epoch, { keepSelf = false } = {}) {
  ui.result.hidden = true;
  ui.retry.hidden = true;
  ui.answer.value = "";
  clearRecording({ keepStored: keepSelf });
  renderProducts();
  renderPhase();
  renderCart();
  renderStuckHint();
  updateBudget();
  updateSpeakPanel();
  finishFlow(epoch, { keepState: keepSelf });
}

function showSpeakResult(state, message) {
  ui.result.hidden = false;
  ui.result.dataset.state = state;
  ui.result.textContent = message;
}

function finishFlow(epoch, { keepState = false } = {}) {
  if (dropped(epoch)) return;
  pending = false;
  setVendorBusy(false);
  ui.retry.disabled = false;
  const canRecord = supportsRecording() && selectedDialect && asrStateFor(selectedDialect.ethnicity).usable;
  ui.record.disabled = !canRecord || !selectedItem();
  const hasSelf = Boolean(recordingStore.get("latest"));
  ui.recordLabel.textContent = hasSelf ? "再錄一次" : "開始錄音";
  selfPlayback?.setBusy(false);
  updateSubmit();
  renderPhase();
  if (!keepState) setState("idle");
  else if (hasSelf && ui.state.dataset.state !== "failed") setState("recorded", "錄音完成");
}

window.addEventListener("pagehide", () => {
  stopAudio();
  selfPlayback?.stop();
  recordingStore.clearAll();
  recorder?.clear();
});

ui.checkout.addEventListener("click", () => {
  if (!cartPieceCount(cart) || pending) return;
  const outcome = judgeCheckout(catalog, cart);
  if (outcome.code !== "win") {
    setCheckoutFeedback(`${outcome.headline}：${outcome.detail}`, false);
    setVendorReply(`${outcome.headline}！${outcome.detail}`);
    return;
  }
  clearCheckoutFeedback();
  setHistoryOpen(false);
  ui.scene.hidden = true;
  ui.report.hidden = false;
  ui.reportHeadline.textContent = outcome.headline;
  ui.reportDetail.textContent = outcome.detail;
  const lines = cart.map((line) => {
    const item = catalog.find((row) => row.id === line.itemId);
    return `${item?.chineseText || line.itemId} × ${linePieces(line)}`;
  }).join("、");
  ui.reportMath.textContent = `籃子：${lines || "（空）"}。合計 ${outcome.total} 元（預算 ${BUDGET} 元）。`;
  ui.report.dataset.state = outcome.code;
  ui.report.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
});

init();
