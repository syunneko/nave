class KoiSprite {
  constructor(canvasId, imageSrc = "/koiAI.png") {
    this.canvas = document.getElementById(canvasId);
    if (!this.canvas) {
      console.error(`[KoiSprite] canvas not found: #${canvasId}`);
      return;
    }
    this.ctx = this.canvas.getContext("2d");
    this.imageSrc = imageSrc;

    // 8列 × 6行（48コマ）
    this.COLS = 8;
    this.ROWS = 6;
    this.cellWidth = 0;
    this.cellHeight = 0;
    this.isLoaded = false;

    this.animations = {
      idle:  { start: 0,  end: 7,  speed: 140, loop: true },
      blink: { start: 8,  end: 15, speed: 140, loop: true },
      talk:  { start: 16, end: 23, speed: 110, loop: true },
      angry: { start: 24, end: 31, speed: 110, loop: true },
      swim:  { start: 32, end: 39, speed: 100, loop: true },
      turn:  { start: 40, end: 47, speed: 100, loop: true },
    };

    this.currentAnim = "idle";
    this.currentFrame = 0;
    this.lastFrameTime = 0;
    this.rafId = null;

    this.img = new Image();
    this.img.onload = () => {
      this.isLoaded = true;
      this.cellWidth = this.img.naturalWidth / this.COLS;
      this.cellHeight = this.img.naturalHeight / this.ROWS;
      console.log(
        `[KoiSprite] loaded: ${this.img.src} ${this.img.naturalWidth}x${this.img.naturalHeight}`
      );
      this.lastFrameTime = performance.now();
      this.draw();
      this.startLoop();
    };
    this.img.onerror = () => {
      console.error(`[KoiSprite] failed to load: ${this.img.src}`);
      this.drawFallback("koiAI.png 読込失敗");
    };
    this.img.src = imageSrc;
  }

  startLoop() {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    const loop = (now) => {
      this.tick(now);
      this.rafId = requestAnimationFrame(loop);
    };
    this.rafId = requestAnimationFrame(loop);
  }

  setAnimation(name) {
    const anim = this.animations[name];
    if (!anim) return;
    if (this.currentAnim !== name) {
      this.currentAnim = name;
      this.currentFrame = anim.start;
      this.lastFrameTime = performance.now();
      if (this.isLoaded) this.draw();
    }
  }

  syncCanvasSize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.round(rect.width || this.canvas.clientWidth || this.canvas.width || 300);
    const h = Math.round(rect.height || this.canvas.clientHeight || this.canvas.height || 300);
    const targetW = Math.max(1, w);
    const targetH = Math.max(1, h);
    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
    }
  }

  drawFallback(label) {
    this.syncCanvasSize();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.ctx.fillStyle = "#f87171";
    this.ctx.font = "14px monospace";
    this.ctx.fillText(label, 12, 28);
  }

  tick(now) {
    if (!this.isLoaded) return;
    const anim = this.animations[this.currentAnim] || this.animations.idle;
    if (now - this.lastFrameTime >= anim.speed) {
      this.currentFrame += 1;
      if (this.currentFrame > anim.end) {
        this.currentFrame = anim.loop ? anim.start : anim.end;
      }
      this.lastFrameTime = now;
    }
    this.draw();
  }

  draw() {
    if (!this.isLoaded || !this.cellWidth || !this.cellHeight) return;
    this.syncCanvasSize();
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    const col = this.currentFrame % this.COLS;
    const row = Math.floor(this.currentFrame / this.COLS);
    const sx = col * this.cellWidth;
    const sy = row * this.cellHeight;

    const scale =
      Math.min(this.canvas.width / this.cellWidth, this.canvas.height / this.cellHeight) * 0.92;
    const dw = this.cellWidth * scale;
    const dh = this.cellHeight * scale;
    const dx = (this.canvas.width - dw) / 2;
    const dy = (this.canvas.height - dh) / 2;

    this.ctx.drawImage(
      this.img,
      sx,
      sy,
      this.cellWidth,
      this.cellHeight,
      dx,
      dy,
      dw,
      dh
    );
  }
}

window.KoiSprite = KoiSprite;