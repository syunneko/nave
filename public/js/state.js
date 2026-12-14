const $ = (id) => document.getElementById(id);

const CHARACTER_PROFILES = {
  koi: {
    id: "koi",
    name: "コイロボ",
    badge: "コイロボ（長老）",
    greeting: "うむ、お主か。近くの駅やお店、あるいは行きたい場所を申すがよい。",
    switchMsg: "わしが案内しよう。経路でも近くの駅や店でも遠慮なく聞くがよいぞ。",
    pitch: 0.78,
    rate: 0.94,
    motion: {
      bobAmp: 4,
      bobSpeed: 2.2,
      tiltAmp: 0.04,
      scaleAmp: 0.03,
    },
  },
  robo: {
    id: "robo",
    name: "ナビロボ",
    badge: "ナビロボ（ロボ）",
    greeting: "やあ！経路案内も近くの駅やお店探しもおまかせだよ！",
    switchMsg: "ナビロボに切り替わったよ！どこに行くか、何を探したいか教えてね！",
    pitch: 1.15,
    rate: 1.05,
    motion: {
      bobAmp: 5,
      bobSpeed: 3.4,
      tiltAmp: 0.06,
      scaleAmp: 0.04,
    },
  },
  ideal: {
    id: "ideal",
    name: "ミライナビ",
    badge: "ミライナビ（ナビ）",
    greeting: "こんにちは。移動経路や周辺スポットの検索をお手伝いしますね。",
    switchMsg: "ミライナビに切り替えました。ご希望の行き先や条件をお知らせください。",
    pitch: 1.0,
    rate: 1.0,
    motion: {
      bobAmp: 3,
      bobSpeed: 2.6,
      tiltAmp: 0.03,
      scaleAmp: 0.025,
    },
  },
};

const MODE_BADGE = {
  train: "🚆 電車",
  bus: "🚌 バス",
  walk: "🚶 徒歩",
  flight: "✈️ 飛行機",
  car: "🚗 車",
};

let currentCharId = (() => {
  try {
    const saved = localStorage.getItem("navirobo_char_id");
    return saved && CHARACTER_PROFILES[saved] ? saved : "koi";
  } catch {
    return "koi";
  }
})();

let currentMode = "voice";
let originCoords = null;
let cachedNearbyStops = [];
let chatHistory = [];

let autoSpeak = true;
let handsFreeEnabled = false;

let searchSettings = {
  includeFlight: true,
  preference: "shortest",
};

let candidates = [];
let bestId = null;
let selectedId = null;

function getCharProfile() {
  return CHARACTER_PROFILES[currentCharId] || CHARACTER_PROFILES.koi;
}

function clearRouteState() {
  candidates = [];
  bestId = null;
  selectedId = null;
  const container = $("routeCards");
  if (container) {
    container.innerHTML = "";
  }
}

function toElderSpeechStyle(text) {
  const raw = String(text || "").trim();
  if (!raw) return "";
  if (currentCharId !== "koi") return raw;

  return raw
    .replace(/です。/g, "じゃ。")
    .replace(/ます。/g, "るのじゃ。")
    .replace(/でしょう。/g, "であろう。")
    .replace(/ませんか？/g, "おらぬか？")
    .replace(/ですか？/g, "かの？");
}

function switchScreen(mode) {
  currentMode = mode === "input" ? "input" : "voice";

  const voiceScreen = $("voiceScreen");
  const inputScreen = $("inputScreen");
  const tabVoiceBtn = $("tabVoiceBtn");
  const tabInputBtn = $("tabInputBtn");

  if (voiceScreen) {
    voiceScreen.classList.toggle("is-hidden", currentMode !== "voice");
  }
  if (inputScreen) {
    inputScreen.classList.toggle("is-hidden", currentMode !== "input");
  }
  if (tabVoiceBtn) {
    tabVoiceBtn.classList.toggle("is-active", currentMode === "voice");
  }
  if (tabInputBtn) {
    tabInputBtn.classList.toggle("is-active", currentMode === "input");
  }

  if (currentMode !== "voice" && typeof stopVoiceRecognition === "function") {
    stopVoiceRecognition();
  }
}

function updateSettingsSummary() {
  const profile = getCharProfile();
  const el = $("settingsSummary");
  if (!el) return;
  const voiceLabel = autoSpeak ? "自動読み上げ" : "サイレント";
  const hfLabel = handsFreeEnabled ? " / ハンズフリー" : "";
  el.textContent = `${profile.badge} / ${voiceLabel}${hfLabel}`;
}

function openSettingsModal() {
  const modal = $("settingsModal");
  if (!modal) return;

  const radios = document.querySelectorAll('input[name="charChoice"]');
  radios.forEach((radio) => {
    radio.checked = radio.value === currentCharId;
  });

  if ($("autoSpeakToggle")) {
    $("autoSpeakToggle").checked = Boolean(autoSpeak);
  }
  if ($("handsFreeToggle")) {
    $("handsFreeToggle").checked = Boolean(handsFreeEnabled);
  }

  modal.classList.remove("is-hidden");
}

function closeSettingsModal() {
  const modal = $("settingsModal");
  if (!modal) return;
  modal.classList.add("is-hidden");
}

function syncHandsFree(enabled) {
  handsFreeEnabled = Boolean(enabled);
  updateSettingsSummary();
  if (handsFreeEnabled && currentMode === "voice" && typeof startVoiceRecognition === "function") {
    startVoiceRecognition();
  } else if (!handsFreeEnabled && typeof stopVoiceRecognition === "function") {
    stopVoiceRecognition();
  }
}

function saveSettingsModal() {
  const selectedRadio = document.querySelector('input[name="charChoice"]:checked');
  const nextCharId = selectedRadio ? selectedRadio.value : currentCharId;
  const nextAutoSpeak = $("autoSpeakToggle") ? Boolean($("autoSpeakToggle").checked) : autoSpeak;
  const nextHandsFree = $("handsFreeToggle")
    ? Boolean($("handsFreeToggle").checked)
    : handsFreeEnabled;

  autoSpeak = nextAutoSpeak;
  handsFreeEnabled = nextHandsFree;

  const charChanged = nextCharId !== currentCharId;
  if (charChanged && typeof switchCharacter === "function") {
    switchCharacter(nextCharId, true);
  } else {
    updateSettingsSummary();
  }

  if (handsFreeEnabled && currentMode === "voice" && typeof startVoiceRecognition === "function") {
    startVoiceRecognition();
  }

  closeSettingsModal();
}