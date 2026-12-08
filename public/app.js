(() => {
  const $ = (id) => document.getElementById(id);
  let lastBotText = "";
  let recognition = null;

  function addMessage(role, text) {
    const log = $("chatLog");
    if (!log || !text) return;
    const div = document.createElement("div");
    div.className = `msg ${role === "user" ? "msg-user" : "msg-bot"}`;
    div.textContent = text;
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }

  function getHeaders() {
    const headers = { "Content-Type": "application/json" };
    const sessionId = localStorage.getItem("navirobo_session_id") || "";
    if (sessionId) headers["x-checkout-session-id"] = sessionId;
    return headers;
  }

  async function loadConfig() {
    try {
      const res = await fetch("/api/config");
      const data = await res.json();
      const badge = $("modeBadge");
      const quota = $("quotaText");
      const subBtn = $("subBtn");

      if (data.subscriptionEnabled) {
        if (badge) badge.textContent = "サブスクモード（5回無料 / 月500円）";
        if (quota) quota.textContent = `無料枠上限: ${data.freePlanLimit}回`;
        if (subBtn) subBtn.style.display = "inline-flex";
      } else {
        if (badge) badge.textContent = "テストモード（無制限・課金なし）";
        if (quota) quota.textContent = "残り: 無制限";
        if (subBtn) subBtn.style.display = "none";
      }
    } catch {
      if ($("modeBadge")) $("modeBadge").textContent = "オフライン / 確認中";
    }
  }

  async function sendQuery(text) {
    const query = String(text || "").trim();
    if (!query) return;

    addMessage("user", query);
    if ($("chatInput")) $("chatInput").value = "";
    window.setCharState("thinking", "調べておるぞ。少し待つのじゃ...");

    const charId = localStorage.getItem("navirobo_char") || "koi";

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: getHeaders(),
        body: JSON.stringify({ message: query, characterId: charId }),
      });
      const data = await res.json();

      if (!res.ok) {
        const msg = data.message || `エラーが発生しました（${res.status}）`;
        addMessage("bot", msg);
        window.setCharState("error", msg);
        return;
      }

      if (data.subscriptionEnabled && !data.isPro && $("quotaText")) {
        $("quotaText").textContent = `残り無料枠: ${data.remaining}回`;
      }

      const reply = data.reply || "応答を取得しました。";
      lastBotText = reply;
      addMessage("bot", reply);
      window.setCharState("speaking", reply);
      window.speakText(reply);
    } catch (err) {
      const msg = `通信エラー: ${err && err.message ? err.message : err}`;
      addMessage("bot", msg);
      window.setCharState("error", msg);
    }
  }

  async function startCheckout() {
    try {
      const charId = localStorage.getItem("navirobo_char") || "koi";
      const res = await fetch("/api/create-checkout-session", {
        method: "POST",
        headers: getHeaders(),
        body: JSON.stringify({ characterId: charId }),
      });
      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        alert(data.message || "決済ページを開けませんでした。");
      }
    } catch {
      alert("決済リクエストに失敗しました。");
    }
  }

  function startVoiceInput() {
    const SpeechRec =
      window.SpeechRecognition || window.webkitSpeechRecognition || null;
    if (!SpeechRec) {
      alert("このブラウザは音声認識に対応していません。");
      return;
    }
    if (!recognition) {
      recognition = new SpeechRec();
      recognition.lang = "ja-JP";
      recognition.onstart = () => {
        window.setCharState("listening", "話しかけてほしいのじゃ。");
      };
      recognition.onresult = (e) => {
        const spoken = e?.results?.[0]?.[0]?.transcript || "";
        if (spoken) sendQuery(spoken);
      };
      recognition.onerror = () => {
        window.setCharState("idle", "音声認識を終了したぞ。");
      };
      recognition.onend = () => {
        if ($("stateText")?.textContent === "聞き取り中") {
          window.setCharState("idle");
        }
      };
    }
    try {
      recognition.start();
    } catch {
      // 連続押下時は無視
    }
  }

  window.addEventListener("DOMContentLoaded", () => {
    const params = new URLSearchParams(window.location.search);
    const sid = params.get("session_id");
    if (sid) {
      localStorage.setItem("navirobo_session_id", sid);
      window.history.replaceState({}, "", "/");
    }

    $("charKoiBtn")?.addEventListener("click", () => {
      window.setCharacter("koi", "コイロボに切り替えたぞ。道案内はお任せじゃ。");
    });

    $("charRoboBtn")?.addEventListener("click", () => {
      window.setCharacter("robo", "ナビロボに切り替わりました！目的地を教えてください。");
    });

    $("subBtn")?.addEventListener("click", startCheckout);
    $("voiceBtn")?.addEventListener("click", startVoiceInput);

    $("speakBtn")?.addEventListener("click", () => {
      const target = lastBotText || $("bubbleText")?.textContent || "";
      window.speakText(target);
    });

    $("stopBtn")?.addEventListener("click", () => {
      window.stopSpeaking();
    });

    $("chatForm")?.addEventListener("submit", (e) => {
      e.preventDefault();
      sendQuery($("chatInput")?.value || "");
    });

    addMessage("bot", "出発地と目的地を入力するか、各ボタンを押して試してください。");
    loadConfig();
  });
})();