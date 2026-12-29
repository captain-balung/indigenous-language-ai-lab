import { buildTokenCounts, exactMatch, judgeAnswer } from "../../basic-learning/body-parts-practice/core.mjs";
import { DIALECTS, ETHNICITIES, dialectById } from "../../basic-learning/body-parts-practice/dialects.mjs";
import { ASR_MODELS, asrModelFor, auditAsrModels, SLOW_HINT_AFTER_MS } from "../../basic-learning/body-parts-speaking/asr.mjs";
import { activeSemanticJudge } from "../../certification-mock/beginner-mock-exam/semantic-judge.mjs";
import { judgeAiMeaning } from "../../shared/semantic-meaning.mjs";
import {
  convertToAsrWav, createRecorder, fetchLiveAsrDialects, supportsRecording, transcribe, translateToZh
} from "../../certification-mock/beginner-mock-exam/recorder.mjs";
import {
  MODES, buildRound, needsAsr, needsAudio, replyVerdict, reportDetail, scoreLabel, tally, verdictFromTranslation
} from "./core.mjs";
import { createHintPanel } from "../../shared/hint.mjs";
import { createRecordingStore, mountSelfPlayback } from "../../shared/question-session.mjs";
import { mountSymbolKeyboard } from "../../shared/symbol-keyboard.mjs";

const $ = (selector) => document.querySelector(selector);
let mode;
let modeInfo;
const ui = {
  mission: $("#mission"), title: $("#page-title"), lead: $("#page-lead"),
  ethnicity: $("#ethnicity"), dialect: $("#dialect"), start: $("#start"), api: $("#api-status"),
  quiz: $("#quiz"), label: $("#dialect-label"), progress: $("#progress"), prompt: $("#prompt"), questionTitle: $("#question-title"),
  compose: $("#panel-compose"), meaning: $("#compose-meaning"), oral: $("#panel-oral"),
  questionText: $("#question-text"),
  audio: $("#panel-audio"), speech: $("#panel-speech"),
  replay: $("#replay"), audioState: $("#audio-state"), player: $("#player"), answer: $("#answer"),
  hintToggle: $(".hint-toggle"), hintPanel: $("#hint-panel"),
  image: $("#question-image"), record: $("#record"), recordLabel: $("#record-label"),
  listenSelf: $("#listen-self"), selfPlayer: $("#self-player"), time: $("#record-time"),
  state: $("#record-state"), stateText: $("#record-state-text"),
  submit: $("#submit"), skipAudio: $("#skip-audio"),
  result: $("#result"), prev: $("#prev"), next: $("#next"),
  report: $("#report"), score: $("#score-line"), list: $("#score-list"), again: $("#again")
};

const hint = createHintPanel({ toggle: ui.hintToggle, panel: ui.hintPanel });

// 造句／翻譯的打字輸入：上方掛族語特殊符號鍵盤（元素不存在時模組內會安全略過）
mountSymbolKeyboard({ container: ui.compose, input: ui.answer });

const TITLES = {
  compose: ["造句", "看中文，寫出族語"],
  oral: ["發音", "看圖與文字拼寫，用族語念出完整句"],
  retell: ["跟唸", "聽完後用族語再講一次"],
  reply: ["問答", "聽問句，用族語回答"]
};
const SPEECH = new Set(["oral", "retell", "reply"]);
const STATES = {
  idle: ["●", "尚未錄音"],
  recording: ["◉", "錄音中…再按一次停止"],
  recorded: ["■", "錄音完成"],
  converting: ["◐", "轉檔中…"],
  transcribing: ["◍", "辨識中，請稍候"],
  slow: ["◍", "辨識中，長句需要較久，請不要重新整理"],
  failed: ["△", "這次沒有完成判定"]
};

let selectedDialect, shard, round = [], tokenCounts = null, index = 0, results = [], states = [], pending = false, graded = false, attempt = 0, acceptRecording = false;
let blocked = new Set();
let statusNote = "正在確認服務…";
let recorder = null;
let recordingStore = createRecordingStore();
let selfPlayback = null;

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
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
}

function reduced() {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function setHidden(element, hidden) {
  if (element) element.hidden = hidden;
}

function asrUsable(ethnicity) {
  return Boolean(asrModelFor(ethnicity)) && !blocked.has(ethnicity);
}

async function init() {
  document.title = `${modeInfo.title}｜族語e樂園 AI 實驗室`;
  ui.mission.textContent = modeInfo.track;
  ui.title.textContent = modeInfo.title;
  ui.lead.textContent = modeInfo.lead;
  ui.ethnicity.insertAdjacentHTML("beforeend", ETHNICITIES.map((name) => `<option value="${name}">${name}</option>`).join(""));
  if (needsAsr(mode)) {
    if (!supportsRecording()) {
      ui.api.textContent = "這個瀏覽器不支援錄音。請改用意思考句。";
      ui.api.dataset.state = "error";
      return;
    }
    selfPlayback = mountSelfPlayback({
      container: ui.speech,
      button: ui.listenSelf,
      audioEl: ui.selfPlayer,
      onBeforePlay: () => ui.player?.pause()
    });
    recorder = createRecorder({
      onState(state, blob) {
        if (state === "recording") {
          ui.player?.pause();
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
          const saved = recordingStore.set(index, blob);
          selfPlayback?.setSource(saved?.url || null);
          selfPlayback?.setBusy(true);
          setState("recorded");
          if (acceptRecording) {
            gradeSpeech();
          }
        }
      },
      onTick(seconds) { ui.time.textContent = clock(seconds); }
    });
  }
  await verifyServices();
}

async function verifyServices() {
  const notes = [];
  if (needsAsr(mode)) {
    const live = await fetchLiveAsrDialects();
    if (live) {
      const audit = auditAsrModels(ASR_MODELS, live);
      blocked = new Set(audit.unavailable.map((item) => item.ethnicity));
      notes.push(audit.consistent ? "語音辨識服務已連線" : "語音辨識服務已連線，部分族別暫時無法辨識");
    } else {
      notes.push("語音辨識即時清單暫時無法取得，改以內建對照表送出");
    }
  }
  const serviceNote = {
    compose: "每題都會把句子送去翻譯",
    oral: "口說先辨識；與教材字面一致時不另外翻譯",
    retell: "先辨識，再把聽到的句子翻成中文",
    reply: "先辨識，再判斷回答有沒有答到問句"
  };
  notes.push(serviceNote[mode]);
  // 健康狀態簡化顯示，移除工程字樣
  statusNote = notes.join("；");
  showStatus();
  updateStart();
}

ui.ethnicity.addEventListener("change", () => {
  resetQuiz();
  const choices = DIALECTS.filter((item) => item.ethnicity === ui.ethnicity.value);
  ui.dialect.innerHTML = `<option value="">請選擇語言別</option>${choices.map((item) => `<option value="${item.id}">${item.name}</option>`).join("")}`;
  ui.dialect.disabled = !choices.length;
  showStatus();
  updateStart();
});

ui.dialect.addEventListener("change", () => {
  resetQuiz();
  selectedDialect = dialectById(ui.dialect.value);
  showStatus();
  updateStart();
});

function showStatus() {
  const ethnicity = ui.ethnicity.value;
  if (needsAsr(mode) && ethnicity && !asrUsable(ethnicity)) {
    ui.api.textContent = `${ethnicity}目前無法使用語音辨識。`;
    ui.api.dataset.state = "fallback";
    return;
  }
  ui.api.textContent = statusNote;
  ui.api.dataset.state = "ok";
}

function updateStart() {
  const asrOk = !needsAsr(mode) || (ui.ethnicity.value && asrUsable(ui.ethnicity.value));
  ui.start.disabled = !selectedDialect || !asrOk;
}

ui.start.addEventListener("click", async () => {
  ui.start.disabled = true;
  try {
    const response = await fetch(`/data/klokah-junior/dialects/${selectedDialect.id}.json`);
    if (!response.ok) throw new Error("教材載入失敗");
    shard = await response.json();
    beginRound();
  } catch (error) {
    ui.api.textContent = `教材無法載入：${error.message}`;
    ui.api.dataset.state = "error";
    updateStart();
  }
});

ui.again.addEventListener("click", () => beginRound());

function beginRound() {
  recordingStore.clearAll();
  selfPlayback?.setSource(null);
  round = buildRound(shard, mode);
  tokenCounts = buildTokenCounts(round.map((item) => item.indigenousText));
  index = 0;
  results = [];
  states = [];
  if (!round.length) {
    ui.api.textContent = "這個語言別目前沒有可出的題。";
    updateStart();
    return;
  }
  ui.quiz.hidden = false;
  ui.report.hidden = true;
  showQuestion();
  ui.quiz.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
}

function saveCurrentDraft() {
  if (!round[index]) return;
  states[index] = {
    ...(states[index] || {}),
    typed: ui.answer ? ui.answer.value : ""
  };
}

function showQuestion() {
  const question = round[index];
  const savedState = states[index] || {};
  const savedRec = recordingStore.get(index);
  attempt += 1;
  pending = false;
  graded = Boolean(savedState.result);
  acceptRecording = false;
  ui.label.textContent = `${selectedDialect.ethnicity} · ${selectedDialect.name} · ${MODES[question.mode].title}`;
  ui.progress.textContent = `第 ${index + 1} / ${round.length} 題`;
  const [prompt, title] = TITLES[question.mode];
  ui.prompt.textContent = prompt;
  ui.questionTitle.textContent = title;
  hint.render({ chinese: question.chineseText, indigenous: question.indigenousText });
  setHidden(ui.compose, question.mode !== "compose");
  setHidden(ui.oral, question.mode !== "oral");
  setHidden(ui.audio, !needsAudio(question.mode));
  setHidden(ui.speech, !SPEECH.has(question.mode));
  setHidden(ui.submit, question.mode !== "compose");
  if (ui.answer) ui.answer.value = savedState.typed ?? "";
  if (ui.submit) {
    ui.submit.disabled = !ui.answer?.value.trim();
    ui.submit.textContent = "送出答案";
  }
  if (ui.answer) ui.answer.disabled = false;
  setHidden(ui.skipAudio, true);
  ui.result.hidden = true;
  if (ui.prev) {
    ui.prev.hidden = false;
    ui.prev.disabled = index <= 0;
  }
  ui.next.hidden = false;
  ui.next.textContent = index + 1 >= round.length ? "看本堂分數" : "下一題 →";
  recorder?.clear();
  selfPlayback?.setSource(savedRec?.url || null);
  selfPlayback?.setBusy(false);
  acceptRecording = SPEECH.has(question.mode);
  if (ui.record) {
    ui.record.disabled = !(supportsRecording() && asrUsable(selectedDialect.ethnicity));
    ui.recordLabel.textContent = savedRec ? "再錄一次" : "開始錄音";
    ui.time.textContent = "00:00";
    setState(savedRec ? "recorded" : "idle", savedRec ? "錄音完成" : undefined);
  }
  if (question.mode === "compose") {
    ui.meaning.textContent = question.chineseText;
    ui.answer.focus();
  }
  if (needsAudio(question.mode)) {
    ui.replay.textContent = question.mode === "reply" ? "播放問句" : "播放短句";
    prepareAudio(question.audioUrl);
    ui.replay.focus();
  }
  if (question.mode === "oral") {
    ui.image.src = question.imageSrc;
    ui.image.alt = `請用族語念出文字拼寫（${selectedDialect.name}）`;
    if (ui.questionText) ui.questionText.textContent = question.indigenousText;
    ui.record.focus();
  }
  if (savedState.result) {
    renderResultCard(savedState.result, Boolean(savedState.reveal));
  }
}

function prepareAudio(url) {
  ui.player.pause();
  ui.player.src = url;
  ui.audioState.textContent = "按播放聽短句";
  ui.audioState.dataset.state = "idle";
  ui.replay.disabled = !url;
}

ui.replay?.addEventListener("click", async () => {
  if (!ui.player.src) return;
  selfPlayback?.stop();
  ui.audioState.textContent = "播放中";
  ui.audioState.dataset.state = "playing";
  try {
    await ui.player.play();
  } catch {
    markAudioFailed();
  }
});

ui.player?.addEventListener("ended", () => {
  ui.audioState.textContent = "播放完畢，可以再聽一次";
  ui.audioState.dataset.state = "ended";
});

ui.player?.addEventListener("error", () => {
  if (ui.audio.hidden || !ui.player.src) return;
  markAudioFailed();
});

function markAudioFailed() {
  ui.audioState.textContent = "音檔無法播放";
  ui.audioState.dataset.state = "failed";
  ui.skipAudio.hidden = graded;
}

ui.answer?.addEventListener("input", () => {
  ui.submit.disabled = pending || !ui.answer.value.trim();
});

ui.record?.addEventListener("click", async () => {
  if (!recorder || pending || ui.record.disabled) return;
  if (recorder.recording) { recorder.stop(); return; }
  try {
    await recorder.start();
  } catch (error) {
    const denied = error?.name === "NotAllowedError";
    setState("failed", denied ? "沒有麥克風權限" : "找不到可用的麥克風");
  }
});

ui.submit?.addEventListener("click", () => {
  const question = round[index];
  if (!question || pending) return;
  if (question.mode === "compose") gradeCompose(ui.answer.value);
});

ui.skipAudio?.addEventListener("click", () => {
  if (pending) return;
  finish({ type: "unavailable", mode: round[index].mode }, false, attempt);
});

async function gradeCompose(answer) {
  const question = round[index];
  const current = attempt;
  if (!question || pending) return;
  pending = true;
  if (ui.submit) {
    ui.submit.disabled = true;
    ui.submit.textContent = "確認中，請稍候…";
  }
  if (ui.answer) ui.answer.disabled = true;
  const exact = exactMatch(answer, question.indigenousText, selectedDialect.ethnicity);
  const timeoutGuard = new Promise((_, reject) => setTimeout(() => reject(new Error("判定逾時，請重試")), 15000));
  try {
    const translation = await Promise.race([translateToZh(answer, selectedDialect.code), timeoutGuard]);
    const ruleVerdict = verdictFromTranslation({ exact, translation, chineseText: question.chineseText });
    let verdict = ruleVerdict;
    let verdictBy = null;
    let rationale = null;
    if (ruleVerdict === "retry") {
      // 樣板比對沒過，再用 AI 看「譯文是否表達了目標中文意思」；失敗維持 retry。
      setState("transcribing", "AI 判別中，請稍候");
      const ai = await judgeAiMeaning({ translation, targetChinese: question.chineseText });
      if (current !== attempt) return;
      if (ai.pass) {
        verdict = "semantic";
        verdictBy = "ai";
        rationale = ai.rationale ?? null;
      }
    }
    finish({
      type: verdict,
      translation,
      verdictBy,
      rationale,
      mode: "compose"
    }, true, current);
  } catch (error) {
    const timedOut = /逾時/.test(error?.message || "");
    finish({
      type: exact ? "exact" : "retry",
      mode: "compose",
      timeout: timedOut,
      fallbackNote: timedOut ? "判定逾時，請重試（已先改用教材字面比對）。" : "翻譯服務暫時連不上，已改用教材字面比對。"
    }, exact, current);
  }
}

async function gradeSpeech() {
  const question = round[index];
  const current = attempt;
  if (!question || pending) return;
  pending = true;
  setState("converting");
  let heard = "";
  try {
    const wav = await convertToAsrWav(recorder.blob);
    if (current !== attempt) return;
    setState("transcribing");
    const slowHint = setTimeout(() => setState("slow"), SLOW_HINT_AFTER_MS);
    try {
      heard = await transcribe(wav, selectedDialect.ethnicity, { unavailable: blocked });
    } finally {
      clearTimeout(slowHint);
    }
  } catch {
    finish({ type: "unavailable", heard, mode: question.mode }, question.mode !== "reply", current);
    return;
  }
  if (current !== attempt) return;
  if (question.mode === "reply") {
    try {
      const translation = await translateToZh(heard, selectedDialect.code);
      const judged = await activeSemanticJudge.judgeShortAnswer({
        questionChinese: question.chineseText,
        questionIndigenous: question.indigenousText,
        transcript: heard,
        translation,
        dialectCode: selectedDialect.code,
      });
      finish({
        type: replyVerdict(judged),
        heard,
        translation,
        rationale: judged.rationale,
        fallback: judged.fallback,
        mode: "reply"
      }, false, current);
    } catch {
      finish({ type: "unavailable", heard, mode: "reply" }, false, current);
    }
    return;
  }
  if (question.mode === "retell") {
    const exact = exactMatch(heard, question.indigenousText, selectedDialect.ethnicity);
    try {
      const translation = await translateToZh(heard, selectedDialect.code);
      const ruleVerdict = verdictFromTranslation({ exact, translation, chineseText: question.chineseText });
      let verdict = ruleVerdict;
      let verdictBy = null;
      let rationale = null;
      if (ruleVerdict === "retry") {
        // 樣板比對沒過，再用 AI 看「譯文是否轉述到原句意思」；失敗維持 retry。
        setState("transcribing", "AI 判別中，請稍候");
        const ai = await judgeAiMeaning({ translation, targetChinese: question.chineseText });
        if (current !== attempt) return;
        if (ai.pass) {
          verdict = "semantic";
          verdictBy = "ai";
          rationale = ai.rationale ?? null;
        }
      }
      finish({
        type: verdict,
        heard,
        translation,
        verdictBy,
        rationale,
        mode: "retell"
      }, true, current);
    } catch {
      finish({ type: exact ? "exact" : "unavailable", heard, mode: "retell" }, exact, current);
    }
    return;
  }
  const result = await judgeAnswer({
    answer: heard,
    question,
    translate: (text) => translateToZh(text, selectedDialect.code),
    ethnicity: selectedDialect.ethnicity,
    aiJudge: judgeAiMeaning,
    tokenCounts
  });
  finish({ ...result, heard, mode: "oral" }, true, current);
}

function renderResultCard(result, reveal) {
  ui.result.hidden = false;
  ui.result.dataset.state = result.type;
  const mark = (symbol, tone) => `<span class="result-mark result-mark--${tone}" aria-hidden="true">${symbol}</span>`;
  const headlines = {
    exact: [`${mark("○", "ok")}通過`, result.translation ? "字面與教材一致。下方是系統懂成的中文。" : "與教材字面一致，沒有呼叫翻譯。"],
    semantic: [`${mark("○", "ok")}通過`, "意思與教材相近。"],
    word: [`${mark("○", "ok")}通過`, "關鍵單字正確，教材完整句如下。"],
    retry: [`${mark("✕", "retry")}未過`, "這次和教材不相同。"],
    unavailable: ["不計分", result.timeout ? "判定逾時，請重試。" : "這題沒有完成判定，請稍後再試。"]
  };
  let [headline, detail] = headlines[result.type] || headlines.unavailable;
  if (result.fallbackNote) detail = result.fallbackNote;
  if (result.mode === "reply" && result.type === "semantic") [headline, detail] = [`${mark("○", "ok")}通過`, "有答到問句。"];
  if (result.mode === "reply" && result.type === "retry") [headline, detail] = [`${mark("✕", "retry")}未過`, "這次沒有答到問句。"];
  const question = round[index];
  const textbook = result.mode === "reply"
    ? `<dt>問句族語</dt><dd class="indigenous-text">${escapeHtml(question.indigenousText)}</dd><dt>問句中文</dt><dd>${escapeHtml(question.chineseText)}</dd>`
    : reveal && result.type !== "unavailable"
      ? `<dt>教材族語</dt><dd>${escapeHtml(question.indigenousText)}</dd><dt>教材中文</dt><dd>${escapeHtml(question.chineseText)}</dd>`
      : "";
  const heard = result.heard ? `<dt>辨識</dt><dd>${escapeHtml(result.heard)}</dd>` : "";
  const translation = result.translation ? `<dt>系統懂成</dt><dd>${escapeHtml(result.translation)}</dd>` : "";
  const rows = `${heard}${translation}${textbook}`;
  ui.result.innerHTML = `<strong>${headline}</strong><p>${detail}</p>${rows ? `<dl>${rows}</dl>` : ""}`;
}

function finish(result, reveal, current) {
  if (current !== attempt) return;
  pending = false;
  graded = true;
  if (ui.submit) {
    ui.submit.disabled = !ui.answer?.value.trim();
    ui.submit.textContent = "送出答案";
  }
  if (ui.answer) ui.answer.disabled = false;
  if (ui.record) {
    ui.record.disabled = !(supportsRecording() && asrUsable(selectedDialect?.ethnicity));
    ui.recordLabel.textContent = recordingStore.get(index) ? "再錄一次" : "開始錄音";
  }
  selfPlayback?.setBusy(false);
  setHidden(ui.skipAudio, true);
  hint.close();
  results[index] = result;
  states[index] = {
    ...(states[index] || {}),
    result,
    reveal,
    typed: ui.answer ? ui.answer.value : ""
  };
  renderResultCard(result, reveal);
  ui.next.hidden = false;
  ui.next.textContent = index + 1 >= round.length ? "看本堂分數" : "下一題 →";
}

ui.prev?.addEventListener("click", () => {
  if (index <= 0) return;
  saveCurrentDraft();
  index -= 1;
  showQuestion();
});

ui.next.addEventListener("click", () => {
  saveCurrentDraft();
  index += 1;
  if (index >= round.length) showReport();
  else showQuestion();
});

function showReport() {
  ui.player?.pause();
  selfPlayback?.stop();
  ui.quiz.hidden = true;
  ui.report.hidden = false;
  const settled = round.map((question, itemIndex) => results[itemIndex] ?? { type: "unavailable", unanswered: true, mode: question.mode });
  const summary = tally(settled);
  ui.score.textContent = scoreLabel(summary);
  ui.list.innerHTML = settled.map((result, itemIndex) => {
    const label = result.type === "exact" || result.type === "semantic" || result.type === "word" ? "通過" : result.type === "retry" ? "未過" : "不計分";
    return `<li><strong>第 ${itemIndex + 1} 題 · ${escapeHtml(MODES[result.mode].title)} · ${label}</strong><p>${escapeHtml(reportDetail(result))}</p></li>`;
  }).join("");
  ui.report.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
  updateStart();
}

function resetQuiz() {
  attempt += 1;
  acceptRecording = false;
  pending = false;
  graded = false;
  ui.player?.pause();
  selfPlayback?.setSource(null);
  recordingStore.clearAll();
  hint.close();
  selectedDialect = undefined;
  shard = undefined;
  round = [];
  tokenCounts = null;
  results = [];
  states = [];
  ui.quiz.hidden = true;
  ui.report.hidden = true;
  recorder?.clear();
}

window.addEventListener("pagehide", () => {
  ui.player?.pause();
  selfPlayback?.stop();
  recordingStore.clearAll();
  recorder?.clear();
});

export function boot(nextMode) {
  mode = Object.hasOwn(MODES, nextMode) ? nextMode : "compose";
  modeInfo = MODES[mode];
  init();
}
