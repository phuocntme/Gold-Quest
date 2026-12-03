(function (global) {
  'use strict';

  class SoundFX {
    constructor() {
      this.ctx = null;
      this.muted = false;
      this.bgmTimer = null;
      this.bgmStep = 0;
    }

    _ensureCtx() {
      if (this.muted) return null;
      if (!this.ctx) {
        const AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        this.ctx = new AudioCtx();
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return this.ctx;
    }

    setMuted(muted) {
      this.muted = Boolean(muted);
      if (this.muted) this.stopAdventureLoop();
      return this.muted;
    }

    toggleMute() {
      return this.setMuted(!this.muted);
    }

    _tone(freq, durationSec, type = 'sine', volume = 0.08, delaySec = 0) {
      const ctx = this._ensureCtx();
      if (!ctx) return;
      const now = ctx.currentTime + delaySec;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      osc.stop(now + durationSec + 0.02);
    }

    playJoin() {
      this._tone(523.25, 0.1, 'triangle', 0.07, 0);
      this._tone(659.25, 0.14, 'triangle', 0.07, 0.07);
    }

    playCountdownTick() {
      this._tone(440, 0.1, 'sine', 0.08, 0);
    }

    playCoin() {
      this._tone(987.77, 0.08, 'triangle', 0.08, 0);
      this._tone(1318.51, 0.18, 'triangle', 0.09, 0.06);
    }

    playChestOpen() {
      this._tone(523.25, 0.1, 'triangle', 0.08, 0);
      this._tone(659.25, 0.1, 'triangle', 0.08, 0.08);
      this._tone(783.99, 0.2, 'triangle', 0.09, 0.16);
    }

    playJackpot() {
      const notes = [523.25, 659.25, 783.99, 1046.5, 1318.51];
      notes.forEach((n, i) => this._tone(n, 0.22, 'triangle', 0.09, i * 0.08));
    }

    playSteal() {
      this._tone(392.0, 0.1, 'sawtooth', 0.05, 0);
      this._tone(587.33, 0.18, 'triangle', 0.08, 0.09);
    }

    playShieldBlock() {
      this._tone(329.63, 0.12, 'square', 0.05, 0);
      this._tone(493.88, 0.2, 'triangle', 0.08, 0.08);
    }

    playWrong() {
      this._tone(220, 0.16, 'sawtooth', 0.05, 0);
      this._tone(174.61, 0.24, 'sawtooth', 0.05, 0.12);
    }

    startAdventureLoop() {
      this.stopAdventureLoop();
      if (this.muted) return;
      const motif = [293.66, 349.23, 440.0, 523.25, 440.0, 392.0, 349.23, 329.63];
      this.bgmStep = 0;
      this.bgmTimer = setInterval(() => {
        if (this.muted) return;
        const f = motif[this.bgmStep % motif.length];
        this._tone(f, 0.18, 'triangle', 0.032, 0);
        this.bgmStep += 1;
      }, 360);
    }

    stopAdventureLoop() {
      if (this.bgmTimer) {
        clearInterval(this.bgmTimer);
        this.bgmTimer = null;
      }
    }

    playPodiumFanfare() {
      this.stopAdventureLoop();
      const seq = [523.25, 659.25, 783.99, 1046.5, 1318.51];
      seq.forEach((f, idx) => {
        this._tone(f, 0.26, 'triangle', 0.1, idx * 0.11);
      });
    }
  }

  global.SoundFX = SoundFX;
})(window);
