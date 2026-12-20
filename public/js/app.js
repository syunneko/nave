(function () {
  const state = window.KoiState;
  const $ = (id) => document.getElementById(id);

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
  let cachedCoords = null;
  let cachedCoordsAt = 0;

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

  function detectRequestedCategories(message) {
    const m = String(message || "").toLowerCase();
    const cats = new Set();

    if (m.includes("駅") || m.includes("電車") || m.includes("地下鉄") || m.includes("station")) {
      cats.add("station");
    }
    if (m.includes("バス") || m.includes("bus")) {
      cats.add("bus");
    }
    if (
      m.includes("ハンバーガー") ||
      m.includes("バーガー") ||
      m.includes("burger") ||
      m.includes("焼肉") ||
      m.includes("飯") ||
      m.includes("食べ") ||
      m.includes("カフェ") ||
      m.includes("飲食") ||
      m.includes("ランチ") ||
      m.includes("ラーメン")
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

  function getFastCoords(forceHighAccuracy = false) {
    if (!forceHighAccuracy && cachedCoords && Date.now() - cachedCoordsAt < 120000) {
      return Promise.resolve(cachedCoords);
    }

    if (!("geolocation" in navigator)) {
      return Promise.resolve(state.coords || null);
    }

    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const next = {
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
          };
          cachedCoords = next;
          cachedCoordsAt = Date.now();
          state.coords = next;
          resolve(next);
        },
        () => {
          resolve(cachedCoords || state.coords || null);
        },
        {
          enableHighAccuracy: forceHighAccuracy,
          timeout: forceHighAccuracy ? 8000 : 3500,
          maximumAge: forceHighAccuracy ? 0 : 120000,
        }
      );
    });
  }

  function renderSpots() {
    const list = $("spotsList");
    if (!list) return;

    const items =
      state.activeCategory === "all"
        ? state.spots
        : state.spots.filter((s) => s.category === state.activeCategory);

    if (items.length === 0) {
      list.innerHTML = `<li class="spot-item"><span class="spot-meta">まだ検索されていません（話しかけるか📍で取得）</span></li>`;
      return;
    }

    list.innerHTML = items
      .slice(0, 25)
      .map(
        (s) => `
        <li class="spot-item">
          <div><strong>${escapeHtml(s.name)}</strong> <span class="spot-meta">(${escapeHtml(s.categoryLabel)})</span></div>
          <span class="spot-meta">約${Number(s.distanceMeters) || 0}m</span>
        </li>`
      )
      .join("");
  }

  function speak(text) {
    if (!state.autoSpeak || !("speechSynthesis" in window)) {
      if (!state.isSpeaking) sprite.setMode("idle");
      return;
    }

    try {
      window.speechSynthesis.cancel();
      const cleaned = String(text || "").replace(/[・[\]]/g, " ").trim();
      if (!cleaned) {
        sprite.setMode("idle");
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
      };
      window.speechSynthesis.speak(utter);
    } catch {
      state.isSpeaking = false;
      sprite.setMode("idle");
    }
  }

  // 📍ボタン押下時のみ現在地＋全カテゴリを取得
  async function refreshLocationAndSpotsManual() {
    clearExcitedTimer();
    const badge = $("statusBadge");
    if (badge) badge.textContent = "現在地を更新中…";
    sprite.setMode("thinking");

    const coords = await getFastCoords(true);
    if (!coords) {
      if (badge) badge.textContent = "位置情報なし（許可を確認）";
      sprite.setMode("idle");
      return;
    }

    if (badge) badge.textContent = "周辺スポット検索中…";
    try {
      state.spots = await window.KoiApi.fetchNearbySpots(coords);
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
    let coords = null;
    let spots = [];

    if (categories.length > 0) {
      if (badge) badge.textContent = "位置確認中…";
      coords = await getFastCoords(false);

      if (coords) {
        if (badge) badge.textContent = "指定カテゴリを検索中…";
        try {
          const allOrFiltered = await window.KoiApi.fetchNearbySpots(coords, categories);
          spots = allOrFiltered.filter((s) => categories.includes(s.category));
          state.spots = spots;
          renderSpots();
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

      const replySpots = Array.isArray(data.spots) && data.spots.length > 0 ? data.spots : spots;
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
      speak(reply);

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

  document.addEventListener("DOMContentLoaded", () => {
    initVoice();

    const badge = $("statusBadge");
    if (badge) badge.textContent = "待機中（話しかけると検索）";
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
  });
})();