'use strict';

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const express = require('express');
const { Server } = require('socket.io');
const QRCode = require('qrcode');
const { GameManager } = require('./src/gameManager');
const { parseQuestionsTxt, SAMPLE_TXT_TEMPLATE } = require('./src/questions');

const FAVICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="18" fill="#2563eb"/><rect x="12" y="22" width="40" height="28" rx="7" fill="#b45309" stroke="#1e293b" stroke-width="4"/><rect x="12" y="22" width="40" height="12" rx="5" fill="#f59e0b" stroke="#1e293b" stroke-width="4"/><rect x="27" y="29" width="10" height="10" rx="3" fill="#fde047" stroke="#1e293b" stroke-width="3"/></svg>';

function loadDotEnvIfPresent() {
  const envPath = path.join(__dirname, '.env');
  if (!fs.existsSync(envPath)) return;
  const lines = fs.readFileSync(envPath, 'utf8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!(key in process.env)) {
      process.env[key] = val;
    }
  }
}

loadDotEnvIfPresent();

function loadDefaultBankFromEnv(customPath) {
  const targetPath = customPath !== undefined ? customPath : process.env.DEFAULT_QUESTIONS_FILE || '';
  if (!targetPath) return null;
  const resolved = path.isAbsolute(targetPath) ? targetPath : path.resolve(__dirname, targetPath);
  if (!fs.existsSync(resolved)) {
    console.warn(`[WARN] DEFAULT_QUESTIONS_FILE không tồn tại: ${resolved}`);
    return null;
  }
  const raw = fs.readFileSync(resolved, 'utf8');
  const parsed = parseQuestionsTxt(raw);
  if (parsed.error) {
    console.warn(`[WARN] Không thể đọc DEFAULT_QUESTIONS_FILE: ${parsed.error}`);
    return null;
  }
  return {
    fileName: path.basename(resolved),
    questions: parsed.questions,
    stats: parsed.stats
  };
}

function getLanIp() {
  const nets = os.networkInterfaces();
  for (const ifaceList of Object.values(nets)) {
    if (!ifaceList) continue;
    for (const iface of ifaceList) {
      if (iface.family === 'IPv4' && !iface.internal) {
        return iface.address;
      }
    }
  }
  return '127.0.0.1';
}

function createAppServer(options = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  const server = http.createServer(app);
  const io = new Server(server, {
    cors: { origin: '*' },
    transports: ['websocket', 'polling'],
    pingInterval: 20000,
    pingTimeout: 25000,
    maxHttpBufferSize: 2 * 1024 * 1024 // 2 MB cho upload file .txt
  });

  const defaultBank =
    options.defaultBank !== undefined
      ? options.defaultBank
      : loadDefaultBankFromEnv(options.defaultQuestionsFile);
  const gameManager = new GameManager(io, { defaultBank });
  const hostKeyRequired = options.hostKey !== undefined ? options.hostKey : process.env.HOST_KEY || '';
  const publicUrlEnv = options.publicUrl !== undefined ? options.publicUrl : process.env.PUBLIC_URL || '';

  const publicDir = path.join(__dirname, 'public');
  app.use(
    express.static(publicDir, {
      setHeaders: (res, filePath) => {
        if (filePath.includes(`${path.sep}memes${path.sep}`)) {
          res.setHeader('Cache-Control', 'public, max-age=86400');
        } else {
          res.setHeader('Cache-Control', 'no-cache, must-revalidate');
        }
      }
    })
  );

  app.get('/host', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(path.join(publicDir, 'host.html'));
  });

  app.get('/', (_req, res) => {
    res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  app.get('/favicon.ico', (_req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.status(200).send(FAVICON_SVG);
  });

  app.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      mode: 'gold-quest-txt',
      uptimeSec: Math.round(process.uptime()),
      activeRooms: gameManager.rooms.size
    });
  });

  app.get('/api/server-info', (_req, res) => {
    const addr = server.address();
    const activePort = addr && typeof addr === 'object' ? addr.port : Number(process.env.PORT || 5002);
    res.json({
      port: activePort,
      lanIp: getLanIp(),
      publicUrl: publicUrlEnv || null,
      requiresHostKey: Boolean(hostKeyRequired),
      hasDefaultBank: Boolean(defaultBank)
    });
  });

  app.get('/api/sample-txt', (_req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="mau-cau-hoi.txt"');
    res.send('\uFEFF' + SAMPLE_TXT_TEMPLATE);
  });

  app.get('/api/qr', async (req, res) => {
    const text = typeof req.query.text === 'string' ? req.query.text.trim() : '';
    if (!text || text.length > 512) {
      return res.status(400).json({ error: 'Tham số text không hợp lệ.' });
    }
    try {
      const dataUrl = await QRCode.toDataURL(text, {
        width: 360,
        margin: 2,
        color: {
          dark: '#06181d',
          light: '#ffffff'
        }
      });
      res.json({ dataUrl });
    } catch (_err) {
      res.status(500).json({ error: 'Không thể tạo mã QR.' });
    }
  });

  io.on('connection', (socket) => {
    // --- HOST EVENTS ---
    socket.on('host:create', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      if (hostKeyRequired && payload.hostKey !== hostKeyRequired) {
        return reply({ error: 'Mã bảo vệ Host (HOST_KEY) không chính xác.' });
      }
      const room = gameManager.createRoom(socket.id);
      return reply({ ok: true, state: gameManager.buildHostState(room) });
    });

    socket.on('host:resume', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const res = gameManager.resumeHost(payload.pin, payload.hostToken, socket.id);
      if (res.error) return reply({ error: res.error });
      return reply({ ok: true, state: res.state });
    });

    socket.on('host:uploadQuestions', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const auth = gameManager.assertHost(payload.pin, payload.hostToken, socket.id);
      if (auth.error) return reply({ error: auth.error });
      const res = gameManager.loadQuestionsFromTxt(auth.room, payload.fileName, payload.content);
      if (res.error) return reply({ error: res.error });
      return reply(res);
    });

    socket.on('host:updateSettings', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const auth = gameManager.assertHost(payload.pin, payload.hostToken, socket.id);
      if (auth.error) return reply({ error: auth.error });
      const res = gameManager.updateSettings(auth.room, payload.settings);
      if (res.error) return reply({ error: res.error });
      return reply({ ok: true, settings: res.settings });
    });

    socket.on('host:kickPlayer', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const auth = gameManager.assertHost(payload.pin, payload.hostToken, socket.id);
      if (auth.error) return reply({ error: auth.error });
      const kicked = gameManager.kickPlayer(auth.room, payload.playerId);
      return reply({ ok: kicked });
    });

    socket.on('host:startGame', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const auth = gameManager.assertHost(payload.pin, payload.hostToken, socket.id);
      if (auth.error) return reply({ error: auth.error });
      const res = gameManager.startGame(auth.room);
      if (res.error) return reply({ error: res.error });
      return reply({ ok: true });
    });

    socket.on('host:endGame', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const auth = gameManager.assertHost(payload.pin, payload.hostToken, socket.id);
      if (auth.error) return reply({ error: auth.error });
      gameManager.endGame(auth.room, 'host_ended');
      return reply({ ok: true });
    });

    socket.on('host:resetLobby', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const auth = gameManager.assertHost(payload.pin, payload.hostToken, socket.id);
      if (auth.error) return reply({ error: auth.error });
      gameManager.resetToLobby(auth.room);
      return reply({ ok: true });
    });

    // --- PLAYER EVENTS ---
    socket.on('player:join', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const res = gameManager.joinPlayer(
        payload.pin,
        payload.name,
        payload.avatar,
        payload.playerId,
        socket.id
      );
      if (res.error) return reply({ error: res.error });
      return reply({ ok: true, state: gameManager.buildPlayerState(res.room, res.player) });
    });

    socket.on('player:reconnect', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const res = gameManager.reconnectPlayer(payload.pin, payload.playerId, socket.id);
      if (res.error) return reply({ error: res.error });
      return reply({ ok: true, state: gameManager.buildPlayerState(res.room, res.player) });
    });

    socket.on('player:answer', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const room = gameManager.getRoom(payload.pin);
      if (!room) return reply({ error: 'Phòng không tồn tại.' });
      const res = gameManager.submitAnswer(room, payload.playerId, payload.optionIndex);
      if (res.error) return reply({ error: res.error });
      return reply(res);
    });

    socket.on('player:nextQuestion', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const room = gameManager.getRoom(payload.pin);
      if (!room) return reply({ error: 'Phòng không tồn tại.' });
      const res = gameManager.nextQuestion(room, payload.playerId);
      if (res.error) return reply({ error: res.error });
      return reply(res);
    });

    socket.on('player:pickChest', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const room = gameManager.getRoom(payload.pin);
      if (!room) return reply({ error: 'Phòng không tồn tại.' });
      const res = gameManager.pickChest(room, payload.playerId, payload.chestIndex);
      if (res.error) return reply({ error: res.error });
      return reply(res);
    });

    socket.on('player:selectTarget', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const room = gameManager.getRoom(payload.pin);
      if (!room) return reply({ error: 'Phòng không tồn tại.' });
      const res = gameManager.selectTarget(room, payload.playerId, payload.targetPlayerId);
      if (res.error) return reply({ error: res.error });
      return reply(res);
    });

    socket.on('player:lobbyReact', (payload = {}, cb) => {
      const reply = typeof cb === 'function' ? cb : () => {};
      const room = gameManager.getRoom(payload.pin);
      if (!room) return reply({ error: 'Phòng không tồn tại.' });
      const res = gameManager.sendLobbyReaction(room, payload.playerId, payload.emoji);
      if (res.error) return reply({ error: res.error });
      return reply(res);
    });

    socket.on('disconnect', () => {
      gameManager.handleDisconnect(socket.id);
    });
  });

  return { app, server, io, gameManager };
}

if (require.main === module) {
  const PORT = Number(process.env.PORT || 5002);
  const { server, io, gameManager } = createAppServer();

  server.listen(PORT, '0.0.0.0', () => {
    const lanIp = getLanIp();
    console.log('====================================================');
    console.log('  GOLD QUEST — Server ready!');
    console.log(`  • Local Player : http://localhost:${PORT}`);
    console.log(`  • Local Host   : http://localhost:${PORT}/host`);
    console.log(`  • Mạng LAN     : http://${lanIp}:${PORT}`);
    if (process.env.PUBLIC_URL) {
      console.log(`  • Public URL   : ${process.env.PUBLIC_URL}`);
    }
    console.log('====================================================');
  });

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    gameManager.destroy();
    io.close(() => {
      server.close(() => process.exit(0));
    });
    const forceExit = setTimeout(() => process.exit(0), 3000);
    if (typeof forceExit.unref === 'function') forceExit.unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

module.exports = { createAppServer, getLanIp };
