// 十二年國教三個練習的共用流程：跟唸、發音練習、翻譯。
//
// 資料只在 data/twelve/；語音辨識、翻譯與 AI 判別沿用既有模組。
// 三個 app 的 index.html 共用同一組元素 ID，由 boot(activity) 決定顯示哪一種作答方式。

import { exactMatch, judgeAnswer } from "../basic-learning/body-parts-practice/core.mjs";
import { DIALECTS, ETHNICITIES, dialectById } from "../basic-learning/body-parts-practice/dialects.mjs";
import { ASR_MODELS, SLOW_HINT_AFTER_MS, asrModelFor, auditAsrModels } from "../basic-learning/body-parts-speaking/asr.mjs";
import { judgeAiMeaning } from "./semantic-meaning.mjs";
import {
  convertToAsrWav, createRecorder, fetchLiveAsrDialects,
  supportsRecording, transcribe, translateToZh
} from "../certification-mock/beginner-mock-exam/recorder.mjs";
import {
  reportDetail, scoreLabel, tally, verdictFromTranslation
} from "../classroom-quiz/meaning-sentence/core.mjs";
import { wireInputMode } from "./input-mode.mjs";
import { createRecordingStore, mountSelfPlayback } from "./question-session.mjs";
import {
  ACTIVITIES, ROUND_SIZE, buildRound, levelOptions, loadShard
} from "./twelve-data.mjs";

const $ = (selector) => document.querySelector(selector);

const session = {
  loadShard,
  buildRound,
  levelOptions,
  pageTitle: "十二年國教｜族語e樂園 AI 實驗室",
  heading: "十二年國教",
  mission: "",
  lead: "",
  unitLabel: null,
  emptyRound: "這個階級目前沒有可出的題。",
  fixedLevel: 0,
  pickLetter: false,
  letterImage: null,
  titles: null
};

let activity;
let info;
let selectedDialect;
let selectedLevel = 0;
let selectedLetter = 0;
let answerMode = "speech";
let shard;
let round = [];
let index = 0;
let results = [];
let states = [];
let pending = false;
let graded = false;
let attempt = 0;
let acceptRecording = false;
let blocked = new Set();
let statusNote = "正在確認語音辨識服務…";
let recorder = null;
let recordingStore = createRecordingStore();
let selfPlayback = null;
let pendingAudioUrl = null;
let loadToken = 0;
let inputModeControl = null;

const ui = {
  mission: $("#mission"), title: $("#page-title"), lead: $("#page-lead"),
  ethnicity: $("#ethnicity"), dialect: $("#dialect"), level: $("#level"), letters: $("#letter-cards"),
  start: $("#start"), api: $("#api-status"),
  quiz: $("#quiz"), label: $("#dialect-label"), progress: $("#progress"),
  prompt: $("#prompt"), questionTitle: $("#question-title"),
  questionText: $("#question-text"), questionSubtext: $("#question-subtext"),
  wordImage: $("#question-image"),
  audioPanel: $("#panel-audio"), replay: $("#replay"), audioState: $("#audio-state"), player: $("#player"),
  hintToggle: $("#hint-toggle"), hintPanel: $("#hint-panel"), hintLesson: $("#hint-lesson"),
  hintChinese: $("#hint-chinese"), hintIndigenous: $("#hint-indigenous"),
  inputModeToggle: $("#input-mode-toggle"),
  speech: $("#panel-speech"), record: $("#record"), recordLabel: $("#record-label"),
  listenSelf: $("#listen-self"), selfPlayer: $("#self-player"),
  recordState: $("#record-state"), recordTime: $("#record-time"), recordStateText: $("#record-state-text"),
  compose: $("#panel-compose"), answer: $("#answer"), submit: $("#submit"), submitRow: $("#submit-row"),
  skipAudio: $("#skip-audio"),
  result: $("#result"), prev: $("#prev"), next: $("#next"),
  report: $("#report"), score: $("#score-line"), list: $("#score-list"), again: $("#again")
};

const STATES = {
  idle: ["●", "尚未錄音"],
  recording: ["◉", "錄音中…再按一次停止"],
  recorded: ["■", "錄音完成"],
  converting: ["◐", "轉檔中…"],
  transcribing: ["◍", "辨識中，請稍候"],
  slow: ["◍", "辨識中，長句需要較久，請不要重新整理"],
  failed: ["△", "這次沒有完成判定"]
};

const TITLES = {
  retell: ["跟唸", "聽完後用族語再講一次"],
  pronounce: ["發音", "看族語文字，錄音念出來"],
  translateTyping: ["翻譯・打字", "看中文，用族語寫出來"],
  translateSpeech: ["翻譯・錄音", "看中文，用族語說出來"]
};

function setState(key, override) {
  const [icon, text] = STATES[key] || STATES.idle;
  ui.recordState.dataset.state = key;
  ui.recordState.querySelector(".record-state__icon").textContent = icon;
  ui.recordStateText.textContent = override || text;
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

function setHidden(element, hidden) {
  if (element) element.hidden = hidden;
}

function setHintOpen(open) {
  if (!ui.hintToggle || !ui.hintPanel) return;
  ui.hintPanel.hidden = !open;
  ui.hintToggle.setAttribute("aria-expanded", String(open));
  ui.hintToggle.textContent = open ? "收起提示" : "看提示";
}

function lessonLocator(question) {
  if (session.unitLabel) return session.unitLabel(question);
  return `第 ${question.level} 階第 ${question.lesson} 課`;
}

function renderHint(question) {
  if (!ui.hintPanel || !question) return;
  if (ui.hintLesson) {
    const lesson = lessonLocator(question);
    ui.hintLesson.textContent = !session.unitLabel && question.lessonTitleCh
      ? `${lesson}・${question.lessonTitleCh}`
      : lesson;
  }
  if (ui.hintChinese) ui.hintChinese.textContent = question.chineseText;
  if (ui.hintIndigenous) ui.hintIndigenous.textContent = question.indigenousText;
  setHintOpen(false);
}

function needsSpeech() {
  return activity !== "translate";
}

function asrUsable(ethnicity) {
  return Boolean(asrModelFor(ethnicity)) && !blocked.has(ethnicity);
}

function showStatus() {
  const ethnicity = ui.ethnicity.value;
  if (activity === "translate") {
    if (ethnicity && !supportsRecording()) {
      ui.api.textContent = "這個瀏覽器不支援錄音；翻譯請改用打字。";
      ui.api.dataset.state = "fallback";
      return;
    }
    if (ethnicity && !asrUsable(ethnicity)) {
      ui.api.textContent = `${ethnicity}目前沒有語音辨識模型；翻譯請改用打字。`;
      ui.api.dataset.state = "fallback";
      return;
    }
    ui.api.textContent = statusNote;
    ui.api.dataset.state = "ok";
    return;
  }
  if (!supportsRecording()) {
    ui.api.textContent = "這個瀏覽器不支援錄音，這個練習需要麥克風。";
    ui.api.dataset.state = "error";
    return;
  }
  if (ethnicity && !asrUsable(ethnicity)) {
    ui.api.textContent = `${ethnicity}目前無法使用語音辨識。`;
    ui.api.dataset.state = "fallback";
    return;
  }
  ui.api.textContent = statusNote;
  ui.api.dataset.state = "ok";
}

function updateStart() {
  const asrOk = !needsSpeech()
    || (supportsRecording() && Boolean(ui.ethnicity.value) && asrUsable(ui.ethnicity.value));
  const levelOk = session.pickLetter || selectedLevel || session.fixedLevel;
  const letterOk = !session.pickLetter || selectedLetter;
  ui.start.disabled = !selectedDialect || !levelOk || !letterOk || !asrOk;
}

function updateQuestionCopy(speech) {
  const key = activity === "translate" ? (speech ? "translateSpeech" : "translateTyping") : activity;
  const [prompt, title] = session.titles?.[key] || TITLES[key];
  ui.prompt.textContent = prompt;
  ui.questionTitle.textContent = title;
}

function applyTranslationMode({ focus = false } = {}) {
  if (activity !== "translate") return;
  const speech = answerMode === "speech";
  setHidden(ui.compose, speech);
  setHidden(ui.speech, !speech);
  setHidden(ui.submitRow, speech);
  if (ui.submit) ui.submit.disabled = speech || pending || !ui.answer.value.trim();
  if (speech) {
    ui.record.disabled = pending || !(supportsRecording() && asrUsable(selectedDialect?.ethnicity));
    if (focus) ui.record?.focus();
  } else if (focus) {
    ui.answer?.focus();
  }
  updateQuestionCopy(speech);
}

async function init() {
  info = ACTIVITIES[activity];
  document.title = session.pageTitle;
  ui.mission.textContent = session.mission || `${info.track} · MISSION ${info.mission}`;
  ui.title.textContent = session.heading;
  ui.lead.textContent = session.lead || info.lead;

  ui.ethnicity.insertAdjacentHTML("beforeend", ETHNICITIES.map((name) => `<option value="${name}">${name}</option>`).join(""));
  if (ui.level) {
    ui.level.insertAdjacentHTML("beforeend", session.levelOptions().map((item) => `<option value="${item.level}">${item.text}</option>`).join(""));
  }

  if (supportsRecording()) {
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
      onTick(seconds) { ui.recordTime.textContent = clock(seconds); }
    });
  }

  if (activity === "translate" && ui.inputModeToggle) {
    inputModeControl = wireInputMode({
      root: ui.quiz,
      toggle: ui.inputModeToggle,
      typePanel: ui.compose,
      voicePanel: ui.speech,
      initial: "voice",
      onModeChange(mode) {
        if (pending) return;
        answerMode = mode === "type" ? "typing" : "speech";
        acceptRecording = mode === "voice";
        if (mode === "type") {
          selfPlayback?.stop();
          recorder?.clear();
          ui.recordLabel.textContent = "開始錄音";
          ui.recordTime.textContent = "00:00";
          setState("idle");
          ui.record.disabled = true;
        } else {
          const savedRec = recordingStore.get(index);
          selfPlayback?.setSource(savedRec?.url || null);
          ui.recordLabel.textContent = savedRec ? "再錄一次" : "開始錄音";
          ui.record.disabled = !(supportsRecording() && asrUsable(selectedDialect?.ethnicity));
          setState(savedRec ? "recorded" : "idle", savedRec ? "錄音完成" : undefined);
        }
        applyTranslationMode({ focus: true });
      }
    });
  }

  await verifyServices();
}

async function verifyServices() {
  const notes = [];
  const live = await fetchLiveAsrDialects();
  if (live) {
    const audit = auditAsrModels(ASR_MODELS, live);
    blocked = new Set(audit.unavailable.map((item) => item.ethnicity));
    notes.push(audit.consistent ? "語音辨識服務已連線" : "語音辨識服務已連線，部分族別暫時無法辨識");
  } else {
    notes.push("語音辨識即時清單暫時無法取得，改以內建對照表送出");
  }
  if (activity === "retell") notes.push("先辨識，再把聽到的句子翻成中文");
  if (activity === "pronounce") notes.push("先辨識；與教材字面一致時不另外翻譯");
  if (activity === "translate") notes.push("打字會把句子送去翻譯；錄音先辨識再翻譯");
  notes.push("語意使用 vLLM AI 判別");
  if (!supportsRecording()) notes.push("這個瀏覽器不支援錄音，錄音模式無法使用");
  statusNote = notes.join("；");
  showStatus();
  updateStart();
}

ui.ethnicity.addEventListener("change", () => {
  resetQuiz();
  clearLetterCards();
  const choices = DIALECTS.filter((item) => item.ethnicity === ui.ethnicity.value);
  ui.dialect.innerHTML = `<option value="">請選擇語言別</option>${choices.map((item) => `<option value="${item.id}">${item.name}</option>`).join("")}`;
  ui.dialect.disabled = !choices.length;
  selectedDialect = undefined;
  showStatus();
  updateStart();
});

ui.dialect.addEventListener("change", () => {
  resetQuiz();
  selectedDialect = dialectById(ui.dialect.value);
  clearLetterCards();
  showStatus();
  updateStart();
  if (selectedDialect && session.pickLetter) loadLetters();
});

ui.letters?.addEventListener("click", (event) => {
  const card = event.target.closest(".letter-card");
  if (!card || !ui.letters.contains(card)) return;
  resetQuiz({ keepShard: true });
  selectedLetter = Number(card.dataset.letter) || 0;
  for (const button of ui.letters.querySelectorAll(".letter-card")) {
    const on = button === card;
    button.setAttribute("aria-pressed", String(on));
    button.classList.toggle("is-selected", on);
  }
  updateStart();
});

ui.level?.addEventListener("change", () => {
  resetQuiz();
  selectedLevel = Number(ui.level.value) || 0;
  showStatus();
  updateStart();
});

ui.start.addEventListener("click", async () => {
  if (shard && Number(shard.dialectId) === Number(selectedDialect.id)) {
    ui.api.textContent = statusNote;
    ui.api.dataset.state = "ok";
    beginRound();
    return;
  }
  const token = ++loadToken;
  ui.start.disabled = true;
  ui.api.textContent = "教材載入中…";
  ui.api.dataset.state = "ok";
  try {
    const loaded = await session.loadShard(selectedDialect.id);
    if (token !== loadToken) return;
    shard = loaded;
    ui.api.textContent = statusNote;
    ui.api.dataset.state = "ok";
    beginRound();
  } catch (error) {
    if (token !== loadToken) return;
    ui.api.textContent = `教材無法載入：${error.message}`;
    ui.api.dataset.state = "error";
    updateStart();
  }
});

ui.again.addEventListener("click", () => beginRound());

function beginRound() {
  recordingStore.clearAll();
  selfPlayback?.setSource(null);
  round = session.buildRound({
    shard,
    level: selectedLevel || session.fixedLevel,
    letter: selectedLetter,
    activity,
    size: ROUND_SIZE
  });
  index = 0;
  results = [];
  states = [];
  if (!round.length) {
    ui.api.textContent = session.emptyRound;
    ui.api.dataset.state = "fallback";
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
    typed: ui.answer ? ui.answer.value : "",
    answerMode,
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
  if (activity === "translate" && savedState.answerMode) {
    answerMode = savedState.answerMode;
  }

  ui.label.textContent = `${selectedDialect.ethnicity} · ${selectedDialect.name} · ${info.label} · ${lessonLocator(question)}`;
  ui.progress.textContent = `第 ${index + 1} / ${round.length} 題`;

  let speech = activity !== "translate";
  if (activity === "translate") {
    const speechAvailable = supportsRecording() && asrUsable(selectedDialect.ethnicity);
    const desired = speechAvailable && answerMode === "speech" ? "voice" : "type";
    answerMode = desired === "voice" ? "speech" : "typing";
    inputModeControl?.setMode(desired);
    if (ui.inputModeToggle) {
      ui.inputModeToggle.disabled = !speechAvailable;
      ui.inputModeToggle.setAttribute(
        "aria-label",
        speechAvailable
          ? answerMode === "speech" ? "目前錄音，按一下改為打字" : "目前打字，按一下改為錄音"
          : "此語言別沒有語音辨識，使用打字"
      );
    }
    speech = answerMode === "speech";
  }
  updateQuestionCopy(speech);
  renderHint(question);
  showWordImage(question);

  ui.questionText.hidden = activity === "retell";
  ui.questionSubtext.hidden = activity === "retell" || activity === "pronounce";
  if (activity === "pronounce") {
    ui.questionText.textContent = question.indigenousText;
    if (session.unitLabel) {
      ui.questionSubtext.hidden = false;
      ui.questionSubtext.textContent = session.unitLabel(question);
    }
  } else if (activity === "translate") {
    ui.questionText.textContent = question.chineseText;
    ui.questionSubtext.textContent = `第 ${question.level} 階第 ${question.lesson} 課・${question.lessonTitleCh}`;
  }

  setHidden(ui.compose, activity !== "translate" || speech);
  setHidden(ui.submitRow, activity !== "translate" || speech);
  setHidden(ui.speech, !speech);
  setHidden(ui.audioPanel, activity === "translate" || activity === "pronounce");
  ui.audioPanel.classList.remove("is-after-answer");
  setHidden(ui.skipAudio, true);
  ui.result.hidden = true;
  if (ui.prev) {
    ui.prev.hidden = false;
    ui.prev.disabled = index <= 0;
  }
  ui.next.hidden = false;
  ui.next.textContent = index + 1 >= round.length ? "看本堂結果" : "下一題 →";
  ui.result.innerHTML = "";
  if (ui.answer) ui.answer.value = savedState.typed ?? "";
  if (ui.submit) {
    ui.submit.disabled = !ui.answer?.value.trim();
    ui.submit.textContent = "送出答案";
  }
  if (activity === "translate") applyTranslationMode();

  recorder?.clear();
  selfPlayback?.setSource(savedRec?.url || null);
  selfPlayback?.setBusy(false);
  acceptRecording = speech;
  if (ui.record) {
    const waitAudio = speech && activity === "retell" && !savedRec && !savedState.playedRetellAudio;
    ui.record.disabled = waitAudio || !(supportsRecording() && asrUsable(selectedDialect.ethnicity));
    ui.recordLabel.textContent = savedRec ? "再錄一次" : "開始錄音";
    ui.recordTime.textContent = "00:00";
    setState(savedRec ? "recorded" : "idle", savedRec ? "錄音完成" : undefined);
  }

  prepareAudio(question.audioUrl);
  if (savedState.result) {
    renderResultCard(savedState.result, Boolean(savedState.reveal));
  }

  if (activity === "translate") {
    if (speech) ui.record?.focus();
    else ui.answer?.focus();
  } else if (activity === "pronounce") {
    ui.record?.focus();
  } else {
    ui.replay?.focus();
  }
}

function prepareAudio(url) {
  ui.player.pause();
  const deferAudio = activity === "translate" || activity === "pronounce";
  pendingAudioUrl = deferAudio ? (url || null) : null;
  if (deferAudio) {
    // 翻譯與發音練習在作答前不載入答案音檔，避免從網路預先取得教材句子或範例。
    ui.audioPanel.hidden = true;
    ui.audioPanel.classList.remove("is-after-answer");
    ui.player.removeAttribute("src");
    ui.player.load?.();
    ui.replay.disabled = true;
  } else {
    if (url) ui.player.src = url;
    else ui.player.removeAttribute("src");
    ui.player.load?.();
    ui.replay.disabled = !url;
  }
  ui.replay.textContent = activity === "retell" ? "播放短句" : activity === "pronounce" ? "播放範例" : "播放教材音檔";
  const messages = {
    retell: "按播放聽短句",
    pronounce: "作答後可播放範例",
    translate: "作答後可聽教材音檔"
  };
  ui.audioState.textContent = url ? messages[activity] : "本題沒有教材音檔";
  ui.audioState.dataset.state = "idle";
}

ui.replay.addEventListener("click", async () => {
  if (!ui.player.src) return;
  selfPlayback?.stop();
  try {
    await ui.player.play();
  } catch {
    markAudioFailed();
  }
});

ui.hintToggle?.addEventListener("click", () => {
  if (!ui.hintPanel) return;
  setHintOpen(ui.hintPanel.hidden);
});

ui.player.addEventListener("playing", () => {
  ui.audioState.textContent = "播放中…";
  ui.audioState.dataset.state = "playing";
});

ui.player.addEventListener("ended", () => {
  ui.audioState.textContent = graded ? "播放完畢" : "播放完畢，可以錄音";
  ui.audioState.dataset.state = "ended";
  if (activity === "retell") {
    states[index] = { ...(states[index] || {}), playedRetellAudio: true };
    if (!pending) ui.record.disabled = false;
  }
});

ui.player.addEventListener("error", () => {
  if (!ui.player.src) return;
  markAudioFailed();
});

function markAudioFailed() {
  ui.audioState.textContent = "音檔無法播放";
  ui.audioState.dataset.state = "failed";
  if (graded) return;
  if (activity === "retell") {
    ui.skipAudio.hidden = false;
  }
}

ui.skipAudio.addEventListener("click", () => {
  if (pending) return;
  finish({ type: "unavailable", mode: activity }, false, attempt);
});

ui.answer.addEventListener("input", () => {
  if (ui.submit) ui.submit.disabled = pending || !ui.answer.value.trim();
});

ui.answer.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    event.preventDefault();
    if (ui.submit && !ui.submit.disabled) ui.submit.click();
  }
});

ui.submit.addEventListener("click", () => {
  const question = round[index];
  if (!question || pending) return;
  if (activity === "translate" && answerMode === "typing") gradeTyping(ui.answer.value);
});

ui.record.addEventListener("click", async () => {
  if (!recorder || pending || ui.record.disabled) return;
  if (recorder.recording) {
    recorder.stop();
    return;
  }
  try {
    await recorder.start();
  } catch (error) {
    const denied = error?.name === "NotAllowedError";
    setState("failed", denied ? "沒有麥克風權限" : "找不到可用的麥克風");
  }
});

async function gradeSpeech() {
  const question = round[index];
  const current = attempt;
  if (!question || pending) return;
  pending = true;
  if (ui.inputModeToggle) ui.inputModeToggle.disabled = true;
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
    finish({ type: "unavailable", heard, mode: activity, inputMode: answerMode }, false, current);
    return;
  }
  if (current !== attempt) return;

  if (activity === "retell") {
    const exact = exactMatch(heard, question.indigenousText, selectedDialect.ethnicity);
    try {
      const translation = await translateToZh(heard, selectedDialect.code);
      const ruleVerdict = verdictFromTranslation({ exact, translation, chineseText: question.chineseText });
      let verdict = ruleVerdict;
      let verdictBy = null;
      let rationale = null;
      if (ruleVerdict === "retry") {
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
        type: verdict, heard, translation, verdictBy, rationale,
        mode: activity, inputMode: answerMode
      }, true, current);
    } catch {
      finish({ type: exact ? "exact" : "unavailable", heard, mode: activity, inputMode: answerMode }, exact, current);
    }
    return;
  }

  try {
    const result = await judgeAnswer({
      answer: heard,
      question,
      translate: (text) => translateToZh(text, selectedDialect.code),
      ethnicity: selectedDialect.ethnicity,
      aiJudge: judgeAiMeaning
    });
    finish({ ...result, heard, mode: activity, inputMode: answerMode }, true, current);
  } catch {
    finish({ type: "unavailable", heard, mode: activity, inputMode: answerMode }, false, current);
  }
}

async function gradeTyping(answer) {
  const question = round[index];
  const current = attempt;
  if (!question || pending) return;
  const exact = exactMatch(answer, question.indigenousText, selectedDialect.ethnicity);
  pending = true;
  if (ui.inputModeToggle) ui.inputModeToggle.disabled = true;
  if (ui.submit) {
    ui.submit.disabled = true;
    ui.submit.textContent = "判定中…";
  }
  try {
    const translation = await translateToZh(answer, selectedDialect.code);
    const ruleVerdict = verdictFromTranslation({ exact, translation, chineseText: question.chineseText });
    let verdict = ruleVerdict;
    let verdictBy = null;
    let rationale = null;
    if (ruleVerdict === "retry") {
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
      type: verdict, translation, verdictBy, rationale,
      mode: activity, inputMode: answerMode
    }, true, current);
  } catch {
    finish({ type: exact ? "exact" : "unavailable", mode: activity, inputMode: answerMode }, exact, current);
  }
}

function renderResultCard(result, reveal) {
  setHintOpen(false);
  ui.result.hidden = false;
  ui.result.dataset.state = result.type;
  const headlines = {
    exact: ["通過", "與教材字面一致。"],
    semantic: ["通過", "意思與教材相近。"],
    retry: ["未過", "這次和教材不相同。"],
    unavailable: ["不計分", "這題沒有完成判定，請稍後再試。"]
  };
  const [headline, detail] = headlines[result.type] || headlines.unavailable;
  const question = round[index];
  const textbook = reveal && result.type !== "unavailable"
    ? `<dt>教材族語</dt><dd>${escapeHtml(question.indigenousText)}</dd>` +
      `<dt>教材中文</dt><dd>${escapeHtml(question.chineseText)}</dd>` +
      `<dt>課別</dt><dd>第 ${question.level} 階第 ${question.lesson} 課・${escapeHtml(question.lessonTitleCh)}</dd>`
    : "";
  const heard = result.heard ? `<dt>辨識</dt><dd>${escapeHtml(result.heard)}</dd>` : "";
  const translation = result.translation ? `<dt>系統懂成</dt><dd>${escapeHtml(result.translation)}</dd>` : "";
  const rationale = result.rationale ? `<p class="judge-rationale">${escapeHtml(result.rationale)}</p>` : "";
  ui.result.innerHTML = `<strong>${headline}</strong><p>${detail}</p>${rationale}${heard || translation || textbook ? `<dl>${heard}${translation}${textbook}</dl>` : ""}`;

  if (activity === "translate" || activity === "pronounce") {
    ui.audioPanel.hidden = false;
    ui.audioPanel.classList.add("is-after-answer");
    if (pendingAudioUrl) {
      ui.player.src = pendingAudioUrl;
      ui.player.load?.();
    }
    ui.replay.disabled = !pendingAudioUrl;
    ui.audioState.textContent = pendingAudioUrl
      ? activity === "pronounce" ? "可播放教材範例" : "可播放教材音檔"
      : "本題沒有教材音檔";
    ui.audioState.dataset.state = "idle";
  } else if (ui.audioState.dataset.state === "ended") {
    ui.audioState.textContent = "播放完畢";
  }
}

function finish(result, reveal, current) {
  if (current !== attempt) return;
  pending = false;
  graded = true;
  if (ui.submit) {
    ui.submit.disabled = !ui.answer?.value.trim();
    ui.submit.textContent = "送出答案";
  }
  if (ui.record) {
    const canRecord = supportsRecording() && asrUsable(selectedDialect?.ethnicity);
    ui.record.disabled = !canRecord;
    ui.recordLabel.textContent = recordingStore.get(index) ? "再錄一次" : "開始錄音";
  }
  selfPlayback?.setBusy(false);
  if (ui.inputModeToggle) {
    ui.inputModeToggle.disabled = !(supportsRecording() && asrUsable(selectedDialect?.ethnicity));
  }
  setHidden(ui.skipAudio, true);
  results[index] = result;
  states[index] = {
    ...(states[index] || {}),
    result,
    reveal,
    typed: ui.answer ? ui.answer.value : "",
    answerMode,
    playedRetellAudio: true
  };
  renderResultCard(result, reveal);
  ui.next.hidden = false;
  ui.next.textContent = index + 1 >= round.length ? "看本堂結果" : "下一題 →";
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

function showWordImage(question) {
  if (!ui.wordImage) return;
  const image = ui.wordImage.querySelector("img");
  if (!question?.imageUrl) {
    ui.wordImage.hidden = true;
    image?.removeAttribute("src");
    return;
  }
  ui.wordImage.hidden = false;
  image.alt = "例詞圖片";
  image.src = question.imageUrl;
}

ui.wordImage?.querySelector("img")?.addEventListener("error", () => {
  ui.wordImage.hidden = true;
});

function showReport() {
  ui.player.pause();
  selfPlayback?.stop();
  ui.quiz.hidden = true;
  ui.report.hidden = false;
  const settled = round.map((_, itemIndex) => results[itemIndex] ?? { type: "unavailable", unanswered: true });
  const summary = tally(settled);
  ui.score.textContent = scoreLabel(summary);
  ui.list.innerHTML = settled.map((result, itemIndex) => {
    const label = result.type === "exact" || result.type === "semantic"
      ? "通過"
      : result.type === "retry"
        ? "未過"
        : "不計分";
    return `<li><strong>第 ${itemIndex + 1} 題 · ${label}</strong><p>${escapeHtml(reportDetail(result))}</p></li>`;
  }).join("");
  ui.report.scrollIntoView({ behavior: reduced() ? "auto" : "smooth" });
  updateStart();
}

function clearLetterCards() {
  selectedLetter = 0;
  if (!ui.letters) return;
  ui.letters.hidden = true;
  ui.letters.replaceChildren();
}

function renderLetterCards(loaded) {
  const lessons = loaded?.levels?.[0]?.lessons ?? [];
  ui.letters.replaceChildren();
  for (const lesson of lessons) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "letter-card";
    button.dataset.letter = String(lesson.lesson);
    button.setAttribute("aria-pressed", "false");
    button.setAttribute("aria-label", lesson.titleCh || `字母 ${lesson.title}`);
    const image = document.createElement("img");
    image.alt = "";
    image.src = session.letterImage(loaded.dialectId, lesson.lesson);
    const symbol = document.createElement("span");
    symbol.className = "letter-card__symbol";
    symbol.hidden = true;
    symbol.textContent = lesson.title;
    image.addEventListener("error", () => {
      image.hidden = true;
      symbol.hidden = false;
    });
    button.append(image, symbol);
    ui.letters.append(button);
  }
  ui.letters.hidden = lessons.length === 0;
}

async function loadLetters() {
  const token = ++loadToken;
  ui.api.textContent = "字母載入中…";
  ui.api.dataset.state = "ok";
  try {
    const loaded = await session.loadShard(selectedDialect.id);
    if (token !== loadToken) return;
    shard = loaded;
    renderLetterCards(loaded);
    ui.api.textContent = statusNote;
    ui.api.dataset.state = "ok";
  } catch (error) {
    if (token !== loadToken) return;
    ui.api.textContent = `教材無法載入：${error.message}`;
    ui.api.dataset.state = "error";
  }
  updateStart();
}

function resetQuiz({ keepShard = false } = {}) {
  attempt += 1;
  if (!keepShard) loadToken += 1;
  acceptRecording = false;
  pending = false;
  graded = false;
  ui.player.pause();
  ui.player.removeAttribute("src");
  pendingAudioUrl = null;
  selfPlayback?.setSource(null);
  recordingStore.clearAll();
  ui.quiz.hidden = true;
  ui.report.hidden = true;
  if (ui.wordImage) {
    ui.wordImage.hidden = true;
    ui.wordImage.querySelector("img")?.removeAttribute("src");
  }
  ui.result.hidden = true;
  setHintOpen(false);
  if (ui.prev) ui.prev.disabled = true;
  ui.next.hidden = false;
  ui.result.innerHTML = "";
  round = [];
  results = [];
  states = [];
  index = 0;
  if (!keepShard) shard = undefined;
  recorder?.clear();
}

window.addEventListener("pagehide", () => {
  ui.player.pause();
  selfPlayback?.stop();
  recordingStore.clearAll();
  recorder?.clear();
});

export function boot(nextActivity, options = {}) {
  activity = Object.hasOwn(ACTIVITIES, nextActivity) ? nextActivity : "retell";
  Object.assign(session, options);
  if (session.fixedLevel) selectedLevel = Number(session.fixedLevel);
  answerMode = "speech";
  init().catch((error) => {
    ui.api.textContent = `初始化失敗：${error.message}`;
    ui.api.dataset.state = "error";
  });
}
