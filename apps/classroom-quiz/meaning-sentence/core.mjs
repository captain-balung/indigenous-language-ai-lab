import { semanticMatch } from "../../basic-learning/body-parts-practice/core.mjs";
import { dialogueQuestions } from "../../basic-learning/qa-practice/core.mjs";

export const ROUND_SIZE = 8;

export const MODES = {
  compose: {
    title: "翻譯測驗",
    mission: "02",
    track: "課堂測驗",
    lead: "只看中文意思，自己寫出對應的族語。"
  },
  oral: {
    title: "發音測驗",
    mission: "01",
    track: "課堂測驗",
    lead: "看圖與文字拼寫，用族語念出完整句。"
  },
  retell: {
    title: "跟唸",
    mission: "01",
    track: "基礎學習",
    lead: "聽一段短句，再用族語講一次。"
  },
  reply: {
    title: "問答測驗",
    mission: "03",
    track: "課堂測驗",
    lead: "聽問句，立刻用族語回一句。"
  }
};

export function needsAsr(mode) {
  return mode === "oral" || mode === "retell" || mode === "reply";
}

export function needsAudio(mode) {
  return mode === "retell" || mode === "reply";
}

function mapRecognize(item) {
  return {
    id: item.id,
    indigenousText: item.indigenousText,
    chineseText: item.chineseText,
    audioUrl: item.audioUrl || "",
    imageSrc: item.imagePath ? `/data/klokah-junior/${item.imagePath}` : ""
  };
}

function recognizeRecords(shard) {
  return (shard?.recognize ?? [])
    .filter((item) => item?.indigenousText && item?.chineseText)
    .map(mapRecognize);
}

export function composePool(shard) {
  return recognizeRecords(shard);
}

export function oralPool(shard) {
  return recognizeRecords(shard).filter((item) => item.imageSrc);
}

export function retellPool(shard) {
  return recognizeRecords(shard).filter((item) => item.audioUrl);
}

export function replyPool(shard) {
  return dialogueQuestions(shard).map((item) => ({
    id: item.id,
    indigenousText: item.indigenousText,
    chineseText: item.chineseText,
    audioUrl: item.audioUrl,
    imageSrc: ""
  }));
}

export function shuffle(list, random = Math.random) {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

export function draw(pool, size, random = Math.random) {
  return shuffle(pool, random).slice(0, size);
}

function poolFor(shard, mode) {
  if (mode === "oral") return oralPool(shard);
  if (mode === "retell") return retellPool(shard);
  if (mode === "reply") return replyPool(shard);
  return composePool(shard);
}

export function buildRound(shard, mode, random = Math.random) {
  return draw(poolFor(shard, mode), ROUND_SIZE, random).map((item) => ({
    ...item,
    mode,
    roundId: `${mode}:${item.id}`
  }));
}

export function verdictFromTranslation({ exact, translation, chineseText }) {
  if (semanticMatch(translation, chineseText)) return "semantic";
  if (exact) return "exact";
  return "retry";
}

export function replyVerdict(judged) {
  if (judged?.verdict === "reasonable") return "semantic";
  if (judged?.verdict === "unreasonable") return "retry";
  return "unavailable";
}

export function tally(results) {
  const list = Array.isArray(results) ? results : [];
  const skipped = list.filter((item) => item?.type === "unavailable").length;
  const passed = list.filter((item) => {
    return item?.type === "exact" || item?.type === "semantic" || item?.type === "word";
  }).length;
  return { passed, scored: list.length - skipped, skipped, total: list.length };
}

export function scoreLabel(summary) {
  const skip = summary.skipped ? `，${summary.skipped} 題不計分` : "";
  return `本堂 ${summary.passed} / ${summary.scored}${skip}`;
}

export function reportDetail(result) {
  const parts = [];
  if (result?.heard) parts.push(`系統聽到：${result.heard}`);
  if (result?.translation) parts.push(`系統懂成：${result.translation}`);
  if (result?.rationale) parts.push(result.rationale);
  if (result?.fallback === "heuristic") parts.push("改用規則粗判");
  if (result?.type === "exact") parts.push("與教材字面一致");
  if (result?.type === "word") parts.push("關鍵單字正確");
  if (result?.mode === "reply" && result?.type === "semantic") parts.push("有答到問句");
  if (result?.mode === "reply" && result?.type === "retry") parts.push("沒有答到問句");
  if (!parts.length && result?.type === "retry") parts.push("與教材不同");
  if (result?.unanswered) parts.push("這題尚未作答");
  else if (result?.type === "unavailable") parts.push("這題沒有完成判定");
  return parts.join("。");
}
