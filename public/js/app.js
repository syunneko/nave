(function () {
  const state = window.KoiState;
  const $ = (id) => document.getElementById(id);

  const MAX_SPOKEN_SPOTS = 2;

  const sprite = new window.KoiSprite("koiCanvas", {
    sheetSrc: "./assets/KoiAI.png",
    onStatus: (msg) => {
      const badge = $("statusBadge");
      if (badge && msg.includes("失敗")) {
        badge.textContent = msg;
      }
    },
  });

  let recognition = null;
  let excitedTimer = null;
  let audioUnlocked = false;
  let locateInFlight = null;

  const FOOD_KEYWORD_GROUPS = [
    { terms: ["うどん", "udon"], label: "うどん" },
    { terms: ["そば", "蕎麦", "soba"], label: "そば" },
    { terms: ["コーヒー", "珈琲", "coffee", "エスプレッソ", "焙煎"], label: "コーヒー" },
    { terms: ["ハンバーガー", "バーガー", "burger"], label: "ハンバーガー" },
    { terms: ["ラーメン", "らーめん", "ramen"], label: "ラーメン" },
    { terms: ["寿司", "すし", "sushi"], label: "寿司" },
    { terms: ["焼肉", "やきにく", "yakiniku"], label: "焼肉" },
    { terms: ["カレー", "curry"], label: "カレー" },
    { terms: ["パン", "ベーカリー", "bakery"], label: "パン" },
    { terms: ["スイーツ", "ケーキ", "デザート", "甘味"], label: "スイーツ" },
    { terms: ["居酒屋", "飲み屋", "酒場"], label: "居酒屋" },
    { terms: ["弁当", "テイクアウト"], label: "弁当" },
  ];

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function clearExcitedTimer() {
    if (excitedTimer) {
      clearTimeout(excitedTimer);
      excitedTimer = null;
    }
  }

  function unlockSpeech() {
    if (audioUnlocked || !("speechSynthesis" in window)) return;
    try {
      const u = new SpeechSynthesisUtterance("");
      u.volume = 0;
      window.speechSynthesis.speak(u);
      audioUnlocked = true;
    } catch {
      // ignore
    }
  }

  function setMicListening(listening) {
    const micBtn = $("micBtn");
    const badge = $("statusBadge");
    state.isListening = listening;

    if (micBtn) {
      micBtn.textContent = listening ? "■ 聞き取り中（押して停止）" : "🎙️ 押して話しかける";
      micBtn.classList.toggle("is-listening", listening);
    }
    if (badge && listening) {
      badge.textContent = "聞き取り中…話しかけてください";
    }
  }

  function closeSpotsDrawer() {
    $("spotsPanel")?.classList.remove("is-open");
    $("spotsBackdrop")?.classList.remove("is-open");
  }

  function openSpotsDrawer() {
    $("spotsPanel")?.classList.add("is-open");
    $("spotsBackdrop")?.classList.add("is-open");
  }

  function detectFoodKeywords(message) {
    const m = String(message || "").toLowerCase();
    const matched = [];
    for (const group of FOOD_KEYWORD_GROUPS) {
      if (group.terms.some((t) => m.includes(t.toLowerCase()))) {
        matched.push(...group.terms.map((t) => t.toLowerCase()));
      }
    }
    return matched;
  }

  function prioritizeSpotsByMessage(spots, message) {
    const keywords = detectFoodKeywords(message);
    if (!Array.isArray(spots) || spots.length === 0) {
      return [];
    }
    if (keywords.length === 0) {
      return spots.slice(0, MAX_SPOKEN_SPOTS);
    }

    const matched = [];
    const others = [];
    for (const spot of spots) {
      const nameLower = String(spot.name || "").toLowerCase();
      if (keywords.some((k) => nameLower.includes(k))) {
        matched.push(spot);
      } else {
        others.push(spot);
      }
    }
    const ordered = matched.length > 0 ? [...matched, ...others] : spots;
    return ordered.slice(0, MAX_SPOKEN_SPOTS);
  }

  function detectRequestedCategories(message) {
    const m = String(message || "").toLowerCase();
    const cats = new Set();

    if (m.includes("駅") || m.includes("電車") || m.includes("地下鉄") || m.includes("station")) {
      cats.add("station");
    }
    if (m.includes("バス") || m.includes("bus")) {
      cats.add("bus");
    }

    const hasFoodKeyword = detectFoodKeywords(m).length > 0;
    if (
      hasFoodKeyword ||
      m.includes("焼肉") ||
      m.includes("飯") ||
      m.includes("食べ") ||
      m.includes("カフェ") ||
      m.includes("喫茶") ||
      m.includes("飲食") ||
      m.includes("ランチ") ||
      m.includes("モーニング") ||
      m.includes("ごはん") ||
      m.includes("飲")
    ) {
      cats.add("food");
    }
    if (
      m.includes("服") ||
      m.includes("買") ||
      m.includes("ショップ") ||
      m.includes("shop") ||
      m.includes("衣類")
    ) {
      cats.add("shop");
    }
    if (
      m.includes("コンビニ") ||
      m.includes("薬局") ||
      m.includes("銀行") ||
      m.includes("施設")
    ) {
      cats.add("facility");
    }

    return Array.from(cats);
  }

  function renderSpots() {
    const list = $("spotsList");
    if (!list) return;

    const items = (
      state.activeCategory === "all"
        ? state.spots
        : state.spots.filter((s) => s.category === state.activeCategory)
    ).slice(0, MAX_SPOKEN_SPOTS);

    if (items.length === 0) {
      list.innerHTML = `<li class="spot-item"><span class="spot-meta">まだ検索されていません（話しかけるか📍で取得）</span></li>`;
      return;
    }

    list.innerHTML = items
      .map(
        (s) => `
        <li class="spot-item">
          <div><strong>${escapeHtml(s.name)}</strong> <span class="spot-meta">(${escapeHtml(s.categoryLabel)})</span></div>
          <span class="spot-meta">約${Number(s.distanceMeters) || 0}m</span>
        </li>`
      )
      .join("");
  }

  // 音声読み上げ用：「120m」「km」を誤読（「えん」等）されない単位に置換
  function formatSpeechText(text) {
    return String(text || "")
      .replace(/[・[\]]/g, " ")
      .replace(/(\d+(?:\.\d+)?)\s*km\b/gi, "$1キロメートル")
      .replace(/(\d+)\s*m(?=(?:[、。）」』\s]|$))/gi, "$1メートル")
      .replace(/\s+/g, " ")
      .trim();
  }

  function speak(text, options = {}) {
    const cancelPrevious = options.cancelPrevious !== false;
    const onDone = typeof options.onDone === "function" ? options.onDone : null;

    if (!state.autoSpeak || !("speechSynthesis" in window)) {
      if (!state.isSpeaking) sprite.setMode("idle");
      if (onDone) onDone();
      return;
    }

    try {
      if (cancelPrevious) {
        window.speechSynthesis.cancel();
      }
      const cleaned = formatSpeechText(text);
      if (!cleaned) {
        sprite.setMode("idle");
        if (onDone) onDone();
        return;
      }

      const utter = new SpeechSynthesisUtterance(cleaned);
      utter.lang = "ja-JP";
      utter.pitch = 0.85;
      utter.rate = 0.98;
      utter.onstart = () => {
        clearExcitedTimer();
        state.isSpeaking = true;
        sprite.setMode("speaking");
      };
      utter.onend = utter.onerror = () => {
        state.isSpeaking = false;
        sprite.setMode("idle");
        if (onDone) onDone();
      };
      window.speechSynthesis.speak(utter);
    } catch {
      state.isSpeaking = false;
      sprite.setMode("idle");
      if (onDone) onDone();
    }
  }

  function reacquireCoords(forceHighAccuracy = false) {
    if (locateInFlight) return locateInFlight;
    const badge = $("statusBadge");
    if (badge) badge.textContent = "GPS再取得中…";

    locateInFlight = window.KoiApi
      .getCurrentCoords({
        forceHighAccuracy,
        onError: (msg) => {
          if (badge) badge.textContent = msg;
        },
      })
      .finally(() => {
        locateInFlight = null;
      });

    return locateInFlight;
  }

  async function refreshLocationAndSpotsManual() {
    clearExcitedTimer();
    const badge = $("statusBadge");
    if (badge) badge.textContent = "現在地を更新中…";
    sprite.setMode("thinking");

    const coords = await reacquireCoords(true);
    if (!coords) {
      sprite.setMode("idle");
      return;
    }

    if (badge) badge.textContent = "周辺スポット検索中…";
    try {
      const fetched = await window.KoiApi.fetchNearbySpots(coords);
      state.spots = fetched.slice(0, MAX_SPOKEN_SPOTS);
      renderSpots();
      if (badge) badge.textContent = `取得完了（${state.spots.length}件）`;
    } catch (err) {
      console.warn("places fetch failed:", err);
      if (badge) badge.textContent = "周辺データ取得失敗";
    } finally {
      if (!state.isSpeaking) sprite.setMode("idle");
    }
  }

  async function askKoi(message) {
    const trimmed = String(message || "").trim();
    if (!trimmed) return;

    clearExcitedTimer();
    const badge = $("statusBadge");
    if ($("userBubble")) $("userBubble").textContent = trimmed;
    sprite.setMode("thinking");

    const categories = detectRequestedCategories(trimmed);
    let coords = state.coords || null;
    let spots =
      categories.length > 0
        ? prioritizeSpotsByMessage(
            state.spots.filter((s) => categories.includes(s.category)),
            trimmed
          )
        : [];

    const needsReacquire = categories.length > 0 && (!coords || spots.length === 0);

    if (needsReacquire) {
      const notice = "うむ、話しかけると今調べておるぞ。GPSを確かめておるゆえ、しばし待て。";
      if ($("koiReply")) $("koiReply").textContent = notice;
      if (badge) badge.textContent = "GPS再取得＆検索中…";
      speak(notice, { cancelPrevious: true });

      coords = await reacquireCoords(false);
      if (coords) {
        try {
          const fetched = await window.KoiApi.fetchNearbySpots(coords, categories);
          spots = prioritizeSpotsByMessage(
            fetched.filter((s) => categories.includes(s.category)),
            trimmed
          );
          if (spots.length > 0) {
            state.spots = spots;
            renderSpots();
          }
        } catch (err) {
          console.warn("targeted places fetch failed:", err);
        }
      }
    } else if (badge) {
      badge.textContent = "長老が考え中…";
    }

    try {
      const data = await window.KoiApi.sendKoiChat(trimmed, {
        coords,
        spots,
        categories,
      });

      const rawReplySpots =
        Array.isArray(data.spots) && data.spots.length > 0 ? data.spots : spots;
      const replySpots = prioritizeSpotsByMessage(rawReplySpots, trimmed);
      if (replySpots.length > 0) {
        state.spots = replySpots;
        renderSpots();
      }

      const reply = data.reply || "うむ、応答が空じゃった。";
      if ($("koiReply")) $("koiReply").textContent = reply;
      state.history.push(
        { role: "user", text: trimmed },
        { role: "model", text: reply }
      );
      if (badge) {
        badge.textContent =
          data.source === "gemini" ? "Gemini応答" : "周辺データ案内（フォールバック）";
      }

      sprite.setMode(replySpots.length > 0 ? "excited" : "speaking");
      speak(reply, { cancelPrevious: true });

      if (!state.autoSpeak || !("speechSynthesis" in window)) {
        excitedTimer = setTimeout(() => {
          if (!state.isSpeaking) sprite.setMode("idle");
        }, 1800);
      }
    } catch (err) {
      if ($("koiReply")) {
        $("koiReply").textContent = `すまぬ、通信に失敗したぞ: ${err.message}`;
      }
      if (badge) badge.textContent = "エラー";
      sprite.setMode("idle");
    }
  }

  function initVoice() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return;

    recognition = new SR();
    recognition.lang = "ja-JP";
    recognition.interimResults = false;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      setMicListening(true);
      sprite.setMode("thinking");
      if ($("userBubble")) {
        $("userBubble").textContent = "（聞き取り中…そのまま話してください）";
      }
    };

    recognition.onresult = (e) => {
      const text = e.results?.[0]?.[0]?.transcript || "";
      setMicListening(false);
      if (text) askKoi(text);
    };

    recognition.onerror = (e) => {
      setMicListening(false);
      const badge = $("statusBadge");
      if (badge) {
        badge.textContent =
          e.error === "not-allowed"
            ? "マイクの許可をオンにしてください"
            : e.error === "no-speech"
            ? "声が聞き取れませんでした"
            : `音声認識エラー (${e.error})`;
      }
      if (!state.isSpeaking) sprite.setMode("idle");
    };

    recognition.onend = () => {
      setMicListening(false);
      if (!state.isSpeaking) sprite.setMode("idle");
    };
  }

  function toggleVoice() {
    unlockSpeech();

    if (!recognition) {
      $("chatInput")?.focus();
      alert("このブラウザは音声認識非対応です。下の入力欄から質問してください。");
      return;
    }

    if ("speechSynthesis" in window && state.isSpeaking) {
      window.speechSynthesis.cancel();
      state.isSpeaking = false;
    }

    if (state.isListening) {
      try {
        recognition.stop();
      } catch {
        setMicListening(false);
      }
      return;
    }

    try {
      recognition.start();
    } catch {
      setMicListening(false);
      sprite.setMode("idle");
    }
  }

  function submitInput() {
    unlockSpeech();
    const input = $("chatInput");
    if (!input) return;
    const text = input.value;
    input.value = "";
    askKoi(text);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    initVoice();

    const badge = $("statusBadge");
    if (badge) badge.textContent = "現在地を確認中…";
    renderSpots();

    $("gpsBtn")?.addEventListener("click", refreshLocationAndSpotsManual);
    $("toggleSpotsBtn")?.addEventListener("click", openSpotsDrawer);
    $("closeSpotsBtn")?.addEventListener("click", closeSpotsDrawer);
    $("spotsBackdrop")?.addEventListener("click", closeSpotsDrawer);

    $("sendBtn")?.addEventListener("click", submitInput);
    $("chatInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        submitInput();
      }
    });

    $("micBtn")?.addEventListener("click", toggleVoice);

    $("autoSpeakToggle")?.addEventListener("change", (e) => {
      state.autoSpeak = Boolean(e.target.checked);
      if (!state.autoSpeak && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        state.isSpeaking = false;
        sprite.setMode("idle");
      }
    });

    document.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        unlockSpeech();
        askKoi(btn.dataset.prompt || "");
      });
    });

    document.querySelectorAll(".filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".filter-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        state.activeCategory = btn.dataset.cat || "all";
        renderSpots();
      });
    });

    const initialCoords = await reacquireCoords(false);
    if (badge) {
      badge.textContent = initialCoords
        ? "現在地OK（話しかけると検索）"
        : "待機中（📍または話しかけて取得）";
    }
  });
})();