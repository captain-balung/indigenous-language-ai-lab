import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { semanticMatch } from "../../body-parts-practice/core.mjs";
import { LEVELS, describeCaption, pictureTalkRecords, singleImageTurns } from "../core.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const stripComments = (source) => source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");

const page = read("apps/basic-learning/describe-practice/index.html");
const appSource = read("apps/basic-learning/describe-practice/app.mjs");
const appCode = stripComments(appSource);

assert.ok(page.includes('lang="zh-Hant"'));
assert.ok(page.includes("看圖描述"));
assert.ok(page.includes('class="task-brief"') && page.includes("怎麼玩"));
assert.ok(page.includes("用自己的話描述這張圖"));
assert.ok(page.includes("一次看一張圖"));
assert.ok(appCode.includes("singleImageTurns"));
assert.ok(page.includes('id="picture-grid"'));
assert.ok(page.includes('class="hint-toggle"') && page.includes('aria-expanded="false"') && page.includes('aria-controls="hint-panel"'), "看圖描述需有預設收合的看提示");
assert.ok(page.includes('id="hint-panel" class="sentence-hint" hidden'));
assert.ok(page.includes('data-hint="tip"') && page.includes('data-hint="chinese"'), "提示需提供中文提示與教材中文");
assert.ok(page.includes('data-hint="indigenous"'), "提示需提供教材族語");
assert.ok(page.includes('id="hint-panel"') && page.indexOf('id="hint-panel"') < page.indexOf('id="replay"'), "範例音檔必須放在提示區內");
assert.ok(page.includes("播放範例"));
assert.ok(appCode.includes("createHintPanel") && appCode.includes("hint.render") && appCode.includes("hint.close"));
assert.ok(/function renderResult[\s\S]*?hint\.close\(\)/.test(appCode), "送出後提示需自動收合");
assert.ok(appCode.includes("ui.replay.addEventListener") && appCode.includes("question.audioUrl"), "提示音檔必須由使用者按播放");
assert.ok(page.includes("初級看圖說話") || page.includes("看圖說話"));
assert.ok(page.includes("看圖表達"));
assert.ok(page.includes('id="answer"'));
assert.ok(!page.includes('id="question-image"'));
assert.ok(page.includes('href="/apps/basic-learning/body-parts-practice/styles.css"'));
assert.ok(page.includes('href="/apps/basic-learning/describe-practice/styles.css"'));
assert.ok(page.includes('src="/apps/basic-learning/describe-practice/app.mjs"'));
assert.ok(!page.includes('href="styles.css"'));
assert.ok(!page.includes("對方會看到你的 IP"));
assert.ok(page.includes("CC BY-NC-SA 4.0"));
assert.ok(page.includes('id="input-mode-toggle"') && page.includes('id="input-type"') && page.includes('id="input-voice"'));
assert.ok(page.includes("語音錄完會自動送出"));
assert.ok(appCode.includes("wireInputMode"));
assert.ok(/state === "recorded"[\s\S]*?runFlow\(\)/.test(appCode), "語音停錄後必須自動送出");
assert.ok(/mode\(\) === "voice"[\s\S]*?ui\.submit\.hidden = true/.test(appCode), "語音模式必須隱藏送出鈕");
assert.ok(appCode.includes("semanticMatch"));
assert.ok(appCode.includes("activeSemanticJudge") || appCode.includes("scorePictureTalk"));
assert.ok(appCode.includes("pictureTalkRecords"));
assert.ok(appCode.includes("transcribe"));
assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(appCode), "不得寫入瀏覽器儲存");
assert.ok(!/[\u{1F300}-\u{1FAFF}]/u.test(page + appSource), "介面不得使用 emoji");
assert.ok(appCode.includes("prefers-reduced-motion"));

assert.equal(LEVELS.length, 2);
const junior1 = JSON.parse(read("data/klokah-junior/dialects/1.json"));
const senior1 = JSON.parse(read("data/klokah-senior/dialects/1.json"));
const pools = pictureTalkRecords(junior1, senior1);
assert.equal(pools.beginner.length, 1);
assert.equal(pools.beginner[0].imageUrls.length, 4);
assert.ok(pools.beginner[0].imageUrls.every((url) => url.includes("/pictureTalk/")));
assert.ok(pools.beginner[0].indigenousText);
assert.ok(pools.beginner[0].audioUrl.includes("pictureTalk"));
assert.equal(pools.intermediate.length, 2);
assert.ok(pools.intermediate.every((item) => item.indigenousText && item.audioUrl));
assert.equal(pools.intermediate[0].imageUrls.length, 1);
assert.ok(pools.intermediate[0].imageUrls[0].includes("/sp_senior/"));
const turns = singleImageTurns(pools.beginner);
assert.equal(turns.length, 4);
assert.ok(turns.every((item) => item.imageUrls.length === 1));
assert.equal(turns[0].imageUrls[0], pools.beginner[0].imageUrls[0]);
assert.equal(turns[0].audioUrl, pools.beginner[0].audioUrl);
assert.equal(turns[3].id, `${pools.beginner[0].id}#4`);
assert.equal(pictureTalkRecords({}, {}).beginner.length, 0);

const caption = describeCaption({ translation: "我喜歡去學校。", matched: semanticMatch("我喜歡去學校。", "我喜歡去學校。") });
assert.equal(caption.headline, "系統懂成");
assert.equal(caption.translation, "我喜歡去學校。");
assert.ok(caption.aside.includes("教材參考說明"));

const scored = describeCaption({
  translation: "我喜歡去學校。",
  matched: true,
  pictureScore: { status: "scored", points: 8, maxPoints: 10, rationale: "內容大致相符" },
});
assert.match(scored.aside, /練習評分 8 \/ 10/);
assert.match(scored.aside, /內容大致相符/);

const { activeSemanticJudge } = await import("../../../certification-mock/beginner-mock-exam/semantic-judge.mjs");
const boyFishing = await activeSemanticJudge.scorePictureTalk({
  tip: "我喜歡的活動",
  referenceChinese: pools.beginner[0].chineseText,
  referenceIndigenous: pools.beginner[0].indigenousText,
  transcript: "mikulit tu buting",
  translation: "有個小男孩在畫魚",
  imageUrls: [pools.beginner[0].imageUrls[3]],
  dialectCode: "ami",
});
assert.equal(boyFishing.status, "scored");
assert.ok(boyFishing.points >= 8, `小男孩在畫魚在單張圖應判高分通過，實得 ${boyFishing.points}`);

console.log("PASS: describe practice uses certification picture-talk items");
