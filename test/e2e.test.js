'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { io: createClient } = require('socket.io-client');
const { createAppServer } = require('../server');
const { parseQuestionsTxt, SAMPLE_TXT_TEMPLATE } = require('../src/questions');

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting ack for ${event}`)), 8000);
    socket.emit(event, payload, (res) => {
      clearTimeout(timer);
      resolve(res);
    });
  });
}

function waitForPhase(socket, targetPhase, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off('game:phase', handler);
      reject(new Error(`Timeout waiting for phase: ${targetPhase}`));
    }, timeoutMs);

    function handler(payload) {
      if (payload && payload.phase === targetPhase) {
        clearTimeout(timer);
        socket.off('game:phase', handler);
        resolve(payload);
      }
    }
    socket.on('game:phase', handler);
  });
}

async function runTests() {
  // 0. Test parseQuestionsTxt against real 20Q & 100Q files + sample + inline + invalid
  const sample20 = path.resolve(__dirname, '../sample-questions/Bo_20_cau_hoi_HCM-3W-T5.txt');
  const sample100 = path.resolve(__dirname, '../sample-questions/Bo_100_cau_hoi_HCM-3W-T5.txt');
  const txt20Path = fs.existsSync(sample20)
    ? sample20
    : path.resolve(__dirname, '../../Bộ 20 câu hỏi trắc nghiệm HCM-3W-T5.txt');
  const txt100Path = fs.existsSync(sample100)
    ? sample100
    : path.resolve(__dirname, '../../Bộ 100 câu hỏi trắc nghiệm HCM-3W-T5.txt');

  const raw20 = fs.readFileSync(txt20Path, 'utf8');
  const parsed20 = parseQuestionsTxt(raw20);
  assert.equal(parsed20.error, undefined, `Parse 20Q failed: ${parsed20.error}`);
  assert.equal(parsed20.stats.total, 20);
  assert.equal(parsed20.stats.theory, 10);
  assert.equal(parsed20.stats.application, 10);
  assert.equal(parsed20.questions[0].correctIndex, 0); // Q1: A
  assert.equal(parsed20.questions[1].correctIndex, 2); // Q2: C

  const raw100 = fs.readFileSync(txt100Path, 'utf8');
  const parsed100 = parseQuestionsTxt(raw100);
  assert.equal(parsed100.error, undefined, `Parse 100Q failed: ${parsed100.error}`);
  assert.equal(parsed100.stats.total, 100);
  assert.equal(parsed100.stats.theory, 50);
  assert.equal(parsed100.stats.application, 50);

  const parsedSample = parseQuestionsTxt(SAMPLE_TXT_TEMPLATE);
  assert.equal(parsedSample.error, undefined, `Parse sample failed: ${parsedSample.error}`);
  assert.equal(parsedSample.stats.total, 3);
  assert.equal(parsedSample.questions[0].correctIndex, 0);
  assert.equal(parsedSample.questions[1].correctIndex, 1); // *B.
  assert.equal(parsedSample.questions[2].correctIndex, 1); // Đáp án: B

  const invalidRes = parseQuestionsTxt('Nội dung không có câu hỏi nào');
  assert.ok(invalidRes.error, 'Invalid text must return error');
  console.log('[PASS] 0. TXT parser verified on 20Q file, 100Q file, sample template, and error case');

  const QUESTION_BY_ID = new Map(parsed100.questions.map((q) => [q.id, q]));
  const findCorrectIndexForShuffled = (clientQ) => {
    const canonical = QUESTION_BY_ID.get(clientQ.id);
    const correctText = canonical.options[canonical.correctIndex];
    const idx = clientQ.options.indexOf(correctText);
    assert.ok(idx >= 0 && idx <= 3, `Correct option missing for Q${clientQ.id}`);
    return idx;
  };

  const { server, io, gameManager } = createAppServer({ hostKey: '' });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  console.log(`[TEST] Server started at ${baseUrl}`);

  const sockets = [];
  const connectClient = () =>
    new Promise((resolve, reject) => {
      const s = createClient(baseUrl, { transports: ['websocket'] });
      sockets.push(s);
      s.once('connect', () => resolve(s));
      s.once('connect_error', reject);
    });

  try {
    // 1. Check HTTP endpoints including /api/sample-txt
    for (const ep of [
      '/',
      '/host',
      '/favicon.ico',
      '/js/memes.js',
      '/memes/correct-cinema.jpg',
      '/memes/wrong-thisisfine.jpg',
      '/health',
      '/api/server-info',
      '/api/sample-txt',
      `/api/qr?text=${encodeURIComponent(baseUrl)}`
    ]) {
      const res = await fetch(`${baseUrl}${ep}`);
      assert.equal(res.status, 200, `Expected 200 for ${ep}, got ${res.status}`);
    }
    const infoJson = await (await fetch(`${baseUrl}/api/server-info`)).json();
    assert.equal(infoJson.hasDefaultBank, false);
    console.log('[PASS] 1. HTTP endpoints (/, /host, /health, /api/server-info, /api/sample-txt, /api/qr)');

    // 2. Host creates room & confirm startGame blocked before TXT upload
    const host = await connectClient();
    const createRes = await emitAck(host, 'host:create', {});
    assert.equal(createRes.ok, true);
    assert.equal(createRes.state.questionSource, null);
    const { pin, hostToken } = createRes.state;

    // Join 3 players first
    const p1 = await connectClient();
    const p2 = await connectClient();
    const p3 = await connectClient();
    const j1 = await emitAck(p1, 'player:join', { pin, name: 'An', avatar: '🦁' });
    const j2 = await emitAck(p2, 'player:join', { pin, name: 'Bình', avatar: '🐯' });
    const j3 = await emitAck(p3, 'player:join', { pin, name: 'Chi', avatar: '🦊' });
    assert.equal(j1.ok && j2.ok && j3.ok, true);

    const blockedStart = await emitAck(host, 'host:startGame', { pin, hostToken });
    assert.ok(blockedStart.error, 'startGame must be blocked before TXT file is uploaded');
    console.log('[PASS] 2. Room created, 3 players joined, start blocked until .txt uploaded');

    // 3. Upload 100-question .txt file via host:uploadQuestions
    const upRes = await emitAck(host, 'host:uploadQuestions', {
      pin,
      hostToken,
      fileName: 'Bộ 100 câu hỏi trắc nghiệm HCM-3W-T5.txt',
      content: raw100
    });
    assert.equal(upRes.ok, true);
    assert.equal(upRes.questionSource.total, 100);
    assert.ok(upRes.availableFilters.some((f) => f.id === 'random40'));

    const p1TopicP = new Promise((resolve, reject) => {
      const t = setTimeout(() => reject(new Error('Timeout waiting roomTitle lobby:update')), 5000);
      function onUpdate(payload) {
        if (payload && payload.roomTitle === 'Ôn tập Lập trình Web — Nhóm 2') {
          clearTimeout(t);
          p1.off('lobby:update', onUpdate);
          resolve(payload);
        }
      }
      p1.on('lobby:update', onUpdate);
    });
    const setRes = await emitAck(host, 'host:updateSettings', {
      pin,
      hostToken,
      settings: {
        filterMode: 'random40',
        durationSec: 300,
        goldGoal: 0,
        unityEvent: true,
        roomTitle: 'Ôn tập Lập trình Web — Nhóm 2'
      }
    });
    assert.equal(setRes.ok, true);
    assert.equal(setRes.settings.filterMode, 'random40');
    assert.equal(setRes.settings.roomTitle, 'Ôn tập Lập trình Web — Nhóm 2');
    const p1TopicPayload = await p1TopicP;
    assert.equal(p1TopicPayload.roomTitle, 'Ôn tập Lập trình Web — Nhóm 2');
    console.log('[PASS] 3. Uploaded 100Q .txt, selected random40 & synced custom roomTitle');

    const p1Id = j1.state.me.playerId;
    const p2Id = j2.state.me.playerId;
    const p3Id = j3.state.me.playerId;

    // 3b. Lobby emoji reaction -> delivered to Host + rate-limited on rapid repeat
    const reactHostP = new Promise((resolve) => host.once('host:lobbyReact', resolve));
    const reactRes1 = await emitAck(p1, 'player:lobbyReact', { pin, playerId: p1Id, emoji: '🔥' });
    assert.equal(reactRes1.ok, true);
    const reactEvt = await reactHostP;
    assert.equal(reactEvt.emoji, '🔥');
    assert.equal(reactEvt.name, 'An');
    const reactRes2 = await emitAck(p1, 'player:lobbyReact', { pin, playerId: p1Id, emoji: '😂' });
    assert.equal(reactRes2.throttled, true);

    // 4. Start game -> verify independent random player decks & shuffled options
    const p1PlayingP = waitForPhase(p1, 'playing');
    const p2PlayingP = waitForPhase(p2, 'playing');
    const p3PlayingP = waitForPhase(p3, 'playing');
    const hostPlayingP = waitForPhase(host, 'playing');
    const startRes = await emitAck(host, 'host:startGame', { pin, hostToken });
    assert.equal(startRes.ok, true);

    const [hostPlay, p1Play, p2Play, p3Play] = await Promise.all([
      hostPlayingP,
      p1PlayingP,
      p2PlayingP,
      p3PlayingP
    ]);
    assert.equal(hostPlay.phase, 'playing');
    assert.equal('correctIndex' in p1Play.currentQuestion, false);

    const room = gameManager.getRoom(pin);
    const seq1 = room.players.get(p1Id).deck.slice(0, 10).map((q) => q.id).join(',');
    const seq2 = room.players.get(p2Id).deck.slice(0, 10).map((q) => q.id).join(',');
    const seq3 = room.players.get(p3Id).deck.slice(0, 10).map((q) => q.id).join(',');
    assert.ok(seq1 !== seq2 || seq2 !== seq3);
    assert.equal(room.players.get(p1Id).deck.length, 40);
    console.log('[PASS] 4. Independent random player decks & shuffled options verified');

    // 5. Wrong answer penalty (-100 Gold, floored at 0) + cooldown + nextQuestion
    room.players.get(p2Id).gold = 250;
    const p2CorrectIdx = findCorrectIndexForShuffled(p2Play.currentQuestion);
    const wrongRes = await emitAck(p2, 'player:answer', {
      pin,
      playerId: p2Id,
      optionIndex: (p2CorrectIdx + 1) % 4
    });
    assert.equal(wrongRes.ok, true);
    assert.equal(wrongRes.isCorrect, false);
    assert.equal(wrongRes.penaltyGold, 100);
    assert.equal(wrongRes.me.gold, 150);
    assert.equal(wrongRes.correctIndex, p2CorrectIdx);

    await new Promise((r) => setTimeout(r, 2300));
    const nextQRes = await emitAck(p2, 'player:nextQuestion', { pin, playerId: p2Id });
    assert.equal(nextQRes.ok, true);

    // Floor check: 60 Gold minus 100 penalty -> 0 Gold (never negative)
    room.players.get(p2Id).gold = 60;
    const p2NextCorrect = findCorrectIndexForShuffled(nextQRes.question);
    const wrongFloorRes = await emitAck(p2, 'player:answer', {
      pin,
      playerId: p2Id,
      optionIndex: (p2NextCorrect + 1) % 4
    });
    assert.equal(wrongFloorRes.penaltyGold, 60);
    assert.equal(wrongFloorRes.me.gold, 0);
    console.log('[PASS] 5. Wrong answer -100 Gold penalty, 0-floor, cooldown and nextQuestion verified');

    // 6. Correct answers -> pickChest -> nextQuestion
    let p1CurrQ = p1Play.currentQuestion;
    for (let round = 0; round < 3; round += 1) {
      const correctIdx = findCorrectIndexForShuffled(p1CurrQ);
      const ansRes = await emitAck(p1, 'player:answer', {
        pin,
        playerId: p1Id,
        optionIndex: correctIdx
      });
      assert.equal(ansRes.isCorrect, true);

      const pickRes = await emitAck(p1, 'player:pickChest', {
        pin,
        playerId: p1Id,
        chestIndex: round % 3
      });
      assert.equal(pickRes.ok, true);

      if (pickRes.requiresTarget) {
        const tRes = await emitAck(p1, 'player:selectTarget', {
          pin,
          playerId: p1Id,
          targetPlayerId: pickRes.targets[0].playerId
        });
        assert.equal(tRes.ok, true);
        p1CurrQ = tRes.nextQuestion;
      } else {
        p1CurrQ = pickRes.nextQuestion;
      }
    }
    const p3Ans = await emitAck(p3, 'player:answer', {
      pin,
      playerId: p3Id,
      optionIndex: findCorrectIndexForShuffled(p3Play.currentQuestion)
    });
    assert.equal(p3Ans.isCorrect, true);
    console.log('[PASS] 6. Shuffled option scoring -> pickChest -> nextQuestion loop verified');

    // 7. Steal 25%, Shield block, Swap math
    const player1 = room.players.get(p1Id);
    const player2 = room.players.get(p2Id);
    const player3 = room.players.get(p3Id);

    player1.gold = 500;
    player2.gold = 1000;
    player2.shield = 0;
    const stealRes = gameManager.resolveTargetAction(room, player1, { type: 'steal25' }, p2Id);
    assert.equal(stealRes.deltaGold, 250);
    assert.equal(player2.gold, 750);
    assert.equal(player1.gold, 750);

    player3.gold = 2000;
    player3.shield = 1;
    const blockedRes = gameManager.resolveTargetAction(room, player1, { type: 'swap' }, p3Id);
    assert.equal(blockedRes.blockedByShield, true);
    assert.equal(player3.shield, 0);

    const swapRes = gameManager.resolveTargetAction(room, player1, { type: 'swap' }, p3Id);
    assert.equal(swapRes.outcome, 'swapped');
    assert.equal(player1.gold, 2000);
    assert.equal(player3.gold, 750);

    // Verify trap chests (-120 flat, -25%, -50%) & 15s Swap gate with any opponent
    player2.gold = 400;
    gameManager.applyChestEffect(room, player2, { type: 'trap_flat', amount: 120, icon: '💣', title: 'Bẫy Sập' });
    assert.equal(player2.gold, 280);
    gameManager.applyChestEffect(room, player2, { type: 'lose25', icon: '🌪️', title: 'Sóng Gió' });
    assert.equal(player2.gold, 210);
    gameManager.applyChestEffect(room, player2, { type: 'lose50', icon: '💀', title: 'Bão Lớn' });
    assert.equal(player2.gold, 105);
    player2.gold = 750;

    room.matchStartTime = Date.now() - 10000;
    assert.notEqual(gameManager._buildChestDefinition('swap', room, player1).type, 'swap');
    room.matchStartTime = Date.now() - 16000;
    // Even leader (player1 = 2000 Gold) can draw swap after 15s and target any opponent
    assert.equal(gameManager._buildChestDefinition('swap', room, player1).type, 'swap');
    console.log('[PASS] 7. Steal 25%, Shield, Trap chests (-120/-25%/-50%), Swap math & 15s gate verified');

    // 8. Reconnect mid-match
    player2.shield = 1;
    p2.disconnect();
    await new Promise((r) => setTimeout(r, 150));
    const p2ReconSocket = await connectClient();
    const reconRes = await emitAck(p2ReconSocket, 'player:reconnect', { pin, playerId: p2Id });
    assert.equal(reconRes.ok, true);
    assert.equal(reconRes.state.me.gold, 750);
    assert.equal(reconRes.state.me.shield, 1);
    console.log('[PASS] 8. Reconnect mid-match preserved gold and shield');

    // 9. Podium & Knowledge Review
    const podiumHostP = waitForPhase(host, 'podium');
    const podiumP1P = waitForPhase(p1, 'podium');
    const endRes = await emitAck(host, 'host:endGame', { pin, hostToken });
    assert.equal(endRes.ok, true);

    const [hostPod, p1Pod] = await Promise.all([podiumHostP, podiumP1P]);
    assert.equal(hostPod.podium[0].name, 'An');
    assert.equal(hostPod.podium[0].title, 'Vua Săn Kho Báu');
    assert.equal(p1Pod.me.rank, 1);
    assert.ok(hostPod.questionReview.length >= 1 && hostPod.questionReview.every((q) => q.answered > 0));
    console.log(`[PASS] 9. Podium & Knowledge Review (${hostPod.questionReview.length} answered Qs) verified`);

    // 10. Reset to Lobby preserves accurate totalPlayers and resets gold
    const resetHostP = waitForPhase(host, 'lobby');
    const resetP1P = waitForPhase(p1, 'lobby');
    const resetP2P = waitForPhase(p2ReconSocket, 'lobby');
    const resetRes = await emitAck(host, 'host:resetLobby', { pin, hostToken });
    assert.equal(resetRes.ok, true);
    const [, p1Lobby, p2Lobby] = await Promise.all([resetHostP, resetP1P, resetP2P]);
    assert.equal(p1Lobby.totalPlayers, 3);
    assert.equal(p1Lobby.roomTitle, 'Ôn tập Lập trình Web — Nhóm 2');
    assert.equal(p2Lobby.me.totalPlayers, 3);
    assert.equal(p1Lobby.me.gold, 0);
    console.log('[PASS] 10. Reset to Lobby preserved accurate totalPlayers (3) and reset gold');
  } finally {
    for (const s of sockets) {
      try {
        s.disconnect();
      } catch (_e) {
        // ignore
      }
    }
    gameManager.destroy();
    io.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

runTests()
  .then(() => {
    console.log('\nALL DYNAMIC-TXT GOLD QUEST E2E TESTS PASSED!');
    process.exit(0);
  })
  .catch((err) => {
    console.error('\nTEST FAILED:', err);
    process.exit(1);
  });
