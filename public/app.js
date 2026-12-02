const $ = (id) => document.getElementById(id);

let candidates = [];
let bestId = "";
let selectedId = "";
let originCoords = null;
let speechScript = "";
let isSpeaking = false;
let autoSpeak = false;
let handsFreeEnabled = false;
let recognition = null;
let isListening = false;
let currentMode = "voice"; // "voice" | "input"
let idleExprTimer = null;
let talkExprTimer = null;
let cachedCuteVoice = null;
let activeSpriteUrl = "./DEMO-stand_2.png";
const spriteCols = 8;
const spriteRows = 4;

// ステップ伴走ナビゲーション用状態
let stepNavActive = false;
let currentStepIndex = 0;

// 通常会話の履歴（直近のやり取りを保持）
let chatHistory = [];

// サブスクリプション状態（サーバー側の確定ステータスと同期）
const SUB_STORAGE_KEY = "transit_ai_sub_state_v1";
let freeSearchLimit = 10;
let freeChatLimit = 30;
let stripeEnabled = false;

function getTodayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function getOrCreateUserId() {
  const key = "transit_ai_user_id_v1";
  try {
    let uid = localStorage.getItem(key);
    if (!uid) {
      uid = `u_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(key, uid);
    }
    return uid;
  } catch {
    return "guest_user";
  }
}

const currentUserId = getOrCreateUserId();

function loadSubscriptionState() {
  const today = getTodayKey();
  try {
    const raw = localStorage.getItem(SUB_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const isSameDay = parsed.date === today;
      return {
        plan: parsed.plan === "plus" ? "plus" : "free",
        date: today,
        searchCount: isSameDay ? Number(parsed.searchCount) || 0 : 0,
        chatCount: isSameDay ? Number(parsed.chatCount) || 0 : 0,
      };
    }
  } catch {
    // ストレージ利用不可時はデフォルト
  }
  return { plan: "free", date: today, searchCount: 0, chatCount: 0 };
}

let subState = loadSubscriptionState();

function saveSubscriptionState() {
  try {
    localStorage.setItem(SUB_STORAGE_KEY, JSON.stringify(subState));
  } catch {
    // 無視
  }
  renderSubscriptionUI();
}

function isPlusMember() {
  return subState.plan === "plus";
}

function canUseSearch() {
  if (isPlusMember()) return true;
  if (subState.date !== getTodayKey()) {
    subState.date = getTodayKey();
    subState.searchCount = 0;
    subState.chatCount = 0;
  }
  return subState.searchCount < freeSearchLimit;
}

function consumeSearchQuota() {
  if (isPlusMember()) return;
  subState.searchCount += 1;
  saveSubscriptionState();
}

function canUseChat() {
  if (isPlusMember()) return true;
  if (subState.date !== getTodayKey()) {
    subState.date = getTodayKey();
    subState.searchCount = 0;
    subState.chatCount = 0;
  }
  return subState.chatCount < freeChatLimit;
}

function consumeChatQuota() {
  if (isPlusMember()) return;
  subState.chatCount += 1;
  saveSubscriptionState();
}

function renderSubscriptionUI() {
  const badge = $("planBadge");
  const usageText = $("subUsageText");
  const freeBtn = $("selectFreePlanBtn");
  const plusBtn = $("selectPlusPlanBtn");

  if (badge) {
    if (isPlusMember()) {
      badge.textContent = "✨ Plus会員";
      badge.className = "shrink-0 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 transition";
    } else {
      badge.textContent = `無料 (${subState.searchCount}/${freeSearchLimit})`;
      badge.className = "shrink-0 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 hover:bg-slate-200 transition";
    }
  }

  if (usageText) {
    if (isPlusMember()) {
      usageText.textContent = "現在：✨ ナビロボ Plus（検索・会話ともに無制限）";
    } else {
      usageText.textContent = `現在：無料プラン（本日の検索 ${subState.searchCount}/${freeSearchLimit}回 ・ 会話 ${subState.chatCount}/${freeChatLimit}回）`;
    }
  }

  if (freeBtn) {
    if (!isPlusMember()) {
      freeBtn.disabled = true;
      freeBtn.textContent = "現在のプラン";
    } else {
      freeBtn.disabled = false;
      freeBtn.textContent = stripeEnabled ? "契約管理・解約（ポータル）" : "無料プランに戻す";
    }
  }

  if (plusBtn) {
    plusBtn.disabled = isPlusMember();
    plusBtn.textContent = isPlusMember() ? "✨ Plusプラン利用中" : "Plusプランを開始する";
  }
}

async function syncSubscriptionWithServer() {
  const params = new URLSearchParams(window.location.search);
  const checkoutStatus = params.get("checkout");
  const sessionId = params.get("session_id");

  if (checkoutStatus === "success" && sessionId) {
    try {
      await fetch("/api/subscription/verify-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: currentUserId, sessionId }),
      });
    } catch {
      // 無視
    }
    window.history.replaceState({}, "", window.location.pathname);
  } else if (checkoutStatus === "cancel") {
    window.history.replaceState({}, "", window.location.pathname);
  }

  try {
    const res = await fetch(`/api/subscription/status?userId=${encodeURIComponent(currentUserId)}`);
    if (!res.ok) return;
    const data = await res.json();
    subState.plan = data.plan === "plus" ? "plus" : "free";
    if (typeof data.searchCount === "number") subState.searchCount = data.searchCount;
    if (typeof data.chatCount === "number") subState.chatCount = data.chatCount;
    if (typeof data.searchLimit === "number") freeSearchLimit = data.searchLimit;
    if (typeof data.chatLimit === "number") freeChatLimit = data.chatLimit;
    stripeEnabled = Boolean(data.stripeEnabled);
    saveSubscriptionState();

    if (checkoutStatus === "success" && subState.plan === "plus") {
      setCharacterState("idle", "ピピッ♪ Plusプランの登録が完了したロボ！無制限で案内するね♪");
    }
  } catch {
    // オフライン時はローカル表示を維持
  }
}

function showSubFeedback(msg, isError = false) {
  const fb = $("subFeedback");
  if (!fb) return;
  if (!msg) {
    fb.textContent = "";
    fb.classList.add("hidden");
    return;
  }
  fb.textContent = msg;
  fb.className = isError
    ? "text-xs font-bold text-center text-rose-700"
    : "text-xs font-bold text-center text-emerald-700";
  fb.classList.remove("hidden");
}

function openSubModal(noticeMsg = "") {
  renderSubscriptionUI();
  showSubFeedback(noticeMsg, false);
  const modal = $("subModal");
  if (modal) modal.classList.remove("hidden");
}

function closeSubModal() {
  const modal = $("subModal");
  if (modal) modal.classList.add("hidden");
}

if ($("openSubBtn")) $("openSubBtn").onclick = () => openSubModal("");
if ($("planBadge")) $("planBadge").onclick = () => openSubModal("");
if ($("closeSubBtn")) $("closeSubBtn").onclick = closeSubModal;

if ($("selectFreePlanBtn")) {
  $("selectFreePlanBtn").onclick = async () => {
    if (!isPlusMember()) return;

    if (stripeEnabled) {
      try {
        $("selectFreePlanBtn").disabled = true;
        const res = await fetch("/api/subscription/portal", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ userId: currentUserId }),
        });
        const data = await res.json();
        if (data?.url) {
          window.location.href = data.url;
          return;
        }
        showSubFeedback(data?.error || "契約管理画面を開けませんでした。", true);
      } catch {
        showSubFeedback("通信エラーが発生しました。", true);
      } finally {
        renderSubscriptionUI();
      }
      return;
    }

    // テストモード時のフォールバック切替
    try {
      await fetch("/api/subscription/activate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: currentUserId, plan: "free" }),
      });
    } catch {
      // 無視
    }
    subState.plan = "free";
    saveSubscriptionState();
    showSubFeedback("無料プランに切り替えました。");
  };
}

if ($("selectPlusPlanBtn")) {
  $("selectPlusPlanBtn").onclick = async () => {
    if (isPlusMember()) return;
    const btn = $("selectPlusPlanBtn");
    btn.disabled = true;
    btn.textContent = "準備中...";

    try {
      const res = await fetch("/api/subscription/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId: currentUserId }),
      });
      const data = await res.json();

      if (data?.checkoutUrl) {
        window.location.href = data.checkoutUrl;
        return;
      }

      if (data?.plan === "plus") {
        subState.plan = "plus";
        saveSubscriptionState();
        showSubFeedback("✨ ナビロボ Plus（テストモード）が有効になりました！検索・会話が無制限で使えます。");
        setCharacterState("idle", "ピピッ♪ Plusプランありがとうロボ！たくさんお出かけしようね♪");
        return;
      }

      showSubFeedback(data?.error || "決済画面を開けませんでした。", true);
    } catch {
      showSubFeedback("決済画面を開けませんでした。時間をおいて再度お試しください。", true);
    } finally {
      renderSubscriptionUI();
    }
  };
}

let searchSettings = {
  includeFlight: true,
  preference: "shortest",
};

const MODE_BADGE = {
  flight: '<span class="px-2 py-0.5 text-xs font-bold rounded bg-indigo-50 text-indigo-800 border border-indigo-200">✈️ 飛行機</span>',
  train: '<span class="px-2 py-0.5 text-xs font-bold rounded bg-sky-50 text-sky-800 border border-sky-200">🚃 電車</span>',
  bus: '<span class="px-2 py-0.5 text-xs font-bold rounded bg-amber-50 text-amber-800 border border-amber-200">🚌 バス</span>',
  walk: '<span class="px-2 py-0.5 text-xs font-bold rounded bg-slate-100 text-slate-700 border border-slate-200">🚶 徒歩</span>',
};

function pickRobotJapaneseVoice() {
  if (!("speechSynthesis" in window)) return null;
  if (cachedCuteVoice) return cachedCuteVoice;

  const voices = speechSynthesis.getVoices() || [];
  const jaVoices = voices.filter((v) => /ja(-|_)?JP/i.test(v.lang));
  if (!jaVoices.length) return null;

  const preferredKeywords = [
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

function prettifySpeechText(rawText) {
  return String(rawText || "")
    .replace(/[♪♡★☆]+/g, "")
    .replace(/向かうよ！/g, "、移動を開始します。")
    .replace(/見つかったよ！/g, "、ルートを検出しました。")
    .replace(/調べているよ！/g, "、データを検索中です。")
    .replace(/ごめんね、/g, "エラー。すみません、")
    .replace(/([0-9０-９]+)分/g, "$1ふん")
    .replace(/([0-9０-９]+)円/g, "$1えん")
    .replace(/[、,]+/g, " ")
    .replace(/[〜～]+/g, " ")
    .replace(/[！!]+/g, "。")
    .replace(/っ！/g, "。")
    .replace(/。+/g, "。")
    .replace(/\s+/g, " ")
    .trim();
}

function sayShortPhrase(phrase, continueListeningAfter = false) {
  if (!("speechSynthesis" in window) || !phrase) return;
  speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(prettifySpeechText(phrase));
  const robotVoice = pickRobotJapaneseVoice();
  if (robotVoice) utterance.voice = robotVoice;

  utterance.lang = "ja-JP";
  utterance.rate = 1.0;
  utterance.pitch = 1.16;
  utterance.volume = 1.0;

  utterance.onstart = () => {
    isSpeaking = true;
    $("speakBtn").textContent = "⏹️ 停止";
    $("speakingIndicator").classList.replace("hidden", "flex");
    setCharacterState("speaking");
  };
  utterance.onend = utterance.onerror = () => {
    stopSpeech();
    if (continueListeningAfter && handsFreeEnabled && currentMode === "voice") {
      setTimeout(() => startVoice(), 350);
    }
  };
  speechSynthesis.speak(utterance);
}

function createTransparentSpriteDataUrl(img) {
  try {
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);

    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;
    const visited = new Uint8Array(w * h);
    const stack = [];

    const isBlackBg = (idx) => {
      const p = idx * 4;
      return data[p] < 38 && data[p + 1] < 38 && data[p + 2] < 42;
    };

    const pushIfBg = (x, y) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      const idx = y * w + x;
      if (visited[idx]) return;
      visited[idx] = 1;
      if (isBlackBg(idx)) stack.push(idx);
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

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const p = idx * 4;
        if (data[p + 3] === 0) continue;

        const hasTransparentNeighbor =
          data[(idx - 1) * 4 + 3] === 0 ||
          data[(idx + 1) * 4 + 3] === 0 ||
          data[(idx - w) * 4 + 3] === 0 ||
          data[(idx + w) * 4 + 3] === 0;

        if (hasTransparentNeighbor) {
          const maxCh = Math.max(data[p], data[p + 1], data[p + 2]);
          if (maxCh < 75) {
            data[p + 3] = Math.round((maxCh / 75) * 180);
          }
        }
      }
    }

    ctx.putImageData(imageData, 0, 0);
    return canvas.toDataURL("image/png");
  } catch {
    return null;
  }
}

function applySpriteUrlToAll(src) {
  activeSpriteUrl = src;
  document.querySelectorAll(".stand-sprite, .stand-loading, .stand-sm, .stand-mini").forEach((el) => {
    el.style.backgroundImage = `url("${src}")`;
    el.style.backgroundSize = "800% 540%";
    el.style.backgroundRepeat = "no-repeat";
  });
}

function resolveCharSpriteImage() {
  const candidatesSrc = [
    "./DEMO-stand_2.png",
    "./DEMO-stand_2.jpg",
    "./DEMO-stand_2.jpeg",
    "./Chara-Stand.png",
    "./Chara-Stand.jpg",
    "./DEMO-stand.png",
    "./DEMO-stand.jpg",
  ];

  const tryNext = (index) => {
    if (index >= candidatesSrc.length) return;
    const src = candidatesSrc[index];
    const probe = new Image();
    probe.onload = () => {
      const transparentUrl = createTransparentSpriteDataUrl(probe) || src;
      applySpriteUrlToAll(transparentUrl);
      setCharacterState("idle");
    };
    probe.onerror = () => tryNext(index + 1);
    probe.src = src;
  };

  tryNext(0);
}

function setStandFrame(el, col, row) {
  if (!el) return;
  const safeCol = Math.max(0, Math.min(spriteCols - 1, col));
  const safeRow = Math.max(0, Math.min(spriteRows - 1, row));
  const xPct = (safeCol / (spriteCols - 1)) * 100;
  const rowYPcts = [3.5, 34.5, 65.5, 96.5];
  const yPct = rowYPcts[safeRow] ?? 0;

  el.style.backgroundImage = `url("${activeSpriteUrl}")`;
  el.style.backgroundSize = "800% 540%";
  el.style.backgroundPosition = `${xPct}% ${yPct}%`;
}

function stopExprLoops() {
  clearInterval(idleExprTimer);
  clearInterval(talkExprTimer);
  idleExprTimer = null;
  talkExprTimer = null;
}

function startIdleAnimation() {
  stopExprLoops();
  const standSprite = $("standSprite");
  const replySprite = $("replyStandSprite");
  const frames = [
    [0, 0], [1, 0], [2, 0], [3, 0],
    [4, 0], [5, 0], [6, 0], [7, 0],
  ];
  let idx = 0;

  const applyCurrent = () => {
    const [col, row] = frames[idx % frames.length];
    setStandFrame(standSprite, col, row);
    setStandFrame(replySprite, col, row);
  };

  applyCurrent();
  idleExprTimer = setInterval(() => {
    idx += 1;
    applyCurrent();
  }, 420);
}

function switchScreen(mode) {
  currentMode = mode;
  const isVoice = mode === "voice";

  $("voiceScreen").classList.toggle("hidden", !isVoice);
  $("inputScreen").classList.toggle("hidden", isVoice);

  $("tabVoiceBtn").className = isVoice
    ? "py-2 rounded-xl text-xs sm:text-sm font-extrabold bg-white text-indigo-700 shadow-xs transition"
    : "py-2 rounded-xl text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 transition";

  $("tabInputBtn").className = !isVoice
    ? "py-2 rounded-xl text-xs sm:text-sm font-extrabold bg-white text-sky-700 shadow-xs transition"
    : "py-2 rounded-xl text-xs sm:text-sm font-bold text-slate-600 hover:text-slate-900 transition";

  if (!isVoice && isListening && recognition) {
    syncHandsFree(false);
    recognition.stop();
  }
}

$("tabVoiceBtn").onclick = () => switchScreen("voice");
$("tabInputBtn").onclick = () => switchScreen("input");

function setCharacterState(state, bubbleText) {
  const avatar = $("avatarWrap");
  const standSprite = $("standSprite");
  const replyAvatar = $("replyAvatarWrap");
  const replySprite = $("replyStandSprite");
  const badge = $("charStateBadge");

  stopExprLoops();
  avatar.classList.remove("char-idle", "char-listening", "char-speaking");
  if (replyAvatar) replyAvatar.classList.remove("char-idle", "char-listening", "char-speaking");

  if (state === "listening") {
    avatar.classList.add("char-listening");
    const listenFrames = [
      [0, 1], [1, 1], [2, 1], [3, 1],
      [4, 1], [5, 1], [6, 1], [7, 1],
    ];
    let idx = 0;
    const applyListen = () => {
      const [col, row] = listenFrames[idx % listenFrames.length];
      setStandFrame(standSprite, col, row);
    };
    applyListen();
    talkExprTimer = setInterval(() => {
      idx += 1;
      applyListen();
    }, 300);
    badge.textContent = "👂 聞き取り中";
    badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700";
  } else if (state === "speaking") {
    avatar.classList.add("char-speaking");
    if (replyAvatar) replyAvatar.classList.add("char-speaking");
    const talkFrames = [
      [0, 2], [1, 2], [2, 2], [3, 2],
      [4, 2], [5, 2], [6, 2], [7, 2],
    ];
    let idx = 0;
    const applyTalk = () => {
      const [col, row] = talkFrames[idx % talkFrames.length];
      setStandFrame(standSprite, col, row);
      setStandFrame(replySprite, col, row);
    };
    applyTalk();
    talkExprTimer = setInterval(() => {
      idx += 1;
      applyTalk();
    }, 220);
    badge.textContent = "💬 お話し中";
    badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700";
  } else if (state === "thinking") {
    avatar.classList.add("char-idle");
    const thinkFrames = [
      [0, 3], [1, 3], [2, 3], [3, 3],
    ];
    let idx = 0;
    const applyThink = () => {
      const [col, row] = thinkFrames[idx % thinkFrames.length];
      setStandFrame(standSprite, col, row);
    };
    applyThink();
    talkExprTimer = setInterval(() => {
      idx += 1;
      applyThink();
    }, 260);
    badge.textContent = "🔍 考え中";
    badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800";
  } else if (state === "error") {
    avatar.classList.add("char-idle");
    setStandFrame(standSprite, 7, 3);
    badge.textContent = "⚠️ エラー";
    badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-rose-100 text-rose-700";
  } else {
    avatar.classList.add("char-idle");
    if (replyAvatar) replyAvatar.classList.add("char-idle");
    startIdleAnimation();
    badge.textContent = stepNavActive ? `🧭 ステップ${currentStepIndex + 1}` : "待機中";
    badge.className = stepNavActive
      ? "text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-800"
      : "text-[10px] font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-700";
  }

  if (bubbleText) {
    $("charBubble").textContent = bubbleText;
  }
}

function updateSettingsSummary() {
  const flightLabel = searchSettings.includeFlight ? "✈️ 使う" : "🚫 使わない";
  const prefLabel = searchSettings.preference === "shortest" ? "⚡ 一番早い" : "💴 一番安い";
  const text = `${flightLabel} ／ ${prefLabel}`;
  $("settingsSummaryVoice").textContent = text;
  $("settingsSummaryInput").textContent = text;
}

function syncHandsFree(enabled) {
  handsFreeEnabled = Boolean(enabled);
  $("handsFreeToggle").checked = handsFreeEnabled;
  $("modalHandsFree").checked = handsFreeEnabled;
}

$("handsFreeToggle").onchange = (e) => syncHandsFree(e.target.checked);
$("modalHandsFree").onchange = (e) => syncHandsFree(e.target.checked);

function openSettingsModal() {
  document.querySelector(`input[name="modalFlightOption"][value="${searchSettings.includeFlight ? "yes" : "no"}"]`).checked = true;
  document.querySelector(`input[name="modalPreference"][value="${searchSettings.preference}"]`).checked = true;
  $("modalHandsFree").checked = handsFreeEnabled;
  $("settingsModal").classList.remove("hidden");
}

function closeSettingsModal() {
  $("settingsModal").classList.add("hidden");
}

$("openSettingsBtn").onclick = openSettingsModal;
$("openSettingsInlineBtn").onclick = openSettingsModal;
$("closeSettingsBtn").onclick = closeSettingsModal;

$("saveSettingsBtn").onclick = () => {
  searchSettings.includeFlight = document.querySelector('input[name="modalFlightOption"]:checked').value === "yes";
  searchSettings.preference = document.querySelector('input[name="modalPreference"]:checked').value;
  syncHandsFree($("modalHandsFree").checked);
  updateSettingsSummary();
  closeSettingsModal();
  setCharacterState("idle", "設定を更新したロボ♪ いつでも話しかけてね！");
  sayShortPhrase("設定を更新しました。いつでも話しかけてください。", false);
};

resolveCharSpriteImage();
updateSettingsSummary();
renderSubscriptionUI();
syncSubscriptionWithServer();
setCharacterState("idle", "ピピッ♪ ぼくナビロボ！おしゃべりも経路案内も任せてね！");

function stopSpeech() {
  if ("speechSynthesis" in window) speechSynthesis.cancel();
  isSpeaking = false;
  $("speakBtn").textContent = "🔊 読み上げ";
  $("speakingIndicator").classList.replace("flex", "hidden");
  if (!isListening) setCharacterState("idle");
}

function speakGuide() {
  if (!speechScript) return;
  sayShortPhrase(speechScript, handsFreeEnabled || stepNavActive);
}

$("speakBtn").onclick = () => (isSpeaking ? stopSpeech() : speakGuide());

async function reverseGeocode(lat, lng) {
  const fetchJson = async (url) => {
    const ctrl = new AbortController();
    setTimeout(() => ctrl.abort(), 3500);
    try {
      const res = await fetch(url, { signal: ctrl.signal });
      return res.ok ? await res.json() : null;
    } catch {
      return null;
    }
  };

  const [osm, gsi] = await Promise.all([
    fetchJson(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${lat}&lon=${lng}&accept-language=ja&addressdetails=1&zoom=18`),
    fetchJson(`https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress?lat=${lat}&lon=${lng}`),
  ]);

  const a = osm?.address || {};
  const pref = a.province || a.state || "";
  const city = a.city || a.ward || a.town || a.village || "";
  const district = a.city_district || "";
  const town = a.suburb || a.quarter || a.neighbourhood || "";
  const gsiTown = (gsi?.results?.lv01Nm || "").trim();

  if (gsiTown && (pref || city)) {
    const base = `${pref}${city}`;
    return gsiTown.startsWith(city) ? `${pref}${gsiTown}` : `${base}${gsiTown}`;
  }

  const osmClean = `${pref}${city}${district}${town}`.trim();
  return osmClean || (gsiTown ? `${pref}${gsiTown}` : "");
}

function fetchGpsOrigin() {
  return new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(false);
    const st = $("gpsStatus");
    $("gpsBtn").disabled = true;
    $("gpsBtn").textContent = "📡 高精度測位中...";
    st.textContent = "衛星・Wi-Fiから高精度な現在地を取得中...";
    st.className = "text-xs text-slate-600 mt-1";

    let bestPos = null;
    let settled = false;
    let watchId = null;
    let timerId = null;

    const finalize = async () => {
      if (settled) return;
      settled = true;
      if (watchId !== null) navigator.geolocation.clearWatch(watchId);
      if (timerId !== null) clearTimeout(timerId);

      if (!bestPos) {
        st.textContent = "現在地を取得できませんでした。位置情報許可や屋外での受信を確認してください。";
        st.className = "text-xs text-rose-600 font-medium mt-1";
        $("gpsBtn").disabled = false;
        $("gpsBtn").textContent = "📍 現在地を使う";
        return resolve(false);
      }

      const lat = +bestPos.coords.latitude.toFixed(6);
      const lng = +bestPos.coords.longitude.toFixed(6);
      const acc = Math.round(bestPos.coords.accuracy);
      originCoords = [lat, lng];

      const addr = await reverseGeocode(lat, lng);
      $("origin").value = addr || `現在地 (${lat}, ${lng})`;

      if (acc > 100) {
        st.textContent = `⚠️ 取得完了（誤差 約${acc}m・屋内等によるズレの可能性あり）`;
        st.className = "text-xs text-amber-700 font-bold mt-1";
      } else {
        st.textContent = `${addr ? "高精度住所取得完了" : "高精度座標取得完了"}（誤差 約${acc}m）`;
        st.className = "text-xs text-emerald-700 font-bold mt-1";
      }

      $("gpsBtn").disabled = false;
      $("gpsBtn").textContent = "📍 現在地を使う";
      resolve(true);
    };

    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        if (!bestPos || pos.coords.accuracy < bestPos.coords.accuracy) {
          bestPos = pos;
          st.textContent = `測位中... 現在の精度: 誤差 約${Math.round(pos.coords.accuracy)}m`;
        }
        if (pos.coords.accuracy <= 25) finalize();
      },
      () => {
        if (bestPos) finalize();
      },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 8000 }
    );

    timerId = setTimeout(finalize, 4000);
  });
}

$("gpsBtn").onclick = fetchGpsOrigin;
$("origin").oninput = () => {
  originCoords = null;
  $("gpsStatus").classList.add("hidden");
};
$("swapBtn").onclick = () => {
  [$("origin").value, $("destination").value] = [$("destination").value, $("origin").value];
  originCoords = null;
  $("gpsStatus").classList.add("hidden");
};

function isRouteChangeRequest(text) {
  return /(変えて|変更|かえて|乗り物|のりもの|バスに|バスで|バスへ|電車に|電車で|地下鉄|新幹線|飛行機|徒歩で|歩いて)/.test(text);
}

function isArrivalReport(text) {
  if (isRouteChangeRequest(text)) return false;
  return /^(着いた|ついた|到着|着きました|つきました|次へ|次の|おわった|終わった|着いたよ|ついたよ|おっけい|OK)$/i.test(text.trim()) ||
    /(着いたよ|ついたよ|到着した|つきました|次に行って|次に進む)/.test(text);
}

function isStepHelpRequest(text) {
  return /(手伝って|案内して|ナビして|連れてって|連れて行って)/.test(text);
}

function isNearbyOrInfoQuestion(text) {
  const s = text.trim();
  const asksNearby = /(近くの|ちかくの|最寄りの|もよりの|周辺の|付近の|一番近い|いちばん近い)/.test(s);
  const asksWhere = /(どこ|どれ|何駅|なにえき|教えて|おしえて|ある？|ありますか|知りたい)/.test(s);
  const wantsToMoveToNamedPlace = /(.+?)(?:駅|空港|港|大学|病院|市役所|公園|タワー|ドーム|ホテル)(?:まで|へ行く|に行く|に行きたい)/.test(s);
  return (asksNearby && asksWhere && !wantsToMoveToNamedPlace) || /^(今どこ|いまどこ|現在地は|ここはどこ)/.test(s);
}

function isTransitIntent(text) {
  const s = text.trim();
  if (isNearbyOrInfoQuestion(s)) return false;
  if (stepNavActive && isArrivalReport(s)) return true;
  if (stepNavActive && isRouteChangeRequest(s)) return true;

  const hasFromTo = /(.+?)から\s*(.+?)(?:まで|へ|に|に行く|にいく|に行きたい|ルート|経路|行き方)/.test(s);
  const hasDestinationMove = /(?:まで|へ行く|に行く|に行きたい|へいきたい|に行こう|のルート|の経路|の行き方|への行き方|に行くのを手伝って|にいくのを手伝って)/.test(s);
  const hasTransitControl = /(乗り換え案内|ルート検索|経路検索)/.test(s);

  return hasFromTo || hasDestinationMove || hasTransitControl;
}

async function handleCasualConversation(spokenText) {
  if (!canUseChat()) {
    const limitMsg = `本日の無料会話上限（${freeChatLimit}回）に達したロボ。Plusプランなら無制限でお話しできるよ♪`;
    setCharacterState("idle", limitMsg);
    openSubModal(limitMsg);
    return;
  }

  consumeChatQuota();
  setCharacterState("thinking", `「${spokenText}」だね♪ ちょっと待っててね！`);
  $("voiceStatus").textContent = "ナビロボがお答えしているよ...";

  if (isNearbyOrInfoQuestion(spokenText) && !originCoords) {
    await fetchGpsOrigin();
  }

  const currentOrigin = $("origin").value.trim();
  const currentDest = $("destination").value.trim();
  const activeRoute = getActiveRoute();

  const contextLines = [];
  if (currentOrigin) {
    contextLines.push(`ユーザーの現在地・出発地: ${currentOrigin}${originCoords ? ` (緯度${originCoords[0]}, 経度${originCoords[1]})` : ""}`);
  }
  if (stepNavActive && activeRoute) {
    const leg = activeRoute.legs[currentStepIndex];
    contextLines.push(
      `現在ナビ中のルート: ${currentOrigin}から${currentDest}（ステップ${currentStepIndex + 1}/${activeRoute.legs.length}: ${leg?.lineName}で${leg?.boardAt}→${leg?.alightAt}）`
    );
  }

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: currentUserId,
        message: spokenText,
        history: chatHistory,
        activeRouteSummary: contextLines.join(" / "),
      }),
    });
    const data = await res.json();

    if (res.status === 402 || data?.upgradeRequired) {
      const limitMsg = data?.error || `本日の無料会話上限（${freeChatLimit}回）に達したロボ。Plusプランなら無制限でお話しできるよ♪`;
      setCharacterState("idle", limitMsg);
      openSubModal(limitMsg);
      return;
    }

    if (data?.usage && typeof data.usage.chatCount === "number") {
      subState.chatCount = data.usage.chatCount;
      saveSubscriptionState();
    }

    const reply = (data.reply || "ピピッ♪ お話しできて嬉しいロボ！").trim();

    chatHistory.push({ role: "user", text: spokenText });
    chatHistory.push({ role: "assistant", text: reply });
    if (chatHistory.length > 12) chatHistory = chatHistory.slice(-12);

    speechScript = reply;
    setCharacterState("idle", reply);

    if (!$("resultContainer").classList.contains("hidden")) {
      $("userQueryBubble").textContent = `「${spokenText}」`;
      $("aiReplyLead").textContent = reply;
    }

    if (currentMode === "voice") {
      sayShortPhrase(reply, handsFreeEnabled);
    }
  } catch {
    const fallback = "ピピッ♪ ちょっと繋がりにくかったけど、もう一回話しかけてくれると嬉しいロボ！";
    speechScript = fallback;
    setCharacterState("idle", fallback);
    if (currentMode === "voice") {
      sayShortPhrase(fallback, handsFreeEnabled);
    }
  }
}

function parseVoice(text) {
  const s = text.replace(/[？?！!。、]/g, " ").trim();
  let useGps = /(今いるところ|いまいるところ|現在地|ここから|今いる場所|ここ)/.test(s);
  let from = "";
  let to = "";
  let transportHint = "";

  if (/(飛行機なし|飛行機を使わない|飛行機以外|バスだけ|バスで|バスに変えて|バスに変更|路線バス)/.test(s)) {
    searchSettings.includeFlight = false;
    if (/(バスで|バスに変えて|バスに変更|路線バス|バス)/.test(s)) {
      transportHint = "できるだけバスを使う";
    }
  } else if (/(電車だけ|電車で|電車に変えて|電車に変更|新幹線|地下鉄|私鉄|JR)/.test(s)) {
    searchSettings.includeFlight = false;
    if (/新幹線/.test(s)) transportHint = "新幹線優先";
    else if (/地下鉄/.test(s)) transportHint = "地下鉄優先";
    else transportHint = "電車優先";
  } else if (/(徒歩|あるいて|歩いて)/.test(s)) {
    searchSettings.includeFlight = false;
    transportHint = "徒歩も考慮";
  } else if (/(飛行機|空路|ひこうき)/.test(s)) {
    searchSettings.includeFlight = true;
    transportHint = "飛行機利用";
  }

  if (/(安い|安く|最安|節約|一番安い)/.test(s)) searchSettings.preference = "cheapest";
  else if (/(最短|早い|早く|速い|速く|一番早い)/.test(s)) searchSettings.preference = "shortest";

  const m = s.match(/(.+?)から\s*(.+?)(?:まで|へ|に|にいく|に行く|に行きたい|への|の最短|の最安|のルート|ルート|経路|行き方|に行くのを|にいくのを|を手伝って|に変えて|に変更|$)/);
  if (m) {
    if (/(今いるところ|いまいるところ|現在地|ここ|今いる場所)/.test(m[1])) useGps = true;
    else from = m[1].trim();
    to = m[2].replace(/(?:に行くのを|にいくのを|を手伝って|案内して|に変えて|に変更).*/, "").trim();
  } else {
    const mChange = s.match(/(.+?)(?:に変えて|に変更|にかえて)(?:$|\s)/);
    const mTo = s.match(/(.+?)(?:まで|へ|に|にいく|に行く|に行きたい|への|の最短|の最安|のルート|ルート|経路|行き方)/);
    if (mChange) {
      to = mChange[1]
        .replace(/^(行き先を|目的地を|やっぱり|じゃあ|そしたら|今いるところ|いまいるところ|現在地|ここ)\s*/g, "")
        .trim();
    } else if (mTo) {
      const candidateTo = mTo[1]
        .replace(/^(今いるところ|いまいるところ|現在地|ここ|やっぱり|じゃあ)\s*/g, "")
        .replace(/(?:に行くのを|にいくのを|を手伝って|案内して|に変えて|に変更).*/, "")
        .trim();
      if (!/^(バス|電車|でんしゃ|新幹線|しんかんせん|地下鉄|徒歩|あるき|飛行機|近く|ちかく|最寄り)$/.test(candidateTo)) {
        to = candidateTo;
      }
    }
  }

  updateSettingsSummary();
  return { useGps, from, to, transportHint };
}

function getActiveRoute() {
  return candidates.find((c) => c.routeId === selectedId) || candidates.find((c) => c.routeId === bestId) || candidates[0] || null;
}

function presentStep(stepIndex, shouldSpeakNow) {
  const route = getActiveRoute();
  if (!route || !route.legs || !route.legs.length) return false;

  const legs = route.legs;
  if (stepIndex >= legs.length) {
    stepNavActive = false;
    const goalMsg = `ピピッ♪ おつかれさま！${$("destination").value.trim() || "目的地"}に到着だロボ♪ ゴールおめでとう！`;
    $("aiReplyLead").textContent = goalMsg;
    $("aiReplyHighlights").innerHTML = `
      <div class="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-emerald-900">
        🎉 全ステップ完了！目的地に着いたよっ♪
      </div>
    `;
    speechScript = goalMsg;
    setCharacterState("idle", `到着おめでとうロボ♪ おつかれさまっ！`);
    if (shouldSpeakNow) sayShortPhrase(speechScript, false);
    return true;
  }

  stepNavActive = true;
  currentStepIndex = stepIndex;
  const leg = legs[stepIndex];
  const total = legs.length;
  const isFirst = stepIndex === 0;
  const isLast = stepIndex === total - 1;

  const shortLead = isFirst
    ? `まずはステップ1（全${total}回）だロボ！${leg.lineName}で、${leg.boardAt}から${leg.alightAt}まで（約${leg.durationMinutes}分）向かおう。${leg.alightAt}に着いたら教えてね。`
    : `つぎはステップ${stepIndex + 1}（全${total}回）だロボ！${leg.lineName}で、${leg.boardAt}から${leg.alightAt}まで（約${leg.durationMinutes}分）行くよ。${leg.alightAt}に着いたら教えてね。`;

  const bubbleMsg = isFirst
    ? `まずは「${leg.alightAt}」まで行こう♪ 着いたら教えてね！`
    : `次は「${leg.alightAt}」まで♪ 着いたら教えてね！`;

  $("aiReplyLead").textContent = shortLead;
  $("aiReplyHighlights").innerHTML = `
    <div class="bg-white border-2 border-indigo-200 rounded-2xl p-3 text-xs sm:text-sm text-slate-800 space-y-1.5">
      <div class="flex items-center justify-between">
        <span class="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-800 font-extrabold text-[11px]">
          ステップ ${stepIndex + 1} / ${total}${isLast ? "（最終区間）" : ""}
        </span>
        <span class="text-xs font-bold text-slate-500">約${leg.durationMinutes}分</span>
      </div>
      <p class="font-extrabold text-slate-900 text-sm">${leg.lineName}</p>
      <p><span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold text-[11px] mr-1.5">行く・乗る</span>${leg.boardAt}</p>
      <p><span class="px-1.5 py-0.5 rounded bg-sky-100 text-sky-900 font-bold text-[11px] mr-1.5">ここまで</span>${leg.alightAt}</p>
      ${leg.note ? `<p class="text-xs text-slate-600">💡 ${leg.note}</p>` : ""}
      <p class="text-xs font-bold text-indigo-700 pt-1">🗣️ 着いたら「着いたよ」、変えたい時は「〇〇に変えて」や「バスに変えて」と話しかけてね！</p>
    </div>
  `;

  speechScript = shortLead;
  setCharacterState("idle", bubbleMsg);

  if (shouldSpeakNow) {
    sayShortPhrase(speechScript, currentMode === "voice");
  }
  return true;
}

function setListening(active) {
  isListening = active;
  $("voiceSearchBtn").classList.toggle("mic-listening", active);
  $("voiceSearchBtn").textContent = active ? "⏹️ 聞き取りを止める" : "🎙️ ボタンを押して話しかける";

  if (active) {
    const promptBubble = stepNavActive
      ? `着いたら「着いたよ」、変更なら「〇〇に変えて」って言ってね♪`
      : "ピロロ♪ なんでも話しかけてね！";
    setCharacterState("listening", promptBubble);
    $("voiceBox").classList.remove("hidden");
    $("voiceStatus").textContent = "🎙️ 話しかけてください...";
    $("voiceText").textContent = "";
  } else if (!isSpeaking) {
    setCharacterState("idle");
  }
}

function startVoice() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) {
    $("voiceBox").classList.remove("hidden");
    $("voiceStatus").textContent = "未対応ブラウザです";
    $("voiceText").textContent = "Chrome や Safari をご利用ください。";
    setCharacterState("error", "ごめんねロボ、このブラウザでは音声認識が使えないみたい。");
    return;
  }
  if (isListening && recognition) {
    syncHandsFree(false);
    return recognition.stop();
  }
  stopSpeech();

  recognition = new SR();
  recognition.lang = "ja-JP";
  recognition.interimResults = true;
  let finalStr = "";

  recognition.onstart = () => setListening(true);
  recognition.onresult = (e) => {
    let interim = "";
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const t = e.results[i][0].transcript;
      if (e.results[i].isFinal) finalStr += t;
      else interim += t;
    }
    $("voiceText").textContent = finalStr || interim;
  };
  recognition.onerror = () => {
    setListening(false);
    $("voiceStatus").textContent = "聞き取れませんでした。もう一度話しかけてください。";
    setCharacterState("error", "うまく聞き取れなかったロボ。もう一度話しかけてね。");
  };
  recognition.onend = async () => {
    setListening(false);
    const spoken = (finalStr || $("voiceText").textContent).trim();
    if (!spoken) return;

    if (stepNavActive && isArrivalReport(spoken)) {
      $("userQueryBubble").textContent = `「${spoken}」`;
      presentStep(currentStepIndex + 1, true);
      return;
    }

    if (!isTransitIntent(spoken)) {
      await handleCasualConversation(spoken);
      return;
    }

    const p = parseVoice(spoken);
    const changingMidway = stepNavActive && isRouteChangeRequest(spoken);

    if (!p.to && !changingMidway) {
      await handleCasualConversation(spoken);
      return;
    }

    if (!canUseSearch()) {
      const limitMsg = `本日の無料検索上限（${freeSearchLimit}回）に達したロボ。Plusプランなら無制限で検索できるよ♪`;
      setCharacterState("idle", limitMsg);
      openSubModal(limitMsg);
      return;
    }

    $("voiceStatus").textContent = "ナビロボがルートを調べているよ...";
    const helpMode = isStepHelpRequest(spoken);

    if (changingMidway) {
      setCharacterState("thinking", `了解ロボ♪ 条件を変えて、ステップ1から調べ直すね！`);
    } else {
      setCharacterState("thinking", `「${spoken}」だね。まずは最初の行き方を調べるロボ♪`);
    }

    if (p.to) $("destination").value = p.to;

    if (p.useGps || (!changingMidway && !p.from && !$("origin").value.trim())) {
      await fetchGpsOrigin();
    } else if (p.from) {
      $("origin").value = p.from;
      originCoords = null;
    }

    $("userNote").value = p.transportHint ? `${spoken}（${p.transportHint}）` : spoken;
    stepNavActive = changingMidway || helpMode || true;
    currentStepIndex = 0;
    autoSpeak = true;
    $("searchForm").requestSubmit();
  };
  recognition.start();
}

$("voiceSearchBtn").onclick = startVoice;

function renderAgentReply(origin, destination, preference, shouldAutoSpeak) {
  const best = candidates.find((c) => c.routeId === bestId) || candidates[0];
  const prefText = preference === "shortest" ? "一番早い" : "一番安い";
  const note = $("userNote").value.trim();

  $("userQueryBubble").textContent = note ? `「${note}」` : `${origin} から ${destination} まで（${prefText}）`;

  if (!best) {
    stepNavActive = false;
    const msg = "ごめんねロボ、その条件のルートが見つからなかったよ。別の場所を教えてね。";
    $("aiReplyLead").textContent = msg;
    $("aiReplyHighlights").innerHTML = "";
    speechScript = msg;
    setCharacterState("error", msg);
    if (shouldAutoSpeak) sayShortPhrase(speechScript, handsFreeEnabled);
    return;
  }

  currentStepIndex = 0;
  stepNavActive = true;
  if (currentMode === "voice") {
    syncHandsFree(true);
  }
  presentStep(0, shouldAutoSpeak || currentMode === "voice");
}

function renderCards() {
  $("routeCards").innerHTML = candidates
    .map((r) => {
      const isBest = r.routeId === bestId;
      const isSel = r.routeId === selectedId;
      const legs = r.legs
        .map(
          (l, idx) => `
          <div class="relative pl-4 pb-3 last:pb-0 border-l-2 ${isSel ? "border-sky-400" : "border-slate-200"}">
            <span class="absolute -left-[7px] top-1.5 w-3 h-3 rounded-full border-2 border-white ${isSel ? "bg-sky-500" : "bg-slate-400"}"></span>
            <div class="flex flex-wrap items-center gap-1.5 mb-1">
              <span class="text-[11px] font-extrabold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">ステップ${idx + 1}</span>
              ${MODE_BADGE[l.mode] || MODE_BADGE.walk}
              <span class="text-sm font-bold text-slate-900">${l.lineName}</span>
              <span class="text-xs text-slate-500">(${l.durationMinutes}分)</span>
            </div>
            <div class="bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-xs sm:text-sm space-y-1.5">
              <div><span class="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-900 font-bold text-[11px] mr-1.5">乗車</span>${l.boardAt}</div>
              <div><span class="px-1.5 py-0.5 rounded bg-rose-100 text-rose-900 font-bold text-[11px] mr-1.5">下車</span>${l.alightAt}</div>
              ${l.note ? `<p class="text-xs text-slate-600">💡 ${l.note}</p>` : ""}
            </div>
          </div>`
        )
        .join("");

      return `
        <div onclick="selectRoute('${r.routeId}')" class="cursor-pointer rounded-3xl p-4 sm:p-5 bg-white border-2 transition ${isSel ? "border-sky-500 shadow-md" : "border-slate-200 hover:border-slate-300 shadow-sm"}">
          <div class="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-3 pb-2.5 border-b border-slate-100">
            <div class="flex flex-wrap items-center gap-2">
              <span class="w-7 h-7 rounded-xl text-xs font-extrabold flex items-center justify-center ${isBest ? "bg-sky-500 text-white" : "bg-slate-100 text-slate-700"}">${r.routeId}</span>
              <span class="font-bold text-base text-slate-900">${r.summary}</span>
              ${isBest ? '<span class="text-xs font-bold px-2 py-0.5 rounded-full bg-sky-50 text-sky-700 border border-sky-200">おすすめ</span>' : ""}
            </div>
            <div class="flex items-center gap-4 text-base">
              <span class="font-extrabold text-slate-900">${r.durationMinutes}<span class="text-xs font-normal text-slate-500">分</span></span>
              <span class="font-extrabold text-emerald-600">¥${r.fareYen}</span>
              <span class="text-xs font-semibold text-slate-600">乗換 ${r.transfers}回</span>
            </div>
          </div>
          <div class="ml-1">${legs}</div>
        </div>`;
    })
    .join("");
}

window.selectRoute = (id) => {
  selectedId = id;
  renderCards();
  if (stepNavActive) {
    presentStep(0, true);
  }
};

$("searchForm").onsubmit = async (e) => {
  e.preventDefault();
  stopSpeech();
  const shouldSpeak = autoSpeak;
  autoSpeak = false;

  const origin = $("origin").value.trim();
  const destination = $("destination").value.trim();
  const { includeFlight, preference } = searchSettings;
  const userNote = $("userNote").value.trim();

  if (stepNavActive && candidates.length && isArrivalReport(userNote)) {
    presentStep(currentStepIndex + 1, true);
    return;
  }

  if (!canUseSearch()) {
    const limitMsg = `本日の無料検索上限（${freeSearchLimit}回）に達したロボ。Plusプランなら無制限で検索できるよ♪`;
    setCharacterState("idle", limitMsg);
    openSubModal(limitMsg);
    return;
  }

  consumeSearchQuota();
  setCharacterState("thinking", `${origin}から${destination}まで、最初のステップを調べているよ♪`);
  $("emptyState").classList.add("hidden");
  $("errorState").classList.add("hidden");
  $("resultContainer").classList.add("hidden");
  $("loadingState").classList.remove("hidden");
  $("submitBtn").disabled = true;

  try {
    const res = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: currentUserId,
        origin,
        destination,
        includeFlight,
        preference,
        userNote,
        originCoords,
      }),
    });
    const data = await res.json();

    if (res.status === 402 || data?.upgradeRequired) {
      $("loadingState").classList.add("hidden");
      const limitMsg = data?.error || `本日の無料検索上限（${freeSearchLimit}回）に達したロボ。Plusプランなら無制限で検索できるよ♪`;
      setCharacterState("idle", limitMsg);
      openSubModal(limitMsg);
      return;
    }

    if (!res.ok) throw new Error(data.error || "検索に失敗しました");

    if (data?.usage && typeof data.usage.searchCount === "number") {
      subState.searchCount = data.usage.searchCount;
      saveSubscriptionState();
    }

    candidates = data.candidates;
    bestId = data.bestRouteId;
    selectedId = (candidates.find((c) => c.routeId === bestId) || candidates[0])?.routeId || "";

    renderAgentReply(origin, destination, preference, shouldSpeak);
    renderCards();

    $("loadingState").classList.add("hidden");
    $("resultContainer").classList.remove("hidden");
    if (window.innerWidth < 1024) $("resultsSection").scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    $("loadingState").classList.add("hidden");
    $("errorState").textContent = "エラー: " + err.message;
    $("errorState").classList.remove("hidden");
    setCharacterState("error", "ごめんねロボ、エラーが起きたよ。もう一度試してね。");
    if (handsFreeEnabled && currentMode === "voice") {
      sayShortPhrase("ごめんねロボ、エラーが起きたよ。もう一度話しかけてね。", true);
    }
  } finally {
    $("submitBtn").disabled = false;
  }
};