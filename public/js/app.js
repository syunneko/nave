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

  function setMicListening(listening) {
    const micBtn = $("micBtn");
    if (!micBtn) return;
    state.isListening = listening;
    micBtn.textContent = listening ? "■" : "🎙️";
    micBtn.classList.toggle("is-listening", listening);
  }

  function closeSpotsDrawer() {
    $("spotsPanel")?.classList.remove("is-open");
    $("spotsBackdrop")?.classList.remove("is-open");
  }

  function openSpotsDrawer() {
    $("spotsPanel")?.classList.add("is-open");
    $("spotsBackdrop")?.classList.add("is-open");
  }

  function renderSpots() {
    const list = $("spotsList");
    if (!list) return;

    const items =
      state.activeCategory === "all"
        ? state.spots
        : state.spots.filter((s) => s.category === state.activeCategory);

    if (items.length === 0) {
      list.innerHTML = `<li class="spot-item"><span class="spot-meta">該当スポットが見つかりませんでした</span></li>`;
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
      if (!state.isSpeaking) {
        sprite.setMode("idle");
      }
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

  async function refreshLocationAndSpots() {
    clearExcitedTimer();
    const badge = $("statusBadge");
    if (badge) badge.textContent = "現在地を取得中…";
    sprite.setMode("thinking");

    const coords = await window.KoiApi.getCurrentCoords();
    if (!coords) {
      if (badge) badge.textContent = "位置情報なし（許可を確認）";
      sprite.setMode("idle");
      return;
    }

    state.coords = coords;
    if (badge) badge.textContent = "周辺スポット検索中…";

    try {
      state.spots = await window.KoiApi.fetchNearbySpots(coords);
      renderSpots();
      if (badge) badge.textContent = `取得完了（${state.spots.length}件）`;
    } catch (err) {
      console.warn("places fetch failed:", err);
      if (badge) badge.textContent = "周辺データ取得失敗（チャットは利用可）";
    } finally {
      if (!state.isSpeaking) {
        sprite.setMode("idle");
      }
    }
  }

  async function askKoi(message) {
    const trimmed = String(message || "").trim();
    if (!trimmed) return;

    clearExcitedTimer();
    const badge = $("statusBadge");
    if ($("userBubble")) $("userBubble").textContent = trimmed;
    if (badge) badge.textContent = "長老が調査中…";
    sprite.setMode("thinking");

    try {
      const data = await window.KoiApi.sendKoiChat(trimmed);
      if (Array.isArray(data.spots) && data.spots.length > 0) {
        state.spots = data.spots;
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

      const hasSpots = Array.isArray(data.spots) && data.spots.length > 0;
      sprite.setMode(hasSpots ? "excited" : "speaking");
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
    recognition.onresult = (e) => {
      const text = e.results?.[0]?.[0]?.transcript || "";
      if (text) askKoi(text);
    };
    recognition.onerror = () => {
      setMicListening(false);
      if (!state.isSpeaking) sprite.setMode("idle");
    };
    recognition.onend = () => {
      setMicListening(false);
      if (!state.isSpeaking) sprite.setMode("idle");
    };
  }

  function submitInput() {
    const input = $("chatInput");
    if (!input) return;
    const text = input.value;
    input.value = "";
    askKoi(text);
  }

  document.addEventListener("DOMContentLoaded", async () => {
    initVoice();

    $("gpsBtn")?.addEventListener("click", refreshLocationAndSpots);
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

    $("micBtn")?.addEventListener("click", () => {
      if (!recognition) {
        alert("このブラウザは音声認識非対応です");
        return;
      }
      if (state.isListening) {
        recognition.stop();
      } else {
        setMicListening(true);
        sprite.setMode("thinking");
        try {
          recognition.start();
        } catch {
          setMicListening(false);
          sprite.setMode("idle");
        }
      }
    });

    $("autoSpeakToggle")?.addEventListener("change", (e) => {
      state.autoSpeak = Boolean(e.target.checked);
      if (!state.autoSpeak && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
        state.isSpeaking = false;
        sprite.setMode("idle");
      }
    });

    document.querySelectorAll(".chip").forEach((btn) => {
      btn.addEventListener("click", () => askKoi(btn.dataset.prompt || ""));
    });

    document.querySelectorAll(".filter-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".filter-btn").forEach((b) => b.classList.remove("is-active"));
        btn.classList.add("is-active");
        state.activeCategory = btn.dataset.cat || "all";
        renderSpots();
      });
    });

    await refreshLocationAndSpots();
  });
})();