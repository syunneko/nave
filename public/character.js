const $ = (id) => document.getElementById(id);

const FREE_PLAN_LIMIT = 5;
const STORAGE_KEY_CLIENT_ID = "navirobo_client_id";
const STORAGE_KEY_USAGE_COUNT = "navirobo_free_usage_count";
const STORAGE_KEY_SUB_SESSION = "navirobo_sub_session_id";
const STORAGE_KEY_SUB_ACTIVE = "navirobo_sub_active";

function getOrCreateClientId() {
  let cid = localStorage.getItem(STORAGE_KEY_CLIENT_ID);
  if (!cid) {
    cid = `usr_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(STORAGE_KEY_CLIENT_ID, cid);
  }
  return cid;
}

const clientId = getOrCreateClientId();
let subscriptionEnabled = true;
let freeUsageCount = Math.max(
  0,
  Number(localStorage.getItem(STORAGE_KEY_USAGE_COUNT) || "0") || 0
);
let isProSubscriber = localStorage.getItem(STORAGE_KEY_SUB_ACTIVE) === "true";

let speechScript = "";
let lastSpokenPhrase = "";
let isSpeaking = false;
let handsFreeEnabled = false;
let isListening = false;
let currentMode = "voice";
let idleExprTimer = null;
let talkExprTimer = null;
let cachedCuteVoice = null;

let animRafId = null;
let animStateKey = "idle";
let animFrameIndex = 0;
let animLastStepTime = 0;
let animStepDurationMs = 360;

// 公共交通機関ステップ案内用の状態
let activeRouteSteps = [];
let activeRouteIndex = 0;
let activeRouteMeta = null;

const CHARACTER_PROFILES = {
  robo: {
    id: "robo",
    name: "ナビロボ",
    sources: ["./DEMO-stand_2.png"],
    cols: 8,
    rows: 4,
    insetRatio: 0,
    topRatio: 0,
    bottomRatio: 0,
    frames: {
      idle: [
        [0, 0], [1, 0], [2, 0], [3, 0],
        [4, 0], [5, 0], [6, 0], [7, 0],
      ],
      listening: [
        [0, 1], [1, 1], [2, 1], [3, 1],
        [4, 1], [5, 1], [6, 1], [7, 1],
      ],
      speaking: [
        [0, 2], [1, 2], [2, 2], [3, 2],
        [4, 2], [5, 2], [6, 2], [7, 2],
      ],
      thinking: [
        [0, 3], [1, 3], [2, 3], [3, 3],
      ],
      happy: [
        [4, 2], [5, 2], [6, 2], [7, 2],
      ],
      error: [
        [7, 3],
      ],
    },
    pitch: 1.15,
    rate: 1.02,
    greeting: "ピピッ♪ ぼくナビロボ！おしゃべりも経路・料金案内も任せてね！",
    switchMsg: "ナビロボに交代したよ！いつでも話しかけてね♪",
  },
  koi: {
    id: "koi",
    name: "コイロボ",
    sources: ["./koiai.png"],
    cols: 8,
    rows: 3,
    insetRatio: 0.03,
    topRatio: 0.01,
    bottomRatio: 0.01,
    frames: {
      // 待機画面：まっすぐ前を向いて目・口・しっぽが動く（1行目 / row: 0）
      idle: [
        { col: 0, row: 0 },
        { col: 1, row: 0 },
        { col: 2, row: 0 },
        { col: 3, row: 0 },
        { col: 4, row: 0 },
        { col: 5, row: 0 },
        { col: 6, row: 0 },
        { col: 7, row: 0 },
      ],
      // 聞き取り中も正面待機フレーム（1行目 / row: 0）
      listening: [
        { col: 0, row: 0 },
        { col: 1, row: 0 },
        { col: 2, row: 0 },
        { col: 3, row: 0 },
        { col: 4, row: 0 },
        { col: 5, row: 0 },
        { col: 6, row: 0 },
        { col: 7, row: 0 },
      ],
      // 考えるエモート（2行目 / row: 1）
      thinking: [
        { col: 0, row: 1 },
        { col: 1, row: 1 },
        { col: 2, row: 1 },
        { col: 3, row: 1 },
        { col: 4, row: 1 },
        { col: 5, row: 1 },
        { col: 6, row: 1 },
        { col: 7, row: 1 },
      ],
      // 話し出すエモート（3行目 / row: 2）
      speaking: [
        { col: 0, row: 2 },
        { col: 1, row: 2 },
        { col: 2, row: 2 },
        { col: 3, row: 2 },
        { col: 4, row: 2 },
        { col: 5, row: 2 },
        { col: 6, row: 2 },
        { col: 7, row: 2 },
      ],
      happy: [
        { col: 0, row: 2 },
        { col: 1, row: 2 },
        { col: 2, row: 2 },
        { col: 3, row: 2 },
        { col: 4, row: 2 },
        { col: 5, row: 2 },
        { col: 6, row: 2 },
        { col: 7, row: 2 },
      ],
      error: [
        { col: 0, row: 1 },
        { col: 2, row: 1 },
        { col: 4, row: 1 },
      ],
    },
    pitch: 0.78,
    rate: 0.9,
    greeting: "うむ、お主か。どこへ向かうのじゃ？道案内も料金もこの長老に任せるがよい。",
    switchMsg: "わしが代わったぞ。行き先でも何でも、ゆっくり話しかけるがよい。",
  },
};

let currentCharId = localStorage.getItem("navirobo_char_id") || "koi";
if (!CHARACTER_PROFILES[currentCharId]) currentCharId = "koi";

const spriteSheetCache = {};
let activeMainCanvas = null;
let speechQueueTimer = null;

function getApiHeaders() {
  const headers = {
    "Content-Type": "application/json",
    "x-client-id": clientId,
  };
  const savedSessionId = localStorage.getItem(STORAGE_KEY_SUB_SESSION);
  if (savedSessionId) {
    headers["x-checkout-session-id"] = savedSessionId;
  }
  return headers;
}

window.getApiHeaders = getApiHeaders;
window.isProSubscriber = () => !subscriptionEnabled || isProSubscriber;

function canUseService() {
  if (!subscriptionEnabled) return true;
  if (isProSubscriber) return true;
  return freeUsageCount < FREE_PLAN_LIMIT;
}

function recordServiceUsage(serverRemaining) {
  if (!subscriptionEnabled || isProSubscriber) {
    updateSubscriptionUI();
    return;
  }
  if (typeof serverRemaining === "number" && Number.isFinite(serverRemaining)) {
    freeUsageCount = Math.max(0, FREE_PLAN_LIMIT - serverRemaining);
  } else {
    freeUsageCount = Math.min(FREE_PLAN_LIMIT, freeUsageCount + 1);
  }
  localStorage.setItem(STORAGE_KEY_USAGE_COUNT, String(freeUsageCount));
  updateSubscriptionUI();
}

function setSubscriptionActive(sessionId, active) {
  if (sessionId) {
    localStorage.setItem(STORAGE_KEY_SUB_SESSION, sessionId);
  }
  isProSubscriber = Boolean(active);
  localStorage.setItem(
    STORAGE_KEY_SUB_ACTIVE,
    isProSubscriber ? "true" : "false"
  );
  updateSubscriptionUI();
}

async function fetchServerConfig() {
  try {
    const res = await fetch("/api/config");
    if (!res.ok) return;
    const cfg = await res.json();
    subscriptionEnabled = cfg.subscriptionEnabled !== false;
    updateSubscriptionUI();
  } catch (err) {
    console.warn("Failed to load /api/config:", err);
  }
}

async function verifyAndApplyCheckoutSession(sessionId) {
  if (!subscriptionEnabled) return true;
  if (!sessionId) return false;
  try {
    const res = await fetch(
      `/api/verify-checkout-session?session_id=${encodeURIComponent(sessionId)}`,
      { headers: getApiHeaders() }
    );
    if (!res.ok) return false;
    const data = await res.json();
    if (data && data.active) {
      setSubscriptionActive(sessionId, true);
      const modal = $("subPaywallModal");
      if (modal) modal.classList.add("hidden");
      const welcomeMsg =
        "月額500円プランの登録が確認できたのじゃ！これで回数制限なく案内できるぞ。";
      setCharacterState("happy", welcomeMsg);
      return true;
    }
  } catch (err) {
    console.error("Failed to verify checkout session:", err);
  }
  return false;
}

async function startSubscriptionCheckout() {
  if (!subscriptionEnabled) {
    alert("現在サブスクなしのテストモード（制限なし）で動作中です。");
    return;
  }
  try {
    const res = await fetch("/api/create-checkout-session", {
      method: "POST",
      headers: getApiHeaders(),
      body: JSON.stringify({ clientId, characterId: currentCharId }),
    });
    const data = await res.json();
    if (res.ok && data.url) {
      if (data.sessionId) {
        localStorage.setItem(STORAGE_KEY_SUB_SESSION, data.sessionId);
      }
      window.location.href = data.url;
      return;
    }
    alert(data.message || "決済ページの作成に失敗しました。");
  } catch (err) {
    console.error("Checkout start error:", err);
    alert(`決済手続きの開始中にエラーが発生しました: ${err?.message || err}`);
  }
}

window.startSubscriptionCheckout = startSubscriptionCheckout;

function ensureSubscriptionModal() {
  if ($("subPaywallModal")) return $("subPaywallModal");

  const modal = document.createElement("div");
  modal.id = "subPaywallModal";
  modal.className =
    "hidden fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4";
  modal.innerHTML = `
    <div class="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200 space-y-4">
      <div class="flex items-center justify-between">
        <span class="px-2.5 py-1 rounded-full text-xs font-extrabold bg-amber-100 text-amber-900">
          無料枠（5回）終了のお知らせ
        </span>
        <button id="closePaywallBtn" type="button" class="text-slate-400 hover:text-slate-700 text-lg font-bold px-2">
          ✕
        </button>
      </div>
      <h3 class="text-lg font-extrabold text-slate-900">
        月額500円で案内・会話が無制限！
      </h3>
      <p class="text-xs sm:text-sm text-slate-600 leading-relaxed">
        無料プランでは最大<strong>5回</strong>までご利用いただけます。月額500円プランに登録すると、音声会話も経路・料金検索も回数制限なしで使い放題になります。
      </p>
      <div class="bg-indigo-50/80 border border-indigo-200 rounded-2xl p-3.5 text-xs sm:text-sm text-indigo-950 space-y-1">
        <p class="font-extrabold">✨ 月額500円プラン（税込）</p>
        <p>・音声対話 / ルート・運賃検索が<strong>無制限</strong></p>
        <p>・いつでも解約可能</p>
      </div>
      <div class="flex flex-col sm:flex-row gap-2 pt-1">
        <button id="paywallCheckoutBtn" type="button" class="flex-1 py-3 px-4 rounded-2xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-sm shadow-sm transition cursor-pointer">
          月額500円で無制限にする
        </button>
        <button id="paywallLaterBtn" type="button" class="py-3 px-4 rounded-2xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs sm:text-sm transition cursor-pointer">
          閉じる
        </button>
      </div>
    </div>
  `;
  document.body.appendChild(modal);

  $("closePaywallBtn").onclick = () => modal.classList.add("hidden");
  $("paywallLaterBtn").onclick = () => modal.classList.add("hidden");
  $("paywallCheckoutBtn").onclick = () => startSubscriptionCheckout();
  return modal;
}

function showSubscriptionPaywall(announceVoice = false) {
  if (!subscriptionEnabled) return;
  const modal = ensureSubscriptionModal();
  modal.classList.remove("hidden");
  const msg =
    "無料プランの5回を使い切ったのじゃ。月額500円プランに入れば無制限で案内できるぞ。";
  setCharacterState("idle", msg);
  if (announceVoice && currentMode === "voice") {
    sayShortPhrase(msg, false);
  }
}

function ensureSettingsSubscriptionCard() {
  const saveBtn = $("saveSettingsBtn");
  if (!saveBtn || $("settingsSubCard")) return;

  const container = saveBtn.parentElement;
  if (!container) return;

  const card = document.createElement("div");
  card.id = "settingsSubCard";
  card.className =
    "mt-3 mb-3 p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/70 text-xs sm:text-sm space-y-2";
  card.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <span class="font-extrabold text-indigo-950">💳 ご利用プラン</span>
      <span id="settingsPlanBadge" class="px-2 py-0.5 rounded-full text-[11px] font-extrabold bg-white text-indigo-800 border border-indigo-200">
        確認中...
      </span>
    </div>
    <p id="settingsPlanDesc" class="text-xs text-slate-700"></p>
    <button id="settingsSubscribeBtn" type="button" class="w-full py-2.5 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs transition cursor-pointer">
      月額500円で無制限プランに登録
    </button>
  `;
  container.insertBefore(card, saveBtn);
  $("settingsSubscribeBtn").onclick = () => startSubscriptionCheckout();
}

function updateSubscriptionUI() {
  ensureSettingsSubscriptionCard();

  if (!subscriptionEnabled) {
    if ($("settingsPlanBadge")) {
      $("settingsPlanBadge").textContent = "🧪 テストモード（無制限）";
    }
    if ($("settingsPlanDesc")) {
      $("settingsPlanDesc").textContent =
        "現在サブスクなしのテストモード（SUBSCRIPTION_ENABLED=false）のため、回数制限なしで利用できます。";
    }
    if ($("settingsSubscribeBtn")) {
      $("settingsSubscribeBtn").classList.add("hidden");
    }
    const existingPill = $("planStatusPill");
    if (existingPill) {
      existingPill.textContent = "🧪 テストモード（制限なし）";
    }
    return;
  }

  const remaining = Math.max(0, FREE_PLAN_LIMIT - freeUsageCount);
  const badgeText = isProSubscriber
    ? "👑 月額500円プラン（無制限）"
    : `🆓 無料プラン（残り ${remaining}/${FREE_PLAN_LIMIT}回）`;

  if ($("settingsPlanBadge")) {
    $("settingsPlanBadge").textContent = isProSubscriber
      ? "👑 無制限プラン有効"
      : `🆓 残り ${remaining} / ${FREE_PLAN_LIMIT}回`;
  }
  if ($("settingsPlanDesc")) {
    $("settingsPlanDesc").textContent = isProSubscriber
      ? "現在すべての音声会話・経路検索を回数制限なしでご利用いただけます。"
      : `無料プランは最大${FREE_PLAN_LIMIT}回まで利用できます（現在 ${freeUsageCount}回使用済み）。`;
  }
  if ($("settingsSubscribeBtn")) {
    $("settingsSubscribeBtn").classList.toggle("hidden", isProSubscriber);
  }

  let statusPill = $("planStatusPill");
  if (!statusPill) {
    const anchor = $("settingsSummaryVoice") || $("settingsSummaryInput");
    if (anchor && anchor.parentElement) {
      statusPill = document.createElement("button");
      statusPill.id = "planStatusPill";
      statusPill.type = "button";
      statusPill.className =
        "mt-1.5 inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-extrabold bg-indigo-50 text-indigo-800 border border-indigo-200 hover:bg-indigo-100 transition cursor-pointer";
      statusPill.onclick = () => {
        if (!isProSubscriber) showSubscriptionPaywall(false);
      };
      anchor.parentElement.appendChild(statusPill);
    }
  }
  if (statusPill) {
    statusPill.textContent = isProSubscriber
      ? badgeText
      : `${badgeText} ・ タップで無制限化`;
  }
}

function toElderSpeechStyle(text) {
  let s = String(text || "").trim();
  if (!s) return "";
  if (currentCharId !== "koi") return s;

  s = s
    .replace(/です。/g, "であるぞ。")
    .replace(/ます。/g, "のじゃ。")
    .replace(/ください。/g, "がよい。")
    .replace(/くださいね。/g, "のじゃ。")
    .replace(/ね。/g, "じゃな。")
    .replace(/よ。/g, "ぞ。");
  return s;
}

function getCharProfile() {
  return CHARACTER_PROFILES[currentCharId] || CHARACTER_PROFILES.koi;
}

function pickRobotJapaneseVoice() {
  if (!("speechSynthesis" in window)) return null;
  if (cachedCuteVoice) return cachedCuteVoice;

  const voices = speechSynthesis.getVoices() || [];
  const jaVoices = voices.filter((v) => /ja(-|_)?JP/i.test(v.lang));
  if (!jaVoices.length) return null;

  const preferredKeywords =
    currentCharId === "koi"
      ? [
          /ichiro/i,
          /otoya/i,
          /kenji/i,
          /google\s*日本語/i,
          /espeak/i,
          /haruka/i,
        ]
      : [
          /google\s*日本語/i,
          /espeak/i,
          /robot/i,
          /haruka/i,
          /sayaka/i,
          /kyoko/i,
        ];

  for (const pat of preferredKeywords) {
    const matched = jaVoices.find((v) => pat.test(v.name));
    if (matched) {
      cachedCuteVoice = matched;
      return matched;
    }
  }

  cachedCuteVoice = jaVoices[0];
  return cachedCuteVoice;
}

if ("speechSynthesis" in window) {
  speechSynthesis.onvoiceschanged = () => {
    cachedCuteVoice = null;
    pickRobotJapaneseVoice();
  };
}

function buildConciseSpeechChunks(rawText) {
  const styled = toElderSpeechStyle(rawText);
  const cleaned = styled
    .replace(/（[^）]*）/g, "")
    .replace(/\([^)]*\)/g, "")
    .replace(/[♪♡★☆・]+/g, " ")
    .replace(/ピピッ/g, "")
    .replace(/ぷくぷく/g, "")
    .replace(/([0-9０-９]+)分/g, "$1ふん")
    .replace(/([0-9０-９]+)円/g, "$1えん")
    .replace(/[〜～]+/g, "から")
    .replace(/[！!]+/g, "。")
    .replace(/\n+/g, "。")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return [];

  const rawSentences = cleaned
    .split("。")
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks = [];
  let totalLen = 0;

  for (const sentence of rawSentences) {
    const subParts =
      sentence.length > 40
        ? sentence
            .split("、")
            .map((p) => p.trim())
            .filter(Boolean)
        : [sentence];

    for (const part of subParts) {
      const clipped = part.length > 44 ? `${part.slice(0, 42)}。` : `${part}。`;
      if (chunks.length >= 3 || totalLen + clipped.length > 105) {
        return chunks;
      }
      chunks.push(clipped);
      totalLen += clipped.length;
    }
  }

  return chunks;
}

function sayShortPhrase(phrase, continueListeningAfter = false) {
  if (!("speechSynthesis" in window) || !phrase) return;
  const chunks = buildConciseSpeechChunks(phrase);
  if (!chunks.length) return;

  const joinedKey = chunks.join("");
  if (isSpeaking && joinedKey === lastSpokenPhrase) {
    return;
  }

  clearTimeout(speechQueueTimer);
  speechSynthesis.cancel();
  lastSpokenPhrase = joinedKey;

  cachedCuteVoice = null;
  const targetVoice = pickRobotJapaneseVoice();
  const profile = getCharProfile();
  let index = 0;

  const speakNextChunk = () => {
    if (index >= chunks.length) {
      stopSpeech();
      if (continueListeningAfter && handsFreeEnabled && currentMode === "voice") {
        setTimeout(() => {
          if (!isListening && !isSpeaking && currentMode === "voice") {
            if (typeof window.startVoice === "function") window.startVoice();
          }
        }, 650);
      }
      return;
    }

    const utterance = new SpeechSynthesisUtterance(chunks[index]);
    if (targetVoice) utterance.voice = targetVoice;
    utterance.lang = "ja-JP";
    utterance.rate = profile.rate;
    utterance.pitch = profile.pitch;
    utterance.volume = 1.0;

    utterance.onstart = () => {
      isSpeaking = true;
      if ($("speakBtn")) $("speakBtn").textContent = "⏹️ 停止";
      if ($("speakingIndicator")) {
        $("speakingIndicator").classList.replace("hidden", "flex");
      }
      setCharacterState("speaking");
    };

    utterance.onend = () => {
      index += 1;
      speechQueueTimer = setTimeout(speakNextChunk, 320);
    };

    utterance.onerror = () => {
      stopSpeech();
    };

    speechSynthesis.speak(utterance);
  };

  speakNextChunk();
}

function stopSpeech() {
  clearTimeout(speechQueueTimer);
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  isSpeaking = false;
  lastSpokenPhrase = "";
  if ($("speakBtn")) $("speakBtn").textContent = "🔊 読み上げ";
  if ($("speakingIndicator"))
    $("speakingIndicator").classList.replace("flex", "hidden");
  if (!isListening) setCharacterState("idle");
}

function modeIconLabel(mode) {
  switch (mode) {
    case "subway":
      return "🚇 地下鉄";
    case "train":
      return "🚆 電車・JR";
    case "shinkansen":
      return "🚄 新幹線";
    case "bus":
      return "🚌 バス";
    case "walk":
      return "🚶 徒歩";
    case "ferry":
      return "⛴️ 船";
    default:
      return "🧭 案内";
  }
}

function renderRouteStepPanel() {
  if (!activeRouteSteps.length) return;
  const step = activeRouteSteps[activeRouteIndex] || activeRouteSteps[0];
  const total = activeRouteSteps.length;
  const isLast = activeRouteIndex >= total - 1;

  window.__stepNavActive = true;
  window.__currentStepIndex = activeRouteIndex;

  let panel = $("routeStepGuidePanel");
  if (!panel) {
    const anchor = $("charBubble")?.parentElement || document.body;
    panel = document.createElement("div");
    panel.id = "routeStepGuidePanel";
    panel.className =
      "mt-3 p-3.5 rounded-2xl border border-indigo-200 bg-indigo-50/80 text-xs sm:text-sm space-y-2.5";
    anchor.appendChild(panel);
  }

  const metaLine = activeRouteMeta
    ? [
        activeRouteMeta.origin && activeRouteMeta.destination
          ? `${activeRouteMeta.origin} → ${activeRouteMeta.destination}`
          : "",
        activeRouteMeta.totalDurationText
          ? `目安 ${activeRouteMeta.totalDurationText}`
          : "",
        activeRouteMeta.fareText ? `運賃 ${activeRouteMeta.fareText}` : "",
      ]
        .filter(Boolean)
        .join(" / ")
    : "";

  const ioLine =
    step.boarding || step.alighting
      ? `乗車: ${step.boarding || "-"} ／ 下車: ${step.alighting || "-"}`
      : "";

  panel.innerHTML = `
    <div class="flex items-center justify-between gap-2">
      <span class="font-extrabold text-indigo-950">
        ${modeIconLabel(step.mode)} ステップ ${activeRouteIndex + 1} / ${total}
        ${step.durationText ? `<span class="ml-1 text-indigo-700">（${step.durationText}）</span>` : ""}
      </span>
      <button id="clearRouteStepsBtn" type="button" class="text-[11px] font-bold text-slate-500 hover:text-slate-800 px-1.5 py-0.5">
        終了
      </button>
    </div>
    ${metaLine ? `<p class="text-[11px] font-bold text-indigo-800">${metaLine}</p>` : ""}
    <div class="bg-white/90 rounded-xl p-2.5 border border-indigo-100 space-y-1">
      <p class="font-extrabold text-slate-900">${step.lineName || step.title}</p>
      ${ioLine ? `<p class="text-[11px] font-bold text-slate-600">${ioLine}</p>` : ""}
      <p class="text-xs text-slate-700 leading-relaxed">${step.detail}</p>
      ${step.fareText ? `<p class="text-[11px] font-bold text-amber-800">💡 運賃目安 ${step.fareText}</p>` : ""}
    </div>
    <div class="flex items-center gap-2">
      <button id="prevRouteStepBtn" type="button" ${
        activeRouteIndex <= 0 ? "disabled" : ""
      } class="px-3 py-1.5 rounded-xl bg-white border border-slate-200 text-slate-700 font-bold text-xs disabled:opacity-40 cursor-pointer">
        ← 前へ
      </button>
      <button id="repeatRouteStepBtn" type="button" class="px-3 py-1.5 rounded-xl bg-white border border-indigo-200 text-indigo-800 font-bold text-xs cursor-pointer">
        🔊 案内を聞く
      </button>
      <button id="nextRouteStepBtn" type="button" class="flex-1 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-extrabold text-xs cursor-pointer">
        ${isLast ? "🎉 到着・案内完了" : "次の乗り継ぎ・手順へ →"}
      </button>
    </div>
  `;

  if ($("prevRouteStepBtn"))
    $("prevRouteStepBtn").onclick = () => window.prevRouteStep();
  if ($("repeatRouteStepBtn"))
    $("repeatRouteStepBtn").onclick = () => window.speakCurrentRouteStep();
  if ($("nextRouteStepBtn"))
    $("nextRouteStepBtn").onclick = () => window.nextRouteStep();
  if ($("clearRouteStepsBtn"))
    $("clearRouteStepsBtn").onclick = () => window.clearRouteSteps();
}

window.speakCurrentRouteStep = () => {
  if (!activeRouteSteps.length) return;
  const step = activeRouteSteps[activeRouteIndex] || activeRouteSteps[0];
  const spoken =
    step.speech ||
    `ステップ${activeRouteIndex + 1}、${step.lineName || step.title}。${step.detail}`;
  speechScript = spoken;
  setCharacterState(
    "speaking",
    `${step.lineName || step.title}：${step.detail}`
  );
  sayShortPhrase(spoken, false);
};

window.setRouteSteps = (routePlanOrSteps, autoSpeak = true) => {
  const steps = Array.isArray(routePlanOrSteps)
    ? routePlanOrSteps
    : Array.isArray(routePlanOrSteps?.steps)
      ? routePlanOrSteps.steps
      : [];

  if (!steps.length) return;

  activeRouteSteps = steps;
  activeRouteIndex = 0;
  activeRouteMeta =
    routePlanOrSteps && !Array.isArray(routePlanOrSteps)
      ? {
          origin: routePlanOrSteps.origin || "",
          destination: routePlanOrSteps.destination || "",
          totalDurationText: routePlanOrSteps.totalDurationText || "",
          fareText: routePlanOrSteps.fareText || "",
          summary: routePlanOrSteps.summary || "",
        }
      : null;

  renderRouteStepPanel();
  const first = activeRouteSteps[0];
  const label = first.lineName || first.title;
  const bubble = `【ステップ1/${activeRouteSteps.length}】${label}：${first.detail}`;
  setCharacterState("speaking", bubble);
  if (autoSpeak && currentMode === "voice") {
    sayShortPhrase(first.speech || `${label}。${first.detail}`, false);
  }
};

window.nextRouteStep = () => {
  if (!activeRouteSteps.length) return;
  if (activeRouteIndex < activeRouteSteps.length - 1) {
    activeRouteIndex += 1;
    renderRouteStepPanel();
    const step = activeRouteSteps[activeRouteIndex];
    const label = step.lineName || step.title;
    const bubble = `【ステップ${activeRouteIndex + 1}/${activeRouteSteps.length}】${label}：${step.detail}`;
    setCharacterState("speaking", bubble);
    if (currentMode === "voice") {
      sayShortPhrase(step.speech || `${label}。${step.detail}`, false);
    }
  } else {
    const dest = activeRouteMeta?.destination || "目的地";
    const doneMsg = `${dest}までの案内は一通り終わったのじゃ。気をつけて向かうがよいぞ。`;
    setCharacterState("happy", doneMsg);
    if (currentMode === "voice") {
      sayShortPhrase(doneMsg, false);
    }
  }
};

window.prevRouteStep = () => {
  if (!activeRouteSteps.length || activeRouteIndex <= 0) return;
  activeRouteIndex -= 1;
  renderRouteStepPanel();
  const step = activeRouteSteps[activeRouteIndex];
  const label = step.lineName || step.title;
  const bubble = `【ステップ${activeRouteIndex + 1}/${activeRouteSteps.length}】${label}：${step.detail}`;
  setCharacterState("speaking", bubble);
  if (currentMode === "voice") {
    sayShortPhrase(step.speech || `${label}。${step.detail}`, false);
  }
};

window.clearRouteSteps = () => {
  activeRouteSteps = [];
  activeRouteIndex = 0;
  activeRouteMeta = null;
  window.__stepNavActive = false;
  window.__currentStepIndex = 0;
  const panel = $("routeStepGuidePanel");
  if (panel) panel.remove();
  setCharacterState("idle", "経路案内を終了したのじゃ。また行き先を教えておくれ。");
};

window.handleServerRoutePlan = (data) => {
  if (
    data &&
    data.routePlan &&
    Array.isArray(data.routePlan.steps) &&
    data.routePlan.steps.length
  ) {
    window.setRouteSteps(data.routePlan, true);
    return true;
  }
  return false;
};

function hasExistingTransparency(data) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) {
      return true;
    }
  }
  return false;
}

function createPreparedSpriteCanvas(img) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);

  try {
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    if (hasExistingTransparency(data)) {
      return canvas;
    }

    const visited = new Uint8Array(w * h);
    const stack = [];

    const isOuterDarkBg = (idx) => {
      const p = idx * 4;
      return data[p] < 24 && data[p + 1] < 24 && data[p + 2] < 28;
    };

    const pushIfBg = (x, y) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      const idx = y * w + x;
      if (visited[idx]) return;
      visited[idx] = 1;
      if (isOuterDarkBg(idx)) stack.push(idx);
    };

    for (let x = 0; x < w; x++) {
      pushIfBg(x, 0);
      pushIfBg(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      pushIfBg(0, y);
      pushIfBg(w - 1, y);
    }

    while (stack.length > 0) {
      const idx = stack.pop();
      data[idx * 4 + 3] = 0;
      const x = idx % w;
      const y = (idx - x) / w;
      pushIfBg(x + 1, y);
      pushIfBg(x - 1, y);
      pushIfBg(x, y + 1);
      pushIfBg(x, y - 1);
    }

    ctx.putImageData(imageData, 0, 0);
  } catch {
    // 透過処理に失敗した場合も元画像Canvasをそのまま使用
  }
  return canvas;
}

function normalizeFrameSpec(frameItem) {
  if (Array.isArray(frameItem)) {
    return {
      col: Number(frameItem[0] || 0),
      row: Number(frameItem[1] || 0),
    };
  }
  if (frameItem && typeof frameItem === "object") {
    return {
      col: Number(frameItem.col || 0),
      row: Number(frameItem.row || 0),
      topRatio: frameItem.topRatio,
      bottomRatio: frameItem.bottomRatio,
    };
  }
  return { col: 0, row: 0 };
}

function getFrameSourceInfo(frameItem) {
  const profile = getCharProfile();
  const spec = normalizeFrameSpec(frameItem);
  if (!activeMainCanvas) return null;

  const cols = profile.cols;
  const rows = profile.rows;

  const safeCol = Math.max(0, Math.min(cols - 1, spec.col));
  const safeRow = Math.max(0, Math.min(rows - 1, spec.row));

  const cellW = activeMainCanvas.width / cols;
  const cellH = activeMainCanvas.height / rows;

  const insetX = cellW * 0.03;
  const topRatio = spec.topRatio ?? profile.topRatio ?? 0;
  const bottomRatio = spec.bottomRatio ?? profile.bottomRatio ?? 0;

  const topPad = cellH * topRatio;
  const bottomPad = cellH * bottomRatio;

  const sx = Math.max(0, safeCol * cellW + insetX);
  const sy = Math.max(0, safeRow * cellH + topPad);
  const rawBottom = (safeRow + 1) * cellH - bottomPad;
  const ey = Math.min(activeMainCanvas.height, Math.max(sy + 1, rawBottom));

  return {
    canvas: activeMainCanvas,
    sx,
    sy,
    sw: Math.max(1, cellW - insetX * 2),
    sh: Math.max(1, ey - sy),
  };
}

function ensureFixedFrameCanvas(containerEl) {
  let frameCanvas = containerEl.querySelector("canvas.sprite-frame-canvas");
  if (!frameCanvas) {
    frameCanvas = document.createElement("canvas");
    frameCanvas.className = "sprite-frame-canvas";
    frameCanvas.width = 240;
    frameCanvas.height = 240;
    containerEl.innerHTML = "";
    containerEl.appendChild(frameCanvas);
  }
  return frameCanvas;
}

function drawAspectFitFrame(ctx, canvasSize, info) {
  const scale = Math.min(canvasSize / info.sw, canvasSize / info.sh) * 0.92;
  const dw = info.sw * scale;
  const dh = info.sh * scale;
  const dx = (canvasSize - dw) * 0.5;
  const dy = (canvasSize - dh) * 0.5;
  ctx.drawImage(info.canvas, info.sx, info.sy, info.sw, info.sh, dx, dy, dw, dh);
}

function renderSmoothSpriteFrame(containerEl, currFrameItem, nowMs, stateKey) {
  if (!containerEl) return;
  const info = getFrameSourceInfo(currFrameItem);
  if (!info) return;

  const frameCanvas = ensureFixedFrameCanvas(containerEl);
  const size = frameCanvas.width;
  const ctx = frameCanvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);

  const phase = nowMs * 0.004;
  const breathScale =
    stateKey === "speaking"
      ? 1 + Math.sin(nowMs * 0.014) * 0.016
      : 1 + Math.sin(phase) * 0.01;

  const listeningOffsetY =
    currentCharId === "koi" && stateKey === "listening" ? -6 : 0;

  const bobY =
    stateKey === "thinking"
      ? Math.sin(nowMs * 0.006) * 2.5
      : Math.sin(phase) * 2.0 + listeningOffsetY;

  const tiltRad =
    stateKey === "thinking"
      ? Math.sin(nowMs * 0.005) * 0.03
      : Math.sin(phase * 0.8) * 0.01;

  ctx.save();
  ctx.translate(size * 0.5, size * 0.5 + bobY);
  ctx.rotate(tiltRad);
  ctx.scale(breathScale, breathScale);
  ctx.translate(-size * 0.5, -size * 0.5);

  drawAspectFitFrame(ctx, size, info);
  ctx.restore();
}

function drawStaticFrameToContainer(containerEl, frameItem) {
  if (!containerEl) return;
  const info = getFrameSourceInfo(frameItem);
  if (!info) return;

  const frameCanvas = ensureFixedFrameCanvas(containerEl);
  const size = frameCanvas.width;
  const ctx = frameCanvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);
  drawAspectFitFrame(ctx, size, info);
}

function renderAllStaticPreviews() {
  const firstFrame = getCharProfile().frames.idle?.[0] || { col: 0, row: 0 };
  document.querySelectorAll(".stand-loading, .stand-mini").forEach((el) => {
    drawStaticFrameToContainer(el, firstFrame);
  });
}

function loadFirstAvailableCanvas(sourcesList, cacheKey, onDone) {
  if (!Array.isArray(sourcesList) || !sourcesList.length) {
    if (onDone) onDone(null);
    return;
  }
  if (spriteSheetCache[cacheKey]) {
    if (onDone) onDone(spriteSheetCache[cacheKey]);
    return;
  }

  const tryNext = (index) => {
    if (index >= sourcesList.length) {
      if (onDone) onDone(null);
      return;
    }
    const src = sourcesList[index];
    const probe = new Image();
    probe.onload = () => {
      const prepared = createPreparedSpriteCanvas(probe);
      spriteSheetCache[cacheKey] = prepared;
      if (onDone) onDone(prepared);
    };
    probe.onerror = () => tryNext(index + 1);
    probe.src = src;
  };

  tryNext(0);
}

function resolveCharSpriteImage(charId = currentCharId, onLoaded) {
  const profile = CHARACTER_PROFILES[charId] || CHARACTER_PROFILES.koi;
  const targetId = profile.id;

  loadFirstAvailableCanvas(
    profile.sources,
    `${targetId}_main`,
    (mainCanvas) => {
      if (currentCharId !== targetId) return;
      activeMainCanvas = mainCanvas;
      renderAllStaticPreviews();
      setCharacterState("idle");
      if (onLoaded) onLoaded();
    }
  );
}

window.switchCharacter = (charId, announce = true) => {
  if (!CHARACTER_PROFILES[charId]) return;
  currentCharId = charId;
  cachedCuteVoice = null;
  localStorage.setItem("navirobo_char_id", charId);
  const profile = getCharProfile();
  if (typeof window.updateSettingsSummary === "function") {
    window.updateSettingsSummary();
  }

  resolveCharSpriteImage(charId, () => {
    if (announce) {
      setCharacterState("happy", profile.switchMsg);
      sayShortPhrase(profile.switchMsg, false);
    }
  });
};

function stopExprLoops() {
  clearInterval(idleExprTimer);
  clearInterval(talkExprTimer);
  idleExprTimer = null;
  talkExprTimer = null;
  if (animRafId !== null) {
    cancelAnimationFrame(animRafId);
    animRafId = null;
  }
}

function startSmoothFrameLoop(framesList, stepMs, stateKey) {
  stopExprLoops();
  const list = Array.isArray(framesList) ? framesList : [framesList];
  if (!list.length) return;

  animStateKey = stateKey;
  animFrameIndex = 0;
  animStepDurationMs = stepMs;
  animLastStepTime = performance.now();

  const tick = (nowMs) => {
    if (!activeMainCanvas) {
      animRafId = requestAnimationFrame(tick);
      return;
    }

    const elapsed = nowMs - animLastStepTime;
    if (list.length > 1 && elapsed >= animStepDurationMs) {
      animFrameIndex = (animFrameIndex + 1) % list.length;
      animLastStepTime = nowMs;
    }

    const currFrame = list[animFrameIndex % list.length];
    const standSprite = $("standSprite");
    const replySprite = $("replyStandSprite");

    if (standSprite) {
      renderSmoothSpriteFrame(standSprite, currFrame, nowMs, animStateKey);
    }
    if (
      replySprite &&
      (animStateKey === "idle" ||
        animStateKey === "speaking" ||
        animStateKey === "happy")
    ) {
      renderSmoothSpriteFrame(replySprite, currFrame, nowMs, animStateKey);
    }

    animRafId = requestAnimationFrame(tick);
  };

  animRafId = requestAnimationFrame(tick);
}

function startIdleAnimation() {
  const stepMs = currentCharId === "koi" ? 320 : 460;
  startSmoothFrameLoop(getCharProfile().frames.idle, stepMs, "idle");
}

function setCharacterState(state, bubbleText) {
  const avatar = $("avatarWrap");
  const replyAvatar = $("replyAvatarWrap");
  const badge = $("charStateBadge");
  const profile = getCharProfile();
  const stepActive = Boolean(window.__stepNavActive);
  const stepIdx = Number(window.__currentStepIndex || 0);

  if (avatar) {
    avatar.classList.remove(
      "char-idle",
      "char-listening",
      "char-speaking",
      "char-happy"
    );
  }
  if (replyAvatar) {
    replyAvatar.classList.remove(
      "char-idle",
      "char-listening",
      "char-speaking",
      "char-happy"
    );
  }

  if (state === "listening") {
    if (avatar) avatar.classList.add("char-listening");
    startSmoothFrameLoop(profile.frames.listening, 340, "listening");
    if (badge) {
      badge.textContent = "👂 聞き取り中";
      badge.className =
        "text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700";
    }
  } else if (state === "speaking") {
    if (avatar) avatar.classList.add("char-speaking");
    if (replyAvatar) replyAvatar.classList.add("char-speaking");
    startSmoothFrameLoop(profile.frames.speaking, 220, "speaking");
    if (badge) {
      badge.textContent = "💬 お話し中";
      badge.className =
        "text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700";
    }
  } else if (state === "thinking") {
    if (avatar) avatar.classList.add("char-idle");
    startSmoothFrameLoop(profile.frames.thinking, 360, "thinking");
    if (badge) {
      badge.textContent = "🔍 考え中";
      badge.className =
        "text-[10px] font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800";
    }
  } else if (state === "happy") {
    if (avatar) avatar.classList.add("char-happy");
    if (replyAvatar) replyAvatar.classList.add("char-happy");
    startSmoothFrameLoop(
      profile.frames.happy || profile.frames.speaking,
      260,
      "happy"
    );
    if (badge) {
      badge.textContent = "✨ 到着・完了！";
      badge.className =
        "text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800";
    }
  } else if (state === "error") {
    if (avatar) avatar.classList.add("char-idle");
    startSmoothFrameLoop(profile.frames.error, 420, "error");
    if (badge) {
      badge.textContent = "⚠️ エラー";
      badge.className =
        "text-[10px] font-bold px-2.5 py-1 rounded-full bg-rose-100 text-rose-700";
    }
  } else {
    if (avatar) avatar.classList.add("char-idle");
    if (replyAvatar) replyAvatar.classList.add("char-idle");
    startIdleAnimation();
    if (badge) {
      badge.textContent = stepActive
        ? `🧭 ステップ${stepIdx + 1}`
        : "待機中";
      badge.className = stepActive
        ? "text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-800"
        : "text-[10px] font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-700";
    }
  }

  if (bubbleText && $("charBubble")) {
    $("charBubble").textContent = bubbleText;
  }
}

window.addEventListener("DOMContentLoaded", async () => {
  await fetchServerConfig();
  updateSubscriptionUI();
  resolveCharSpriteImage(currentCharId);

  if (!subscriptionEnabled) return;

  const params = new URLSearchParams(window.location.search);
  const urlSessionId =
    params.get("session_id") || params.get("checkout_session_id");
  const savedSessionId = localStorage.getItem(STORAGE_KEY_SUB_SESSION);

  if (urlSessionId) {
    await verifyAndApplyCheckoutSession(urlSessionId);
    params.delete("session_id");
    params.delete("checkout_session_id");
    const cleanQuery = params.toString();
    const cleanUrl = `${window.location.pathname}${cleanQuery ? `?${cleanQuery}` : ""}`;
    window.history.replaceState({}, "", cleanUrl);
  } else if (savedSessionId) {
    await verifyAndApplyCheckoutSession(savedSessionId);
  }
});