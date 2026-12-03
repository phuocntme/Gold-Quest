(function () {
  'use strict';

  const STORAGE_KEY = 'gold_quest_player_v1';
  const AVATARS = ['🦁', '🐯', '🦊', '🐼', '🦅', '🦉', '🐉', '🌟', '🚀', '🎯', '🏆', '🌻'];
  const LETTERS = ['A', 'B', 'C', 'D'];

  const CHEST_SVG = `<svg width="74" height="66" viewBox="0 0 80 72" fill="none" xmlns="http://www.w3.org/2000/svg">
    <ellipse cx="40" cy="65" rx="28" ry="5" fill="rgba(15,23,42,0.2)"/>
    <rect x="11" y="28" width="58" height="34" rx="8" fill="#B45309" stroke="#1E293B" stroke-width="4"/>
    <path d="M11 39H69" stroke="#78350F" stroke-width="3"/>
    <path d="M11 50H69" stroke="#78350F" stroke-width="3"/>
    <path d="M9 28C9 17 18 11 40 11C62 11 71 17 71 28V33H9V28Z" fill="#D97706" stroke="#1E293B" stroke-width="4"/>
    <rect x="19" y="13" width="9" height="49" fill="#FACC15" stroke="#1E293B" stroke-width="3"/>
    <rect x="52" y="13" width="9" height="49" fill="#FACC15" stroke="#1E293B" stroke-width="3"/>
    <rect x="11" y="28" width="58" height="7" fill="#FBBF24" stroke="#1E293B" stroke-width="3.5"/>
    <rect x="33" y="26" width="14" height="16" rx="4" fill="#FEF08A" stroke="#1E293B" stroke-width="3.5"/>
    <circle cx="40" cy="33" r="2.6" fill="#1E293B"/>
    <path d="M40 34.5V38.5" stroke="#1E293B" stroke-width="2.5" stroke-linecap="round"/>
    <path d="M22 18C26 16 32 15 38 15" stroke="#FEF9C3" stroke-width="3" stroke-linecap="round" opacity="0.85"/>
  </svg>`;

  const socket = io({ transports: ['websocket', 'polling'] });
  const sound = new window.SoundFX();
  const $ = (id) => document.getElementById(id);

  let state = {
    pin: null,
    playerId: null,
    name: '',
    avatar: '🌟',
    matchEndTime: 0,
    clockInterval: null,
    cdInterval: null,
    wrongTimer: null,
    pendingNextQuestion: null,
    pendingMatchEnded: false,
    answeringLocked: false,
    chestPicked: false,
    showMemes: true,
    displayedGold: 0,
    goldAnimRaf: null
  };

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showView(viewId) {
    [
      'p-view-join',
      'p-view-lobby',
      'p-view-countdown',
      'p-view-question',
      'p-view-wrong',
      'p-view-chests',
      'p-view-target',
      'p-view-podium'
    ].forEach((id) => {
      const el = $(id);
      if (el) el.classList.toggle('hidden', id !== viewId);
    });
  }

  function stopSubTimers() {
    if (state.cdInterval) {
      clearInterval(state.cdInterval);
      state.cdInterval = null;
    }
    if (state.wrongTimer) {
      clearInterval(state.wrongTimer);
      state.wrongTimer = null;
    }
  }

  function stopClock() {
    if (state.clockInterval) {
      clearInterval(state.clockInterval);
      state.clockInterval = null;
    }
    $('header-clock-pill').classList.add('hidden');
  }

  function formatMMSS(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function startClock(endTime, serverNow) {
    const offsetMs = serverNow ? Date.now() - serverNow : 0;
    state.matchEndTime = (endTime || Date.now()) + offsetMs;
    $('header-clock-pill').classList.remove('hidden');
    if (state.clockInterval) clearInterval(state.clockInterval);
    const tick = () => {
      $('header-clock').textContent = formatMMSS(state.matchEndTime - Date.now());
    };
    tick();
    state.clockInterval = setInterval(tick, 250);
  }

  function saveSession() {
    if (state.pin && state.playerId) {
      localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({
          pin: state.pin,
          playerId: state.playerId,
          name: state.name,
          avatar: state.avatar
        })
      );
    }
  }

  function clearSession() {
    localStorage.removeItem(STORAGE_KEY);
    state.pin = null;
    state.playerId = null;
  }

  function applyRoomTopic(roomTitle) {
    if (typeof roomTitle !== 'string') return;
    const clean = roomTitle.trim();
    const subEl = $('player-brand-sub');
    if (subEl) {
      subEl.textContent = clean;
      subEl.classList.toggle('hidden', !clean);
    }
    const topicEl = $('p-lobby-topic');
    if (topicEl) {
      topicEl.textContent = clean ? `📌 Chủ đề: ${clean}` : '';
      topicEl.classList.toggle('hidden', !clean);
    }
  }

  function renderMemeIn(boxId, imgId, capId, kind, toneClass = '') {
    const box = $(boxId);
    if (!box) return;
    if (!state.showMemes || !window.MemeDeck) {
      box.classList.add('hidden');
      return;
    }
    const meme = window.MemeDeck.pick(kind);
    if (!meme) {
      box.classList.add('hidden');
      return;
    }
    $(imgId).src = meme.src;
    $(capId).textContent = meme.caption;
    if (toneClass) {
      box.classList.remove('meme-correct', 'meme-wrong', 'meme-jackpot', 'meme-target');
      box.classList.add(toneClass);
    }
    box.classList.remove('hidden');
  }

  function renderMemeBox(kind) {
    const boxId = kind === 'correct' ? 'p-correct-meme' : 'p-wrong-meme';
    const imgId = kind === 'correct' ? 'p-correct-meme-img' : 'p-wrong-meme-img';
    const capId = kind === 'correct' ? 'p-correct-meme-cap' : 'p-wrong-meme-cap';
    renderMemeIn(boxId, imgId, capId, kind);
  }

  function triggerScreenShake() {
    const el = document.querySelector('.player-container');
    if (!el) return;
    el.classList.remove('fx-shake');
    void el.offsetWidth;
    el.classList.add('fx-shake');
  }

  function spawnFloatingFx(text, kind = 'fx-gain') {
    const layer = $('fx-layer');
    if (!layer || !text) return;
    const node = document.createElement('div');
    node.className = `fx-float ${kind}`;
    node.textContent = text;
    layer.appendChild(node);
    setTimeout(() => {
      node.remove();
    }, 1200);
  }

  function animateGoldTo(targetGold) {
    const hudGold = $('hud-gold');
    const chip = $('hud-gold-chip');
    if (!hudGold) return;
    const startVal = Number.isFinite(state.displayedGold) ? state.displayedGold : 0;
    const endVal = Math.max(0, Number(targetGold) || 0);
    if (state.goldAnimRaf) {
      cancelAnimationFrame(state.goldAnimRaf);
      state.goldAnimRaf = null;
    }
    if (startVal === endVal) {
      hudGold.textContent = `${endVal.toLocaleString('vi-VN')} 🪙`;
      return;
    }
    if (chip) {
      chip.classList.remove('hud-gold-pop');
      void chip.offsetWidth;
      chip.classList.add('hud-gold-pop');
    }
    const startTime = performance.now();
    const duration = 340;
    const step = (now) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      const current = Math.round(startVal + (endVal - startVal) * eased);
      state.displayedGold = current;
      hudGold.textContent = `${current.toLocaleString('vi-VN')} 🪙`;
      if (progress < 1) {
        state.goldAnimRaf = requestAnimationFrame(step);
      } else {
        state.displayedGold = endVal;
        state.goldAnimRaf = null;
      }
    };
    state.goldAnimRaf = requestAnimationFrame(step);
  }

  function updateHud(me) {
    if (!me) return;
    $('player-hud').classList.remove('hidden');
    animateGoldTo(me.gold || 0);
    $('hud-rank').textContent = `#${me.rank || '-'} / ${me.totalPlayers || '-'}`;
    const streak = Number(me.streak || 0);
    const streakEl = $('hud-streak');
    const streakChip = $('hud-streak-chip');
    if (streakEl) {
      streakEl.textContent = streak >= 2 ? `🔥 x${streak}` : String(streak);
    }
    if (streakChip) {
      streakChip.classList.toggle('streak-hot', streak >= 2);
    }
    $('hud-shield').textContent = me.shield > 0 ? '🛡️ Có Khiên' : 'Trống';
  }

  function pushToast(kind, message) {
    const stack = $('toast-stack');
    const el = document.createElement('div');
    el.className = `toast ${kind || 'unity'}`;
    el.textContent = message;
    stack.appendChild(el);
    setTimeout(() => {
      el.remove();
    }, 3600);
  }

  function renderAvatarPicker() {
    const grid = $('avatar-grid');
    grid.innerHTML = AVATARS.map(
      (av) =>
        `<button type="button" class="avatar-btn ${av === state.avatar ? 'selected' : ''}" data-av="${av}">${av}</button>`
    ).join('');
    grid.querySelectorAll('.avatar-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.avatar = btn.getAttribute('data-av');
        grid.querySelectorAll('.avatar-btn').forEach((b) => b.classList.toggle('selected', b === btn));
      });
    });
  }

  function renderLobby(totalPlayers) {
    stopSubTimers();
    stopClock();
    $('player-hud').classList.add('hidden');
    showView('p-view-lobby');
    $('p-lobby-avatar').textContent = state.avatar;
    $('p-lobby-name').textContent = state.name;
    $('p-lobby-pin').textContent = state.pin;
    if (typeof totalPlayers === 'number') {
      $('p-lobby-count').textContent = String(totalPlayers);
    }
  }

  function renderCountdown(data) {
    stopSubTimers();
    showView('p-view-countdown');
    if (data.me) updateHud(data.me);
    let sec = Math.max(1, Math.ceil((data.durationMs || 3000) / 1000));
    $('p-cd-num').textContent = String(sec);
    state.cdInterval = setInterval(() => {
      sec -= 1;
      if (sec <= 0) {
        clearInterval(state.cdInterval);
        state.cdInterval = null;
        return;
      }
      $('p-cd-num').textContent = String(sec);
    }, 1000);
  }

  function renderQuestion(q) {
    stopSubTimers();
    state.answeringLocked = false;
    state.pendingNextQuestion = null;
    showView('p-view-question');

    const cat = $('p-q-cat');
    cat.textContent = q.categoryLabel;
    cat.className = `pill ${q.category === 'application' ? 'pill-app' : 'pill-theory'}`;
    $('p-q-text').textContent = q.question;
    renderMemeIn('p-question-meme', 'p-question-meme-img', 'p-question-meme-cap', 'question');

    const buttons = $('p-options-wrap').querySelectorAll('.option-card');
    buttons.forEach((btn, idx) => {
      btn.disabled = false;
      btn.querySelector('.option-text').textContent = `${LETTERS[idx]}. ${q.options[idx] || ''}`;
    });
  }

  function renderWrongCooldown(feedback, cooldownMs, wrongUntil, serverNow) {
    stopSubTimers();
    sound.playWrong();
    showView('p-view-wrong');

    const penEl = $('p-wrong-penalty');
    if (penEl) {
      const pen = feedback && typeof feedback.penaltyGold === 'number' ? feedback.penaltyGold : 0;
      penEl.textContent = pen > 0 ? `💸 Bị trừ -${pen} Vàng!` : 'Đang có 0 🪙 (không bị âm điểm)';
      penEl.classList.toggle('has-penalty', pen > 0);
      triggerScreenShake();
      if (pen > 0) {
        spawnFloatingFx(`-${pen} 🪙`, 'fx-loss');
      }
    }
    renderMemeBox('wrong');

    const correctOpt = feedback ? LETTERS[feedback.correctIndex] : '';
    $('p-wrong-correct').textContent = `Đáp án đúng là: ${correctOpt}`;
    $('p-wrong-exp').textContent = (feedback && feedback.explanation) || '';

    const offsetMs = serverNow ? Date.now() - serverNow : 0;
    const targetTime = wrongUntil ? wrongUntil + offsetMs : Date.now() + (cooldownMs || 2200);
    const updateCd = () => {
      const remMs = Math.max(0, targetTime - Date.now());
      $('p-wrong-cd').textContent = String(Math.ceil(remMs / 1000));
      if (remMs <= 0) {
        clearInterval(state.wrongTimer);
        state.wrongTimer = null;
        socket.emit('player:nextQuestion', { pin: state.pin, playerId: state.playerId }, (res) => {
          if (res && res.ok && res.question) {
            updateHud(res.me);
            renderQuestion(res.question);
          }
        });
      }
    };
    updateCd();
    state.wrongTimer = setInterval(updateCd, 150);
  }

  function renderChestPicker() {
    stopSubTimers();
    state.chestPicked = false;
    state.pendingNextQuestion = null;
    showView('p-view-chests');
    $('chest-outcome-box').classList.add('hidden');
    renderMemeBox('correct');

    const grid = $('chest-grid');
    grid.innerHTML = [0, 1, 2]
      .map(
        (idx) => `
        <button class="chest-card" type="button" data-chest="${idx}">
          <div class="chest-svg-wrap">${CHEST_SVG}</div>
          <div style="font-weight: 800; margin-top: 6px;">Rương ${idx + 1}</div>
        </button>`
      )
      .join('');

    grid.querySelectorAll('.chest-card').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (state.chestPicked) return;
        state.chestPicked = true;
        const chestIndex = Number(btn.getAttribute('data-chest'));
        socket.emit(
          'player:pickChest',
          { pin: state.pin, playerId: state.playerId, chestIndex },
          (res) => {
            if (!res || !res.ok) {
              state.chestPicked = false;
              return;
            }
            updateHud(res.me);
            if (res.requiresTarget) {
              renderTargetPicker(res.chosenChest, res.targets);
              return;
            }
            revealOpenedChests(res);
          }
        );
      });
    });
  }

  function revealOpenedChests(res) {
    const chosen = res.chosenChest;
    const isPenalty = Boolean(
      chosen.isPenalty || ['trap_flat', 'lose15', 'lose25', 'lose50'].includes(chosen.type)
    );
    if (chosen.type === 'double' || chosen.type === 'triple') {
      sound.playJackpot();
      spawnFloatingFx(`${chosen.icon} ${chosen.title}!`, 'fx-gain');
      if (typeof window.launchConfetti === 'function') window.launchConfetti(1800);
    } else if (isPenalty) {
      sound.playWrong();
      triggerScreenShake();
      spawnFloatingFx(`${chosen.icon} ${chosen.subtitle}`, 'fx-loss');
    } else if (chosen.type === 'shield') {
      sound.playChestOpen();
      sound.playCoin();
      spawnFloatingFx('🛡️ +KHIÊN!', 'fx-shield');
    } else {
      sound.playChestOpen();
      sound.playCoin();
      spawnFloatingFx(`${chosen.icon} ${chosen.subtitle}`, 'fx-gain');
    }

    const cards = $('chest-grid').querySelectorAll('.chest-card');
    (res.allChests || []).forEach((c, idx) => {
      const card = cards[idx];
      if (!card) return;
      const cardPenalty = Boolean(
        c.isPenalty || ['trap_flat', 'lose15', 'lose25', 'lose50'].includes(c.type)
      );
      card.disabled = true;
      card.classList.add(idx === res.chosenIndex ? 'opened' : 'unpicked-reveal');
      if (idx === res.chosenIndex && cardPenalty) {
        card.classList.add('opened-penalty');
      }
      card.innerHTML = `
        <div style="font-size: 2rem;">${escapeHtml(c.icon)}</div>
        <div style="font-weight: 800; font-size: 0.9rem; margin-top: 4px;">${escapeHtml(c.title)}</div>
        <div style="font-size: 0.78rem; font-weight: 800; color: ${cardPenalty ? '#be123c' : 'var(--gold-bright)'}; margin-top: 2px;">${escapeHtml(c.subtitle)}</div>`;
    });

    const outcomeEl = $('chest-outcome-text');
    outcomeEl.textContent = res.summaryText || `${chosen.icon} ${chosen.title} — ${chosen.subtitle}`;
    outcomeEl.classList.toggle('is-penalty', isPenalty);
    if ($('p-correct-meme')) $('p-correct-meme').classList.add('hidden');

    const resultKind = isPenalty
      ? 'chest_trap'
      : chosen.type === 'double' || chosen.type === 'triple' || chosen.type === 'gold_big'
        ? 'chest_jackpot'
        : 'chest_reward';
    const resultTone = isPenalty
      ? 'meme-wrong'
      : resultKind === 'chest_jackpot'
        ? 'meme-jackpot'
        : 'meme-correct';
    renderMemeIn(
      'p-chest-result-meme',
      'p-chest-result-meme-img',
      'p-chest-result-meme-cap',
      resultKind,
      resultTone
    );

    $('chest-outcome-box').classList.remove('hidden');
    state.pendingNextQuestion = res.nextQuestion || null;
    state.pendingMatchEnded = Boolean(res.matchEnded);
  }

  function renderTargetPicker(chosenChest, targets = []) {
    showView('p-view-target');
    $('target-result-box').classList.add('hidden');
    $('target-list').classList.remove('hidden');

    const isSwap = chosenChest && chosenChest.type === 'swap';
    $('target-action-icon').textContent = isSwap ? '🔄' : '🥷';
    $('target-action-title').textContent = isSwap ? 'Hoán Đổi Vận Mệnh!' : 'Đột Kích 25% Vàng!';
    $('target-action-sub').textContent = isSwap
      ? 'Chọn 1 đối thủ để đổi toàn bộ số Vàng của bạn với họ!'
      : 'Chọn 1 đối thủ để cướp 25% số Vàng của họ!';
    renderMemeIn(
      'p-target-meme',
      'p-target-meme-img',
      'p-target-meme-cap',
      isSwap ? 'chest_swap' : 'chest_steal',
      'meme-target'
    );

    $('target-list').innerHTML = targets
      .map(
        (t) => `
        <button class="target-btn" type="button" data-target="${escapeHtml(t.playerId)}">
          <span>${escapeHtml(t.avatar)} ${escapeHtml(t.name)}</span>
          <span style="color: var(--gold-bright);">${t.gold.toLocaleString('vi-VN')} 🪙</span>
        </button>`
      )
      .join('');

    $('target-list')
      .querySelectorAll('.target-btn')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetPlayerId = btn.getAttribute('data-target');
          $('target-list')
            .querySelectorAll('.target-btn')
            .forEach((b) => {
              b.disabled = true;
            });

          socket.emit(
            'player:selectTarget',
            { pin: state.pin, playerId: state.playerId, targetPlayerId },
            (res) => {
              if (!res || !res.ok) return;
              updateHud(res.me);
              const ar = res.actionResult || {};
              if (ar.blockedByShield) {
                sound.playShieldBlock();
                triggerScreenShake();
                spawnFloatingFx('🛡️ BỊ CHẶN!', 'fx-shield');
                renderMemeIn(
                  'p-target-meme',
                  'p-target-meme-img',
                  'p-target-meme-cap',
                  'chest_blocked',
                  'meme-wrong'
                );
              } else {
                sound.playSteal();
                spawnFloatingFx(
                  ar.deltaGold > 0 ? `+${ar.deltaGold} 🪙` : isSwap ? '🔄 HOÁN ĐỔI!' : '🥷 ĐỘT KÍCH!',
                  'fx-gain'
                );
                renderMemeIn(
                  'p-target-meme',
                  'p-target-meme-img',
                  'p-target-meme-cap',
                  'chest_jackpot',
                  'meme-jackpot'
                );
              }
              $('target-list').classList.add('hidden');
              $('target-result-text').textContent = ar.message || 'Hoàn tất!';
              $('target-result-box').classList.remove('hidden');
              state.pendingNextQuestion = res.nextQuestion || null;
              state.pendingMatchEnded = Boolean(res.matchEnded);
            }
          );
        });
      });
  }

  function renderPodium(data) {
    stopSubTimers();
    stopClock();
    showView('p-view-podium');
    sound.playPodiumFanfare();

    const me = data.me || {};
    updateHud(me);
    $('p-final-title').textContent = me.title || 'Nhà Thám Hiểm Kiên Cường';
    $('p-final-rank').textContent = `#${me.rank || '-'} / ${me.totalPlayers || '-'}`;
    $('p-final-gold').textContent = `${(me.gold || 0).toLocaleString('vi-VN')} 🪙`;
    $('p-final-stats').textContent = `Trả lời đúng ${me.correctCount || 0}/${me.answeredCount || 0} câu • Đã mở ${me.chestsOpened || 0} rương`;

    if (me.rank && me.rank <= 3 && typeof window.launchConfetti === 'function') {
      window.launchConfetti(3200);
    }
  }

  function applyPhasePayload(payload) {
    if (!payload) return;
    if (typeof payload.showMemes === 'boolean') {
      state.showMemes = payload.showMemes;
    } else if (payload.settings && typeof payload.settings.showMemes === 'boolean') {
      state.showMemes = payload.settings.showMemes;
    }
    if (typeof payload.roomTitle === 'string') {
      applyRoomTopic(payload.roomTitle);
    } else if (payload.settings && typeof payload.settings.roomTitle === 'string') {
      applyRoomTopic(payload.settings.roomTitle);
    }
    switch (payload.phase) {
      case 'lobby':
        renderLobby(
          typeof payload.totalPlayers === 'number'
            ? payload.totalPlayers
            : payload.me && payload.me.totalPlayers
        );
        break;
      case 'countdown':
        renderCountdown(payload);
        break;
      case 'playing':
        if (payload.me) updateHud(payload.me);
        if (payload.matchEndTime) startClock(payload.matchEndTime, payload.serverNow);
        if (payload.turnState === 'cooldown_wrong') {
          renderWrongCooldown(payload.lastFeedback, 2200, payload.wrongUntil, payload.serverNow);
        } else if (payload.turnState === 'picking_chest') {
          renderChestPicker();
        } else if (payload.turnState === 'picking_target') {
          renderTargetPicker(payload.chosenChest, payload.targets || []);
        } else if (payload.currentQuestion) {
          renderQuestion(payload.currentQuestion);
        }
        break;
      case 'podium':
        renderPodium(payload);
        break;
      default:
        break;
    }
  }

  function bindEvents() {
    $('btn-p-mute').addEventListener('click', () => {
      const muted = sound.toggleMute();
      $('btn-p-mute').textContent = muted ? '🔇' : '🔊';
    });

    $('join-form').addEventListener('submit', (e) => {
      e.preventDefault();
      $('join-error').classList.add('hidden');
      const pin = $('input-pin').value.trim();
      const name = $('input-name').value.trim();

      socket.emit('player:join', { pin, name, avatar: state.avatar }, (res) => {
        if (res && res.error) {
          $('join-error').textContent = res.error;
          $('join-error').classList.remove('hidden');
          return;
        }
        if (res && res.ok) {
          const st = res.state;
          state.pin = st.pin;
          state.playerId = st.me.playerId;
          state.name = st.me.name;
          state.avatar = st.me.avatar;
          state.showMemes = st.showMemes !== false;
          applyRoomTopic(st.roomTitle || '');
          if (state.showMemes && window.MemeDeck) window.MemeDeck.preload();
          saveSession();
          if (st.phase === 'lobby' || !st.phasePayload) {
            renderLobby(st.totalPlayers);
          } else {
            applyPhasePayload(st.phasePayload);
          }
        }
      });
    });

    $('p-options-wrap')
      .querySelectorAll('.option-card')
      .forEach((btn) => {
        btn.addEventListener('click', () => {
          if (state.answeringLocked) return;
          state.answeringLocked = true;
          const optionIndex = Number(btn.getAttribute('data-opt'));
          if (navigator.vibrate) navigator.vibrate(20);

          socket.emit(
            'player:answer',
            { pin: state.pin, playerId: state.playerId, optionIndex },
            (res) => {
              if (!res || !res.ok) {
                state.answeringLocked = false;
                return;
              }
              updateHud(res.me);
              if (res.isCorrect) {
                sound.playCoin();
                if (!res.matchEnded) {
                  renderChestPicker();
                }
              } else {
                renderWrongCooldown(
                  {
                    correctIndex: res.correctIndex,
                    explanation: res.explanation,
                    penaltyGold: res.penaltyGold
                  },
                  res.cooldownMs
                );
              }
            }
          );
        });
      });

    $('btn-chest-continue').addEventListener('click', () => {
      if (state.pendingNextQuestion && !state.pendingMatchEnded) {
        renderQuestion(state.pendingNextQuestion);
      }
    });

    $('btn-target-continue').addEventListener('click', () => {
      if (state.pendingNextQuestion && !state.pendingMatchEnded) {
        renderQuestion(state.pendingNextQuestion);
      }
    });

    const resetToJoin = () => {
      clearSession();
      applyRoomTopic('');
      stopSubTimers();
      stopClock();
      $('player-hud').classList.add('hidden');
      showView('p-view-join');
    };

    $('btn-leave-room').addEventListener('click', resetToJoin);
    $('btn-play-new-room').addEventListener('click', resetToJoin);

    const reactBar = $('lobby-react-bar');
    if (reactBar) {
      reactBar.querySelectorAll('.react-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const emoji = btn.getAttribute('data-react');
          if (!emoji || !state.pin || !state.playerId) return;
          sound.playCoin();
          spawnFloatingFx(emoji, 'fx-gain');
          socket.emit('player:lobbyReact', { pin: state.pin, playerId: state.playerId, emoji });
        });
      });
    }
  }

  socket.on('lobby:update', (payload) => {
    if (payload && typeof payload.totalPlayers === 'number') {
      $('p-lobby-count').textContent = String(payload.totalPlayers);
    }
    if (payload && typeof payload.roomTitle === 'string') {
      applyRoomTopic(payload.roomTitle);
    }
    if (payload && typeof payload.showMemes === 'boolean') {
      state.showMemes = payload.showMemes;
      if (state.showMemes && window.MemeDeck) window.MemeDeck.preload();
    }
  });

  socket.on('player:rankUpdate', (me) => {
    if (!$('player-hud').classList.contains('hidden')) {
      updateHud(me);
    }
  });

  socket.on('player:toast', (payload) => {
    if (!payload || !payload.message) return;
    pushToast(payload.kind, payload.message);
    if (payload.kind === 'shield') sound.playShieldBlock();
    if (payload.kind === 'danger') {
      sound.playSteal();
      triggerScreenShake();
    }
    if (payload.kind === 'unity' || payload.kind === 'gift') sound.playJackpot();
  });

  socket.on('game:phase', (payload) => {
    applyPhasePayload(payload);
  });

  socket.on('player:kicked', (payload) => {
    clearSession();
    applyRoomTopic('');
    stopSubTimers();
    stopClock();
    $('player-hud').classList.add('hidden');
    showView('p-view-join');
    $('join-error').textContent = (payload && payload.message) || 'Bạn đã bị mời khỏi phòng.';
    $('join-error').classList.remove('hidden');
  });

  function init() {
    renderAvatarPicker();
    bindEvents();

    const params = new URLSearchParams(window.location.search);
    const pinFromUrl = (params.get('pin') || '').trim();
    if (pinFromUrl) {
      $('input-pin').value = pinFromUrl;
    }

    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    } catch (_e) {
      saved = null;
    }

    if (saved && saved.pin && saved.playerId && (!pinFromUrl || pinFromUrl === saved.pin)) {
      socket.emit('player:reconnect', { pin: saved.pin, playerId: saved.playerId }, (res) => {
        if (res && res.ok) {
          const st = res.state;
          state.pin = st.pin;
          state.playerId = st.me.playerId;
          state.name = st.me.name;
          state.avatar = st.me.avatar;
          state.showMemes = st.showMemes !== false;
          applyRoomTopic(st.roomTitle || '');
          if (state.showMemes && window.MemeDeck) window.MemeDeck.preload();
          if (st.phase === 'lobby' || !st.phasePayload) {
            renderLobby(st.totalPlayers);
          } else {
            applyPhasePayload(st.phasePayload);
          }
        } else {
          clearSession();
          showView('p-view-join');
        }
      });
    } else {
      showView('p-view-join');
    }
  }

  init();
})();
