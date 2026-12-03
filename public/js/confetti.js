(function (global) {
  'use strict';

  let activeRafId = null;

  function launchConfetti(durationMs = 2600) {
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (activeRafId !== null) {
      global.cancelAnimationFrame(activeRafId);
      activeRafId = null;
    }

    canvas.width = global.innerWidth;
    canvas.height = global.innerHeight;

    const colors = ['#fbbf24', '#ef4444', '#3b82f6', '#10b981', '#f472b6', '#ffffff'];
    const pieces = Array.from({ length: 120 }, () => ({
      x: Math.random() * canvas.width,
      y: -20 - Math.random() * canvas.height * 0.4,
      w: 7 + Math.random() * 7,
      h: 5 + Math.random() * 8,
      vx: (Math.random() - 0.5) * 4.5,
      vy: 3 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.2,
      color: colors[Math.floor(Math.random() * colors.length)]
    }));

    const endAt = performance.now() + durationMs;

    function frame(now) {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let active = false;
      for (const p of pieces) {
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vrot;
        if (p.y < canvas.height + 30) {
          active = true;
        }
        ctx.save();
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      }
      if (now < endAt || active) {
        activeRafId = global.requestAnimationFrame(frame);
      } else {
        activeRafId = null;
        ctx.clearRect(0, 0, canvas.width, canvas.height);
      }
    }

    activeRafId = global.requestAnimationFrame(frame);
  }

  global.launchConfetti = launchConfetti;
})(window);
