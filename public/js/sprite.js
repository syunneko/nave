(function () {
  const ROWS = 4;
  const COLS = 4;

  const ANIMATIONS = {
    idle: { row: 0, frames: [0, 1, 2, 3], fps: 4 },
    thinking: { row: 1, frames: [0, 1, 2, 3], fps: 5 },
    speaking: { row: 2, frames: [0, 1, 2, 3], fps: 8 },
    excited: { row: 3, frames: [0, 1, 2, 3], fps: 8 },
  };

  class KoiSprite {
    constructor(canvasId, options = {}) {
      this.canvas = document.getElementById(canvasId);
      this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
      this.sheetSrc = options.sheetSrc || "./assets/KoiAI.png";

      this.mode = "idle";
      this.frameIndex = 0;
      this.lastFrameTime = 0;
      this.t = 0;

      this.sheetReady = false;
      this.sheetFailed = false;
      this.cleanSheet = document.createElement("canvas");
      this.cleanCtx = this.cleanSheet.getContext("2d", { willReadFrequently: true });

      this.loadSheet();
      this.startLoop();
    }

    loadSheet() {
      const img = new Image();
      img.onload = () => {
        this.buildKeyedSheet(img);
        this.sheetReady = true;
      };
      img.onerror = () => {
        this.sheetFailed = true;
      };
      img.src = this.sheetSrc;
    }

    buildKeyedSheet(img) {
      if (!this.cleanCtx) return;
      this.cleanSheet.width = img.naturalWidth;
      this.cleanSheet.height = img.naturalHeight;
      this.cleanCtx.clearRect(0, 0, img.naturalWidth, img.naturalHeight);
      this.cleanCtx.drawImage(img, 0, 0);

      const imageData = this.cleanCtx.getImageData(0, 0, img.naturalWidth, img.naturalHeight);
      const data = imageData.data;

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const minCh = Math.min(r, g, b);
        const maxCh = Math.max(r, g, b);

        // 純白〜ごく薄い背景を完全透過
        if (minCh >= 242 && maxCh - minCh <= 14) {
          data[i + 3] = 0;
          continue;
        }

        // 輪郭付近の明るいグレーを半透明化して馴染ませる
        if (minCh >= 215 && maxCh - minCh <= 22) {
          const alphaScale = (242 - minCh) / 27;
          data[i + 3] = Math.max(0, Math.min(255, Math.round(data[i + 3] * alphaScale)));
        }
      }

      this.cleanCtx.putImageData(imageData, 0, 0);
    }

    setMode(mode) {
      if (ANIMATIONS[mode] && this.mode !== mode) {
        this.mode = mode;
        this.frameIndex = 0;
        this.lastFrameTime = performance.now();
      }
    }

    startLoop() {
      const render = (now) => {
        const anim = ANIMATIONS[this.mode] || ANIMATIONS.idle;
        const frameInterval = 1000 / anim.fps;

        if (!this.lastFrameTime) this.lastFrameTime = now;
        if (now - this.lastFrameTime >= frameInterval) {
          this.frameIndex = (this.frameIndex + 1) % anim.frames.length;
          this.lastFrameTime = now;
        }

        this.t += this.mode === "speaking" ? 0.14 : 0.05;
        this.draw(anim);
        requestAnimationFrame(render);
      };
      requestAnimationFrame(render);
    }

    draw(anim) {
      if (!this.ctx || !this.canvas) return;
      const { width: w, height: h } = this.canvas;
      const ctx = this.ctx;
      ctx.clearRect(0, 0, w, h);

      if (this.sheetReady && !this.sheetFailed) {
        const cellW = this.cleanSheet.width / COLS;
        const cellH = this.cleanSheet.height / ROWS;
        const col = anim.frames[this.frameIndex] % COLS;
        const row = anim.row % ROWS;

        const bobY = Math.sin(this.t) * (this.mode === "excited" ? 6 : 2.5);
        const pad = 10;
        const scale = Math.min((w - pad * 2) / cellW, (h - pad * 2) / cellH);
        const drawW = cellW * scale;
        const drawH = cellH * scale;
        const dx = (w - drawW) / 2;
        const dy = (h - drawH) / 2 + bobY;

        ctx.drawImage(
          this.cleanSheet,
          col * cellW,
          row * cellH,
          cellW,
          cellH,
          dx,
          dy,
          drawW,
          drawH
        );
        return;
      }

      // 画像未読み込み時のフォールバック
      ctx.save();
      ctx.translate(w / 2, h / 2 + Math.sin(this.t) * 4);
      ctx.fillStyle = "#d93829";
      ctx.beginPath();
      ctx.ellipse(0, 0, 44, 62, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  window.KoiSprite = KoiSprite;
})();