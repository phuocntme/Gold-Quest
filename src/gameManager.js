'use strict';

const crypto = require('node:crypto');
const {
  parseQuestionsTxt,
  getAvailableFilters,
  getFilteredBaseQuestions,
  buildPlayerDeckFromBank
} = require('./questions');

const ALLOWED_AVATARS = new Set([
  '🦁', '🐯', '🦊', '🐼', '🦅', '🦉', '🐉', '🌟', '🚀', '🎯', '🏆', '🌻'
]);

const ALLOWED_REACTIONS = new Set(['🔥', '😂', '⚡', '👀', '👑', '🎉']);
const REACT_COOLDOWN_MS = 450;

const DEFAULT_SETTINGS = {
  filterMode: 'all',
  durationSec: 300, // 180 | 300 | 420 | 600
  goldGoal: 0, // 0 = đua hết giờ | 3000 | 5000 | 10000
  unityEvent: true,
  showMemes: true,
  roomTitle: ''
};

const COUNTDOWN_MS = 3000;
const WRONG_COOLDOWN_MS = 2200;
const WRONG_PENALTY_GOLD = 100;
const UNITY_RAIN_BONUS = 150;
const SWAP_UNLOCK_ELAPSED_MS = 15000;
const LIVE_UPDATE_THROTTLE_MS = 120;
const ROOM_TTL_MS = 3 * 60 * 60 * 1000;

function sanitizeName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 24);
}

function sanitizeRoomTitle(raw) {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/\s+/g, ' ').slice(0, 60);
}

function sanitizeAvatar(raw) {
  return ALLOWED_AVATARS.has(raw) ? raw : '🌟';
}

function pickWeighted(entries) {
  const total = entries.reduce((sum, item) => sum + item.weight, 0);
  let r = Math.random() * total;
  for (const item of entries) {
    r -= item.weight;
    if (r <= 0) return item.type;
  }
  return entries[0].type;
}

class GameManager {
  /**
   * @param {import('socket.io').Server} io
   * @param {object} [options]
   */
  constructor(io, options = {}) {
    this.io = io;
    this.defaultBank = options.defaultBank || null;
    /** @type {Map<string, object>} */
    this.rooms = new Map();
    this.cleanupTimer = setInterval(() => this.cleanupExpiredRooms(), 10 * 60 * 1000);
    if (typeof this.cleanupTimer.unref === 'function') {
      this.cleanupTimer.unref();
    }
  }

  destroy() {
    clearInterval(this.cleanupTimer);
    for (const room of this.rooms.values()) {
      this._clearRoomTimer(room);
    }
    this.rooms.clear();
  }

  _generatePin() {
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const pin = String(crypto.randomInt(100000, 1000000));
      if (!this.rooms.has(pin)) return pin;
    }
    throw new Error('Không thể tạo mã PIN phòng mới.');
  }

  _touch(room) {
    room.lastActivityAt = Date.now();
  }

  _clearRoomTimer(room) {
    if (room.phaseTimer) {
      clearTimeout(room.phaseTimer);
      room.phaseTimer = null;
    }
    if (room.liveUpdateTimer) {
      clearTimeout(room.liveUpdateTimer);
      room.liveUpdateTimer = null;
    }
  }

  cleanupExpiredRooms() {
    const now = Date.now();
    for (const [pin, room] of this.rooms.entries()) {
      if (now - room.lastActivityAt > ROOM_TTL_MS) {
        this._clearRoomTimer(room);
        this.rooms.delete(pin);
      }
    }
  }

  createRoom(hostSocketId) {
    const pin = this._generatePin();
    const hostToken = crypto.randomBytes(16).toString('hex');
    const initialQuestions = this.defaultBank
      ? this.defaultBank.questions.map((q) => ({ ...q, options: q.options.slice() }))
      : [];
    const initialSource = this.defaultBank
      ? { fileName: this.defaultBank.fileName, ...this.defaultBank.stats }
      : null;

    const room = {
      pin,
      hostToken,
      hostSocketId,
      phase: 'lobby', // 'lobby' | 'countdown' | 'playing' | 'podium'
      settings: { ...DEFAULT_SETTINGS },
      questionBank: initialQuestions,
      questionSource: initialSource,
      /** @type {Map<string, object>} */
      players: new Map(),
      /** @type {Map<number, object>} */
      questionStats: new Map(),
      eventFeed: [],
      matchStartTime: 0,
      matchEndTime: 0,
      unityStep: 6,
      unityProgress: 0,
      unityEventsTriggered: 0,
      totalChestsOpened: 0,
      endReason: null,
      phaseTimer: null,
      liveUpdateTimer: null,
      lastLiveUpdateAt: 0,
      createdAt: Date.now(),
      lastActivityAt: Date.now()
    };
    this.rooms.set(pin, room);
    return room;
  }

  getRoom(pin) {
    if (!pin) return null;
    return this.rooms.get(String(pin).trim()) || null;
  }

  assertHost(pin, hostToken, socketId) {
    const room = this.getRoom(pin);
    if (!room) return { error: 'Phòng không tồn tại hoặc đã hết hạn.' };
    if (room.hostToken !== hostToken) {
      return { error: 'Bạn không có quyền điều khiển phòng này.' };
    }
    room.hostSocketId = socketId;
    this._touch(room);
    return { room };
  }

  resumeHost(pin, hostToken, socketId) {
    const res = this.assertHost(pin, hostToken, socketId);
    if (res.error) return res;
    return { room: res.room, state: this.buildHostState(res.room) };
  }

  loadQuestionsFromTxt(room, rawFileName, rawText) {
    if (room.phase !== 'lobby') {
      return { error: 'Chỉ có thể tải file câu hỏi khi đang ở sảnh chờ.' };
    }
    const parsed = parseQuestionsTxt(rawText);
    if (parsed.error) {
      return { error: parsed.error };
    }

    const fileName =
      typeof rawFileName === 'string' && rawFileName.trim()
        ? rawFileName.trim().slice(0, 120)
        : 'cau-hoi.txt';

    room.questionBank = parsed.questions;
    room.questionSource = {
      fileName,
      ...parsed.stats
    };
    room.settings.filterMode = 'all';
    this._touch(room);
    this.emitLobbyUpdate(room);

    return {
      ok: true,
      questionSource: room.questionSource,
      availableFilters: getAvailableFilters(room.questionBank),
      preview: room.questionBank.slice(0, 3).map((q) => ({
        id: q.id,
        categoryLabel: q.categoryLabel,
        question: q.question
      }))
    };
  }

  updateSettings(room, incoming = {}) {
    if (room.phase !== 'lobby') {
      return { error: 'Chỉ có thể đổi cài đặt khi đang ở sảnh chờ.' };
    }
    const next = { ...room.settings };
    const availableIds = new Set(getAvailableFilters(room.questionBank).map((f) => f.id));
    if (incoming.filterMode && availableIds.has(incoming.filterMode)) {
      next.filterMode = incoming.filterMode;
    }
    if ([180, 300, 420, 600].includes(Number(incoming.durationSec))) {
      next.durationSec = Number(incoming.durationSec);
    }
    if ([0, 3000, 5000, 10000].includes(Number(incoming.goldGoal))) {
      next.goldGoal = Number(incoming.goldGoal);
    }
    if (typeof incoming.unityEvent === 'boolean') {
      next.unityEvent = incoming.unityEvent;
    }
    if (typeof incoming.showMemes === 'boolean') {
      next.showMemes = incoming.showMemes;
    }
    if (typeof incoming.roomTitle === 'string') {
      next.roomTitle = sanitizeRoomTitle(incoming.roomTitle);
    }
    room.settings = next;
    this._touch(room);
    this.emitLobbyUpdate(room);
    return { settings: next };
  }

  joinPlayer(pin, rawName, rawAvatar, rawPlayerId, socketId) {
    const room = this.getRoom(pin);
    if (!room) {
      return { error: 'Không tìm thấy phòng với mã PIN này.' };
    }
    this._touch(room);

    if (rawPlayerId && room.players.has(rawPlayerId)) {
      return this.reconnectPlayer(pin, rawPlayerId, socketId);
    }

    const name = sanitizeName(rawName);
    if (name.length < 1) {
      return { error: 'Vui lòng nhập tên hiển thị hợp lệ.' };
    }

    const duplicate = Array.from(room.players.values()).find(
      (p) => p.name.toLowerCase() === name.toLowerCase()
    );
    if (duplicate) {
      return { error: `Tên "${name}" đã có người dùng trong phòng, hãy chọn tên khác.` };
    }

    if (room.players.size >= 200) {
      return { error: 'Phòng đã đạt giới hạn tối đa 200 người chơi.' };
    }

    const playerId =
      rawPlayerId && typeof rawPlayerId === 'string' && rawPlayerId.length >= 8
        ? rawPlayerId
        : crypto.randomUUID();

    const player = {
      playerId,
      socketId,
      name,
      avatar: sanitizeAvatar(rawAvatar),
      gold: 0,
      shield: 0,
      streak: 0,
      bestStreak: 0,
      correctCount: 0,
      answeredCount: 0,
      chestsOpened: 0,
      stealsCount: 0,
      blocksCount: 0,
      rank: room.players.size + 1,
      connected: true,
      turnState: 'answering', // 'answering' | 'cooldown_wrong' | 'picking_chest' | 'picking_target'
      deck: [],
      deckCursor: 0,
      wrongUntil: 0,
      pendingChests: null,
      pendingAction: null,
      lastFeedback: null,
      lastReactAt: 0,
      joinedAt: Date.now()
    };

    // Nếu người chơi vào muộn khi trận đang diễn ra, cấp ngay bộ câu hỏi random riêng
    if (room.phase === 'playing') {
      player.deck = buildPlayerDeckFromBank(room.questionBank, room.settings.filterMode);
      player.deckCursor = 0;
    }

    room.players.set(playerId, player);
    this._recomputeRanks(room);
    this.emitLobbyUpdate(room);
    if (room.phase === 'playing') {
      this.emitHostLiveUpdate(room);
    }
    return { room, player };
  }

  reconnectPlayer(pin, playerId, socketId) {
    const room = this.getRoom(pin);
    if (!room) {
      return { error: 'Phòng không tồn tại hoặc đã kết thúc.' };
    }
    const player = room.players.get(playerId);
    if (!player) {
      return { error: 'Phiên chơi cũ không còn trong phòng. Vui lòng tham gia lại.' };
    }
    player.socketId = socketId;
    player.connected = true;
    this._touch(room);
    this.emitLobbyUpdate(room);
    if (room.phase === 'playing') {
      this.emitHostLiveUpdate(room);
    }
    return { room, player };
  }

  kickPlayer(room, playerId) {
    const player = room.players.get(playerId);
    if (!player) return false;
    const oldSocketId = player.socketId;
    room.players.delete(playerId);
    this._recomputeRanks(room);
    if (oldSocketId) {
      this.io.to(oldSocketId).emit('player:kicked', {
        message: 'Bạn đã được chủ phòng mời ra khỏi phòng chơi.'
      });
    }
    this.emitLobbyUpdate(room);
    if (room.phase === 'playing') {
      this.emitHostLiveUpdate(room);
    }
    return true;
  }

  sendLobbyReaction(room, playerId, emoji) {
    if (room.phase !== 'lobby') {
      return { error: 'Chỉ có thể thả cảm xúc khi đang ở sảnh chờ.' };
    }
    const player = room.players.get(playerId);
    if (!player) return { error: 'Không tìm thấy người chơi.' };
    if (!ALLOWED_REACTIONS.has(emoji)) {
      return { error: 'Biểu cảm không hợp lệ.' };
    }
    const now = Date.now();
    if (now - (player.lastReactAt || 0) < REACT_COOLDOWN_MS) {
      return { ok: true, throttled: true };
    }
    player.lastReactAt = now;
    this._touch(room);
    if (room.hostSocketId) {
      this.io.to(room.hostSocketId).emit('host:lobbyReact', {
        emoji,
        name: player.name,
        avatar: player.avatar
      });
    }
    return { ok: true };
  }

  handleDisconnect(socketId) {
    for (const room of this.rooms.values()) {
      if (room.hostSocketId === socketId) {
        room.hostSocketId = null;
      }
      for (const player of room.players.values()) {
        if (player.socketId === socketId) {
          player.connected = false;
          player.socketId = null;
          this.emitLobbyUpdate(room);
          if (room.phase === 'playing') {
            this.emitHostLiveUpdate(room);
          }
          return;
        }
      }
    }
  }

  _resetMatchData(room) {
    room.questionStats = new Map();
    const basePack = getFilteredBaseQuestions(room.questionBank, room.settings.filterMode);
    for (const q of basePack) {
      room.questionStats.set(q.id, {
        id: q.id,
        category: q.category,
        categoryLabel: q.categoryLabel,
        question: q.question,
        options: q.options.slice(),
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        answered: 0,
        correct: 0,
        wrong: 0
      });
    }
    room.eventFeed = [];
    room.unityStep = Math.max(6, room.players.size * 3);
    room.unityProgress = 0;
    room.unityEventsTriggered = 0;
    room.totalChestsOpened = 0;
    room.endReason = null;

    let idx = 1;
    for (const p of room.players.values()) {
      p.gold = 0;
      p.shield = 0;
      p.streak = 0;
      p.bestStreak = 0;
      p.correctCount = 0;
      p.answeredCount = 0;
      p.chestsOpened = 0;
      p.stealsCount = 0;
      p.blocksCount = 0;
      p.rank = idx;
      p.turnState = 'answering';
      p.deck = buildPlayerDeckFromBank(room.questionBank, room.settings.filterMode);
      p.deckCursor = 0;
      p.wrongUntil = 0;
      p.pendingChests = null;
      p.pendingAction = null;
      p.lastFeedback = null;
      idx += 1;
    }
  }

  startGame(room) {
    if (!room.questionBank || room.questionBank.length === 0) {
      return { error: 'Vui lòng tải lên file câu hỏi (.txt) trước khi bắt đầu.' };
    }
    if (room.players.size === 0) {
      return { error: 'Cần ít nhất 1 người chơi tham gia trước khi bắt đầu.' };
    }
    this._clearRoomTimer(room);
    this._resetMatchData(room);
    room.phase = 'countdown';
    this._touch(room);

    const payload = {
      phase: 'countdown',
      durationMs: COUNTDOWN_MS,
      settings: room.settings
    };
    if (room.hostSocketId) {
      this.io.to(room.hostSocketId).emit('game:phase', payload);
    }
    for (const p of room.players.values()) {
      if (p.connected && p.socketId) {
        this.io.to(p.socketId).emit('game:phase', {
          ...payload,
          me: this._buildPlayerSnapshot(p, room.players.size)
        });
      }
    }

    room.phaseTimer = setTimeout(() => {
      this._enterPlaying(room);
    }, COUNTDOWN_MS);
    return { ok: true };
  }

  _enterPlaying(room) {
    this._clearRoomTimer(room);
    room.phase = 'playing';
    room.matchStartTime = Date.now();
    room.matchEndTime = room.matchStartTime + room.settings.durationSec * 1000;
    this._touch(room);

    this._pushEvent(room, {
      type: 'match_start',
      icon: '⚔️',
      text: 'Cuộc săn kho báu GOLD QUEST chính thức bắt đầu!'
    });

    if (room.hostSocketId) {
      this.io.to(room.hostSocketId).emit('game:phase', this._buildHostPlayingPayload(room));
    }

    for (const p of room.players.values()) {
      if (p.connected && p.socketId) {
        this.io.to(p.socketId).emit('game:phase', this._buildPlayerPlayingPayload(room, p));
      }
    }

    room.phaseTimer = setTimeout(() => {
      this.endGame(room, 'time_up');
    }, room.settings.durationSec * 1000);
  }

  resetToLobby(room) {
    this._clearRoomTimer(room);
    this._resetMatchData(room);
    room.phase = 'lobby';
    room.matchStartTime = 0;
    room.matchEndTime = 0;
    this._touch(room);
    this.emitLobbyUpdate(room);

    if (room.hostSocketId) {
      this.io.to(room.hostSocketId).emit('game:phase', {
        phase: 'lobby',
        pin: room.pin,
        settings: room.settings
      });
    }
    for (const p of room.players.values()) {
      if (p.connected && p.socketId) {
        this.io.to(p.socketId).emit('game:phase', {
          phase: 'lobby',
          pin: room.pin,
          roomTitle: room.settings.roomTitle || '',
          showMemes: room.settings.showMemes !== false,
          totalPlayers: room.players.size,
          me: this._buildPlayerSnapshot(p, room.players.size)
        });
      }
    }
  }

  _getCurrentQuestion(room, player) {
    if (!player.deck || player.deck.length === 0) {
      player.deck = buildPlayerDeckFromBank(room.questionBank, room.settings.filterMode);
      player.deckCursor = 0;
    }
    return player.deck[player.deckCursor];
  }

  _advancePlayerQuestion(room, player) {
    player.deckCursor += 1;
    if (player.deckCursor >= player.deck.length) {
      player.deck = buildPlayerDeckFromBank(room.questionBank, room.settings.filterMode);
      player.deckCursor = 0;
    }
    return player.deck[player.deckCursor];
  }

  _sanitizeQuestion(q) {
    return {
      id: q.id,
      category: q.category,
      categoryLabel: q.categoryLabel,
      question: q.question,
      options: q.options.slice()
    };
  }

  submitAnswer(room, playerId, optionIndex) {
    if (room.phase !== 'playing') {
      return { error: 'Trận đấu chưa bắt đầu hoặc đã kết thúc.' };
    }
    const player = room.players.get(playerId);
    if (!player) {
      return { error: 'Người chơi không tồn tại trong phòng.' };
    }
    if (player.turnState !== 'answering') {
      return { error: 'Bạn cần hoàn tất lượt hiện tại trước khi trả lời câu mới.' };
    }
    if (!Number.isInteger(optionIndex) || optionIndex < 0 || optionIndex > 3) {
      return { error: 'Đáp án không hợp lệ.' };
    }

    this._touch(room);
    const q = this._getCurrentQuestion(room, player);
    const stat = room.questionStats.get(q.id);
    if (stat) stat.answered += 1;
    player.answeredCount += 1;

    const isCorrect = optionIndex === q.correctIndex;
    if (!isCorrect) {
      if (stat) stat.wrong += 1;
      const penaltyGold = Math.min(player.gold, WRONG_PENALTY_GOLD);
      player.gold = Math.max(0, player.gold - penaltyGold);
      player.streak = 0;
      player.turnState = 'cooldown_wrong';
      player.wrongUntil = Date.now() + WRONG_COOLDOWN_MS;
      player.lastFeedback = {
        isCorrect: false,
        selectedOption: optionIndex,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        penaltyGold,
        cooldownMs: WRONG_COOLDOWN_MS
      };
      this._recomputeRanks(room);
      this.emitHostLiveUpdate(room);
      return {
        ok: true,
        isCorrect: false,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        penaltyGold,
        cooldownMs: WRONG_COOLDOWN_MS,
        me: this._buildPlayerSnapshot(player, room.players.size)
      };
    }

    // Trả lời đúng
    if (stat) stat.correct += 1;
    player.correctCount += 1;
    player.streak += 1;
    if (player.streak > player.bestStreak) {
      player.bestStreak = player.streak;
    }

    let unityRainTriggered = false;
    if (room.settings.unityEvent) {
      room.unityProgress += 1;
      if (room.unityProgress >= room.unityStep) {
        room.unityProgress = 0;
        room.unityEventsTriggered += 1;
        unityRainTriggered = true;
        for (const p of room.players.values()) {
          p.gold += UNITY_RAIN_BONUS;
          if (p.connected && p.socketId) {
            this.io.to(p.socketId).emit('player:toast', {
              kind: 'unity',
              message: `🌟 Mưa Vàng Chung Sức! Toàn phòng nhận +${UNITY_RAIN_BONUS} Vàng!`
            });
          }
        }
        this._pushEvent(room, {
          type: 'unity_rain',
          icon: '🌟',
          text: `MƯA VÀNG CHUNG SỨC! Tất cả thành viên nhận +${UNITY_RAIN_BONUS} Vàng!`
        });
      }
    }

    player.pendingChests = this._generateThreeChests(room, player);
    player.turnState = 'picking_chest';
    player.lastFeedback = {
      isCorrect: true,
      selectedOption: optionIndex,
      correctIndex: q.correctIndex,
      explanation: q.explanation
    };

    this._recomputeRanks(room);
    this.emitHostLiveUpdate(room);

    // Kiểm tra xem Mưa Vàng có đẩy ai chạm mốc goldGoal không
    if (this._checkGoldGoalReached(room)) {
      return {
        ok: true,
        isCorrect: true,
        correctIndex: q.correctIndex,
        explanation: q.explanation,
        unityRainTriggered,
        matchEnded: true,
        me: this._buildPlayerSnapshot(player, room.players.size)
      };
    }

    return {
      ok: true,
      isCorrect: true,
      correctIndex: q.correctIndex,
      explanation: q.explanation,
      unityRainTriggered,
      chestCount: 3,
      me: this._buildPlayerSnapshot(player, room.players.size)
    };
  }

  nextQuestion(room, playerId) {
    if (room.phase !== 'playing') {
      return { error: 'Trận đấu đã kết thúc.' };
    }
    const player = room.players.get(playerId);
    if (!player) return { error: 'Không tìm thấy người chơi.' };
    if (player.turnState !== 'cooldown_wrong') {
      return { error: 'Lượt hiện tại không ở trạng thái chờ câu mới.' };
    }
    if (Date.now() < player.wrongUntil - 250) {
      return { error: 'Vui lòng chờ hết thời gian hiển thị đáp án.' };
    }

    const nextQ = this._advancePlayerQuestion(room, player);
    player.turnState = 'answering';
    player.wrongUntil = 0;
    this._touch(room);
    return {
      ok: true,
      question: this._sanitizeQuestion(nextQ),
      me: this._buildPlayerSnapshot(player, room.players.size)
    };
  }

  _buildChestDefinition(type, room, player) {
    const hasAnyOpponent = Array.from(room.players.values()).some(
      (o) => o.playerId !== player.playerId
    );
    const hasRichOpponent = Array.from(room.players.values()).some(
      (o) => o.playerId !== player.playerId && o.gold > 0
    );
    const elapsedMs = Date.now() - (room.matchStartTime || Date.now());

    switch (type) {
      case 'gold_small': {
        const amount = Math.random() < 0.5 ? 120 : 180;
        return {
          type: 'gold_small',
          icon: '💰',
          title: 'Túi Vàng',
          subtitle: `+${amount} Vàng`,
          amount,
          requiresTarget: false
        };
      }
      case 'gold_big': {
        const amount = Math.random() < 0.5 ? 300 : 450;
        return {
          type: 'gold_big',
          icon: '👑',
          title: 'Rương Châu Báu',
          subtitle: `+${amount} Vàng`,
          amount,
          requiresTarget: false
        };
      }
      case 'double':
        return {
          type: 'double',
          icon: '✨',
          title: 'Nhân Đôi Vàng',
          subtitle: 'x2 số Vàng hiện có',
          requiresTarget: false
        };
      case 'triple':
        return {
          type: 'triple',
          icon: '💎',
          title: 'Đại Kho Báu x3',
          subtitle: 'x3 số Vàng hiện có',
          requiresTarget: false
        };
      case 'shield':
        if (player.shield >= 1) {
          return {
            type: 'gold_big',
            icon: '👑',
            title: 'Rương Châu Báu',
            subtitle: '+250 Vàng',
            amount: 250,
            requiresTarget: false
          };
        }
        return {
          type: 'shield',
          icon: '🛡️',
          title: 'Khiên Bảo Hộ',
          subtitle: 'Chặn 1 lần Cướp/Hoán đổi +100 Vàng',
          amount: 100,
          requiresTarget: false
        };
      case 'unity_gift':
        return {
          type: 'unity_gift',
          icon: '🤝',
          title: 'Kho Báu Sẻ Chia',
          subtitle: '+220 Vàng & tặng bạn +120 Vàng',
          amount: 220,
          giftAmount: 120,
          requiresTarget: false
        };
      case 'trap_flat':
        return {
          type: 'trap_flat',
          icon: '💣',
          title: 'Bẫy Sập Kho Báu',
          subtitle: '-120 Vàng',
          amount: 120,
          isPenalty: true,
          requiresTarget: false
        };
      case 'lose15':
      case 'lose25':
        if (player.gold < 120) {
          return {
            type: 'trap_flat',
            icon: '💣',
            title: 'Bẫy Sập Kho Báu',
            subtitle: '-120 Vàng',
            amount: 120,
            isPenalty: true,
            requiresTarget: false
          };
        }
        return {
          type: 'lose25',
          icon: '🌪️',
          title: 'Sóng Gió Thử Thách',
          subtitle: '-25% Vàng hiện có',
          isPenalty: true,
          requiresTarget: false
        };
      case 'lose50':
        if (player.gold < 200) {
          return {
            type: 'trap_flat',
            icon: '💣',
            title: 'Bẫy Sập Kho Báu',
            subtitle: '-120 Vàng',
            amount: 120,
            isPenalty: true,
            requiresTarget: false
          };
        }
        return {
          type: 'lose50',
          icon: '💀',
          title: 'Bão Lớn Mất Nửa',
          subtitle: '-50% Vàng hiện có',
          isPenalty: true,
          requiresTarget: false
        };
      case 'steal25':
        if (!hasRichOpponent) {
          return {
            type: 'gold_big',
            icon: '👑',
            title: 'Rương Châu Báu',
            subtitle: '+250 Vàng',
            amount: 250,
            requiresTarget: false
          };
        }
        return {
          type: 'steal25',
          icon: '🥷',
          title: 'Đột Kích 25%',
          subtitle: 'Cướp 25% Vàng từ 1 đối thủ!',
          requiresTarget: true
        };
      case 'swap':
        if (elapsedMs < SWAP_UNLOCK_ELAPSED_MS || !hasAnyOpponent) {
          return {
            type: 'gold_big',
            icon: '👑',
            title: 'Rương Châu Báu',
            subtitle: '+350 Vàng',
            amount: 350,
            requiresTarget: false
          };
        }
        return {
          type: 'swap',
          icon: '🔄',
          title: 'Hoán Đổi Vận Mệnh',
          subtitle: 'Đổi điểm với bất kỳ đối thủ nào!',
          requiresTarget: true
        };
      default:
        return {
          type: 'gold_small',
          icon: '💰',
          title: 'Túi Vàng',
          subtitle: '+150 Vàng',
          amount: 150,
          requiresTarget: false
        };
    }
  }

  _generateThreeChests(room, player) {
    const weights = [
      { type: 'gold_small', weight: 20 },
      { type: 'gold_big', weight: 14 },
      { type: 'double', weight: 10 },
      { type: 'triple', weight: 4 },
      { type: 'shield', weight: 8 },
      { type: 'unity_gift', weight: 6 },
      { type: 'steal25', weight: 10 },
      { type: 'swap', weight: 10 },
      { type: 'trap_flat', weight: 7 },
      { type: 'lose25', weight: 7 },
      { type: 'lose50', weight: 4 }
    ];

    const chests = [];
    const usedTypes = new Set();
    let guard = 0;
    while (chests.length < 3 && guard < 40) {
      guard += 1;
      const candidateType = pickWeighted(weights);
      const def = this._buildChestDefinition(candidateType, room, player);
      if (!usedTypes.has(def.type) || guard > 25) {
        usedTypes.add(def.type);
        chests.push(def);
      }
    }
    return chests;
  }

  applyChestEffect(room, player, chest) {
    let message = '';
    switch (chest.type) {
      case 'gold_small':
      case 'gold_big': {
        player.gold += chest.amount;
        message = `${player.avatar} ${player.name} mở ${chest.title} nhận +${chest.amount} Vàng!`;
        break;
      }
      case 'double': {
        const gain = player.gold < 125 ? 250 : Math.min(4000, player.gold);
        player.gold += gain;
        message = `${player.avatar} ${player.name} trúng NHÂN ĐÔI VÀNG (+${gain} 🪙)!`;
        break;
      }
      case 'triple': {
        const gain = player.gold < 150 ? 400 : Math.min(5000, player.gold * 2);
        player.gold += gain;
        message = `${player.avatar} ${player.name} bùng nổ ĐẠI KHO BÁU x3 (+${gain} 🪙)!`;
        break;
      }
      case 'shield': {
        player.shield = 1;
        player.gold += chest.amount;
        message = `${player.avatar} ${player.name} nhặt được KHIÊN BẢO HỘ 🛡️ (+${chest.amount} 🪙)!`;
        break;
      }
      case 'unity_gift': {
        player.gold += chest.amount;
        const others = Array.from(room.players.values()).filter(
          (o) => o.playerId !== player.playerId
        );
        if (others.length > 0) {
          const lucky = others[Math.floor(Math.random() * others.length)];
          lucky.gold += chest.giftAmount;
          if (lucky.connected && lucky.socketId) {
            this.io.to(lucky.socketId).emit('player:toast', {
              kind: 'gift',
              message: `🤝 ${player.name} mở Kho Báu Sẻ Chia và tặng bạn +${chest.giftAmount} Vàng!`
            });
          }
          message = `${player.avatar} ${player.name} mở Kho Báu Sẻ Chia (+${chest.amount} 🪙) và tặng ${lucky.name} +${chest.giftAmount} 🪙!`;
        } else {
          message = `${player.avatar} ${player.name} mở Kho Báu Sẻ Chia nhận +${chest.amount} 🪙!`;
        }
        break;
      }
      case 'trap_flat': {
        const lost = Math.min(player.gold, chest.amount || 120);
        player.gold = Math.max(0, player.gold - lost);
        message =
          lost > 0
            ? `${player.avatar} ${player.name} dẫm phải Bẫy Sập Kho Báu, mất -${lost} 🪙!`
            : `${player.avatar} ${player.name} mở trúng Bẫy Sập nhưng túi đang trống (0 🪙)!`;
        break;
      }
      case 'lose15':
      case 'lose25': {
        const pct = chest.type === 'lose15' ? 0.15 : 0.25;
        const lost = player.gold > 0 ? Math.min(player.gold, Math.max(1, Math.round(player.gold * pct))) : 0;
        player.gold = Math.max(0, player.gold - lost);
        message =
          lost > 0
            ? `${player.avatar} ${player.name} gặp Sóng Gió Thử Thách, hao hụt -${lost} 🪙 (-${Math.round(pct * 100)}%)!`
            : `${player.avatar} ${player.name} gặp Sóng Gió nhưng đang có 0 🪙!`;
        break;
      }
      case 'lose50': {
        const lost = player.gold > 0 ? Math.min(player.gold, Math.max(1, Math.round(player.gold * 0.5))) : 0;
        player.gold = Math.max(0, player.gold - lost);
        message =
          lost > 0
            ? `${player.avatar} ${player.name} trúng BÃO LỚN MẤT NỬA, bay mất -${lost} 🪙 (-50%)!`
            : `${player.avatar} ${player.name} trúng Bão Lớn nhưng đang có 0 🪙!`;
        break;
      }
      default:
        break;
    }

    if (message) {
      this._pushEvent(room, {
        type: chest.type,
        icon: chest.icon,
        text: message
      });
    }
    return message;
  }

  _buildTargetList(room, attacker, actionType = 'steal25') {
    return Array.from(room.players.values())
      .filter((o) => {
        if (o.playerId === attacker.playerId) return false;
        return actionType === 'swap' ? true : o.gold > 0;
      })
      .sort((a, b) => b.gold - a.gold)
      .map((o) => ({
        playerId: o.playerId,
        name: o.name,
        avatar: o.avatar,
        gold: o.gold
        // Không lộ shield cho kẻ tấn công!
      }));
  }

  pickChest(room, playerId, chestIndex) {
    if (room.phase !== 'playing') {
      return { error: 'Trận đấu đã kết thúc.' };
    }
    const player = room.players.get(playerId);
    if (!player) return { error: 'Không tìm thấy người chơi.' };
    if (player.turnState !== 'picking_chest' || !Array.isArray(player.pendingChests)) {
      return { error: 'Bạn không ở lượt mở rương.' };
    }
    if (!Number.isInteger(chestIndex) || chestIndex < 0 || chestIndex > 2) {
      return { error: 'Lựa chọn rương không hợp lệ.' };
    }

    this._touch(room);
    player.chestsOpened += 1;
    room.totalChestsOpened += 1;

    const allChests = player.pendingChests;
    const chosenChest = allChests[chestIndex];

    // Nếu rương yêu cầu chọn mục tiêu (steal25 / swap)
    if (chosenChest.requiresTarget) {
      const targets = this._buildTargetList(room, player, chosenChest.type);
      if (targets.length === 0) {
        // Không còn ai có vàng vào thời điểm bấm -> thưởng bù +200 vàng
        const fallback = {
          type: 'gold_big',
          icon: '👑',
          title: 'Kho Báu Bổ Sung',
          subtitle: '+200 Vàng',
          amount: 200,
          requiresTarget: false
        };
        this.applyChestEffect(room, player, fallback);
        player.pendingChests = null;
        player.pendingAction = null;
        const nextQ = this._advancePlayerQuestion(room, player);
        player.turnState = 'answering';
        this._recomputeRanks(room);
        this.emitHostLiveUpdate(room);
        const matchEnded = this._checkGoldGoalReached(room);
        return {
          ok: true,
          requiresTarget: false,
          chosenIndex: chestIndex,
          chosenChest: fallback,
          allChests,
          matchEnded,
          nextQuestion: this._sanitizeQuestion(nextQ),
          me: this._buildPlayerSnapshot(player, room.players.size)
        };
      }

      player.turnState = 'picking_target';
      player.pendingAction = {
        chosenIndex: chestIndex,
        chosenChest,
        allChests
      };
      return {
        ok: true,
        requiresTarget: true,
        chosenIndex: chestIndex,
        chosenChest,
        allChests,
        targets,
        me: this._buildPlayerSnapshot(player, room.players.size)
      };
    }

    // Rương thông thường
    const summaryText = this.applyChestEffect(room, player, chosenChest);
    player.pendingChests = null;
    player.pendingAction = null;
    const nextQ = this._advancePlayerQuestion(room, player);
    player.turnState = 'answering';

    this._recomputeRanks(room);
    this.emitHostLiveUpdate(room);
    const matchEnded = this._checkGoldGoalReached(room);

    return {
      ok: true,
      requiresTarget: false,
      chosenIndex: chestIndex,
      chosenChest,
      allChests,
      summaryText,
      matchEnded,
      nextQuestion: this._sanitizeQuestion(nextQ),
      me: this._buildPlayerSnapshot(player, room.players.size)
    };
  }

  resolveTargetAction(room, player, actionChest, targetPlayerId) {
    const target = room.players.get(targetPlayerId);
    const invalidTarget =
      !target ||
      target.playerId === player.playerId ||
      (actionChest.type !== 'swap' && target.gold <= 0);
    if (invalidTarget) {
      player.gold += 200;
      return {
        outcome: 'fallback',
        blockedByShield: false,
        deltaGold: 200,
        message: 'Mục tiêu không còn khả dụng, bạn nhận bù +200 Vàng!'
      };
    }

    if (target.shield >= 1) {
      target.shield = 0;
      target.blocksCount += 1;
      if (target.connected && target.socketId) {
        this.io.to(target.socketId).emit('player:toast', {
          kind: 'shield',
          message: `🛡️ Khiên của bạn vừa chặn đứng pha ${actionChest.type === 'swap' ? 'Hoán Đổi' : 'Đột Kích'} từ ${player.name}!`
        });
      }
      this._pushEvent(room, {
        type: 'shield_block',
        icon: '🛡️',
        text: `${target.avatar} ${target.name} dùng Khiên chặn đứng pha ${actionChest.type === 'swap' ? 'Hoán Đổi' : 'Cướp Vàng'} của ${player.name}!`
      });
      return {
        outcome: 'blocked',
        blockedByShield: true,
        targetName: target.name,
        deltaGold: 0,
        message: `🛡️ ${target.name} có Khiên Bảo Hộ! Pha tấn công bị chặn đứng!`
      };
    }

    if (actionChest.type === 'steal25') {
      const stolen = Math.max(1, Math.round(target.gold * 0.25));
      target.gold = Math.max(0, target.gold - stolen);
      player.gold += stolen;
      player.stealsCount += 1;

      if (target.connected && target.socketId) {
        this.io.to(target.socketId).emit('player:toast', {
          kind: 'danger',
          message: `🥷 ${player.name} vừa cướp ${stolen} Vàng (25%) của bạn!`
        });
      }
      this._pushEvent(room, {
        type: 'steal25',
        icon: '🥷',
        text: `${player.avatar} ${player.name} đột kích cướp ${stolen} 🪙 từ ${target.avatar} ${target.name}!`
      });
      return {
        outcome: 'stolen',
        blockedByShield: false,
        targetName: target.name,
        deltaGold: stolen,
        message: `🥷 Đột kích thành công! Bạn cướp được +${stolen} Vàng từ ${target.name}!`
      };
    }

    // swap
    const oldMyGold = player.gold;
    const oldTargetGold = target.gold;
    player.gold = oldTargetGold;
    target.gold = oldMyGold;
    player.stealsCount += 1;

    if (target.connected && target.socketId) {
      this.io.to(target.socketId).emit('player:toast', {
        kind: 'danger',
        message: `🔄 Chấn động! ${player.name} vừa HOÁN ĐỔI toàn bộ Vàng với bạn (${oldTargetGold} → ${oldMyGold} 🪙)!`
      });
    }
    this._pushEvent(room, {
      type: 'swap',
      icon: '🔄',
      text: `ĐỊA CHẤN! ${player.avatar} ${player.name} (${oldMyGold} 🪙) HOÁN ĐỔI toàn bộ Vàng với ${target.avatar} ${target.name} (${oldTargetGold} 🪙)!`
    });
    return {
      outcome: 'swapped',
      blockedByShield: false,
      targetName: target.name,
      deltaGold: oldTargetGold - oldMyGold,
      message: `🔄 Hoán đổi thành công với ${target.name}! Vàng của bạn thành ${player.gold} 🪙!`
    };
  }

  selectTarget(room, playerId, targetPlayerId) {
    if (room.phase !== 'playing') {
      return { error: 'Trận đấu đã kết thúc.' };
    }
    const player = room.players.get(playerId);
    if (!player) return { error: 'Không tìm thấy người chơi.' };
    if (player.turnState !== 'picking_target' || !player.pendingAction) {
      return { error: 'Bạn không ở lượt chọn mục tiêu.' };
    }

    this._touch(room);
    const { chosenChest, allChests } = player.pendingAction;
    const actionResult = this.resolveTargetAction(room, player, chosenChest, targetPlayerId);

    player.pendingChests = null;
    player.pendingAction = null;
    const nextQ = this._advancePlayerQuestion(room, player);
    player.turnState = 'answering';

    this._recomputeRanks(room);
    this.emitHostLiveUpdate(room);
    const matchEnded = this._checkGoldGoalReached(room);

    return {
      ok: true,
      actionResult,
      allChests,
      matchEnded,
      nextQuestion: this._sanitizeQuestion(nextQ),
      me: this._buildPlayerSnapshot(player, room.players.size)
    };
  }

  _checkGoldGoalReached(room) {
    if (room.phase !== 'playing') return false;
    const goal = room.settings.goldGoal || 0;
    if (goal <= 0) return false;
    for (const p of room.players.values()) {
      if (p.gold >= goal) {
        this.endGame(room, 'gold_goal', p);
        return true;
      }
    }
    return false;
  }

  endGame(room, reason = 'host_ended', winner = null) {
    if (room.phase === 'podium') return;
    this._clearRoomTimer(room);
    room.phase = 'podium';
    room.endReason = reason;
    this._touch(room);
    this._recomputeRanks(room);

    if (reason === 'gold_goal' && winner) {
      this._pushEvent(room, {
        type: 'gold_goal',
        icon: '🏆',
        text: `${winner.avatar} ${winner.name} đã chạm mốc ${room.settings.goldGoal} Vàng và về đích!`
      });
    }

    const hostPayload = this._buildHostPodiumPayload(room);
    if (room.hostSocketId) {
      this.io.to(room.hostSocketId).emit('game:phase', hostPayload);
    }
    for (const p of room.players.values()) {
      if (p.connected && p.socketId) {
        this.io.to(p.socketId).emit('game:phase', this._buildPlayerPodiumPayload(room, p));
      }
    }
  }

  _pushEvent(room, evt) {
    room.eventFeed.unshift({
      id: crypto.randomUUID(),
      at: Date.now(),
      ...evt
    });
    if (room.eventFeed.length > 25) {
      room.eventFeed.length = 25;
    }
  }

  _getSortedPlayers(room) {
    return Array.from(room.players.values()).sort((a, b) => {
      if (b.gold !== a.gold) return b.gold - a.gold;
      if (b.correctCount !== a.correctCount) return b.correctCount - a.correctCount;
      return b.chestsOpened - a.chestsOpened;
    });
  }

  _recomputeRanks(room) {
    const sorted = this._getSortedPlayers(room);
    sorted.forEach((p, idx) => {
      p.rank = idx + 1;
    });
  }

  _assignPlayerTitle(player) {
    if (player.rank === 1) return 'Vua Săn Kho Báu';
    if (player.rank === 2) return 'Thuyền Trưởng Tốc Độ';
    if (player.rank === 3) return 'Chiến Thần Săn Rương';
    if (player.blocksCount >= 1) return 'Lá Chắn Thép';
    if (player.stealsCount >= 2) return 'Bậc Thầy Đột Kích';
    if (player.bestStreak >= 4) return 'Ngọn Lửa Bất Diệt';
    if (player.correctCount >= 5) return 'Học Giả Uyên Bác';
    return 'Nhà Thám Hiểm Kiên Cường';
  }

  _buildPlayerSnapshot(player, totalPlayers) {
    return {
      playerId: player.playerId,
      name: player.name,
      avatar: player.avatar,
      gold: player.gold,
      shield: player.shield,
      streak: player.streak,
      bestStreak: player.bestStreak,
      correctCount: player.correctCount,
      answeredCount: player.answeredCount,
      chestsOpened: player.chestsOpened,
      rank: player.rank,
      totalPlayers
    };
  }

  _buildHostPlayingPayload(room) {
    const ranked = this._getSortedPlayers(room);
    return {
      phase: 'playing',
      pin: room.pin,
      settings: room.settings,
      serverNow: Date.now(),
      matchStartTime: room.matchStartTime,
      matchEndTime: room.matchEndTime,
      unityProgress: room.unityProgress,
      unityStep: room.unityStep,
      unityEventsTriggered: room.unityEventsTriggered,
      totalPlayers: ranked.length,
      leaderboard: ranked.slice(0, 10).map((p) => ({
        playerId: p.playerId,
        name: p.name,
        avatar: p.avatar,
        gold: p.gold,
        shield: p.shield,
        streak: p.streak,
        rank: p.rank,
        correctCount: p.correctCount,
        connected: p.connected
      })),
      eventFeed: room.eventFeed.slice(0, 12)
    };
  }

  _buildPlayerPlayingPayload(room, player) {
    const base = {
      phase: 'playing',
      pin: room.pin,
      settings: room.settings,
      serverNow: Date.now(),
      matchStartTime: room.matchStartTime,
      matchEndTime: room.matchEndTime,
      turnState: player.turnState,
      me: this._buildPlayerSnapshot(player, room.players.size)
    };

    if (player.turnState === 'answering') {
      base.currentQuestion = this._sanitizeQuestion(this._getCurrentQuestion(room, player));
    } else if (player.turnState === 'cooldown_wrong') {
      base.wrongUntil = player.wrongUntil;
      base.lastFeedback = player.lastFeedback;
    } else if (player.turnState === 'picking_chest') {
      // Không gửi nội dung bên trong pendingChests trước khi người chơi bấm chọn!
      base.chestCount = 3;
    } else if (player.turnState === 'picking_target' && player.pendingAction) {
      base.chosenChest = player.pendingAction.chosenChest;
      base.targets = this._buildTargetList(room, player, player.pendingAction.chosenChest.type);
    }
    return base;
  }

  _buildHostPodiumPayload(room) {
    const ranked = this._getSortedPlayers(room);
    const rankings = ranked.map((p) => ({
      playerId: p.playerId,
      name: p.name,
      avatar: p.avatar,
      gold: p.gold,
      correctCount: p.correctCount,
      answeredCount: p.answeredCount,
      chestsOpened: p.chestsOpened,
      stealsCount: p.stealsCount,
      blocksCount: p.blocksCount,
      bestStreak: p.bestStreak,
      rank: p.rank,
      title: this._assignPlayerTitle(p)
    }));

    let totalGold = 0;
    let totalAnswered = 0;
    let totalCorrect = 0;
    for (const p of ranked) {
      totalGold += p.gold;
      totalAnswered += p.answeredCount;
      totalCorrect += p.correctCount;
    }

    const allStats = Array.from(room.questionStats.values()).map((s) => ({
      ...s,
      accuracyPercent: s.answered > 0 ? Math.round((s.correct / s.answered) * 100) : null
    }));

    const answeredStats = allStats.filter((s) => s.answered > 0);
    const questionReview = (answeredStats.length > 0 ? answeredStats : allStats.slice(0, 10)).sort(
      (a, b) => {
        if (b.wrong !== a.wrong) return b.wrong - a.wrong;
        const accA = a.accuracyPercent === null ? 101 : a.accuracyPercent;
        const accB = b.accuracyPercent === null ? 101 : b.accuracyPercent;
        if (accA !== accB) return accA - accB;
        return a.id - b.id;
      }
    );

    return {
      phase: 'podium',
      endReason: room.endReason,
      podium: rankings.slice(0, 3),
      rankings,
      summary: {
        totalPlayers: ranked.length,
        totalGold,
        totalChests: room.totalChestsOpened,
        unityEventsTriggered: room.unityEventsTriggered,
        classAccuracyPercent: totalAnswered > 0 ? Math.round((totalCorrect / totalAnswered) * 100) : 0
      },
      questionReview
    };
  }

  _buildPlayerPodiumPayload(room, player) {
    const ranked = this._getSortedPlayers(room);
    return {
      phase: 'podium',
      endReason: room.endReason,
      podium: ranked.slice(0, 3).map((p) => ({
        name: p.name,
        avatar: p.avatar,
        gold: p.gold,
        rank: p.rank,
        title: this._assignPlayerTitle(p)
      })),
      me: {
        ...this._buildPlayerSnapshot(player, ranked.length),
        title: this._assignPlayerTitle(player)
      }
    };
  }

  emitLobbyUpdate(room) {
    const players = Array.from(room.players.values()).map((p) => ({
      playerId: p.playerId,
      name: p.name,
      avatar: p.avatar,
      connected: p.connected,
      gold: p.gold
    }));
    const payload = {
      pin: room.pin,
      settings: room.settings,
      questionSource: room.questionSource,
      availableFilters: getAvailableFilters(room.questionBank),
      players,
      totalPlayers: players.length
    };
    if (room.hostSocketId) {
      this.io.to(room.hostSocketId).emit('lobby:update', payload);
    }
    for (const p of room.players.values()) {
      if (p.connected && p.socketId) {
        this.io.to(p.socketId).emit('lobby:update', {
          pin: room.pin,
          roomTitle: room.settings.roomTitle || '',
          showMemes: room.settings.showMemes !== false,
          totalPlayers: players.length
        });
      }
    }
  }

  _flushHostLiveUpdate(room) {
    if (room.liveUpdateTimer) {
      clearTimeout(room.liveUpdateTimer);
      room.liveUpdateTimer = null;
    }
    if (room.phase !== 'playing') return;
    room.lastLiveUpdateAt = Date.now();
    this._recomputeRanks(room);
    const hostPayload = this._buildHostPlayingPayload(room);
    if (room.hostSocketId) {
      this.io.to(room.hostSocketId).emit('host:liveUpdate', hostPayload);
    }
    for (const p of room.players.values()) {
      if (p.connected && p.socketId) {
        this.io.to(p.socketId).emit('player:rankUpdate', this._buildPlayerSnapshot(p, room.players.size));
      }
    }
  }

  emitHostLiveUpdate(room) {
    if (room.phase !== 'playing') return;
    this._recomputeRanks(room);
    const elapsed = Date.now() - (room.lastLiveUpdateAt || 0);
    if (elapsed >= LIVE_UPDATE_THROTTLE_MS && !room.liveUpdateTimer) {
      this._flushHostLiveUpdate(room);
      return;
    }
    if (!room.liveUpdateTimer) {
      const waitMs = Math.max(16, LIVE_UPDATE_THROTTLE_MS - elapsed);
      room.liveUpdateTimer = setTimeout(() => {
        this._flushHostLiveUpdate(room);
      }, waitMs);
    }
  }

  buildHostState(room) {
    const base = {
      pin: room.pin,
      hostToken: room.hostToken,
      phase: room.phase,
      settings: room.settings,
      questionSource: room.questionSource,
      availableFilters: getAvailableFilters(room.questionBank),
      players: Array.from(room.players.values()).map((p) => ({
        playerId: p.playerId,
        name: p.name,
        avatar: p.avatar,
        connected: p.connected,
        gold: p.gold,
        rank: p.rank
      }))
    };

    if (room.phase === 'countdown') {
      return {
        ...base,
        phasePayload: {
          phase: 'countdown',
          durationMs: COUNTDOWN_MS,
          settings: room.settings
        }
      };
    }
    if (room.phase === 'playing') {
      return { ...base, phasePayload: this._buildHostPlayingPayload(room) };
    }
    if (room.phase === 'podium') {
      return { ...base, phasePayload: this._buildHostPodiumPayload(room) };
    }
    return base;
  }

  buildPlayerState(room, player) {
    const base = {
      pin: room.pin,
      phase: room.phase,
      roomTitle: room.settings.roomTitle || '',
      showMemes: room.settings.showMemes !== false,
      me: this._buildPlayerSnapshot(player, room.players.size),
      totalPlayers: room.players.size
    };

    if (room.phase === 'countdown') {
      return {
        ...base,
        phasePayload: {
          phase: 'countdown',
          durationMs: COUNTDOWN_MS,
          me: base.me
        }
      };
    }
    if (room.phase === 'playing') {
      return { ...base, phasePayload: this._buildPlayerPlayingPayload(room, player) };
    }
    if (room.phase === 'podium') {
      return { ...base, phasePayload: this._buildPlayerPodiumPayload(room, player) };
    }
    return base;
  }
}

module.exports = {
  GameManager,
  ALLOWED_AVATARS: Array.from(ALLOWED_AVATARS)
};
