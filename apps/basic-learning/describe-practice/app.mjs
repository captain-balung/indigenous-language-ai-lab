import { createSingleFlight, exactMatch, semanticMatch } from "../body-parts-practice/core.mjs";
import { DIALECTS, ETHNICITIES, dialectById } from "../body-parts-practice/dialects.mjs";
import { ASR_MODELS, asrModelFor, auditAsrModels, SLOW_HINT_AFTER_MS } from "../body-parts-speaking/asr.mjs";
import { activeSemanticJudge } from "../../certification-mock/beginner-mock-exam/semantic-judge.mjs";
import {
  convertToAsrWav, createRecorder, fetchLiveAsrDialects, supportsRecording, transcribe, translateToZh
} from "../../certification-mock/beginner-mock-exam/recorder.mjs";
import { LEVELS, describeCaption, pictureTalkRecords, singleImageTurns } from "./core.mjs";
import { wireInputMode } from "../../shared/input-mode.mjs";
import { createHintPanel } from "../../shared/hint.mjs";
import { createRecordingStore, createRoundHistory, mountSelfPlayback } from "../../shared/question-session.mjs";

const $ = (selector) => document.querySelector(selector);
const ui = {
  ethnicity: $("#ethnicity"), dialect: $("#dialect"), start: $("#start"), api: $("#api-status"),
  modelNote: $("#model-note"), themes: $("#themes"), themeGrid: $("#theme-grid"),
  quiz: $("#quiz"), label: $("#dialect-label"), progress: $("#progress"),
  promptKind: $("#prompt-kind"), title: $("#question-title"), pictures: $("#picture-grid"),
  replay: $("#replay"), audioState: $("#audio-state"), player: $("#player"),
  answer: $("#answer"), record: $("#record"), recordLabel: $("#record-label"),
  listenSelf: $("#listen-self"), selfPlayer: $("#self-player"), time: $("#record-time"),
  state: $("#record-state"), stateText: $("#record-state-text"),
  submit: $("#submit"), result: $("#result"),
  prev: $("#prev"), retry: $("#retry"), next: $("#next"),
  hintToggle: $(".hint-toggle"), hintPanel: $("#hint-panel"),
  inputModeToggle: $("#input-mode-toggle"), inputType: $("#input-type"), inputVoice: $("#input-voice")
};

const hint = createHintPanel({
  toggle: ui.hintToggle,
  panel: ui.hintPanel,
  onClose: () => resetHintAudio()
});

const STATES = {
  idle: ["●", "尚未錄音"],
  recording: ["◉", "錄音中…再按一次停止"],
  recorded: ["■", "錄音完成，正在送出"],
  converting: ["◐", "轉檔中…"],
  transcribing: ["◍", "辨識中，請稍候"],
  slow: ["◍", "辨識中，長句需要較久，請不要重新整理"],
  failed: ["△", "這次沒有送出"]
};

let selectedDialect, selectedLevel, pools = { beginner: [], intermediate: [] }, records = [], question, history, states = [], roundSize = 0, currentIndex = 0, pending = false, attempt = 0;
let translationCodes = new Set(DIALECTS.map((item) => item.code));
let asrAudit = null, recorder = null, lastHeard = null;
let inputMode = null;
let recordingStore = createRecordingStore();
let selfPlayback = null;

function setState(key, override) {
  const [icon, text] = STATES[key] || STATES.idle;
  ui.state.dataset.state = key;
  ui.state.querySelector(".record-state__icon").textContent = icon;
  ui.stateText.textContent = override || text;
}

function stopAudio() {
  ui.player.pause();
  ui.player.removeAttribute("src");
  ui.player.load();
}

function resetHintAudio() {
  stopAudio();
  const hasAudio = Boolean(question?.audioUrl);
  ui.replay.disabled = !hasAudio;
  ui.audioState.dataset.state = hasAudio ? "idle" : "failed";
  ui.audioState.textContent = hasAudio ? "想聽範例再按" : "本題沒有音檔";
}

ui.replay.addEventListener("click", () => {
  if (!question?.audioUrl) return;
  selfPlayback?.stop();
  ui.player.src = question.audioUrl;
  ui.audioState.dataset.state = "playing";
  ui.audioState.textContent = "播放中…";
  const play = ui.player.play();
  if (play && typeof play.catch === "function") {
    play.catch(() => {
      if (ui.player.getAttribute("src")) {
        ui.audioState.dataset.state = "failed";
        ui.audioState.textContent = "無法播放，請再試一次";
      }
    });
  }
});

ui.player.addEventListener("ended", () => {
  ui.audioState.dataset.state = "ended";
  ui.audioState.textContent = "播放完畢";
});

ui.player.addEventListener("error", () => {
  if (!ui.player.getAttribute("src")) return;
  ui.audioState.dataset.state = "failed";
  ui.audioState.textContent = "音檔載入失敗";
});

function clock(seconds) {
  return `${String(Math.floor(seconds / 60)).padStart(2, "0")}:${String(seconds % 60).padStart(2, "0")}`;
}

async function init() {
  ui.ethnicity.insertAdjacentHTML("beforeend", ETHNICITIES.map((name) => `<option value="${name}">${name}</option>`).join(""));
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
        const saved = recordingStore.set(currentIndex, blob);
        selfPlayback?.setSource(saved?.url || null);
        selfPlayback?.setBusy(true);
        setState("recorded");
        updateSubmit();
        runFlow();
        return;
      }
      if (blob) return;
      ui.record.classList.remove("is-recording");
      ui.recordLabel.textContent = "開始錄音";
      setState("idle");
      updateSubmit();
    },
    onTick(seconds) { ui.time.textContent = clock(seconds); }
  });
  inputMode = wireInputMode({
    root: ui.quiz,
    toggle: ui.inputModeToggle,
    typePanel: ui.inputType,
    voicePanel: ui.inputVoice,
    onModeChange(mode) {
      if (mode === "type") {
        selfPlayback?.stop();
        clearRecording();
      } else {
        const savedRec = recordingStore.get(currentIndex);
        selfPlayback?.setSource(savedRec?.url || null);
        ui.recordLabel.textContent = savedRec ? "再錄一次" : "開始錄音";
        setState(savedRec ? "recorded" : "idle", savedRec ? "錄音完成" : undefined);
      }
      updateSubmit();
      if (mode === "type") ui.answer.focus();
      else ui.record.focus();
    }
  });
  await verifyServices();
  if (!supportsRecording()) {
    ui.record.disabled = true;
    setState("failed", "這個瀏覽器不支援錄音，請切換為打字");
  }
}

async function verifyServices() {
  const notes = [];
  try {
    const ids = await fetchLiveAsrDialects();
    if (!ids) throw new Error();
    asrAudit = auditAsrModels(ASR_MODELS, ids);
    notes.push(asrAudit.consistent ? "語音辨識服務已連線" : `語音辨識服務已連線；${asrAudit.unavailable.length} 個族別暫時無法辨識`);
  } catch {
    asrAudit = null;
    notes.push("語音辨識即時清單暫時無法取得，改以內建對照表送出");
  }
  try {
    const response = await fetch("https://ai3.iformosa.com.tw/formosan_ai/api.php?action=translate_languages", { signal: AbortSignal.timeout(12000) });
    const body = await response.json();
    if (!response.ok || body.ok !== true || !Array.isArray(body.data?.language_codes)) throw new Error();
    translationCodes = new Set(body.data.language_codes);
    notes.push(`翻譯服務已驗證 ${translationCodes.size} 個語言代碼`);
  } catch {
    notes.push("翻譯即時清單暫時無法取得，送出時再試");
  }
  notes.push("語意使用 vLLM AI 判別");
  ui.api.textContent = `● ${notes.join("；")}`;
  ui.api.dataset.state = asrAudit?.consistent ? "ok" : "fallback";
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
  const dialectName = selectedDialect?.name || "所選方言";
  ui.modelNote.textContent = usable
    ? `${dialectName}將使用「${ethnicity}」族級模型 ${model} 進行辨識。打字作答不經過語音辨識。`
    : `${ethnicity}目前無法使用語音辨識：${reason}。仍可打字作答。`;
  ui.modelNote.dataset.blocked = usable ? "false" : "true";
}

function updateStart() { ui.start.disabled = !selectedDialect || !selectedLevel || !records.length; }
function updateSubmit() {
  // 語音：停錄即自動送出，送出鈕只服務打字模式。
  if (inputMode?.mode() === "voice") {
    ui.submit.hidden = true;
    ui.submit.disabled = true;
    return;
  }
  ui.submit.hidden = false;
  ui.submit.disabled = pending || !ui.answer.value.trim();
}

ui.ethnicity.addEventListener("change", () => {
  resetQuiz();
  const choices = DIALECTS.filter((item) => item.ethnicity === ui.ethnicity.value);
  ui.dialect.innerHTML = `<option value="">請選擇方言別</option>${choices.map((item) => `<option value="${item.id}">${item.name}</option>`).join("")}`;
  ui.dialect.disabled = !choices.length;
  updateModelNote();
  updateStart();
});

ui.dialect.addEventListener("change", () => {
  resetQuiz();
  selectedDialect = dialectById(ui.dialect.value);
  updateModelNote();
  loadLevels();
  updateStart();
});

ui.themeGrid.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-level]");
  if (!button || button.disabled) return;
  selectedLevel = LEVELS.find((level) => level.id === button.dataset.level);
  records = singleImageTurns(pools[selectedLevel.id]);
  for (const item of ui.themeGrid.querySelectorAll("button[data-level]")) {
    item.setAttribute("aria-pressed", String(item === button));
  }
  updateStart();
});

async function loadLevels() {
  const dialect = selectedDialect;
  if (!dialect) return;
  ui.themes.hidden = false;
  ui.themeGrid.innerHTML = "<p>載入題型中…</p>";
  try {
    const [junior, senior] = await Promise.all([
      fetch(`/data/klokah-junior/dialects/${dialect.id}.json`).then((response) => {
        if (!response.ok) throw new Error("初級看圖說話載入失敗");
        return response.json();
      }),
      fetch(`/data/klokah-senior/dialects/${dialect.id}.json`).then((response) => {
        if (!response.ok) throw new Error("中級看圖表達載入失敗");
        return response.json();
      })
    ]);
    if (selectedDialect !== dialect) return;
    pools = pictureTalkRecords(junior, senior);
    ui.themeGrid.innerHTML = LEVELS.map((level) => {
      const count = singleImageTurns(pools[level.id]).length;
      return `<button type="button" data-level="${level.id}" ${count ? "" : "disabled"} aria-pressed="false">${escapeHtml(level.name)}<small>${count} 題</small></button>`;
    }).join("");
  } catch (error) {
    if (selectedDialect !== dialect) return;
    pools = { beginner: [], intermediate: [] };
    ui.themeGrid.innerHTML = `<p>題型教材無法載入：${escapeHtml(error.message)}</p>`;
  }
  updateStart();
}

ui.start.addEventListener("click", () => {
  if (!records.length) return showResult("unavailable", "此題型目前沒有可用圖卡，暫停出題。");
  recordingStore.clearAll();
  selfPlayback?.setSource(null);
  history = createRoundHistory(records);
  states = [];
  roundSize = records.length;
  currentIndex = -1;
  ui.quiz.hidden = false;
  nextQuestion();
  ui.quiz.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
});

function saveDraft() {
  if (!question) return;
  states[currentIndex] = {
    ...(states[currentIndex] || {}),
    typed: ui.answer.value
  };
}

function showQuestion(targetIndex) {
  currentIndex = Math.max(0, targetIndex);
  question = history.ensure(currentIndex);
  attempt += 1;
  pending = false;
  const saved = states[currentIndex] || {};
  const savedRec = recordingStore.get(currentIndex);
  ui.label.textContent = `${selectedDialect.ethnicity} · ${selectedDialect.name} · ${selectedLevel.name}`;
  ui.progress.textContent = `本輪 ${(currentIndex % roundSize) + 1} / ${roundSize}`;
  ui.promptKind.textContent = question.title;
  ui.title.textContent = "用自己的話描述這張圖";
  hint.render({ tip: question.tip, chinese: question.chineseText, indigenous: question.indigenousText });
  resetHintAudio();
  ui.pictures.dataset.count = String(question.imageUrls.length);
  ui.pictures.innerHTML = question.imageUrls.map((imageUrl, index) => `
    <figure>
      <img src="${escapeHtml(imageUrl)}" alt="看圖描述圖片 ${index + 1}" referrerpolicy="no-referrer">
      <figcaption>${question.imageUrls.length > 1 ? `圖片 ${index + 1}` : "本題圖片"}</figcaption>
    </figure>`).join("");
  ui.answer.value = saved.typed ?? "";
  ui.result.hidden = true;
  ui.retry.hidden = true;
  if (ui.prev) {
    ui.prev.hidden = false;
    ui.prev.disabled = currentIndex <= 0;
  }
  ui.next.hidden = false;
  clearRecording();
  selfPlayback?.setSource(savedRec?.url || null);
  selfPlayback?.setBusy(false);
  const canRecord = supportsRecording() && asrStateFor(selectedDialect.ethnicity).usable;
  ui.record.disabled = !canRecord;
  ui.recordLabel.textContent = savedRec ? "再錄一次" : "開始錄音";
  if (savedRec) setState("recorded", "錄音完成");
  if (saved.result) {
    lastHeard = saved.lastHeard ?? null;
    renderResult(saved.result);
  }
  updateSubmit();
  if (inputMode?.mode() === "voice") ui.record.focus();
  else ui.answer.focus();
}

function nextQuestion() {
  saveDraft();
  showQuestion(currentIndex + 1);
}

ui.record.addEventListener("click", async () => {
  if (recorder.recording) { recorder.stop(); return; }
  resetHintAudio();
  selfPlayback?.stop();
  try {
    await recorder.start();
  } catch (error) {
    const denied = error?.name === "NotAllowedError";
    setState("failed", denied ? "沒有麥克風權限" : "找不到可用的麥克風");
    showResult("unavailable", denied
      ? "瀏覽器沒有給這個頁面麥克風權限。可切換為打字，或在網址列允許麥克風後再錄。"
      : "找不到可用的麥克風。可切換為打字。");
  }
});

ui.answer.addEventListener("input", updateSubmit);

function clearRecording() {
  lastHeard = null;
  recorder?.clear();
  ui.time.textContent = "00:00";
  updateSubmit();
}

ui.submit.addEventListener("click", () => { runFlow(); });
ui.retry.addEventListener("click", () => { runFlow(); });

const runFlow = createSingleFlight(async () => {
  const current = attempt;
  const targetIndex = currentIndex;
  const targetQuestion = question;
  const typed = inputMode?.mode() === "type" ? ui.answer.value.trim() : "";
  const voiceBlob = inputMode?.mode() === "voice" ? (recordingStore.get(targetIndex)?.blob ?? recorder?.blob) : null;
  const useVoice = Boolean(voiceBlob);
  if (pending || !targetQuestion || (!typed && !useVoice)) return;
  pending = true;
  ui.submit.disabled = true;
  ui.retry.disabled = true;
  ui.record.disabled = true;
  selfPlayback?.setBusy(true);

  let indigenous = typed;
  if (!indigenous) {
    let wav;
    setState("converting");
    try {
      wav = await convertToAsrWav(voiceBlob);
    } catch (error) {
      if (current !== attempt) { finishFlow(); return; }
      setState("failed", "轉檔失敗，沒有送出");
      showResult("unavailable", `無法把這段錄音轉成辨識需要的格式（${error.message}），因此沒有送出任何資料。`);
      finishFlow();
      return;
    }
    if (current !== attempt) { finishFlow(); return; }
    setState("transcribing");
    const slowHint = setTimeout(() => { if (current === attempt) setState("slow"); }, SLOW_HINT_AFTER_MS);
    try {
      indigenous = await transcribe(wav, selectedDialect.ethnicity);
      if (current !== attempt) { finishFlow(); return; }
      lastHeard = indigenous;
    } catch (error) {
      clearTimeout(slowHint);
      if (current !== attempt) { finishFlow(); return; }
      setState("failed", "這次沒有辨識成功");
      showResult("unavailable", `目前無法辨識（${error.message}），你的答案尚未被判錯。`);
      ui.retry.hidden = false;
      finishFlow();
      return;
    }
    clearTimeout(slowHint);
  } else {
    lastHeard = null;
  }

  let translation;
  let matched = false;
  let pictureScore = null;
  if (exactMatch(indigenous, targetQuestion.indigenousText, selectedDialect.ethnicity)) {
    translation = targetQuestion.chineseText;
    matched = true;
    pictureScore = {
      points: 10,
      maxPoints: 10,
      ratio: 1,
      status: "scored",
      rationale: "與教材族語字面一致",
    };
  } else {
    try {
      translation = await translateAnswer(indigenous);
      if (current !== attempt) { finishFlow(); return; }
      pictureScore = await activeSemanticJudge.scorePictureTalk({
        tip: targetQuestion.tip,
        referenceChinese: targetQuestion.chineseText,
        referenceIndigenous: targetQuestion.indigenousText,
        transcript: indigenous,
        translation,
        imageUrls: targetQuestion.imageUrls,
        dialectCode: selectedDialect.code,
      });
      if (current !== attempt) { finishFlow(); return; }
      matched = pictureScore?.status === "scored"
        ? (pictureScore.points ?? 0) >= 5
        : semanticMatch(translation, targetQuestion.chineseText);
    } catch (error) {
      if (current !== attempt) { finishFlow(); return; }
      showResult("unavailable", `目前無法完成判定（${error.message}），你的答案尚未被判錯。`);
      ui.retry.hidden = false;
      finishFlow();
      return;
    }
  }

  const payload = { indigenous, translation, matched, pictureScore };
  states[targetIndex] = {
    ...(states[targetIndex] || {}),
    typed: ui.answer.value,
    lastHeard,
    result: payload
  };
  renderResult(payload);
  finishFlow();
});

function finishFlow() {
  pending = false;
  ui.retry.disabled = false;
  ui.record.disabled = !(supportsRecording() && selectedDialect && asrStateFor(selectedDialect.ethnicity).usable);
  ui.recordLabel.textContent = recordingStore.get(currentIndex) ? "再錄一次" : "開始錄音";
  selfPlayback?.setBusy(false);
  updateSubmit();
}

async function translateAnswer(text) {
  if (!translationCodes.has(selectedDialect.code)) throw new Error("此方言目前沒有翻譯代碼");
  return translateToZh(text, selectedDialect.code);
}

function renderResult({ indigenous, translation, matched, pictureScore }) {
  hint.close();
  const caption = describeCaption({ translation, matched, pictureScore });
  ui.result.hidden = false;
  ui.result.dataset.state = matched ? "semantic" : "retry";
  ui.result.innerHTML = `<strong>${caption.headline}</strong>
    <p class="heard-text">${escapeHtml(caption.translation)}</p>
    ${caption.aside ? `<p>${escapeHtml(caption.aside)}</p>` : ""}
    <dl><dt>${lastHeard ? "系統聽到的族語" : "你的族語描述"}</dt><dd>${escapeHtml(indigenous)}</dd></dl>`;
  ui.next.hidden = false;
  ui.retry.hidden = true;
}

function showResult(state, text) {
  hint.close();
  ui.result.hidden = false;
  ui.result.dataset.state = state;
  ui.result.textContent = text;
}

ui.prev?.addEventListener("click", () => {
  if (currentIndex <= 0) return;
  saveDraft();
  showQuestion(currentIndex - 1);
});

ui.next.addEventListener("click", () => { nextQuestion(); });

function resetQuiz() {
  attempt += 1;
  stopAudio();
  selfPlayback?.stop();
  recordingStore.clearAll();
  hint.close();
  selectedDialect = undefined;
  selectedLevel = undefined;
  pools = { beginner: [], intermediate: [] };
  records = [];
  history = undefined;
  states = [];
  currentIndex = 0;
  question = undefined;
  ui.quiz.hidden = true;
  ui.themes.hidden = true;
  ui.themeGrid.replaceChildren();
  ui.pictures.replaceChildren();
  clearRecording();
  ui.result.hidden = true;
}

function reduced() { return matchMedia("(prefers-reduced-motion: reduce)").matches; }
function escapeHtml(value) { const div = document.createElement("div"); div.textContent = value; return div.innerHTML; }

window.addEventListener("pagehide", () => {
  stopAudio();
  selfPlayback?.stop();
  recordingStore.clearAll();
  recorder?.clear();
});

init().catch((error) => {
  ui.api.textContent = `教材無法載入：${error.message}`;
  ui.api.dataset.state = "error";
});
