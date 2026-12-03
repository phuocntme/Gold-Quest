'use strict';

const { parseQuestionsTxt, SAMPLE_TXT_TEMPLATE } = require('./txtParser');

function shuffleArray(items) {
  const arr = items.slice();
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Xáo trộn ngẫu nhiên thứ tự 4 đáp án A/B/C/D cho một câu hỏi
 * và cập nhật lại correctIndex khớp với vị trí mới.
 */
function cloneAndShuffleQuestion(q) {
  const indexed = q.options.map((text, idx) => ({
    text,
    isCorrect: idx === q.correctIndex
  }));
  const shuffled = shuffleArray(indexed);
  return {
    ...q,
    options: shuffled.map((item) => item.text),
    correctIndex: shuffled.findIndex((item) => item.isCorrect)
  };
}

/**
 * Sinh danh sách bộ lọc khả dụng dựa trên ngân hàng câu hỏi đã nạp từ .txt.
 * @param {Array<object>} questionBank
 */
function getAvailableFilters(questionBank = []) {
  const total = questionBank.length;
  if (total === 0) return [];

  const filters = [
    { id: 'all', label: `Tất cả ${total} câu trong file` }
  ];

  if (total > 40) {
    filters.push({ id: 'random40', label: 'Chọn ngẫu nhiên 40 câu mỗi lượt' });
  }
  if (total > 20) {
    filters.push({ id: 'random20', label: 'Chọn ngẫu nhiên 20 câu mỗi lượt' });
  }

  const theoryCount = questionBank.filter((q) => q.category === 'theory').length;
  const appCount = questionBank.filter((q) => q.category === 'application').length;

  if (theoryCount > 0 && theoryCount < total) {
    filters.push({ id: 'theory', label: `Chỉ ${theoryCount} câu Lý thuyết` });
  }
  if (appCount > 0 && appCount < total) {
    filters.push({ id: 'application', label: `Chỉ ${appCount} câu Vận dụng` });
  }

  return filters;
}

/**
 * Trả về tập câu hỏi gốc (chưa xáo trộn đáp án) theo filterMode để khởi tạo thống kê phòng.
 */
function getFilteredBaseQuestions(questionBank = [], filterMode = 'all') {
  let list = questionBank;
  if (filterMode === 'theory') {
    const onlyTheory = questionBank.filter((q) => q.category === 'theory');
    if (onlyTheory.length > 0) list = onlyTheory;
  } else if (filterMode === 'application') {
    const onlyApp = questionBank.filter((q) => q.category === 'application');
    if (onlyApp.length > 0) list = onlyApp;
  }
  return list.map((q) => ({ ...q, options: q.options.slice() }));
}

/**
 * Tạo bộ câu hỏi riêng cho từng người chơi từ ngân hàng .txt:
 * - Random thứ tự câu hỏi độc lập theo từng user.
 * - Random luôn thứ tự 4 đáp án A/B/C/D trên từng câu.
 */
function buildPlayerDeckFromBank(questionBank = [], filterMode = 'all') {
  if (!Array.isArray(questionBank) || questionBank.length === 0) {
    return [];
  }

  let pool;
  if (filterMode === 'theory') {
    pool = questionBank.filter((q) => q.category === 'theory');
    if (pool.length === 0) pool = questionBank;
  } else if (filterMode === 'application') {
    pool = questionBank.filter((q) => q.category === 'application');
    if (pool.length === 0) pool = questionBank;
  } else if (filterMode === 'random40' && questionBank.length > 40) {
    pool = shuffleArray(questionBank).slice(0, 40);
  } else if (filterMode === 'random20' && questionBank.length > 20) {
    pool = shuffleArray(questionBank).slice(0, 20);
  } else {
    pool = questionBank;
  }

  return shuffleArray(pool).map(cloneAndShuffleQuestion);
}

module.exports = {
  parseQuestionsTxt,
  SAMPLE_TXT_TEMPLATE,
  getAvailableFilters,
  getFilteredBaseQuestions,
  buildPlayerDeckFromBank
};
