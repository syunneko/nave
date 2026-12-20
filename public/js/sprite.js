(function () {
  class KoiSprite {
    constructor(canvasId, options = {}) {
      this.canvas = document.getElementById(canvasId);
      this.ctx = this.canvas
        ? this.canvas.getContext("2d", { willReadFrequently: true })
        : null;
      this.cols = options.cols || 8;
      this.rows = options.rows || 4;
      this.transparentBlack = Boolean(options.transparentBlack);
      this.scaleRatio = options.scaleRatio || 0.92;
      this.onStatus = options.onStatus || (() => {});

      this.image = null;
      this.processedCanvas = null;
      this.loaded = false;
      this.loadToken = 0;
      this.mode = "idle";
      this.frameIndex = 0;
      this.lastTick = 0;
      this.frameInterval = 140;

      this.defaultAnimations = {
        idle: [0, 1, 2, 1, 0, 6, 0, 1],
        thinking: [8, 9, 10, 11, 10, 9],
        speaking: [16, 17, 18, 19, 18, 17, 20, 17],
        excited: [18, 19, 21, 22, 19, 18],
      };
      this.animations = options.animations || this.defaultAnimations;

      if (options.sheetSrc) {
        this.loadSheet(options.sheetSrc);
      }

      this.loop = this.loop.bind(this);
      requestAnimationFrame(this.loop);
    }

    buildKeyedCanvas(img) {
      const off = document.createElement("canvas");
      off.width = img.naturalWidth || img.width;
      off.height = img.naturalHeight || img.height;
      const octx = off.getContext("2d");
      if (!octx || !off.width || !off.height) return null;

      octx.drawImage(img, 0, 0);
      const data = octx.getImageData(0, 0, off.width, off.height);
      const px = data.data;

      for (let i = 0; i < px.length; i += 4) {
        const maxC = Math.max(px[i], px[i + 1], px[i + 2]);
        if (maxC < 26) {
          px[i + 3] = 0;
        } else if (maxC < 52) {
          px[i + 3] = Math.round(((maxC - 26) / 26) * 255);
        }
      }
      octx.putImageData(data, 0, 0);
      return off;
    }

    loadSheet(sheetSrc) {
      if (!sheetSrc) return;
      const token = ++this.loadToken;
      this.loaded = false;
      this.processedCanvas = null;

      const img = new Image();
      img.onload = () => {
        if (token !== this.loadToken) return;
        this.image = img;
        this.processedCanvas = this.transparentBlack
          ? this.buildKeyedCanvas(img)
          : null;
        this.loaded = true;
        this.onStatus("スプライト読込完了");
      };
      img.onerror = () => {
        if (token !== this.loadToken) return;
        this.loaded = false;
        this.onStatus(`スプライト読込失敗: ${sheetSrc}`);
      };
      img.src = sheetSrc;
    }

    setSheet(options = {}) {
      this.cols = options.cols || 8;
      this.rows = options.rows || 4;
      this.transparentBlack = Boolean(options.transparentBlack);
      this.scaleRatio = options.scaleRatio || 0.92;
      this.animations = options.animations || this.defaultAnimations;
      this.frameIndex = 0;
      this.loadSheet(options.sheetSrc);
    }

    setMode(mode) {
      if (this.mode !== mode) {
        this.mode = mode;
        this.frameIndex = 0;
      }
    }

    loop(timestamp) {
      if (!this.canvas || !this.ctx) return;

      const seq = this.animations[this.mode] || this.defaultAnimations.idle;
      const interval =
        this.mode === "speaking" ? 110 : this.mode === "excited" ? 95 : this.frameInterval;

      if (timestamp - this.lastTick >= interval) {
        this.lastTick = timestamp;
        this.frameIndex = (this.frameIndex + 1) % seq.length;
      }

      const w = this.canvas.width;
      const h = this.canvas.height;
      this.ctx.clearRect(0, 0, w, h);

      const source = this.processedCanvas || this.image;
      const srcW = this.image ? (this.image.naturalWidth || this.image.width) : 0;
      const srcH = this.image ? (this.image.naturalHeight || this.image.height) : 0;

      if (this.loaded && source && srcW > 0 && srcH > 0) {
        const totalFrames = this.cols * this.rows;
        const frame = seq[this.frameIndex] % totalFrames;
        const col = frame % this.cols;
        const row = Math.floor(frame / this.cols);
        const fw = srcW / this.cols;
        const fh = srcH / this.rows;

        const bob =
          this.mode === "speaking"
            ? Math.sin(timestamp / 90) * 6
            : this.mode === "excited"
            ? Math.abs(Math.sin(timestamp / 110)) * -10
            : Math.sin(timestamp / 420) * 4;

        const scale = Math.min((w * this.scaleRatio) / fw, (h * this.scaleRatio) / fh);
        const dw = fw * scale;
        const dh = fh * scale;
        const dx = (w - dw) / 2;
        const dy = (h - dh) / 2 + bob;

        this.ctx.drawImage(source, col * fw, row * fh, fw, fh, dx, dy, dw, dh);
      } else {
        this.ctx.fillStyle = "rgba(240, 184, 90, 0.85)";
        this.ctx.beginPath();
        this.ctx.arc(w / 2, h / 2, 48, 0, Math.PI * 2);
        this.ctx.fill();
      }

      requestAnimationFrame(this.loop);
    }
  }

  window.KoiSprite = KoiSprite;
})();