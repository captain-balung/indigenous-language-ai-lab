// 市場小幫手：隨機貨品、價目、問價解鎖、購物籃與結帳判定（純邏輯，不碰 DOM）。
import { exactMatch, glossKey, semanticMatch } from "../../basic-learning/body-parts-practice/core.mjs";
import { complete as defaultComplete } from "../../shared/llm-complete.mjs";

export const BUDGET = 100;
export const ROUND_SIZE = 3;

/** 三種價目角色：每局打亂後套到隨機抽中的貨上。 */
export const PRICE_ROLES = [
  {
    key: "cheap",
    unit: "個",
    pricing: { kind: "each", price: 10 },
    reveal: { base: "一個 10 元。" }
  },
  {
    key: "pack",
    unit: "個",
    pricing: { kind: "pack", packSize: 3, packPrice: 30 },
    reveal: { base: "3 個 30 元。" }
  },
  {
    key: "jin",
    unit: "個",
    pricing: { kind: "jin", jinPrice: 50, approxPerJin: 5 },
    reveal: {
      base: "論斤賣，一斤 50 元。",
      detail: "一斤大約 5 個（平均每個 10 元）。"
    }
  }
];

export const FAIL = {
  overBudget: { code: "overBudget", headline: "超過預算了", detail: "請將花費控制在 100 元以內。" },
  notFull: { code: "tooFew", headline: "買的數量太少了", detail: "媽媽交代的東西還沒買齊。" },
  tooFew: { code: "tooFew", headline: "買的數量太少了", detail: "媽媽交代的東西還沒買齊。" },
  tooMany: { code: "tooMany", headline: "買超過了", detail: "有幾樣東西買超過媽媽交代的數量了。" },
  mixed: { code: "mixed", headline: "數量還不對喔", detail: "請核對清單，調整籃子裡各樣商品的數量。" },
  win: { code: "win", headline: "買對了！恭喜過關", detail: "" }
};

/** 依三種價目角色（cheap 10元/個、pack 3個30元、jin 一斤50元約5個）組合出的合理目標數量，總價皆 <= 100 元。 */
const TARGET_QTY_PRESETS = [
  { cheap: 2, pack: 3, jin: 2 }, // 20 + 30 + 20 = 70
  { cheap: 1, pack: 3, jin: 4 }, // 10 + 30 + 40 = 80
  { cheap: 3, pack: 3, jin: 2 }, // 30 + 30 + 20 = 80
  { cheap: 2, pack: 3, jin: 3 }, // 20 + 30 + 30 = 80
  { cheap: 2, pack: 3, jin: 4 }, // 20 + 30 + 40 = 90
];

export const BARGAIN_REJECT = "現在景氣不好，不能再算便宜了。價錢都是固定的。";

/** 尚未抽貨時的佔位文案。 */
export const BRIEF_PLACEHOLDER = {
  scenario: "媽媽會給你 100 元，並交代要買哪幾樣菜或水果。",
  mission: "開始任務後，會依這次抽到的品項顯示購物清單。",
  hint: ""
};

/** 把名稱列成「A、B跟C」。 */
export function formatItemList(names) {
  const list = (names ?? []).map((name) => String(name ?? "").trim()).filter(Boolean);
  if (!list.length) return "";
  if (list.length === 1) return list[0];
  if (list.length === 2) return `${list[0]}、${list[1]}`;
  return `${list.slice(0, -1).join("、")}跟${list[list.length - 1]}`;
}

/** 依本局貨品產生任務說明（明確列出每樣要買的數量）。 */
export function buildBrief(catalog, budget = BUDGET) {
  const list = shoppingList(catalog);
  const parts = list.map((row) => `${row.chineseText} ${row.qty} ${row.unit}`);
  const listText = formatItemList(parts);
  if (!listText) return { ...BRIEF_PLACEHOLDER };
  const hasJin = (catalog ?? []).some((item) => item?.pricing?.kind === "jin");
  return {
    scenario: `媽媽給你 ${budget} 元，請你到市場攤位把這些買回來：${listText}。`,
    mission: `購物清單：${listText}。先問完價錢，再把正確數量放進籃子，別超過預算。`,
    hint: hasJin ? "論斤計價的品項：一斤 50 元，約 5 個；清單數量以「個」估算。" : ""
  };
}

export function shoppingList(catalog) {
  return (catalog ?? []).map((item) => ({
    itemId: item.id,
    chineseText: item.chineseText,
    unit: item.unit || "個",
    qty: Math.max(1, Math.floor(Number(item.targetQty) || 1))
  }));
}

export function shuffle(list, random = Math.random) {
  const next = list.slice();
  for (let i = next.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [next[i], next[j]] = [next[j], next[i]];
  }
  return next;
}

export function catalogItem(catalog, id) {
  return (catalog ?? []).find((item) => item.id === id) || null;
}

/**
 * 從方言詞庫抽 ROUND_SIZE 種，並套上三種價目角色。
 * @param {Array} dialectItems market-helper shard items
 */
export function pickRoundCatalog(dialectItems, { count = ROUND_SIZE, random = Math.random } = {}) {
  const pool = (dialectItems ?? []).filter((row) => {
    const indigenous = String(row?.indigenousText ?? "").trim();
    return row?.chineseText && indigenous && indigenous !== "無此詞彙";
  });
  if (pool.length < count) return [];
  const picked = shuffle(pool, random).slice(0, count);
  const roles = shuffle(PRICE_ROLES, random).slice(0, count);
  const preset = TARGET_QTY_PRESETS[Math.floor(random() * TARGET_QTY_PRESETS.length) % TARGET_QTY_PRESETS.length];
  return picked.map((row, index) => {
    const role = roles[index];
    const id = String(row.code || row.chineseText).replace(/[^\w\u4e00-\u9fff-]+/g, "_");
    return {
      id,
      code: row.code || id,
      chineseText: row.chineseText,
      indigenousText: row.indigenousText,
      audioUrl: row.audioUrl || null,
      imageUrl: row.imageUrl || (row.imagePath ? `https://klokah.tw/${row.imagePath}` : null),
      unit: role.unit,
      pricing: { ...role.pricing },
      reveal: { ...role.reveal },
      roleKey: role.key,
      targetQty: preset[role.key] ?? 1
    };
  });
}

export function emptyUnlocks() {
  return { asked: new Set(), detailAsked: new Set() };
}

export function unlockPrice(unlocks, itemId) {
  const next = { asked: new Set(unlocks.asked), detailAsked: new Set(unlocks.detailAsked) };
  next.asked.add(itemId);
  return next;
}

export function unlockDetail(unlocks, itemId) {
  const next = { asked: new Set(unlocks.asked), detailAsked: new Set(unlocks.detailAsked) };
  next.detailAsked.add(itemId);
  return next;
}

/** 攤主報價文案：未問過回 null；有 detail 且已追問才附上。 */
export function priceQuote(item, unlocks) {
  if (!item || !unlocks?.asked?.has(item.id)) return null;
  if (item.reveal?.detail && unlocks.detailAsked?.has(item.id)) {
    return `${item.reveal.base}${item.reveal.detail}`;
  }
  return item.reveal.base;
}

/** 貨卡上的價錢。八折立刻可見；還沒問價時不把金額說出來。 */
export function priceLabel(item, unlocks) {
  const quoted = priceQuote(item, unlocks);
  if (item?.bargain !== "off") return quoted;
  if (!quoted) return "點我問價，已八折";
  return `${String(quoted).replace(/。$/, "")}，八折。`;
}

export function unitPrice(item) {
  const p = item?.pricing;
  if (!p) return null;
  if (p.kind === "each") return p.price;
  if (p.kind === "pack") return p.packPrice / p.packSize;
  if (p.kind === "jin") return p.jinPrice / p.approxPerJin;
  return null;
}

export function lineCost(item, qty) {
  const n = Math.max(0, Math.floor(Number(qty) || 0));
  if (!item || n <= 0) return 0;
  const p = item.pricing;
  let cost = 0;
  if (p.kind === "each") cost = n * p.price;
  else if (p.kind === "pack") cost = Math.round((n * p.packPrice) / p.packSize);
  else if (p.kind === "jin") cost = Math.round((n * p.jinPrice) / p.approxPerJin);
  if (item.bargain === "off") return Math.round(cost * 0.8);
  return cost;
}

export function emptyCart() {
  return [];
}

export function addToCart(catalog, cart, itemId, qty) {
  const n = Math.max(0, Math.floor(Number(qty) || 0));
  if (!catalogItem(catalog, itemId) || n <= 0) return cart.slice();
  const next = cart.map((line) => ({ ...line }));
  const existing = next.find((line) => line.itemId === itemId);
  if (existing) existing.qty += n;
  else next.push({ itemId, qty: n, free: 0 });
  return next;
}

/** 當下多放一個，不加錢。 */
export function giveFreeItem(catalog, cart, itemId) {
  if (!catalogItem(catalog, itemId)) return (cart ?? []).map((line) => ({ ...line }));
  const next = (cart ?? []).map((line) => ({ ...line }));
  const existing = next.find((line) => line.itemId === itemId);
  if (existing) existing.free = Math.max(0, Math.floor(existing.free || 0)) + 1;
  else next.push({ itemId, qty: 0, free: 1 });
  return next;
}

export function setCartQty(catalog, cart, itemId, qty) {
  const n = Math.max(0, Math.floor(Number(qty) || 0));
  const prev = (cart ?? []).find((line) => line.itemId === itemId);
  const free = Math.max(0, Math.floor(prev?.free || 0));
  const next = (cart ?? []).filter((line) => line.itemId !== itemId).map((line) => ({ ...line }));
  if ((n > 0 || free > 0) && catalogItem(catalog, itemId)) next.push({ itemId, qty: n, free });
  return next;
}

export function removeFromCart(cart, itemId) {
  return cart.filter((line) => line.itemId !== itemId).map((line) => ({ ...line }));
}

export function cartTotal(catalog, cart) {
  return (cart ?? []).reduce((sum, line) => {
    const item = catalogItem(catalog, line.itemId);
    return sum + lineCost(item, line.qty);
  }, 0);
}

export function linePieces(line) {
  return Math.max(0, Math.floor(line?.qty || 0)) + Math.max(0, Math.floor(line?.free || 0));
}

export function cartPieceCount(cart) {
  return (cart ?? []).reduce((sum, line) => sum + linePieces(line), 0);
}

export function cartQtyOf(cart, itemId) {
  return linePieces((cart ?? []).find((line) => line.itemId === itemId));
}

export function cheapestPerPiece(catalog) {
  return (catalog ?? [])
    .map((item) => ({ item, unit: unitPrice(item) }))
    .filter((row) => row.unit != null)
    .sort((a, b) => a.unit - b.unit || a.item.chineseText.localeCompare(b.item.chineseText, "zh-Hant"))[0] ?? null;
}

/** 在預算內能買到的最大個數。 */
export function maxAffordableQty(item, budget = BUDGET) {
  if (!item) return 0;
  let qty = 0;
  while (lineCost(item, qty + 1) <= budget) qty += 1;
  return qty;
}

/**
 * 結帳判定。過關：購物清單上每樣都剛好買到指定數量，且總額 ≤ 預算。
 * 回傳逐項差異（tooFew / tooMany），讓畫面清楚告訴使用者「買對了／太少／買超過／超預算」。
 */
export function judgeCheckout(catalog, cart, budget = BUDGET) {
  const total = cartTotal(catalog, cart);
  const pieces = cartPieceCount(cart);
  const list = shoppingList(catalog);
  const tooFew = [];
  const tooMany = [];
  for (const row of list) {
    const have = cartQtyOf(cart, row.itemId);
    if (have < row.qty) tooFew.push({ ...row, have });
    else if (have > row.qty) tooMany.push({ ...row, have });
  }
  const missing = tooFew;
  const describeFew = (rows) => rows.map((r) => `${r.chineseText}買太少了（目前 ${r.have} ${r.unit}，需要 ${r.qty} ${r.unit}）`).join("；");
  const describeMany = (rows) => rows.map((r) => `${r.chineseText}買超過了（目前 ${r.have} ${r.unit}，需要 ${r.qty} ${r.unit}）`).join("；");

  if (total > budget) {
    const extra = [describeMany(tooMany), describeFew(tooFew)].filter(Boolean).join("；");
    return {
      ...FAIL.overBudget,
      detail: extra ? `總計 ${total} 元，超過預算 ${budget} 元。${extra}。` : `總計 ${total} 元，請將花費控制在 ${budget} 元以內。`,
      total, pieces, list, missing, tooFew, tooMany
    };
  }
  if (list.length && tooFew.length === 0 && tooMany.length === 0) {
    const listText = formatItemList(list.map((row) => `${row.chineseText} ${row.qty} ${row.unit}`));
    return {
      ...FAIL.win,
      detail: `清單上的商品數量全都買對了：${listText}。合計 ${total} 元。`,
      total, pieces, list, missing, tooFew, tooMany
    };
  }
  if (tooFew.length > 0 && tooMany.length === 0) {
    return {
      ...FAIL.tooFew,
      detail: `${describeFew(tooFew)}。`,
      total, pieces, list, missing, tooFew, tooMany
    };
  }
  if (tooMany.length > 0 && tooFew.length === 0) {
    return {
      ...FAIL.tooMany,
      detail: `${describeMany(tooMany)}。`,
      total, pieces, list, missing, tooFew, tooMany
    };
  }
  return {
    ...FAIL.mixed,
    detail: `${describeFew(tooFew)}；${describeMany(tooMany)}。`,
    total, pieces, list, missing, tooFew, tooMany
  };
}

/** 檢查辨識或輸入文字是否真的包含語意字元，擋掉空字串與僅有句點／標點的雜訊（例如錄音空白 ASR 回傳 "."）。 */
export function isMeaningfulUtterance(text) {
  const cleaned = String(text ?? "").normalize("NFC").replace(/[^\p{L}\p{N}]+/gu, "");
  return cleaned.length > 0;
}

function normWord(word) {
  return String(word ?? "").normalize("NFC").toLowerCase().replace(/['’‘ʼ^.,!?，。！？\s]/g, "");
}

function editDistanceAtMostOne(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i += 1; j += 1; continue; }
    edits += 1;
    if (edits > 1) return false;
    if (a.length > b.length) i += 1;
    else if (b.length > a.length) j += 1;
    else { i += 1; j += 1; }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
}

/** 檢查使用者的族語句子是否提及所選商品的族語詞（容許斜線多詞、撇號／^ 省略與單字拼寫變體如 pahku ↔ pahko^）。 */
export function mentionsSelectedItem(indigenousText, item) {
  if (!indigenousText || !item?.indigenousText) return false;
  const variants = String(item.indigenousText).split(/[\/／,，]/).map(normWord).filter(Boolean);
  const tokens = String(indigenousText).split(/\s+/).map(normWord).filter(Boolean);
  if (!variants.length || !tokens.length) return false;
  return variants.some((v) => tokens.some((t) => t === v || (v.length >= 4 && t.length >= 4 && editDistanceAtMostOne(t, v))));
}

/** 族語詞或翻譯中文是否對上該貨品。 */
export function matchItemName({ answer, translation, item, ethnicity }) {
  if (!item) return { ok: false, kind: "miss" };
  if (item.indigenousText && answer && exactMatch(answer, item.indigenousText, ethnicity)) {
    return { ok: true, kind: "exact" };
  }
  const zh = String(translation ?? "").trim();
  if (zh && semanticMatch(zh, item.chineseText)) return { ok: true, kind: "semantic" };
  if (zh && glossKey(zh) === glossKey(item.chineseText)) return { ok: true, kind: "semantic" };
  // 甘藷／地瓜、柑橘／橘子 等近義。
  const aliases = {
    甘藷: ["地瓜", "甘藷"],
    地瓜: ["地瓜", "甘藷"],
    柑橘: ["橘子", "柑橘", "柳丁"],
    "辣椒(通稱)": ["辣椒", "辣椒(通稱)"]
  };
  const options = aliases[item.chineseText] || [item.chineseText];
  if (zh && options.some((name) => glossKey(zh) === glossKey(name) || semanticMatch(zh, name))) {
    return { ok: true, kind: "semantic" };
  }
  return { ok: false, kind: "retry" };
}

const STALL_SYSTEM = `你是熱情的台灣傳統市場水果蔬菜攤老闆娘／攤主，同時負責判斷學習者說話的意圖。學習者已經點選了一項貨品，用族語問價、講價或對話。
依「中文譯文」與上下文判斷意圖，並用親切、帶點人情味與幽默感的口語寫一句攤主回應（reply，限 12 到 35 字繁體中文，不要用 emoji）。
嚴格規則：
1. reply 絕不可以自己報出任何金額數字、單價或計價單位（例如禁止寫「一顆三十塊」「一包五十元」），正確售價會由系統統一附在後面，以免矛盾。
2. 當 intent 為 price 或 bargain 時，reply 必須稱呼「點選貨品」的品名；即使機器翻譯把植物或蔬菜名誤譯成別的東西（例如把過貓翻成餅乾），也絕不可跟著誤譯名詞回答。
3. 若「中文譯文」為空白、只有標點符號或毫無語意，intent 必須回傳 undetermined。
只回傳 JSON，不要 markdown：
{"intent":"price"|"bargain"|"other"|"undetermined","reply":"一句生動親切且不含價格數字的攤主口語回應","rationale":"一句話"}
意圖分類：
- price：正在問這項貨多少錢、怎麼賣、怎麼算（沒講出貨名或機器翻譯誤譯品名但明顯在問價錢也算）。reply 請順口招呼並介紹「點選貨品」很新鮮好吃，不要提任何價格數字。
- bargain：想少付、打折、便宜一點、算便宜。reply 請親切接話（例如開玩笑說本錢很厚），不要自報折後價格。
- other：只講貨名、打招呼或閒聊。reply 請笑著回應對方說的話，並溫柔提醒他可以問問看「點選貨品」多少錢。
無法判斷時 intent 用 undetermined。`;

function parseJudgeBody(text) {
  const raw = String(text ?? "").trim().replace(/^```(?:json)?\s*|\s*```$/g, "");
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("LLM 回傳不是 JSON 物件");
  return JSON.parse(raw.slice(start, end + 1));
}

/**
 * 譯文是在問價、殺價，還是都不是；並順帶生成親切有趣的攤主口語回覆。
 * 連不上或沒有譯文時不當成聽不懂。
 * @returns {Promise<{ intent: "price"|"bargain"|"other"|"undetermined", reply?: string, reason: string, error?: string }>}
 */
export async function judgeStallUtterance({
  translation,
  itemChinese,
  phase = "ask",
  priceText = "",
  itemMentioned = false,
  budgetLeft = BUDGET,
  boughtCount = 0,
  wrongCount = 0,
  complete: run = defaultComplete,
} = {}) {
  const heard = typeof translation === "string" ? translation.trim() : "";
  const item = typeof itemChinese === "string" ? itemChinese.trim() : "";
  if (!isMeaningfulUtterance(heard) || !item) return { intent: "undetermined", reason: "empty" };
  try {
    const contextLines = [
      `目前階段：${phase === "ask" ? "問價階段" : "購買階段"}`,
      `點選貨品：${item}`,
      priceText ? `這項貨的系統售價（僅供參考，reply 請勿自行報價）：${priceText}` : null,
      itemMentioned ? `備註：學習者族語原文已提及點選貨品「${item}」，若中文譯文出現其他品名屬機器翻譯誤差，請以「${item}」為準。` : null,
      `學習者剩餘預算：${budgetLeft} 元；籃子裡已有 ${boughtCount} 件`,
      wrongCount >= 2 ? `學習者這項已試過 ${wrongCount} 次，語氣請多給一點鼓勵` : null,
      `中文譯文：${heard}`,
    ].filter(Boolean).join("\n");
    const body = parseJudgeBody(await run({
      system: STALL_SYSTEM,
      user: contextLines,
    }));
    const intent = body?.intent;
    const reply = typeof body?.reply === "string" ? body.reply.trim() : "";
    if (intent === "price" || intent === "bargain" || intent === "other") {
      return { intent, ...(reply ? { reply } : {}), reason: "ok" };
    }
    return { intent: "undetermined", reason: "undetermined" };
  } catch (error) {
    return {
      intent: "undetermined",
      reason: "failed",
      error: error instanceof Error ? error.message : String(error),
    };
  }
}

/**
 * 依同一貨品連續答錯次數產生分級提示，防止玩家卡關：
 * - 錯 2–4 次：給方向／字首線索
 * - 錯 5 次以上：直接顯示貨品族語正答；問價階段另允許點擊「請攤主直接報價」
 */
export function hintForAttempts({ phase, item, wrongCount = 0 } = {}) {
  if (!item || wrongCount < 2) return null;
  const word = String(item.indigenousText ?? "").trim();
  if (wrongCount >= 5) {
    return {
      level: "answer",
      wrongCount,
      indigenousAnswer: word,
      chineseText: item.chineseText,
      canForceUnlockQuote: phase === "ask",
      message: phase === "ask"
        ? `已經試了 ${wrongCount} 次！這項「${item.chineseText}」的族語名稱如下；可試著用族語問「多少錢」，或直接請攤主報價：`
        : `已經試了 ${wrongCount} 次！這項「${item.chineseText}」的族語正答在下方，可對著唸或照打一次：`,
    };
  }
  const tokens = word.split(/\s+/).filter(Boolean);
  const firstToken = tokens[0] || "";
  const cluePrefix = firstToken ? `${firstToken.slice(0, 1)}…` : "";
  return {
    level: "clue",
    wrongCount,
    canForceUnlockQuote: false,
    message: phase === "ask"
      ? `提示：試著用族語問「${item.chineseText}多少錢？」或「怎麼賣？」（第 5 次未過會給更多幫助）。`
      : `提示：說出「${item.chineseText}」的族語（${tokens.length} 個詞${cluePrefix ? `，開頭「${cluePrefix}」` : ""}），也可以先點「聽商品名稱發音」。`,
  };
}

const VENDOR_CART_LINES = [
  (item, qty, unit) => `好眼光！${item.chineseText} ${qty} ${unit}幫你裝進籃子囉，今天這批特別甜！`,
  (item, qty, unit) => `沒問題，${item.chineseText} ${qty} ${unit}收好啦！還要再看看別的菜嗎？`,
  (item, qty, unit) => `幫你挑了最漂亮的 ${item.chineseText} ${qty} ${unit}放進籃子，媽媽一定喜歡！`,
];

const VENDOR_BARGAIN_EXTRA_LINES = [
  (item) => `看你這麼會說族語，${item.chineseText}多送你一個，開心吧！`,
  (item) => `好啦好啦，${item.chineseText}多添一個給你帶回去！`,
];

const VENDOR_BARGAIN_OFF_LINES = [
  (item) => `算你內行！${item.chineseText}這次特別給你打八折！`,
  (item) => `這麼有誠意用族語講價，${item.chineseText}直接算你八折！`,
];

/** 無法或無需即時呼叫 AI 時的多樣化攤主備援台詞。 */
export function pickVendorFallbackReply({ kind, item, qty = 1, unit = "個", seed = 0 } = {}) {
  const index = Math.abs(Math.floor(seed)) || 0;
  if (kind === "cart" && item) {
    const fn = VENDOR_CART_LINES[index % VENDOR_CART_LINES.length];
    return fn(item, qty, unit);
  }
  if (kind === "bargain-off" && item) {
    const fn = VENDOR_BARGAIN_OFF_LINES[index % VENDOR_BARGAIN_OFF_LINES.length];
    return fn(item);
  }
  if (kind === "bargain-extra" && item) {
    const fn = VENDOR_BARGAIN_EXTRA_LINES[index % VENDOR_BARGAIN_EXTRA_LINES.length];
    return fn(item);
  }
  if (kind === "bargain-refuse") {
    return BARGAIN_REJECT;
  }
  return "聽不懂，再說一次。";
}

/** 約一半拒絕，四分之一八折，四分之一多給一個。 */
export function rollBargain(random = Math.random) {
  const n = random();
  if (n < 0.5) return "refuse";
  if (n < 0.75) return "off";
  return "extra";
}

/** 同一項只抽一次；再講維持原結果。fresh 為 true 時才是這次新抽到的。 */
export function settleBargain(item, random = Math.random) {
  if (!item) return { outcome: "refuse", fresh: false };
  if (item.bargain) return { outcome: item.bargain, fresh: false };
  item.bargain = rollBargain(random);
  return { outcome: item.bargain, fresh: true };
}
