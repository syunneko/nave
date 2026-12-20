(function () {
  class KoiSprite {
    constructor(canvasId) {
      this.canvas = document.getElementById(canvasId);
      this.ctx = this.canvas ? this.canvas.getContext("2d") : null;
      this.mode = "idle";
      this.t = 0;
      this.startLoop();
    }
    setMode(mode) {
      this.mode = mode;
    }
    startLoop() {
      const render = () => {
        this.t += this.mode === "speaking" ? 0.18 : 0.06;
        this.draw();
        requestAnimationFrame(render);
      };
      requestAnimationFrame(render);
    }
    draw() {
      if (!this.ctx || !this.canvas) return;
      const { width: w, height: h } = this.canvas;
      const ctx = this.ctx;
      ctx.clearRect(0, 0, w, h);

      const wave = Math.sin(this.t) * (this.mode === "speaking" ? 10 : 4);
      const mouthOpen = this.mode === "speaking" ? Math.abs(Math.sin(this.t * 1.6)) * 10 : 2;

      ctx.save();
      ctx.translate(w / 2, h / 2 + wave * 0.4);

      // 尾びれ
      ctx.fillStyle = "#18191f";
      ctx.beginPath();
      ctx.moveTo(-45, 0);
      ctx.quadraticCurveTo(-95, -36 + wave, -102, 0);
      ctx.quadraticCurveTo(-95, 36 - wave, -45, 0);
      ctx.fill();

      // 胴体（赤黒の錦鯉）
      ctx.fillStyle = "#d93829";
      ctx.beginPath();
      ctx.ellipse(0, 0, 56, 30, 0, 0, Math.PI * 2);
      ctx.fill();

      // 墨模様
      ctx.fillStyle = "#18191f";
      ctx.beginPath();
      ctx.ellipse(-10, -10, 18, 11, -0.3, 0, Math.PI * 2);
      ctx.ellipse(16, 10, 15, 9, 0.4, 0, Math.PI * 2);
      ctx.fill();

      // 目
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.arc(34, -9, 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#111";
      ctx.beginPath();
      ctx.arc(35, -9, 2.5, 0, Math.PI * 2);
      ctx.fill();

      // 口（発話時に開閉）
      ctx.fillStyle = "#5c1111";
      ctx.beginPath();
      ctx.ellipse(54, 2, 4, Math.max(1.5, mouthOpen), 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    }
  }
  window.KoiSprite = KoiSprite;
})();