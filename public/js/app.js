(function () {
  const state = window.KoiState;
  const sprite = new window.KoiSprite("koiCanvas");
  let recognition = null;

  const $ = (id) => document.getElementById(id);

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
      .slice(0, 20)
      .map(
        (s) => `
        <li class="spot-item">
          <div><strong>${s.name}</strong> <span class="spot-meta">(${s.categoryLabel})</span></div>
          <span class="spot-meta">約${s.distanceMeters}m</span>
        </li>`
      )
      .join("");
  }

  function speak(text) {
    if (!state.autoSpeak || !("speechSynthesis" in window)) return;
    try {
      window.speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(String(text || "").replace(/[・[\]]/g, " "));
      utter.lang = "ja-JP";
      utter.pitch = 0.85;
      utter.rate = 0.98;
      utter.onstart = () => {
        state.isSpeaking = true;
        sprite.setMode("speaking");
      };
      utter.onend = utter.onerror = () => {
        state.isSpeaking = false;
        sprite.setMode("idle");
      };
      window.speechSynthesis.speak(utter);
    } catch {
      sprite.setMode("idle");
    }
  }

  async function refreshLocationAndSpots() {
    $("statusBadge").textContent = "現在地を取得中…";
    const coords = await window.KoiApi.getCurrentCoords();
    if (!coords) {
      $("statusBadge").textContent = "位置情報なし（許可を確認）";
      return;
    }
    state.coords = coords;
    $("statusBadge").textContent = "周辺スポット検索中…";
    state.spots = await window.KoiApi.fetchNearbySpots(coords);
    renderSpots();
    $("statusBadge").textContent = `取得完了（${state.spots.length}件）`;
  }

  async function askKoi(message) {
    const trimmed = String(message || "").trim();
    if (!trimmed) return;

    $("userBubble").textContent = trimmed;
    $("statusBadge").textContent = "錦鯉が調査中…";
    sprite.setMode("speaking");

    try {
      const data = await window.KoiApi.sendKoiChat(trimmed);
      if (Array.isArray(data.spots) && data.spots.length > 0) {
        state.spots = data.spots;
        renderSpots();
      }
      $("koiReply").textContent = data.reply || "うむ、応答が空じゃった。";
      state.history.push({ role: "user", text: trimmed }, { role: "model", text: data.reply || "" });
      $("statusBadge").textContent =
        data.source === "gemini" ? "Gemini応答" : "周辺データ案内（AQキー401フォールバック）";
      speak(data.reply);
    } catch (err) {
      $("koiReply").textContent = `すまぬ、通信に失敗したぞ: ${err.message}`;
      $("statusBadge").textContent = "エラー";
    } finally {
      if (!state.isSpeaking) sprite.setMode("idle");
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
    recognition.onend = () => {
      state.isListening = false;
      $("micBtn").textContent = "マイクで話す";
    };
  }

  document.addEventListener("DOMContentLoaded", async () => {
    initVoice();

    $("gpsBtn")?.addEventListener("click", refreshLocationAndSpots);
    $("sendBtn")?.addEventListener("click", () => {
      askKoi($("chatInput").value);
      $("chatInput").value = "";
    });
    $("chatInput")?.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) {
        e.preventDefault();
        askKoi($("chatInput").value);
        $("chatInput").value = "";
      }
    });
    $("micBtn")?.addEventListener("click", () => {
      if (!recognition) return alert("このブラウザは音声認識非対応です");
      if (state.isListening) {
        recognition.stop();
      } else {
        state.isListening = true;
        $("micBtn").textContent = "聞き取り中…";
        recognition.start();
      }
    });
    $("autoSpeakToggle")?.addEventListener("change", (e) => {
      state.autoSpeak = Boolean(e.target.checked);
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