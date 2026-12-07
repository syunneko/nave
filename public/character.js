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
    cols: 8,
    rows: 6,
    insetRatio: 0.065,
    topRatio: -0.045,
    bottomRatio: 0.11,
    sources: [
      "./koiai_4.jpg",
      "./koiai_4.png",
      "./koiai_3.jpg",
      "./koiai_2.jpg",
      "./koiai.jpg",
      "./koiai.png",
      "./koi.jpg",
      "./koi.png",
    ],
    frames: {
      idle: [
        { sheet: "main", col: 0, row: 2 },
        { sheet: "main", col: 0, row: 2 },
        { sheet: "main", col: 1, row: 2 },
        { sheet: "main", col: 3, row: 2 },
        { sheet: "main", col: 0, row: 2 },
        { sheet: "main", col: 0, row: 2 },
        { sheet: "main", col: 0, row: 3 },
        { sheet: "main", col: 1, row: 3 },
        { sheet: "main", col: 0, row: 2 },
        { sheet: "main", col: 4, row: 2 },
        { sheet: "main", col: 5, row: 2 },
        { sheet: "main", col: 0, row: 2 },
      ],
      speaking: [
        { sheet: "main", col: 0, row: 3 },
        { sheet: "main", col: 1, row: 3 },
        { sheet: "main", col: 2, row: 3 },
        { sheet: "main", col: 3, row: 3 },
        { sheet: "main", col: 0, row: 0 },
        { sheet: "main", col: 2, row: 0 },
        { sheet: "main", col: 0, row: 4 },
        { sheet: "main", col: 2, row: 4 },
      ],
      thinking: [
        { sheet: "main", col: 2, row: 2 },
        { sheet: "main", col: 5, row: 2 },
        { sheet: "main", col: 1, row: 5 },
        { sheet: "main", col: 3, row: 5 },
        { sheet: "main", col: 0, row: 5 },
      ],
      listening: [
        { sheet: "main", col: 0, row: 2 },
        { sheet: "main", col: 2, row: 2 },
        { sheet: "main", col: 0, row: 3 },
        { sheet: "main", col: 5, row: 2 },
      ],
      happy: [
        { sheet: "main", col: 0, row: 4 },
        { sheet: "main", col: 1, row: 4 },
        { sheet: "main", col: 2, row: 4 },
        { sheet: "main", col: 3, row: 4 },
        { sheet: "main", col: 4, row: 4 },
        { sheet: "main", col: 6, row: 4 },
      ],
      error: [
        { sheet: "main", col: 0, row: 5 },
        { sheet: "main", col: 1, row: 5 },
        { sheet: "main", col: 2, row: 5 },
        { sheet: "main", col: 4, row: 5 },
        { sheet: "main", col: 6, row: 5 },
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

function canUseService() {
  if (isProSubscriber) return true;
  return freeUsageCount < FREE_PLAN_LIMIT;
}

function recordServiceUsage(serverRemaining) {
  if (isProSubscriber) {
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
      sheet: "main",
      col: Number(frameItem[0] || 0),
      row: Number(frameItem[1] || 0),
    };
  }
  if (frameItem && typeof frameItem === "object") {
    return {
      sheet: frameItem.sheet === "inbetween" ? "inbetween" : "main",
      col: Number(frameItem.col || 0),
      row: Number(frameItem.row || 0),
      topRatio: frameItem.topRatio,
      bottomRatio: frameItem.bottomRatio,
    };
  }
  return { sheet: "main", col: 0, row: 0 };
}

function getFrameSourceInfo(frameItem) {
  const profile = getCharProfile();
  const spec = normalizeFrameSpec(frameItem);
  const useInbetween = spec.sheet === "inbetween" && activeInbetweenCanvas;
  const sheetCanvas = useInbetween ? activeInbetweenCanvas : activeMainCanvas;
  if (!sheetCanvas) return null;

  const cols = useInbetween ? profile.inbetweenCols || 4 : profile.cols;
  const rows = useInbetween ? profile.inbetweenRows || 2 : profile.rows;

  const safeCol = Math.max(0, Math.min(cols - 1, spec.col));
  const safeRow = Math.max(0, Math.min(rows - 1, spec.row));

  const cellW = sheetCanvas.width / cols;
  const cellH = sheetCanvas.height / rows;

  const insetX = cellW * 0.03;
  const topRatio = spec.topRatio ?? profile.topRatio ?? 0;
  const bottomRatio = spec.bottomRatio ?? profile.bottomRatio ?? 0;

  const topPad = cellH * topRatio;
  const bottomPad = cellH * bottomRatio;

  const sx = Math.max(0, safeCol * cellW + insetX);
  const sy = Math.max(0, safeRow * cellH + topPad);
  const rawBottom = (safeRow + 1) * cellH - bottomPad;
  const ey = Math.min(sheetCanvas.height, Math.max(sy + 1, rawBottom));

  return {
    canvas: sheetCanvas,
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
  const firstFrame =
    getCharProfile().frames.idle?.[0] || { sheet: "main", col: 0, row: 2 };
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

  loadFirstAvailableCanvas(profile.sources, `${targetId}_main`, (mainCanvas) => {
    if (currentCharId !== targetId) return;
    activeMainCanvas = mainCanvas;
    activeInbetweenCanvas = null;
    renderAllStaticPreviews();
    setCharacterState("idle");
    if (onLoaded) onLoaded();
  });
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
    if (!activeMainCanvas && !activeInbetweenCanvas) {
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
  const stepMs = currentCharId === "koi" ? 360 : 460;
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
    startSmoothFrameLoop(profile.frames.listening, 380, "listening");
    if (badge) {
      badge.textContent = "👂 聞き取り中";
      badge.className =
        "text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-700";
    }
  } else if (state === "speaking") {
    if (avatar) avatar.classList.add("char-speaking");
    if (replyAvatar) replyAvatar.classList.add("char-speaking");
    startSmoothFrameLoop(profile.frames.speaking, 240, "speaking");
    if (badge) {
      badge.textContent = "💬 お話し中";
      badge.className =
        "text-[10px] font-bold px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-700";
    }
  } else if (state === "thinking") {
    if (avatar) avatar.classList.add("char-idle");
    startSmoothFrameLoop(profile.frames.thinking, 400, "thinking");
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
      300,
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
      badge.textContent = stepActive ? `🧭 ステップ${stepIdx + 1}` : "待機中";
      badge.className = stepActive
        ? "text-[10px] font-bold px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-800"
        : "text-[10px] font-bold px-2.5 py-1 rounded-full bg-sky-100 text-sky-700";
    }
  }

  if (bubbleText && $("charBubble")) {
    $("charBubble").textContent = bubbleText;
  }
}