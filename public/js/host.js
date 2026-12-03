(function () {
  'use strict';

  const STORAGE_KEY = 'gold_quest_host_v1';
  const LETTERS = ['A', 'B', 'C', 'D'];

  const socket = io({ transports: ['websocket', 'polling'] });
  const sound = new window.SoundFX();
  const $ = (id) => document.getElementById(id);

  let state = {
    pin: null,
    hostToken: null,
    phase: 'lobby',
    settings: null,
    questionSource: null,
    availableFilters: [],
    players: [],
    rankings: [],
    serverInfo: null,
    clockInterval: null,
    cdInterval: null,
    topicDebounce: null,
    lastFeedId: null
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
    ['view-host-auth', 'view-lobby', 'view-countdown', 'view-playing', 'view-podium'].forEach((id) => {
      const el = $(id);
      if (el) el.classList.toggle('hidden', id !== viewId);
    });
  }

  function stopTimers() {
    if (state.clockInterval) {
      clearInterval(state.clockInterval);
      state.clockInterval = null;
    }
    if (state.cdInterval) {
      clearInterval(state.cdInterval);
      state.cdInterval = null;
    }
  }

  function saveHostSession() {
    if (state.pin && state.hostToken) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ pin: state.pin, hostToken: state.hostToken }));
    }
  }

  function clearHostSession() {
    localStorage.removeItem(STORAGE_KEY);
  }

  function formatMMSS(ms) {
    const totalSec = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(totalSec / 60);
    const s = totalSec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  function computeDefaultBaseUrl(info) {
    if (info && info.publicUrl) return info.publicUrl.replace(/\/+$/, '');
    const origin = window.location.origin;
    const host = window.location.hostname;
    if ((host === 'localhost' || host === '127.0.0.1') && info && info.lanIp && info.lanIp !== '127.0.0.1') {
      const portPart = window.location.port ? `:${window.location.port}` : '';
      return `http://${info.lanIp}${portPart}`;
    }
    return origin;
  }

  async function refreshQrCode() {
    if (!state.pin) return;
    const rawBase = ($('input-base-url').value || window.location.origin).trim().replace(/\/+$/, '');
    const joinUrl = `${rawBase}/?pin=${state.pin}`;
    try {
      const res = await fetch(`/api/qr?text=${encodeURIComponent(joinUrl)}`);
      if (!res.ok) return;
      const data = await res.json();
      if (data.dataUrl) {
        $('lobby-qr-img').src = data.dataUrl;
      }
    } catch (_e) {
      // ignore
    }
  }

  function updateStartReadiness() {
    const hasQuestions = Boolean(state.questionSource && state.questionSource.total > 0);
    const hasPlayers = state.players.length > 0;
    $('btn-start-game').disabled = !(hasQuestions && hasPlayers);

    const hint = $('start-readiness-hint');
    if (!hasQuestions) {
      hint.textContent = 'Cần tải lên file câu hỏi (.txt)';
    } else if (!hasPlayers) {
      hint.textContent = 'Đang chờ người chơi vào phòng';
    } else {
      hint.textContent = `Sẵn sàng! (${state.questionSource.total} câu • ${state.players.length} người)`;
    }
  }

  function renderQuestionSource(source, filters = []) {
    state.questionSource = source || null;
    state.availableFilters = Array.isArray(filters) ? filters : [];

    const statusBox = $('txt-status-box');
    const select = $('select-pack');

    if (!source || !source.total) {
      statusBox.classList.remove('loaded');
      statusBox.textContent = '⚠️ Chưa nạp bộ câu hỏi. Hãy tải lên file .txt để mở khóa cuộc chơi.';
      select.innerHTML = '<option value="all">Chưa có file câu hỏi (.txt)</option>';
      select.disabled = true;
    } else {
      statusBox.classList.add('loaded');
      const breakdown = [];
      if (source.theory > 0) breakdown.push(`Lý thuyết: ${source.theory}`);
      if (source.application > 0) breakdown.push(`Vận dụng: ${source.application}`);
      const detail = breakdown.length > 0 ? ` (${breakdown.join(' • ')})` : '';
      statusBox.textContent = `✓ Đã nạp: ${source.fileName} — ${source.total} câu${detail}`;

      select.disabled = false;
      select.innerHTML = state.availableFilters
        .map((f) => `<option value="${escapeHtml(f.id)}">${escapeHtml(f.label)}</option>`)
        .join('');
    }
    updateStartReadiness();
  }

  function updateRoomTopicUi(roomTitle) {
    const clean = (roomTitle || '').trim();
    const subEl = $('host-brand-sub');
    if (subEl) {
      subEl.textContent = clean;
      subEl.classList.toggle('hidden', !clean);
    }
    const cdPill = $('host-countdown-pill');
    if (cdPill) {
      cdPill.textContent = clean || 'GOLD QUEST';
    }
  }

  function applySettingsToUi(settings) {
    if (!settings) return;
    if (settings.filterMode && $('select-pack').querySelector(`option[value="${settings.filterMode}"]`)) {
      $('select-pack').value = settings.filterMode;
    }
    $('select-duration').value = String(settings.durationSec || 300);
    $('select-goal').value = String(settings.goldGoal || 0);
    $('chk-unity').checked = settings.unityEvent !== false;
    if ($('chk-memes')) {
      $('chk-memes').checked = settings.showMemes !== false;
    }
    const roomTitle = settings.roomTitle || '';
    const titleInput = $('input-room-title');
    if (titleInput && document.activeElement !== titleInput) {
      titleInput.value = roomTitle;
    }
    updateRoomTopicUi(roomTitle);
  }

  function renderPlayersList(players = []) {
    state.players = players;
    $('lobby-player-count').textContent = String(players.length);
    updateStartReadiness();

    const grid = $('lobby-players-grid');
    if (players.length === 0) {
      grid.innerHTML =
        '<div style="color: var(--text-muted); font-style: italic;">Đang chờ các bạn quét mã QR hoặc nhập mã PIN để vào sảnh...</div>';
      return;
    }

    grid.innerHTML = players
      .map(
        (p) => `
        <div class="player-chip ${p.connected ? '' : 'offline'}">
          <span>${escapeHtml(p.avatar)}</span>
          <span>${escapeHtml(p.name)}</span>
          <button class="kick-btn" type="button" data-kick="${escapeHtml(p.playerId)}" title="Mời ra khỏi phòng">✕</button>
        </div>`
      )
      .join('');

    grid.querySelectorAll('[data-kick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const playerId = btn.getAttribute('data-kick');
        socket.emit('host:kickPlayer', { pin: state.pin, hostToken: state.hostToken, playerId });
      });
    });
  }

  function renderCountdown(data) {
    stopTimers();
    sound.stopAdventureLoop();
    showView('view-countdown');

    let sec = Math.max(1, Math.ceil((data.durationMs || 3000) / 1000));
    $('cd-number').textContent = String(sec);
    sound.playCountdownTick();

    state.cdInterval = setInterval(() => {
      sec -= 1;
      if (sec <= 0) {
        clearInterval(state.cdInterval);
        state.cdInterval = null;
        return;
      }
      $('cd-number').textContent = String(sec);
      sound.playCountdownTick();
    }, 1000);
  }

  function renderPlaying(data) {
    showView('view-playing');
    const offsetMs = data && data.serverNow ? Date.now() - data.serverNow : 0;
    state.localMatchEndTime = (data.matchEndTime || Date.now()) + offsetMs;

    if (!state.clockInterval) {
      sound.startAdventureLoop();
      const tick = () => {
        $('arena-timer').textContent = formatMMSS((state.localMatchEndTime || Date.now()) - Date.now());
      };
      tick();
      state.clockInterval = setInterval(tick, 250);
    }

    updatePlayingContent(data);
  }

  function updatePlayingContent(data) {
    if (!data) return;

    const goal = data.settings ? data.settings.goldGoal : 0;
    $('arena-goal-pill').textContent = goal > 0 ? `🎯 Đích: ${goal.toLocaleString('vi-VN')} 🪙` : '🏁 Đua hết giờ';
    $('arena-player-total').textContent = String(data.totalPlayers || 0);

    const unityEnabled = !data.settings || data.settings.unityEvent !== false;
    $('arena-unity-box').classList.toggle('hidden', !unityEnabled);
    if (unityEnabled) {
      const step = Math.max(1, data.unityStep || 6);
      const prog = data.unityProgress || 0;
      $('arena-unity-text').textContent = `${prog} / ${step} câu đúng (Đã kích hoạt: ${data.unityEventsTriggered || 0} lần)`;
      $('arena-unity-fill').style.width = `${Math.min(100, Math.round((prog / step) * 100))}%`;
    }

    const lb = data.leaderboard || [];
    const maxGold = Math.max(100, goal > 0 ? goal : lb[0] ? lb[0].gold : 100);
    $('gold-race-list').innerHTML = lb
      .map((p) => {
        const pct = Math.max(4, Math.min(100, Math.round((p.gold / maxGold) * 100)));
        const shieldBadge = p.shield > 0 ? '<span title="Đang có Khiên Bảo Hộ">🛡️</span>' : '';
        const streakBadge =
          p.streak >= 3 ? `<span class="streak-pill" title="Chuỗi trả lời đúng">🔥 ${p.streak}</span>` : '';
        const rankLabel = p.rank === 1 ? '👑 #1' : p.rank === 2 ? '🥈 #2' : p.rank === 3 ? '🥉 #3' : `#${p.rank}`;
        return `
          <div class="race-row ${p.rank === 1 ? 'rank-1' : ''}">
            <div class="race-bar" style="width: ${pct}%;"></div>
            <div class="race-left">
              <div class="rank-badge">${rankLabel}</div>
              <span style="font-size: 1.35rem;">${escapeHtml(p.avatar)}</span>
              <span>${escapeHtml(p.name)}</span>
              ${streakBadge}
              ${shieldBadge}
            </div>
            <div class="race-right" style="color: var(--gold-bright); font-size: 1.15rem;">
              ${p.gold.toLocaleString('vi-VN')} 🪙
            </div>
          </div>`;
      })
      .join('');

    const feed = data.eventFeed || [];
    if (feed.length > 0) {
      const newest = feed[0];
      if (newest.id !== state.lastFeedId) {
        state.lastFeedId = newest.id;
        if (newest.type === 'unity_rain' || newest.type === 'triple' || newest.type === 'double') {
          sound.playJackpot();
          if (newest.type === 'unity_rain' && typeof window.launchConfetti === 'function') {
            window.launchConfetti(1800);
          }
        } else if (newest.type === 'steal25' || newest.type === 'swap') {
          sound.playSteal();
        } else if (newest.type === 'shield_block') {
          sound.playShieldBlock();
        }
      }

      $('battle-feed').innerHTML = feed
        .map(
          (evt) => `
          <div class="feed-item type-${escapeHtml(evt.type)}">
            <span style="font-size: 1.2rem;">${escapeHtml(evt.icon || '⚡')}</span>
            <span>${escapeHtml(evt.text)}</span>
          </div>`
        )
        .join('');
    }
  }

  function renderPodium(data) {
    stopTimers();
    showView('view-podium');
    sound.playPodiumFanfare();
    if (typeof window.launchConfetti === 'function') {
      window.launchConfetti(4000);
    }

    const reasonText =
      data.endReason === 'gold_goal'
        ? 'CHÚC MỪNG NGƯỜI CHẠM MỐC VÀNG ĐẦU TIÊN!'
        : data.endReason === 'time_up'
          ? 'HẾT GIỜ SĂN KHO BÁU!'
          : 'TỔNG KẾT CUỘC ĐUA KHO BÁU';
    $('podium-reason-pill').textContent = reasonText;

    state.rankings = data.rankings || [];
    const podium = data.podium || [];
    const order = [podium[1], podium[0], podium[2]].filter(Boolean);

    $('podium-stage').innerHTML = order
      .map((p) => {
        const medal = p.rank === 1 ? '🥇' : p.rank === 2 ? '🥈' : '🥉';
        return `
          <div class="podium-slot podium-${p.rank}">
            <div style="font-size: 2.5rem;">${escapeHtml(p.avatar)}</div>
            <div style="font-weight: 800; font-size: 1.15rem;">${escapeHtml(p.name)}</div>
            <div class="pill pill-gold" style="font-size: 0.78rem;">${escapeHtml(p.title)}</div>
            <div class="podium-pillar">
              <div style="font-size: 2rem;">${medal}</div>
              <div style="font-size: 1.45rem; margin-top: 6px;">${p.gold.toLocaleString('vi-VN')} 🪙</div>
              <div style="font-size: 0.84rem; opacity: 0.9;">Đúng ${p.correctCount}/${p.answeredCount} câu • ${p.chestsOpened} rương</div>
            </div>
          </div>`;
      })
      .join('');

    const sum = data.summary || {};
    $('sum-players').textContent = String(sum.totalPlayers || 0);
    $('sum-gold').textContent = `${(sum.totalGold || 0).toLocaleString('vi-VN')} 🪙`;
    $('sum-chests').textContent = String(sum.totalChests || 0);
    $('sum-accuracy').textContent = `${sum.classAccuracyPercent || 0}%`;

    $('podium-full-list').innerHTML = state.rankings
      .map(
        (p) => `
        <div class="lb-row ${p.rank === 1 ? 'rank-1' : ''}">
          <div style="display: flex; align-items: center; gap: 12px;">
            <div class="rank-badge">#${p.rank}</div>
            <span style="font-size: 1.35rem;">${escapeHtml(p.avatar)}</span>
            <div>
              <div>${escapeHtml(p.name)}</div>
              <div style="font-size: 0.78rem; color: var(--text-muted);">${escapeHtml(p.title)} • Đúng ${p.correctCount}/${p.answeredCount} • Mở ${p.chestsOpened} rương • Cướp/Đổi: ${p.stealsCount}</div>
            </div>
          </div>
          <div style="color: var(--gold-bright); font-weight: 900;">${p.gold.toLocaleString('vi-VN')} 🪙</div>
        </div>`
      )
      .join('');

    const review = data.questionReview || [];
    $('review-list').innerHTML =
      review.length === 0
        ? '<div class="player-empty">Chưa có câu hỏi nào được trả lời trong ván đấu này.</div>'
        : review
            .map((q) => {
        const badge =
          q.answered === 0
            ? '<span class="pill">Chưa có lượt trả lời</span>'
            : `<span class="pill ${q.accuracyPercent >= 70 ? 'pill-gold' : ''}">Đúng ${q.correct}/${q.answered} (${q.accuracyPercent}%)</span>`;
        return `
          <div class="review-card">
            <div style="display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 8px;">
              <span class="pill ${q.category === 'application' ? 'pill-app' : 'pill-theory'}">Câu ${q.id} • ${escapeHtml(q.categoryLabel)}</span>
              ${badge}
            </div>
            <div style="font-weight: 800; margin-bottom: 8px;">${escapeHtml(q.question)}</div>
            <div style="color: var(--emerald-deep); font-weight: 800; margin-bottom: 4px;">
              ✓ Đáp án đúng: ${LETTERS[q.correctIndex]}. ${escapeHtml(q.options[q.correctIndex] || '')}
            </div>
            <div style="color: var(--text-muted); font-size: 0.9rem;">💡 ${escapeHtml(q.explanation)}</div>
          </div>`;
      })
      .join('');
  }

  function applyPhasePayload(payload) {
    if (!payload) return;
    state.phase = payload.phase;
    switch (payload.phase) {
      case 'lobby':
        stopTimers();
        sound.stopAdventureLoop();
        state.lastFeedId = null;
        showView('view-lobby');
        applySettingsToUi(payload.settings || state.settings);
        break;
      case 'countdown':
        renderCountdown(payload);
        break;
      case 'playing':
        renderPlaying(payload);
        break;
      case 'podium':
        renderPodium(payload);
        break;
      default:
        break;
    }
  }

  function enterRoomState(roomState) {
    state.pin = roomState.pin;
    state.hostToken = roomState.hostToken;
    state.settings = roomState.settings;
    saveHostSession();

    $('topbar-pin').textContent = roomState.pin;
    $('lobby-pin').textContent = roomState.pin;
    $('host-pin-pill').classList.remove('hidden');
    $('btn-new-room').classList.remove('hidden');

    renderQuestionSource(roomState.questionSource, roomState.availableFilters);
    applySettingsToUi(roomState.settings);
    renderPlayersList(roomState.players || []);
    refreshQrCode();

    if (roomState.phase === 'lobby' || !roomState.phasePayload) {
      showView('view-lobby');
    } else {
      applyPhasePayload(roomState.phasePayload);
    }
  }

  function createNewRoom(hostKey = '') {
    socket.emit('host:create', { hostKey }, (res) => {
      if (res && res.error) {
        const errEl = $('host-auth-error');
        errEl.textContent = res.error;
        errEl.classList.remove('hidden');
        showView('view-host-auth');
        return;
      }
      if (res && res.ok) {
        enterRoomState(res.state);
      }
    });
  }

  function exportCsv() {
    if (!state.rankings.length) return;
    const header = ['Hang', 'Ten', 'Avatar', 'Vang', 'CauDung', 'TongTraLoi', 'RuongMo', 'DotKich_HoanDoi', 'ChanKhien', 'DanhHieu'];
    const rows = state.rankings.map((r) => [
      r.rank,
      `"${String(r.name).replace(/"/g, '""')}"`,
      r.avatar,
      r.gold,
      r.correctCount,
      r.answeredCount,
      r.chestsOpened,
      r.stealsCount,
      r.blocksCount,
      `"${String(r.title).replace(/"/g, '""')}"`
    ]);
    const csvContent = '\uFEFF' + [header.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `gold-quest-${state.pin}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  function bindUiEvents() {
    $('btn-mute').addEventListener('click', () => {
      const muted = sound.toggleMute();
      $('btn-mute').textContent = muted ? '🔇 Âm thanh: Tắt' : '🔊 Âm thanh: Bật';
    });

    $('btn-auth-create').addEventListener('click', () => {
      createNewRoom($('input-host-key').value.trim());
    });

    $('btn-new-room').addEventListener('click', () => {
      clearHostSession();
      stopTimers();
      sound.stopAdventureLoop();
      if (state.serverInfo && state.serverInfo.requiresHostKey) {
        showView('view-host-auth');
      } else {
        createNewRoom();
      }
    });

    $('input-base-url').addEventListener('change', refreshQrCode);
    $('input-base-url').addEventListener('input', refreshQrCode);

    $('btn-copy-link').addEventListener('click', async () => {
      const rawBase = ($('input-base-url').value || window.location.origin).trim().replace(/\/+$/, '');
      const fullUrl = `${rawBase}/?pin=${state.pin}`;
      try {
        await navigator.clipboard.writeText(fullUrl);
        $('btn-copy-link').textContent = 'Đã copy!';
        setTimeout(() => {
          $('btn-copy-link').textContent = 'Copy';
        }, 1500);
      } catch (_e) {
        $('input-base-url').select();
      }
    });

    const uploadTxtFile = (file) => {
      if (!file) return;
      $('txt-error').classList.add('hidden');
      if (file.size > 1.8 * 1024 * 1024) {
        $('txt-error').textContent = 'File quá lớn (tối đa 1.8 MB).';
        $('txt-error').classList.remove('hidden');
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        socket.emit(
          'host:uploadQuestions',
          {
            pin: state.pin,
            hostToken: state.hostToken,
            fileName: file.name,
            content: String(reader.result || '')
          },
          (res) => {
            if (res && res.error) {
              $('txt-error').textContent = res.error;
              $('txt-error').classList.remove('hidden');
              return;
            }
            if (res && res.ok) {
              renderQuestionSource(res.questionSource, res.availableFilters);
              sound.playCoin();
            }
          }
        );
      };
      reader.readAsText(file, 'utf-8');
    };

    const dropzone = $('txt-dropzone');
    const fileInput = $('input-txt-file');

    fileInput.addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      uploadTxtFile(file);
      fileInput.value = '';
    });

    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('dragover');
    });

    dropzone.addEventListener('dragleave', () => {
      dropzone.classList.remove('dragover');
    });

    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      uploadTxtFile(file);
    });

    const pushSettings = () => {
      if (!state.pin || !state.hostToken) return;
      const roomTitle = $('input-room-title') ? $('input-room-title').value.trim() : '';
      updateRoomTopicUi(roomTitle);
      socket.emit('host:updateSettings', {
        pin: state.pin,
        hostToken: state.hostToken,
        settings: {
          filterMode: $('select-pack').value || 'all',
          durationSec: Number($('select-duration').value),
          goldGoal: Number($('select-goal').value),
          unityEvent: $('chk-unity').checked,
          showMemes: $('chk-memes') ? $('chk-memes').checked : true,
          roomTitle
        }
      });
    };

    ['select-pack', 'select-duration', 'select-goal', 'chk-unity', 'chk-memes'].forEach((id) => {
      if ($(id)) $(id).addEventListener('change', pushSettings);
    });

    if ($('input-room-title')) {
      $('input-room-title').addEventListener('input', () => {
        updateRoomTopicUi($('input-room-title').value);
        if (state.topicDebounce) clearTimeout(state.topicDebounce);
        state.topicDebounce = setTimeout(pushSettings, 250);
      });
      $('input-room-title').addEventListener('change', pushSettings);
    }

    $('btn-start-game').addEventListener('click', () => {
      $('lobby-error').classList.add('hidden');
      socket.emit('host:startGame', { pin: state.pin, hostToken: state.hostToken }, (res) => {
        if (res && res.error) {
          $('lobby-error').textContent = res.error;
          $('lobby-error').classList.remove('hidden');
        }
      });
    });

    $('btn-end-game').addEventListener('click', () => {
      socket.emit('host:endGame', { pin: state.pin, hostToken: state.hostToken });
    });

    $('btn-download-csv').addEventListener('click', exportCsv);

    $('btn-play-again').addEventListener('click', () => {
      socket.emit('host:resetLobby', { pin: state.pin, hostToken: state.hostToken });
    });

    $('tab-btn-podium').addEventListener('click', () => {
      $('tab-panel-podium').classList.remove('hidden');
      $('tab-panel-review').classList.add('hidden');
      $('tab-btn-podium').className = 'btn btn-primary btn-sm';
      $('tab-btn-review').className = 'btn btn-secondary btn-sm';
    });

    $('tab-btn-review').addEventListener('click', () => {
      $('tab-panel-podium').classList.add('hidden');
      $('tab-panel-review').classList.remove('hidden');
      $('tab-btn-podium').className = 'btn btn-secondary btn-sm';
      $('tab-btn-review').className = 'btn btn-primary btn-sm';
    });
  }

  socket.on('lobby:update', (payload) => {
    const prevCount = state.players.length;
    if ('questionSource' in payload) {
      renderQuestionSource(payload.questionSource, payload.availableFilters);
    }
    renderPlayersList(payload.players || []);
    if ((payload.players || []).length > prevCount) {
      sound.playJoin();
    }
    if (payload.settings) {
      applySettingsToUi(payload.settings);
    }
  });

  socket.on('host:liveUpdate', (payload) => {
    if (state.phase === 'playing') {
      updatePlayingContent(payload);
    }
  });

  socket.on('game:phase', (payload) => {
    applyPhasePayload(payload);
  });

  socket.on('host:lobbyReact', (payload) => {
    if (state.phase !== 'lobby' || !payload || !payload.emoji) return;
    const stage = $('lobby-react-stage');
    if (!stage) return;
    if (stage.childElementCount >= 28) {
      stage.firstElementChild.remove();
    }
    const bubble = document.createElement('div');
    bubble.className = 'floating-react';
    bubble.style.left = `${Math.round(8 + Math.random() * 80)}%`;
    bubble.style.setProperty('--drift-x', `${Math.round((Math.random() - 0.5) * 44)}px`);
    bubble.innerHTML = `<span class="floating-react-emoji">${escapeHtml(payload.emoji)}</span><span class="floating-react-name">${escapeHtml(payload.name || '')}</span>`;
    stage.appendChild(bubble);
    setTimeout(() => {
      bubble.remove();
    }, 2450);
  });

  async function init() {
    bindUiEvents();
    try {
      const res = await fetch('/api/server-info');
      state.serverInfo = await res.json();
    } catch (_e) {
      state.serverInfo = { requiresHostKey: false };
    }

    $('input-base-url').value = computeDefaultBaseUrl(state.serverInfo);

    let saved = null;
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
    } catch (_e) {
      saved = null;
    }

    if (saved && saved.pin && saved.hostToken) {
      socket.emit('host:resume', saved, (res) => {
        if (res && res.ok) {
          enterRoomState(res.state);
        } else {
          clearHostSession();
          if (state.serverInfo && state.serverInfo.requiresHostKey) {
            showView('view-host-auth');
          } else {
            createNewRoom();
          }
        }
      });
    } else if (state.serverInfo && state.serverInfo.requiresHostKey) {
      showView('view-host-auth');
    } else {
      createNewRoom();
    }
  }

  init();
})();
