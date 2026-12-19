class KoiSprite {
  constructor(canvasId, imageSrc) {
    this.canvas = document.getElementById(canvasId);
    if (!this.canvas) return;
    this.ctx = this.canvas.getContext("2d");

    this.img = new Image();
    this.img.src = imageSrc;
    this.img.onload = () => {
      this.isLoaded = true;
      this.initDimensions();
    };

    // 8列 × 6行 の正確なグリッド定義
    this.COLS = 8;
    this.ROWS = 6;
    this.cellWidth = 0;
    this.cellHeight = 0;
    this.isLoaded = false;

    // アニメーション状態ごとのフレーム範囲 [開始インデックス, 終了インデックス]
    this.animations = {
      idle:      { start: 0,  end: 7,  speed: 120, loop: true },  // 正面待機
      blink:     { start: 8,  end: 15, speed: 120, loop: true },  // 正面微動
      talk:      { start: 16, end: 23, speed: 100, loop: true },  // 口パク・会話
      angry:     { start: 24, end: 31, speed: 100, loop: true },  // 怒り・咆哮
      swim:      { start: 32, end: 39, speed: 90,  loop: true },  // 横泳ぎ
      turn:      { start: 40, end: 47, speed: 90,  loop: true },  // 旋回・うねり
    };

    this.currentAnim = "idle";
    this.currentFrame = 0;
    this.lastFrameTime = 0;

    this.tick = this.tick.bind(this);
  }

  initDimensions() {
    this.cellWidth = Math.floor(this.img.naturalWidth / this.COLS);
    this.cellHeight = Math.floor(this.img.naturalHeight / this.ROWS);
    console.log(`[KoiSprite] Loaded: ${this.COLS}x${this.ROWS}, Cell: ${this.cellWidth}x${this.cellHeight}`);
    requestAnimationFrame(this.tick);
  }

  setAnimation(name) {
    if (this.animations[name] && this.currentAnim !== name) {
      this.currentAnim = name;
      this.currentFrame = this.animations[name].start;
      this.lastFrameTime = performance.now();
    }
  }

  tick(now) {
    if (!this.isLoaded) return;

    const anim = this.animations[this.currentAnim];
    const elapsed = now - this.lastFrameTime;

    if (elapsed >= anim.speed) {
      this.currentFrame++;
      if (this.currentFrame > anim.end) {
        this.currentFrame = anim.loop ? anim.start : anim.end;
      }
      this.lastFrameTime = now;
    }

    this.draw();
    requestAnimationFrame(this.tick);
  }

  draw() {
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    // フレームインデックスから X, Y 座標を算出
    const col = this.currentFrame % this.COLS;
    const row = Math.floor(this.currentFrame / this.COLS);

    const sx = col * this.cellWidth;
    const sy = row * this.cellHeight;

    // キャンバス中央に比率を保って描画
    const scale = Math.min(this.canvas.width / this.cellWidth, this.canvas.height / this.cellHeight) * 0.9;
    const dw = this.cellWidth * scale;
    const dh = this.cellHeight * scale;
    const dx = (this.canvas.width - dw) / 2;
    const dy = (this.canvas.height - dh) / 2;

    this.ctx.drawImage(
      this.img,
      sx, sy, this.cellWidth, this.cellHeight,
      dx, dy, dw, dh
    );
  }
}

// 呼び出し例:
// const koi = new KoiSprite("koiCanvas", "/koiAI.png");
// koi.setAnimation("talk"); // 会話時に切り替え