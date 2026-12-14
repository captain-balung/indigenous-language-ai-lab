/**
 * 練習／測驗共用的單輪題序歷史、記憶體內錄音保存與「聽自己的錄音」播放控制器。
 * 不使用任何瀏覽器持久化儲存（localStorage／sessionStorage／indexedDB）。
 */

import { createQuestionDeck } from "../basic-learning/body-parts-practice/core.mjs";

const SELF_IDLE_LABEL = "聽自己的錄音";
const SELF_PLAYING_LABEL = "停止播放錄音";

/**
 * 支援自由「上一題／下一題」跳轉的題庫歷史包裝。
 * 未訪問過的索引向底層洗牌牌堆抽新題；已看過的索引原題保留，可隨時往回跳。
 */
export function createRoundHistory(records, random = Math.random) {
  const deck = createQuestionDeck(records, random);
  const items = [];

  return {
    ensure(targetIndex) {
      const idx = Math.max(0, Math.floor(Number(targetIndex) || 0));
      while (items.length <= idx) {
        items.push(deck.next());
      }
      return items[idx];
    },
    get(targetIndex) {
      return items[targetIndex] ?? null;
    },
    get length() {
      return items.length;
    },
    reset() {
      items.length = 0;
      deck.reset();
    },
  };
}

function safeRevoke(url) {
  if (typeof url === "string" && url && typeof URL?.revokeObjectURL === "function") {
    try { URL.revokeObjectURL(url); } catch { /* 早已釋放 */ }
  }
}

/** 依題目索引／鍵值保存錄音 Blob 與 Object URL，覆蓋或清空時自動釋放。 */
export function createRecordingStore() {
  const store = new Map();

  return {
    set(key, blob) {
      const prev = store.get(key);
      if (prev?.url) safeRevoke(prev.url);
      if (!blob) {
        store.delete(key);
        return null;
      }
      const url = typeof URL?.createObjectURL === "function" ? URL.createObjectURL(blob) : null;
      const entry = { blob, url };
      store.set(key, entry);
      return entry;
    },
    get(key) {
      return store.get(key) ?? null;
    },
    clear(key) {
      const prev = store.get(key);
      if (prev?.url) safeRevoke(prev.url);
      store.delete(key);
    },
    clearAll() {
      for (const entry of store.values()) {
        if (entry?.url) safeRevoke(entry.url);
      }
      store.clear();
    },
  };
}

/**
 * 綁定（或補掛）「聽自己的錄音」按鈕與 <audio> 播放狀態。
 * @param {object} [options]
 * @param {HTMLElement|null} [options.container] 錄音區容器（找不到 #listen-self 時自動插入）
 * @param {HTMLButtonElement|null} [options.button]
 * @param {HTMLAudioElement|null} [options.audioEl]
 * @param {() => void} [options.onBeforePlay] 開始播放前呼叫（例如先暫停題目／範例音檔）
 */
export function mountSelfPlayback({ container = null, button = null, audioEl = null, onBeforePlay } = {}) {
  let btn = button ?? container?.querySelector?.("#listen-self") ?? null;
  let audio = audioEl ?? container?.querySelector?.("#self-player") ?? null;

  if (!btn && container && typeof document?.createElement === "function") {
    btn = document.createElement("button");
    btn.id = "listen-self";
    btn.type = "button";
    btn.className = "self-play-btn";
    btn.hidden = true;
    btn.textContent = SELF_IDLE_LABEL;
    const recorderRow = container.querySelector(".recorder");
    if (recorderRow) recorderRow.appendChild(btn);
    else container.appendChild(btn);
  }

  if (!audio && typeof document?.createElement === "function") {
    audio = document.createElement("audio");
    audio.id = "self-player";
    audio.hidden = true;
    (container ?? btn?.parentElement ?? document.body)?.appendChild(audio);
  }

  let currentUrl = null;
  let busy = false;

  const resetLabel = (label = SELF_IDLE_LABEL) => {
    if (!btn) return;
    btn.textContent = label;
    delete btn.dataset.playing;
    btn.setAttribute("aria-pressed", "false");
  };

  const stop = () => {
    if (audio) {
      audio.pause();
      audio.removeAttribute("src");
      audio.load?.();
    }
    resetLabel();
  };

  const syncDisabled = () => {
    if (!btn) return;
    btn.hidden = !currentUrl;
    btn.disabled = !currentUrl || busy;
  };

  if (btn && audio && btn.dataset.selfPlaybackBound !== "1") {
    btn.dataset.selfPlaybackBound = "1";
    btn.addEventListener("click", () => {
      if (!currentUrl || busy) return;
      if (!audio.paused && audio.getAttribute("src")) {
        stop();
        return;
      }
      onBeforePlay?.();
      audio.src = currentUrl;
      btn.textContent = SELF_PLAYING_LABEL;
      btn.dataset.playing = "true";
      btn.setAttribute("aria-pressed", "true");
      const play = audio.play?.();
      if (play && typeof play.catch === "function") {
        play.catch(() => {
          if (audio.getAttribute("src")) {
            stop();
            if (btn) btn.textContent = "無法播放錄音";
          }
        });
      }
    });

    audio.addEventListener("ended", () => resetLabel());
    audio.addEventListener("error", () => {
      if (audio.getAttribute("src")) resetLabel("無法播放錄音");
    });
  }

  return {
    button: btn,
    audio,
    setSource(url) {
      if (url !== currentUrl) stop();
      currentUrl = url || null;
      syncDisabled();
    },
    setBusy(nextBusy) {
      busy = Boolean(nextBusy);
      if (busy) stop();
      syncDisabled();
    },
    stop,
    get url() {
      return currentUrl;
    },
  };
}
