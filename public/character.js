(() => {
  const SHEETS = {
    koi: { src: "./koiai.png", cols: 8, rows: 3 },
    robo: { src: "./DEMO-stand_2.png", cols: 8, rows: 4 },
  };

  let currentCharId = localStorage.getItem("navirobo_char") === "robo" ? "robo" : "koi";
  let currentState = "idle";
  let frameIndex = 0;
  let img = new Image();
  let loaded = false;

  function loadSheet(charId) {
    const spec = SHEETS[charId] || SHEETS.koi;
    loaded = false;
    const nextImg = new Image();
    nextImg.onload = () => {
      img = nextImg;
      loaded = true;
      drawFrame();
    };
    nextImg.onerror = () => {
      loaded = false;
      drawFallback(charId);
    };
    nextImg.src = spec.src;
  }

  function drawFallback(charId) {
    const canvas = document.getElementById("spriteCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = charId === "robo" ? "#0284c7" : "#e11d48";
    ctx.beginPath();
    ctx.arc(canvas.width / 2, canvas.height / 2, 54, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 18px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(
      charId === "robo" ? "ROBO" : "KOI",
      canvas.width / 2,
      canvas.height / 2
    );
  }

  function drawFrame() {
    const canvas = document.getElementById("spriteCanvas");
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const spec = SHEETS[currentCharId] || SHEETS.koi;
    if (!loaded || !img.naturalWidth || !img.naturalHeight) {
      drawFallback(currentCharId);
      return;
    }

    const fw = img.naturalWidth / spec.cols;
    const fh = img.naturalHeight / spec.rows;
    const total = spec.cols * spec.rows;
    const idx = frameIndex % total;
    const sx = (idx % spec.cols) * fw;
    const sy = Math.floor(idx / spec.cols) * fh;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, sx, sy, fw, fh, 0, 0, canvas.width, canvas.height);
  }

  setInterval(() => {
    frameIndex = currentState === "speaking" ? frameIndex + 1 : (frameIndex + 1) % 4;
    drawFrame();
  }, 180);

  window.setCharacter = (charId, bubbleText) => {
    currentCharId = charId === "robo" ? "robo" : "koi";
    localStorage.setItem("navirobo_char", currentCharId);

    const koiBtn = document.getElementById("charKoiBtn");
    const roboBtn = document.getElementById("charRoboBtn");
    if (koiBtn && roboBtn) {
      koiBtn.className = `btn ${currentCharId === "koi" ? "btn-primary" : "btn-secondary"}`;
      roboBtn.className = `btn ${currentCharId === "robo" ? "btn-primary" : "btn-secondary"}`;
    }

    loadSheet(currentCharId);

    if (bubbleText) {
      const bubble = document.getElementById("bubbleText");
      if (bubble) bubble.textContent = bubbleText;
    }
  };

  window.setCharState = (state, bubbleText) => {
    currentState = state || "idle";
    const labels = {
      idle: "待機中",
      listening: "聞き取り中",
      thinking: "検索中",
      speaking: "案内中",
      error: "エラー",
    };
    const pill = document.getElementById("stateText");
    if (pill) pill.textContent = labels[currentState] || "待機中";

    if (bubbleText) {
      const bubble = document.getElementById("bubbleText");
      if (bubble) bubble.textContent = bubbleText;
    }
  };

  window.speakText = (text) => {
    const clean = String(text || "").trim();
    if (!clean || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const uttr = new SpeechSynthesisUtterance(clean);
    uttr.lang = "ja-JP";
    uttr.rate = currentCharId === "robo" ? 1.08 : 0.96;
    uttr.onstart = () => window.setCharState("speaking");
    uttr.onend = () => window.setCharState("idle");
    uttr.onerror = () => window.setCharState("idle");
    window.speechSynthesis.speak(uttr);
  };

  window.stopSpeaking = () => {
    if ("speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    window.setCharState("idle");
  };

  window.addEventListener("DOMContentLoaded", () => {
    window.setCharacter(currentCharId);
  });
})();