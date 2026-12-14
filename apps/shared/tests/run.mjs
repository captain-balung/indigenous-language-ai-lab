import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { complete, DEFAULT_LLM_MODEL, isLlmTransportFailure, LLM_COMPLETE_PATH } from "../llm-complete.mjs";
import { createResilientSemanticJudge } from "../resilient-semantic-judge.mjs";
import { wireInputMode } from "../input-mode.mjs";
import { matchPictureTalkReference, scorePictureTalkHeuristic } from "../picture-talk-references.mjs";
import { createRecordingStore, createRoundHistory } from "../question-session.mjs";
import {
  createHeuristicSemanticJudge,
  createLlmSemanticJudge,
} from "../../certification-mock/beginner-mock-exam/semantic-judge.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
assert.ok(fs.existsSync(path.join(root, "apps/shared/input-mode.mjs")));
assert.ok(fs.existsSync(path.join(root, "api/llm-complete.mjs")));
assert.ok(fs.existsSync(path.join(root, ".env.example")));
assert.match(
  fs.readFileSync(path.join(root, "apps/basic-learning/body-parts-practice/styles.css"), "utf8"),
  /\.record-state\[data-state=["']?idle["']?\]\s*\{[^}]*display\s*:\s*none/,
);
assert.equal(DEFAULT_LLM_MODEL, "google/gemma-4-26B-A4B-it");
assert.equal(LLM_COMPLETE_PATH, "/api/llm-complete");

assert.ok(isLlmTransportFailure("未設定 LLM_BASE_URL"));
assert.ok(isLlmTransportFailure("LLM proxy 逾時"));
assert.ok(isLlmTransportFailure("LLM 請求失敗：HTTP 502"));
assert.ok(!isLlmTransportFailure("回答與問句無關"));
assert.ok(!isLlmTransportFailure("沒有譯文"));

await assert.rejects(
  () => complete({ system: "", user: "hi" }),
  /system/,
);

const resilient = createResilientSemanticJudge({
  createLlm: createLlmSemanticJudge,
  createHeuristic: createHeuristicSemanticJudge,
  model: "mock",
  complete: async () => { throw new Error("未設定 LLM_BASE_URL"); },
});
const short = await resilient.judgeShortAnswer({
  questionChinese: "你好嗎？",
  translation: "很好",
  transcript: "x",
});
assert.equal(short.verdict, "reasonable");
assert.equal(short.fallback, "heuristic");

const llm = createLlmSemanticJudge({
  model: "mock",
  complete: async ({ system, user }) => {
    assert.ok(system.includes("簡答題"));
    assert.ok(user.includes("中文譯文"));
    return '{"verdict":"unreasonable","points":0,"rationale":"複誦問句"}';
  },
});
assert.equal(
  (await llm.judgeShortAnswer({ questionChinese: "你好嗎？", translation: "你好嗎", transcript: "x" })).verdict,
  "unreasonable",
);

{
  const toggle = {
    dataset: {},
    setAttribute() {},
    innerHTML: "",
    addEventListener(_type, fn) { this._click = fn; }
  };
  const typePanel = { hidden: false };
  const voicePanel = { hidden: true };
  const host = { dataset: {} };
  let changed = null;
  const api = wireInputMode({
    root: host,
    toggle,
    typePanel,
    voicePanel,
    onModeChange(mode) { changed = mode; }
  });
  assert.equal(api.mode(), "voice");
  assert.equal(typePanel.hidden, true);
  assert.equal(voicePanel.hidden, false);
  assert.equal(host.dataset.inputMode, "voice");
  assert.equal(toggle.dataset.mode, "voice");
  assert.equal((toggle.innerHTML.match(/<svg/g) || []).length, 2);
  assert.ok(!toggle.innerHTML.includes("錄音") && !toggle.innerHTML.includes("打字"));
  assert.match(toggle.innerHTML, /input-mode-toggle__thumb/);
  toggle._click();
  assert.equal(api.mode(), "type");
  assert.equal(changed, "type");
  assert.equal(toggle.dataset.mode, "type");
  assert.equal(typePanel.hidden, false);
  assert.equal(voicePanel.hidden, true);
  assert.match(toggle.innerHTML, /svg/i);
}

await import("./twelve-data.test.mjs");

/* ───── 看圖回答 per-image 參考答案組：先比對，不同才進 LLM ───── */
{
  const boyFishingUrl = ["https://klokah.tw/extension/sp_junior/graphics_100x100/pictureTalk/1_4.png"];
  const hit = matchPictureTalkReference({ translation: "有個小男孩在畫魚", imageUrls: boyFishingUrl });
  assert.equal(hit.matched, true, "小男孩在畫魚應直接命中 1_4.png 參考描述組");
  assert.equal(hit.points, 10);

  const hitDraw = matchPictureTalkReference({ translation: "男孩子正在畫圖", imageUrls: boyFishingUrl });
  assert.equal(hitDraw.matched, true);

  assert.equal(
    matchPictureTalkReference({
      translation: "兩個男孩在看書",
      imageUrls: ["https://klokah.tw/extension/sp_junior/graphics_100x100/pictureTalk/1_3.png"],
    }).matched,
    true,
  );
  assert.equal(
    matchPictureTalkReference({
      translation: "男人在爬山",
      imageUrls: ["https://klokah.tw/extension/sp_junior/graphics_100x100/pictureTalk/1_2.png"],
    }).matched,
    true,
  );
  assert.equal(
    matchPictureTalkReference({
      translation: "小男孩在跳舞",
      imageUrls: ["https://klokah.tw/extension/sp_junior/graphics_100x100/pictureTalk/1_1.png"],
    }).matched,
    true,
  );
  assert.equal(
    matchPictureTalkReference({
      translation: "老師和同學在教室唱歌",
      imageUrls: ["https://klokah.tw/extension/sp_senior/graphics_100x100/pictureTalk/1.png"],
    }).matched,
    true,
  );
  assert.equal(
    matchPictureTalkReference({
      translation: "學生走路上學",
      imageUrls: ["https://klokah.tw/extension/sp_senior/graphics_100x100/pictureTalk/2.png"],
    }).matched,
    true,
  );

  // 無關內容與只提名詞不能誤放行
  assert.equal(
    matchPictureTalkReference({ translation: "今天天氣很好我去買水果", imageUrls: boyFishingUrl }).matched,
    false,
  );
  assert.equal(
    matchPictureTalkReference({ translation: "這是魚", imageUrls: boyFishingUrl }).matched,
    false,
  );

  let llmCalls = 0;
  const judge = createLlmSemanticJudge({
    model: "mock",
    complete: async ({ system, user }) => {
      llmCalls += 1;
      assert.ok(user.includes("圖片內容與可接受描述"));
      assert.ok(system.includes("第三人稱"));
      return '{"points":2,"rationale":"與圖片不符"}';
    },
  });
  const direct = await judge.scorePictureTalk({
    tip: "我喜歡的活動",
    referenceChinese: "我喜歡去學校，學畫畫、讀書、唱歌、跳舞。",
    translation: "有個小男孩在畫魚",
    imageUrls: boyFishingUrl,
  });
  assert.equal(direct.points, 10);
  assert.equal(llmCalls, 0, "標準組已命中時不必再等 LLM");

  const different = await judge.scorePictureTalk({
    tip: "我喜歡的活動",
    referenceChinese: "我喜歡去學校，學畫畫、讀書、唱歌、跳舞。",
    translation: "他在游泳",
    imageUrls: boyFishingUrl,
  });
  assert.equal(llmCalls, 1, "與標準組明顯不同時才交給 AI 判斷");
  assert.equal(different.points, 2);

  const fallbackScore = scorePictureTalkHeuristic("有個小男孩在畫魚", "我喜歡去學校，學畫畫", { imageUrls: boyFishingUrl });
  assert.equal(fallbackScore.points, 10);
}

/* ───── 共用題序歷史、記憶體錄音存放、全站按鈕範圍檢查 ───── */
{
  const items = [{ id: 1 }, { id: 2 }, { id: 3 }];
  const hist = createRoundHistory(items, () => 0.4);
  const first = hist.ensure(0);
  const second = hist.ensure(1);
  assert.notEqual(first.id, second.id);
  assert.equal(hist.ensure(0).id, first.id, "回到上一題必須取回同一題");

  const store = createRecordingStore();
  store.set(0, new Blob(["audio"], { type: "audio/webm" }));
  assert.ok(store.get(0));
  assert.ok(String(store.get(0).url).startsWith("blob:"));
  store.clear(0);
  assert.equal(store.get(0), null);

  const navPages = [
    "apps/basic-learning/alphabet-listen-retell/index.html",
    "apps/basic-learning/twelve-listen-retell/index.html",
    "apps/basic-learning/body-parts-speaking/index.html",
    "apps/basic-learning/qa-practice/index.html",
    "apps/basic-learning/describe-practice/index.html",
    "apps/basic-learning/body-parts-practice/index.html",
    "apps/basic-learning/listen-practice/index.html",
    "apps/classroom-quiz/alphabet-pronunciation/index.html",
    "apps/classroom-quiz/twelve-pronunciation/index.html",
    "apps/classroom-quiz/twelve-translation/index.html",
    "apps/classroom-quiz/listen-retell/index.html",
    "apps/classroom-quiz/picture-speaking-quiz/index.html",
    "apps/classroom-quiz/question-reply/index.html",
    "apps/classroom-quiz/meaning-sentence/index.html",
    "apps/classroom-quiz/picture-quiz/index.html",
  ];
  for (const rel of navPages) {
    const html = fs.readFileSync(path.join(root, rel), "utf8");
    assert.ok(html.includes('id="prev"') && html.includes('id="next"'), `${rel} 必須有上一題與下一題按鈕`);
    if (html.includes('id="record"')) {
      assert.ok(html.includes('id="listen-self"'), `${rel} 錄音頁必須有聽自己錄音按鈕`);
    }
  }

  for (const mockRel of [
    "apps/certification-mock/beginner-mock-exam",
    "apps/certification-mock/intermediate-mock-exam",
  ]) {
    const mockHtml = fs.readFileSync(path.join(root, mockRel, "index.html"), "utf8");
    const mockJs = fs.readFileSync(path.join(root, mockRel, "app.mjs"), "utf8");
    assert.ok(!mockHtml.includes('id="listen-self"') && !mockJs.includes("再錄一次"), `${mockRel} 認證模擬不得加再錄與作答中試聽`);
  }
}

console.log("PASS: shared llm-complete + resilient semantic judge + picture references + session nav + twelve data");
