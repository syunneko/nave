const $ = (id) => document.getElementById(id);

let candidates = [];
let bestId = "";
let selectedId = "";
let originCoords = null;
let cachedNearbyStops = null;
let speechScript = "";
let lastSpokenPhrase = "";
let isSpeaking = false;
let autoSpeak = false;
let handsFreeEnabled = false;
let recognition = null;
let isListening = false;
let currentMode = "voice";
let idleExprTimer = null;
let talkExprTimer = null;
let cachedCuteVoice = null;

let animRafId = null;
let animStateKey = "idle";
let animFrameIndex = 0;
let animLastStepTime = 0;
let animStepDurationMs = 450;

const CHARACTER_PROFILES = {
  robo: {
    id: "robo",
    name: "ナビロボ",
    sources: [
      "./DEMO-stand_2.png",
      "./DEMO-stand_2.jpg",
      "./DEMO-stand_2.jpeg",
      "./Chara-Stand.png",
      "./Chara-Stand.jpg",
      "./DEMO-stand.png",
      "./DEMO-stand.jpg",
    ],
    cols: 8,
    rows: 4,
    insetRatio: 0,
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
    inbetweenSources: ["./koi_inbetween.png", "./koi_inbetween.jpg"],
    inbetweenCols: 4,
    inbetweenRows: 2,
    inbetweenInsetRatio: 0.015,
    sources: ["./koiai.png", "./koi_3.jpg", "./koi_2.jpg", "./koi.png", "./koi.jpg"],
    cols: 4,
    rows: 5,
    insetRatio: 0.025,
    frames: {
      idle: [
        { sheet: "inbetween", col: 1, row: 0 },
        { sheet: "inbetween", col: 2, row: 0 },
        { sheet: "inbetween", col: 3, row: 0 },
        { sheet: "inbetween", col: 2, row: 0 },
      ],
      speaking: [
        { sheet: "inbetween", col: 0, row: 1 },
        { sheet: "inbetween", col: 1, row: 1 },
        { sheet: "inbetween", col: 3, row: 1 },
        { sheet: "inbetween", col: 1, row: 1 },
      ],
      thinking: [
        { sheet: "main", col: 0, row: 1 },
        { sheet: "main", col: 1, row: 1 },
        { sheet: "main", col: 2, row: 1 },
        { sheet: "main", col: 3, row: 1 },
      ],
      listening: [
        { sheet: "main", col: 0, row: 3 },
        { sheet: "main", col: 1, row: 3 },
        { sheet: "main", col: 2, row: 3 },
      ],
      happy: [
        { sheet: "inbetween", col: 2, row: 1 },
        { sheet: "main", col: 1, row: 3 },
        { sheet: "main", col: 2, row: 3 },
        { sheet: "main", col: 3, row: 3 },
      ],
      error: [
        { sheet: "main", col: 1, row: 4 },
        { sheet: "main", col: 2, row: 4 },
        { sheet: "main", col: 3, row: 4 },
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
let activeInbetweenCanvas = null;

let stepNavActive = false;
let currentStepIndex = 0;
let chatHistory = [];
let speechQueueTimer = null;

let searchSettings = {
  includeFlight: true,
  preference: "shortest",
};

const MODE_BADGE = {
  flight:
    '<span class="px-2 py-0.5 text-xs font-bold rounded bg-indigo-50 text-indigo-800 border border-indigo-200">✈️ 飛行機</span>',
  train:
    '<span class="px-2 py-0.5 text-xs font-bold rounded bg-sky-50 text-sky-800 border border-sky-200">🚃 電車</span>',
  bus:
    '<span class="px-2 py-0.5 text-xs font-bold rounded bg-amber-50 text-amber-800 border border-amber-200">🚌 バス</span>',
  walk:
    '<span class="px-2 py-0.5 text-xs font-bold rounded bg-slate-100 text-slate-700 border border-slate-200">🚶 徒歩</span>',
};

function clearRouteState() {
  candidates = [];
  bestId = "";
  selectedId = "";
  stepNavActive = false;
  currentStepIndex = 0;
  if ($("routeCards")) $("routeCards").innerHTML = "";
}

function toElderSpeechStyle(text) {
  let s = String(text || "").trim();
  if (!s) return "";
  if (currentCharId !== "koi") return s;

  return s
    .replace(/です。/g, "であるぞ。")
    .replace(/ます。/g, "のじゃ。")
    .replace(/ください。/g, "がよい。")
    .replace(/くださいね。/g, "のじゃ。")
    .replace(/ね。/g, "じゃな。")
    .replace(/よ。/g, "ぞ。");
}

function getCharProfile() {
  return CHARACTER_PROFILES[currentCharId] || CHARACTER_PROFILES.koi;
}

function switchScreen(mode) {
  currentMode = mode;
  const isVoice = mode === "voice";

  if ($("voiceScreen")) $("voiceScreen").classList.toggle("hidden", !isVoice);
  if ($("inputScreen")) $("inputScreen").classList.toggle("hidden", isVoice);

  if ($("tabVoiceBtn")) {
    $("tabVoiceBtn").className = isVoice
      ? "px-3 py-1.5 rounded-xl text-xs font-extrabold bg-white text-indigo-700 shadow-xs transition"
      : "px-3 py-1.5 rounded-xl text-xs font-bold text-slate-600 hover:text-slate-900 transition";
  }

  if ($("tabInputBtn")) {
    $("tabInputBtn").className = !isVoice
      ? "px-3 py-1.5 rounded-xl text-xs font-extrabold bg-white text-sky-700 shadow-xs transition"
      : "px-3 py-1.5 rounded-xl text-xs font-bold text-slate-600 hover:text-slate-900 transition";
  }

  if (!isVoice && isListening && recognition) {
    syncHandsFree(false);
    recognition.stop();
  }
}

function setCharacterState(state, bubbleText) {
  const avatar = $("avatarWrap");
  const replyAvatar = $("replyAvatarWrap");
  const badge = $("charStateBadge");
  const profile = getCharProfile();

  if (avatar) {
    avatar.classList.remove("char-idle", "char-listening", "char-speaking", "char-happy");
  }
  if (replyAvatar) {
    replyAvatar.classList.remove("char-idle", "char-listening", "char-speaking", "char-happy");
  }

  if (state === "listening") {
    if (avatar) avatar.classList.add("char-listening");
    startSmoothFrameLoop(profile.frames.listening, 380, "listening");
    if (badge) {
      badge.textContent = "👂 聞き取り中";
      badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700";
    }
  } else if (state === "speaking") {
    if (avatar) avatar.classList.add("char-speaking");
    if (replyAvatar) replyAvatar.classList.add("char-speaking");
    startSmoothFrameLoop(profile.frames.speaking, 240, "speaking");
    if (badge) {
      badge.textContent = "💬 お話し中";
      badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700";
    }
  } else if (state === "thinking") {
    if (avatar) avatar.classList.add("char-idle");
    startSmoothFrameLoop(profile.frames.thinking, 400, "thinking");
    if (badge) {
      badge.textContent = "🔍 考え中";
      badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-amber-100 text-amber-800";
    }
  } else if (state === "happy") {
    if (avatar) avatar.classList.add("char-happy");
    if (replyAvatar) replyAvatar.classList.add("char-happy");
    startSmoothFrameLoop(
      profile.frames.happy || profile.frames.speaking,
      300,
      "happy"
    );
    if (badge) {
      badge.textContent = "✨ 到着・完了！";
      badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-800";
    }
  } else if (state === "error") {
    if (avatar) avatar.classList.add("char-idle");
    startSmoothFrameLoop(profile.frames.error, 420, "error");
    if (badge) {
      badge.textContent = "⚠️ エラー";
      badge.className = "text-[10px] font-bold px-2.5 py-1 rounded-full bg-rose-100 text-rose-700";
    }
  } else {
    if (avatar) avatar.classList.add("char-idle");
    if (replyAvatar) replyAvatar.classList.add("char-idle");
    startIdleAnimation();
    if (badge) {
      badge.textContent = stepNavActive ? `🧭 ステップ${currentStepIndex + 1}` : "待機中";
      badge.className = stepNavActive
        ? "text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-800"
        : "text-[10px] font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-700";
    }
  }

  if (bubbleText && $("charBubble")) {
    $("charBubble").textContent = bubbleText;
  }
}

function updateSettingsSummary() {
  const charLabel = currentCharId === "koi" ? "🐟 コイロボ" : "🤖 ナビロボ";
  const flightLabel = searchSettings.includeFlight ? "✈️ 使う" : "🚫 使わない";
  const prefLabel = searchSettings.preference === "shortest" ? "⚡ 一番早い" : "💴 一番安い";
  const text = `${charLabel} ／ ${flightLabel} ／ ${prefLabel}`;
  if ($("settingsSummaryVoice")) $("settingsSummaryVoice").textContent = text;
  if ($("settingsSummaryInput")) $("settingsSummaryInput").textContent = text;
}

function syncHandsFree(enabled) {
  handsFreeEnabled = Boolean(enabled);
  if ($("handsFreeToggle")) $("handsFreeToggle").checked = handsFreeEnabled;
  if ($("modalHandsFree")) $("modalHandsFree").checked = handsFreeEnabled;
}

function openSettingsModal() {
  const flightEl = document.querySelector(
    `input[name="modalFlightOption"][value="${searchSettings.includeFlight ? "yes" : "no"}"]`
  );
  const prefEl = document.querySelector(
    `input[name="modalPreference"][value="${searchSettings.preference}"]`
  );
  const charEl = document.querySelector(
    `input[name="modalCharacter"][value="${currentCharId}"]`
  );
  if (flightEl) flightEl.checked = true;
  if (prefEl) prefEl.checked = true;
  if (charEl) charEl.checked = true;
  if ($("modalHandsFree")) $("modalHandsFree").checked = handsFreeEnabled;
  if ($("settingsModal")) $("settingsModal").classList.remove("hidden");
}

function closeSettingsModal() {
  if ($("settingsModal")) $("settingsModal").classList.add("hidden");
}

function saveSettingsModal() {
  const flightChecked = document.querySelector('input[name="modalFlightOption"]:checked');
  const prefChecked = document.querySelector('input[name="modalPreference"]:checked');
  const charChecked = document.querySelector('input[name="modalCharacter"]:checked');
  if (flightChecked) searchSettings.includeFlight = flightChecked.value === "yes";
  if (prefChecked) searchSettings.preference = prefChecked.value;
  if ($("modalHandsFree")) syncHandsFree($("modalHandsFree").checked);

  const charChanged = charChecked && charChecked.value !== currentCharId;
  if (charChanged) {
    window.switchCharacter(charChecked.value, false);
  }

  updateSettingsSummary();
  closeSettingsModal();
  const profile = getCharProfile();
  const msg = charChanged
    ? profile.switchMsg
    : "うむ、設定を整えたぞ。いつでも話しかけるがよい。";
  setCharacterState(charChanged ? "happy" : "idle", msg);
  sayShortPhrase(msg, false);
}