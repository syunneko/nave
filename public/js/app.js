let cachedCuteVoice = null;
let isSpeaking = false;
let isListening = false;
let recognition = null;
let lastSpokenPhrase = "";
let koiSprite = null;

const byId = (id) =>
  typeof window.$ === "function" ? window.$(id) : document.getElementById(id);

function initKoiSprite() {
  const canvas = byId("charCanvas");
  if (!canvas) {
    console.warn("[app.js] #charCanvas が見つかりません");
    return null;
  }
  if (typeof window.KoiSprite !== "function") {
    console.warn("[app.js] KoiSprite が読み込まれていません");
    return null;
  }
  if (!koiSprite) {
    koiSprite = new window.KoiSprite("charCanvas", "/koiAI.png");
  }
  return koiSprite;
}

function syncKoiAnimation(state) {
  const sprite = koiSprite || initKoiSprite();
  if (!sprite || typeof sprite.setAnimation !== "function") return;

  switch (state) {
    case "speaking":
      sprite.setAnimation("talk");
      break;
    case "listening":
    case "thinking":
      sprite.setAnimation("blink");
      break;
    case "happy":
      sprite.setAnimation("swim");
      break;
    case "error":
      sprite.setAnimation("angry");
      break;
    case "idle":
    default:
      sprite.setAnimation("idle");
      break;
  }
}

function setCharacterState(state, message = "") {
  syncKoiAnimation(state);

  if (typeof message === "string" && message.trim()) {
    if (byId("replyText")) byId("replyText").textContent = message;
    if (byId("charBubble")) byId("charBubble").textContent = message;
  }
}

window.setCharacterState = setCharacterState;

async function fetchGpsOrigin() {
  if (typeof ensureOriginCoords === "function") {
    return await ensureOriginCoords();
  }

  return new Promise((resolve) => {
    if (!navigator.geolocation) {
      resolve(null);
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        };
        if (typeof originCoords !== "undefined") {
          originCoords = coords;
        }
        resolve(coords);
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 }
    );
  });
}

function getSpeechSynthesisVoice() {
  if (!("speechSynthesis" in window)) return null;
  if (cachedCuteVoice) return cachedCuteVoice;

  const voices = window.speechSynthesis.getVoices() || [];
  const jpVoices = voices.filter((v) => /ja/i.test(v.lang));
  if (jpVoices.length === 0) return voices[0] || null;

  const preferred =
    jpVoices.find((v) => /kyoko|nanami|haruka|sayaka|google 日本語|natural/i.test(v.name)) ||
    jpVoices[0];

  cachedCuteVoice = preferred;
  return preferred;
}

function speakText(text, force = false) {
  const cleaned = String(text || "")
    .replace(/[*#`_~]/g, "")
    .trim();
  if (!cleaned) return;
  const shouldAutoSpeak = typeof autoSpeak !== "undefined" ? Boolean(autoSpeak) : false;
  const shouldHandsFree = typeof handsFreeEnabled !== "undefined" ? Boolean(handsFreeEnabled) : false;
  if (!force && !shouldAutoSpeak && !shouldHandsFree) return;
  if (!("speechSynthesis" in window)) return;

  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(cleaned);
    const profile = typeof getCharProfile === "function" ? getCharProfile() : null;
    const voice = getSpeechSynthesisVoice();

    utter.lang = "ja-JP";
    if (voice) utter.voice = voice;
    utter.pitch = profile?.pitch ?? 0.85;
    utter.rate = profile?.rate ?? 0.95;

    utter.onstart = () => {
      isSpeaking = true;
      setCharacterState("speaking", cleaned);
    };

    utter.onend = () => {
      isSpeaking = false;
      setCharacterState("idle");
      if (
        typeof handsFreeEnabled !== "undefined" &&
        handsFreeEnabled &&
        typeof currentMode !== "undefined" &&
        currentMode === "voice"
      ) {
        startVoiceRecognition();
      }
    };

    utter.onerror = () => {
      isSpeaking = false;
      setCharacterState("idle");
    };

    lastSpokenPhrase = cleaned;
    window.speechSynthesis.speak(utter);
  } catch {
    isSpeaking = false;
    setCharacterState("idle");
  }
}

function sayShortPhrase(text, force = true) {
  speakText(text, force);
}

function switchCharacter(charId, announce = true) {
  if (typeof CHARACTER_PROFILES === "undefined" || !CHARACTER_PROFILES[charId]) return;
  currentCharId = charId;
  try {
    localStorage.setItem("navirobo_char_id", currentCharId);
  } catch {
    // 無視
  }

  if (typeof updateSettingsSummary === "function") {
    updateSettingsSummary();
  }

  const profile = CHARACTER_PROFILES[charId];
  const msg = profile.switchMsg || profile.greeting;
  setCharacterState("happy", msg);

  if (announce) {
    sayShortPhrase(msg, true);
  }
}

function createSpeechRecognition() {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) return null;

  const rec = new SpeechRec();
  rec.lang = "ja-JP";
  rec.interimResults = true;
  rec.continuous = false;

  rec.onstart = () => {
    isListening = true;
    setCharacterState("listening", "お主の声を聞いておるぞ…");
    if (byId("micBtn")) {
      byId("micBtn").classList.add("is-listening");
    }
  };

  rec.onresult = (event) => {
    let interim = "";
    let finalText = "";

    for (let i = event.resultIndex; i < event.results.length; i++) {
      const transcript = event.results[i][0]?.transcript || "";
      if (event.results[i].isFinal) {
        finalText += transcript;
      } else {
        interim += transcript;
      }
    }

    const display = (finalText || interim).trim();
    if (display && byId("charBubble")) {
      byId("charBubble").textContent = display;
    }

    if (finalText.trim()) {
      const submitted = finalText.trim();
      if (byId("chatInput")) byId("chatInput").value = submitted;
      if (typeof handleUserUtterance === "function") {
        handleUserUtterance(submitted);
      }
    }
  };

  rec.onerror = () => {
    isListening = false;
    if (byId("micBtn")) {
      byId("micBtn").classList.remove("is-listening");
    }
    setCharacterState("idle");
  };

  rec.onend = () => {
    isListening = false;
    if (byId("micBtn")) {
      byId("micBtn").classList.remove("is-listening");
    }
    if (!isSpeaking) {
      setCharacterState("idle");
    }
  };

  return rec;
}

function startVoiceRecognition() {
  if (!recognition) {
    recognition = createSpeechRecognition();
  }
  if (!recognition) {
    const msg = "このブラウザは音声認識に対応しておらんようじゃ。文字入力を使うがよい。";
    setCharacterState("error", msg);
    return;
  }
  if (isListening || isSpeaking) return;

  try {
    recognition.start();
  } catch {
    // すでに開始済みなどの場合は無視
  }
}

function stopVoiceRecognition() {
  if (recognition && isListening) {
    try {
      recognition.stop();
    } catch {
      // 無視
    }
  }
  isListening = false;
}

async function handleChatSend() {
  const input = byId("chatInput");
  const text = String(input?.value || "").trim();
  if (!text) return;

  if (input) input.value = "";
  if (typeof handleUserUtterance === "function") {
    await handleUserUtterance(text);
  }
}

function bindEvents() {
  if (byId("tabVoiceBtn") && typeof switchScreen === "function") {
    byId("tabVoiceBtn").addEventListener("click", () => switchScreen("voice"));
  }
  if (byId("tabInputBtn") && typeof switchScreen === "function") {
    byId("tabInputBtn").addEventListener("click", () => switchScreen("input"));
  }

  if (byId("micBtn")) {
    byId("micBtn").addEventListener("click", () => {
      if (isListening) {
        stopVoiceRecognition();
      } else {
        startVoiceRecognition();
      }
    });
  }

  if (byId("sendBtn")) {
    byId("sendBtn").addEventListener("click", handleChatSend);
  }

  if (byId("chatInput")) {
    byId("chatInput").addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        handleChatSend();
      }
    });
  }

  if (byId("searchRouteBtn")) {
    byId("searchRouteBtn").addEventListener("click", () => {
      if (typeof searchRoute === "function") {
        searchRoute({
          origin: byId("originInput")?.value || "",
          destination: byId("destInput")?.value || "",
        });
      }
    });
  }

  if (byId("gpsBtn")) {
    byId("gpsBtn").addEventListener("click", async () => {
      const coords = await fetchGpsOrigin();
      if (coords) {
        if (byId("originInput")) {
          byId("originInput").value = `現在地 (${coords.lat.toFixed(4)}, ${coords.lon.toFixed(4)})`;
        }
        const raw = "現在地を取得したぞ。近くの駅やお店も案内できるのじゃ。";
        const msg = typeof toElderSpeechStyle === "function" ? toElderSpeechStyle(raw) : raw;
        setCharacterState("happy", msg);
      } else {
        const raw = "位置情報を取得できなかったぞ。ブラウザの設定を確認するがよい。";
        const msg = typeof toElderSpeechStyle === "function" ? toElderSpeechStyle(raw) : raw;
        setCharacterState("error", msg);
      }
    });
  }

  if (byId("openSettingsBtn") && typeof openSettingsModal === "function") {
    byId("openSettingsBtn").addEventListener("click", openSettingsModal);
  }
  if (byId("closeSettingsBtn") && typeof closeSettingsModal === "function") {
    byId("closeSettingsBtn").addEventListener("click", closeSettingsModal);
  }
  if (byId("saveSettingsBtn") && typeof saveSettingsModal === "function") {
    byId("saveSettingsBtn").addEventListener("click", saveSettingsModal);
  }

  if (byId("handsFreeToggle") && typeof syncHandsFree === "function") {
    byId("handsFreeToggle").addEventListener("change", (e) => {
      syncHandsFree(e.target.checked);
    });
  }

  if (byId("autoSpeakToggle")) {
    byId("autoSpeakToggle").addEventListener("change", (e) => {
      if (typeof autoSpeak !== "undefined") {
        autoSpeak = Boolean(e.target.checked);
      }
      if (typeof updateSettingsSummary === "function") {
        updateSettingsSummary();
      }
    });
  }

  if ("speechSynthesis" in window) {
    window.speechSynthesis.onvoiceschanged = () => {
      cachedCuteVoice = null;
      getSpeechSynthesisVoice();
    };
  }
}

async function initApp() {
  initKoiSprite();
  bindEvents();

  if (typeof switchScreen === "function" && typeof currentMode !== "undefined") {
    switchScreen(currentMode);
  }
  if (typeof updateSettingsSummary === "function") {
    updateSettingsSummary();
  }

  const profile = typeof getCharProfile === "function" ? getCharProfile() : null;
  const greeting = profile?.greeting || "うむ、お主か。どこへ向かうのじゃ？";
  setCharacterState("idle", greeting);

  const coords = await fetchGpsOrigin();
  if (coords && typeof fetchNearbyStops === "function") {
    fetchNearbyStops("station");
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initApp);
} else {
  initApp();
}