/**
 * 看圖說話／看圖描述的「每張圖參考答案組」與預先比對邏輯。
 *
 * 全站 42 個方言共用 6 張看圖題圖片（國中 4 張 + 高中 2 張）。
 * 先對比該題對應圖片的「畫面摘要與多種常見描述」，符合核心畫面意象時直接給高分；
 * 若與參考組差距較大或僅擦邊，則交由 LLM 依據該張（或該組）圖片的具體參考描述放寬判別。
 */

import { glossKey } from "../basic-learning/body-parts-practice/core.mjs";

const PICTURE_TALK_REFERENCES = [
  {
    key: "sp_junior/graphics_100x100/pictureTalk/1_1.png",
    title: "開心跳舞／跳躍",
    summary: "一個穿深藍色背心的男孩張開雙手、抬腳開心地跳躍或跳舞，周圍飄著綠色葉片。",
    acceptableDescriptions: [
      "男孩子在跳舞",
      "小男孩開心地跳起來",
      "他在跳舞",
      "他很高興",
      "我喜歡跳舞",
      "我每天都很高興",
    ],
    conceptGroups: [
      { role: "actor", terms: ["小男孩", "男孩子", "男孩", "男生", "小朋友", "孩子", "他", "我"] },
      { role: "action", terms: ["跳舞", "跳躍", "跳起來", "很開心", "很高興", "好開心", "高興", "開心", "快樂", "歡呼", "張開雙手", "舉起手", "舉手"] },
    ],
    strongActionTerms: ["跳舞", "跳躍", "跳起來", "高興", "開心", "快樂", "歡呼"],
  },
  {
    key: "sp_junior/graphics_100x100/pictureTalk/1_2.png",
    title: "上山健行／爬山",
    summary: "一位戴紅色頭帶、背橘色大背包、手持登山杖的男子在綠山與松樹間的山路上爬山健行。",
    acceptableDescriptions: [
      "男人去爬山",
      "他在爬山",
      "男生在山路上健行",
      "爸爸去山上",
      "背著背包去爬山",
      "山上有樹和小路",
    ],
    conceptGroups: [
      { role: "actor", terms: ["男人", "男子", "男孩子", "男孩", "男生", "大人", "先生", "爸爸", "叔叔", "族人", "原住民", "他", "我"] },
      { role: "action", terms: ["爬山", "登山", "健行", "去山上", "上山", "走路", "散步", "去郊遊", "旅行", "揮手"] },
      { role: "object", terms: ["山路", "高山", "山", "背包", "登山杖", "拐杖", "棍子", "樹林", "樹木", "樹", "頭帶"] },
    ],
    strongActionTerms: ["爬山", "登山", "健行", "去山上", "上山", "去郊遊"],
    distinctiveObjectTerms: ["山路", "高山", "背包", "登山杖"],
  },
  {
    key: "sp_junior/graphics_100x100/pictureTalk/1_3.png",
    title: "一起看書／讀書",
    summary: "兩個男孩一起拿著打開的紫色書本看書／讀書。",
    acceptableDescriptions: [
      "兩個男孩在看書",
      "兩位小朋友在讀書",
      "他們一起讀書",
      "男孩子在看書",
      "我喜歡讀書",
      "我在看書",
    ],
    conceptGroups: [
      { role: "actor", terms: ["兩個男孩", "兩位小朋友", "男孩子", "小男孩", "男孩", "男生", "小朋友", "孩子", "同學", "朋友", "他們", "兩人", "我們", "我"] },
      { role: "action", terms: ["看書", "讀書", "念書", "唸書", "閱讀", "讀", "看", "學習", "拿書", "一起看", "一起讀"] },
      { role: "object", terms: ["書本", "課本", "故事書", "書"] },
    ],
    strongActionTerms: ["看書", "讀書", "念書", "唸書", "閱讀"],
    distinctiveObjectTerms: ["書本", "課本", "故事書"],
  },
  {
    key: "sp_junior/graphics_100x100/pictureTalk/1_4.png",
    title: "小男孩畫魚",
    summary: "一個穿紅衣的小男孩坐在桌子前拿著黃色鉛筆，在白紙上畫一隻魚，右上方有紅色愛心。",
    acceptableDescriptions: [
      "有個小男孩在畫魚",
      "小男孩在畫一隻魚",
      "男孩子正在畫圖",
      "他在畫魚",
      "他在桌上畫畫",
      "他喜歡畫圖",
      "我喜歡畫畫",
      "我畫了一隻魚",
    ],
    conceptGroups: [
      { role: "actor", terms: ["小男孩", "男孩子", "男孩", "男生", "小朋友", "孩子", "學生", "他", "我"] },
      { role: "action", terms: ["畫圖", "畫畫", "畫魚", "繪畫", "學畫畫", "在畫", "畫了", "畫", "拿鉛筆", "坐著畫"] },
      { role: "object", terms: ["魚兒", "一隻魚", "魚", "鉛筆", "畫紙", "圖畫", "圖", "桌子", "愛心"] },
    ],
    strongActionTerms: ["畫圖", "畫畫", "畫魚", "繪畫", "學畫畫"],
    distinctiveObjectTerms: ["魚兒", "一隻魚", "鉛筆", "畫紙"],
  },
  {
    key: "sp_senior/graphics_100x100/pictureTalk/1.png",
    title: "我們這一班（教室唱歌）",
    summary: "教室綠黑板上畫著五線譜音符與 la le li lo lu，穿黑衣的女老師坐在椅子上，帶著圍繞在身邊的男生和女生同學一起開心唱歌上課。",
    acceptableDescriptions: [
      "老師和同學在教室唱歌",
      "女老師在教小朋友唱歌",
      "我們在教室一起唱歌",
      "同學們圍在一起上音樂課",
      "有很多男生和女生朋友一起讀書唱歌",
      "我們的老師很好，常和我們一起唱歌",
    ],
    conceptGroups: [
      { role: "actor", terms: ["女老師", "老師", "同學", "學生", "朋友", "小朋友", "男生", "女生", "大家", "我們"] },
      { role: "action", terms: ["唱歌", "教唱", "上音樂課", "上課", "讀書", "玩耍", "學習", "說族語", "喜歡老師", "開心"] },
      { role: "object", terms: ["教室", "黑板", "五線譜", "音符", "音樂", "椅子"] },
    ],
    strongActionTerms: ["唱歌", "教唱", "上音樂課", "上課", "說族語"],
    distinctiveObjectTerms: ["黑板", "五線譜", "音符", "教室"],
  },
  {
    key: "sp_senior/graphics_100x100/pictureTalk/2.png",
    title: "我的學校（校園迎新與上學）",
    summary: "在有大門、時鐘與紅旗的學校建築前草地小路上，拿藍色夾板的男老師、女老師和背書包的學生們走在一起打招呼上學。",
    acceptableDescriptions: [
      "老師和學生在學校裡",
      "小朋友背書包去上學",
      "學生走路上學",
      "老師在學校門口迎接學生",
      "學校很大，有很多學生和老師",
      "我非常喜歡我的學校",
    ],
    conceptGroups: [
      { role: "actor", terms: ["男老師", "女老師", "老師", "學生", "同學", "小朋友", "男生", "女生", "大家", "我們", "我"] },
      { role: "action", terms: ["去學校", "上學", "走路上學", "走路回家", "走路", "打招呼", "揮手", "歡迎", "喜歡學校", "說族語", "唱歌"] },
      { role: "object", terms: ["學校", "校園", "書包", "紅旗", "旗子", "教室", "草地", "校門口"] },
    ],
    strongActionTerms: ["去學校", "上學", "走路上學", "走路回家", "喜歡學校"],
    distinctiveObjectTerms: ["書包", "校園", "校門口", "紅旗"],
  },
];

function normalizeChineseForMatch(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(/臺/g, "台")
    .replace(/畫/g, "畫")
    .replace(/[\s，。！？、,.!?「」『』（）()~～]+/g, "");
}

function findEntryByUrl(url) {
  const value = String(url ?? "");
  return PICTURE_TALK_REFERENCES.find((entry) => value.includes(entry.key)) ?? null;
}

/**
 * 依題目的 imageUrls 找出對應的圖片參考組（支援單張或 4 張組圖）。
 * @param {string[]} [imageUrls]
 */
export function resolvePictureReferences(imageUrls = []) {
  if (!Array.isArray(imageUrls)) return [];
  const entries = [];
  const seen = new Set();
  for (const url of imageUrls) {
    const entry = findEntryByUrl(url);
    if (entry && !seen.has(entry.key)) {
      seen.add(entry.key);
      entries.push(entry);
    }
  }
  return entries;
}

function matchSingleEntry(normalizedText, textKey, entry, multiImage) {
  if (!normalizedText) return null;

  for (const variant of entry.acceptableDescriptions) {
    const variantNorm = normalizeChineseForMatch(variant);
    const variantKey = glossKey(variant);
    if ((textKey && variantKey && textKey === variantKey)
      || (variantNorm.length >= 4 && normalizedText.includes(variantNorm))) {
      const points = multiImage ? 8 : 10;
      return {
        matched: true,
        points,
        title: entry.title,
        rationale: `符合圖片「${entry.title}」的常見描述`,
      };
    }
  }

  const hits = entry.conceptGroups.map((group) => ({
    role: group.role,
    matched: group.terms.find((term) => normalizedText.includes(normalizeChineseForMatch(term))) ?? null,
  }));
  const actorHit = hits.find((h) => h.role === "actor")?.matched ?? null;
  const actionHit = hits.find((h) => h.role === "action")?.matched ?? null;
  const objectHit = hits.find((h) => h.role === "object")?.matched ?? null;

  const hasStrongAction = (entry.strongActionTerms ?? [])
    .some((term) => normalizedText.includes(normalizeChineseForMatch(term)));
  const hasDistinctiveObject = (entry.distinctiveObjectTerms ?? [])
    .some((term) => normalizedText.includes(normalizeChineseForMatch(term)));

  // 需同時命中「動作＋人／物」，或「關鍵專有物件＋人／動作」，或具明確意義的多字動作詞＋人，
  // 避免只說出單一常見詞（如「這是魚」或只有「男孩」）就誤判通過。
  const strongTriple = Boolean(actorHit && actionHit && objectHit);
  const actorAndAction = Boolean(actorHit && actionHit && (hasStrongAction || objectHit));
  const actionAndObject = Boolean(actionHit && objectHit && (hasStrongAction || hasDistinctiveObject));
  const actorAndObject = Boolean(actorHit && hasDistinctiveObject);

  if (!strongTriple && !actorAndAction && !actionAndObject && !actorAndObject) {
    return null;
  }

  const hitWords = [actorHit, actionHit, objectHit].filter(Boolean);
  let points = strongTriple ? 10 : 9;
  if (multiImage) points = Math.min(9, points - 1);
  return {
    matched: true,
    points,
    title: entry.title,
    rationale: `符合圖片「${entry.title}」內容（提到${hitWords.join("、")}）`,
  };
}

/**
 * 先把譯文拿來比對圖片「大概的標準答案組」。
 * 命中回 `{ matched: true, points, maxPoints: 10, ratio, status: "scored", rationale }`；
 * 未命中回 `{ matched: false, entries }`，供呼叫端接著送 LLM 或退回規則計分。
 *
 * @param {object} args
 * @param {string} args.translation
 * @param {string[]} [args.imageUrls]
 * @param {number} [args.maxPoints]
 */
export function matchPictureTalkReference({ translation, imageUrls = [], maxPoints = 10 } = {}) {
  const entries = resolvePictureReferences(imageUrls);
  const normalized = normalizeChineseForMatch(translation);
  const textKey = glossKey(translation);
  if (!entries.length || !normalized) {
    return { matched: false, entries };
  }

  const multiImage = entries.length > 1;
  const matchedEntries = entries
    .map((entry) => matchSingleEntry(normalized, textKey, entry, multiImage))
    .filter(Boolean);

  if (!matchedEntries.length) {
    return { matched: false, entries };
  }

  const best = matchedEntries.sort((a, b) => b.points - a.points)[0];
  let points = best.points;
  // 四張組圖同時描述到兩張以上時加碼給滿分。
  if (multiImage && matchedEntries.length >= 2) {
    points = 10;
  }
  const scaledPoints = Math.min(maxPoints, Math.max(0, Math.round((points / 10) * maxPoints)));
  const rationale = matchedEntries.length > 1
    ? `描述涵蓋多張圖片（${matchedEntries.map((item) => item.title).join("、")}）`
    : best.rationale;

  return {
    matched: true,
    points: scaledPoints,
    maxPoints,
    ratio: scaledPoints / maxPoints,
    status: "scored",
    rationale,
    entries,
  };
}

/** 組合要附在 LLM prompt 裡的「每張圖片參考說明」。 */
export function formatPictureTalkPromptContext(entries) {
  if (!Array.isArray(entries) || !entries.length) return "";
  return entries.map((entry, idx) => {
    const prefix = entries.length > 1 ? `圖片 ${idx + 1}（${entry.title}）` : `本題圖片（${entry.title}）`;
    return `${prefix}：${entry.summary} 常見合理答法例如：${entry.acceptableDescriptions.slice(0, 4).join("、")}`;
  }).join("\n");
}

function chineseBigrams(text) {
  const chars = [...String(text).normalize("NFC").replace(/[^\u4e00-\u9fff]/g, "")];
  const grams = new Set();
  if (chars.length === 1) grams.add(chars[0]);
  for (let index = 0; index < chars.length - 1; index += 1) {
    grams.add(`${chars[index]}${chars[index + 1]}`);
  }
  return grams;
}

function bigramF1(left, right) {
  if (left.size === 0 || right.size === 0) return 0;
  let overlap = 0;
  for (const gram of left) if (right.has(gram)) overlap += 1;
  const precision = overlap / left.size;
  const recall = overlap / right.size;
  return precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall);
}

/**
 * 看圖說話／看圖表達規則粗評：
 * 先比對該圖片對應的參考答案組；未直接命中再以 bigram F1 比對教材中文與每張圖常見描述。
 */
export function scorePictureTalkHeuristic(translation, referenceChinese, { imageUrls = [], maxPoints = 10 } = {}) {
  if (typeof translation !== "string" || !translation.trim()) {
    return { points: null, maxPoints, ratio: null, status: "undetermined" };
  }
  const refMatch = matchPictureTalkReference({ translation, imageUrls, maxPoints });
  if (refMatch.matched) {
    return {
      points: refMatch.points,
      maxPoints,
      ratio: refMatch.ratio,
      status: "scored",
      rationale: refMatch.rationale,
    };
  }
  if (typeof referenceChinese !== "string" || !referenceChinese.trim()) {
    return { points: null, maxPoints, ratio: null, status: "undetermined" };
  }

  const left = chineseBigrams(translation);
  const right = chineseBigrams(referenceChinese);
  if (left.size === 0 || right.size === 0) {
    return { points: 0, maxPoints, ratio: 0, status: "scored" };
  }

  let bestRatio = bigramF1(left, right);
  for (const entry of refMatch.entries ?? []) {
    for (const candidate of [entry.summary, ...(entry.acceptableDescriptions ?? [])]) {
      const candidateRatio = bigramF1(left, chineseBigrams(candidate));
      if (candidateRatio > bestRatio) bestRatio = candidateRatio;
    }
  }

  const points = Math.min(maxPoints, Math.max(0, Math.round(bestRatio * maxPoints)));
  return { points, maxPoints, ratio: bestRatio, status: "scored" };
}

/**
 * 建立看圖說話／看圖表達給 LLM 的 system 與 user 訊息。
 * 明確告知單張圖練習可接受第三人稱描述（如「有個小男孩在畫魚」）。
 */
export function buildPictureTalkLlmPrompt({
  examLabel = "看圖說話",
  maxPoints = 10,
  tip = "",
  referenceChinese = "",
  referenceIndigenous = "",
  transcript = "",
  translation = "",
  imageUrls = [],
} = {}) {
  const entries = resolvePictureReferences(imageUrls);
  const pictureContext = formatPictureTalkPromptContext(entries);
  const system = `你是族語「${examLabel}」的練習評分助手。
先比對「圖片內容與可接受描述」，再參考中文提示與教材參考答案，判斷學習者回答的「中文譯文」是否符合畫面內容，給 0 到 ${maxPoints} 的整數分。
評分原則：
1. 學習者可能只看單張圖或只選其中一張描述，也可能用第三人稱（例如「有個小男孩在畫魚」）或口語簡短說法（例如「男生在畫圖」），只要有說對圖片裡的人物、動作或主要物件，就算講對重點，應給 7 到 ${maxPoints} 分。
2. 只有在譯文內容明顯與圖片畫面無關、張冠李戴（例如圖是畫魚卻說在游泳睡覺）或無法辨義時，才給 0 到 3 分。
只回傳 JSON，不要 markdown：{"points":0到${maxPoints}的整數,"rationale":"一句話"}
無法判斷時回 {"points":null,"rationale":"..."}。這不是正式測驗評分。`;

  const user = [
    `中文提示：${tip ?? ""}`,
    pictureContext ? `圖片內容與可接受描述：\n${pictureContext}` : null,
    `教材參考答案（中文）：${referenceChinese ?? ""}`,
    referenceIndigenous ? `教材參考答案（族語）：${referenceIndigenous}` : null,
    `ASR 原文：${transcript ?? ""}`,
    `中文譯文：${translation}`,
  ].filter(Boolean).join("\n");

  return { system, user };
}

