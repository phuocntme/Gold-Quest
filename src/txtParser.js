'use strict';

const LETTER_TO_INDEX = { A: 0, B: 1, C: 2, D: 3 };

const SAMPLE_TXT_TEMPLATE = `BỘ CÂU HỎI MẪU — GOLD QUEST (.TXT)

================================================================================
PHẦN I: LÝ THUYẾT
================================================================================

Câu 1. Hành tinh nào trong Hệ Mặt Trời được mệnh danh là "Hành tinh Đỏ"?
A. Sao Hỏa (Mars).
B. Sao Kim (Venus).
C. Sao Mộc (Jupiter).
D. Sao Thổ (Saturn).

Câu 2. Trong lập trình web hiện đại, giao thức nào cho phép giao tiếp hai chiều thời gian thực trên một kết nối TCP duy nhất?
A. Giao thức truyền tải tệp FTP.
*B. Giao thức WebSocket.
C. Giao thức gửi thư SMTP.
D. Giao thức phân giải tên miền DNS.

================================================================================
PHẦN II: VẬN DỤNG
================================================================================

Câu 3. Khi làm việc nhóm gặp bất đồng quan điểm về giải pháp kỹ thuật, cách xử lý nào hiệu quả và chuyên nghiệp nhất?
A. Áp đặt ý kiến cá nhân lên cả nhóm không cần thảo luận.
B. Lắng nghe lập luận của các thành viên, đối chiếu ưu nhược điểm và thống nhất theo mục tiêu chung.
C. Rời khỏi nhóm ngay khi có ý kiến trái chiều.
D. Bỏ qua mọi góp ý để tránh mất thời gian.
Đáp án: B
Giải thích: Phân tích khách quan và tôn trọng góc nhìn đa chiều giúp nhóm chọn được phương án tối ưu nhất.

================================================================================
BẢNG ĐÁP ÁN & GIẢI THÍCH
================================================================================

Câu 1 : A — Bề mặt Sao Hỏa giàu oxit sắt nên có màu đỏ cam đặc trưng.
`;

function detectSectionCategory(line) {
  if (/^(?:\*?\s*[A-D]\s*[.):]|Câu\s+\d+|\d+\s*[.)])/i.test(line)) return null;
  const upper = line.toUpperCase();
  if (!/^(?:PHẦN|SECTION)\b/i.test(line)) return null;
  if (upper.includes('LÝ THUYẾT') || upper.includes('THEORY')) {
    return { category: 'theory', categoryLabel: 'Lý thuyết' };
  }
  if (upper.includes('VẬN DỤNG') || upper.includes('APPLICATION') || upper.includes('THỰC HÀNH')) {
    return { category: 'application', categoryLabel: 'Vận dụng' };
  }
  return null;
}

function isAnswerTableHeader(line) {
  if (/^(?:\*?\s*[A-D]\s*[.):]|Câu\s+\d+|\d+\s*[.)])/i.test(line)) return false;
  const upper = line.toUpperCase();
  if (/^[=\-*_]{3,}$/.test(line)) return false;
  return (
    upper.startsWith('BẢNG ĐÁP ÁN') ||
    upper.startsWith('ĐÁP ÁN &') ||
    /^ĐÁP ÁN(?:\s+CHI TIẾT|\s+VÀ|\s*$)/i.test(line) ||
    /^ANSWER KEY/i.test(line)
  );
}

/**
 * Phân tích nội dung file .txt thành danh sách câu hỏi trắc nghiệm A/B/C/D.
 * Hỗ trợ:
 *  - Định dạng 1: Câu 1. ... / A. B. C. D. ... + BẢNG ĐÁP ÁN cuối file (Câu 1 : A — Giải thích)
 *  - Định dạng 2: Đáp án: A + Giải thích: ... ngay dưới mỗi câu, hoặc dấu * trước đáp án đúng (*B. ...)
 *
 * @param {string} rawText
 */
function parseQuestionsTxt(rawText) {
  if (typeof rawText !== 'string' || !rawText.trim()) {
    return { error: 'Nội dung file .txt đang trống.' };
  }

  const cleaned = rawText.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);

  let inAnswerTable = false;
  let currentSection = { category: 'general', categoryLabel: 'Trắc nghiệm' };
  let currentQuestion = null;
  let lastOptionIdx = -1;

  const parsedQuestions = [];
  const answerMap = new Map();

  const flushQuestion = () => {
    if (currentQuestion) {
      parsedQuestions.push(currentQuestion);
      currentQuestion = null;
      lastOptionIdx = -1;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line) continue;
    if (/^[=\-*_]{4,}$/.test(line)) continue;

    // 1. Kiểm tra tiêu đề bảng đáp án cuối file
    if (isAnswerTableHeader(line)) {
      flushQuestion();
      inAnswerTable = true;
      continue;
    }

    // 2. Nếu đang ở phần BẢNG ĐÁP ÁN cuối file
    if (inAnswerTable) {
      const ansRowMatch = line.match(
        /^(?:Câu\s*)?(\d+)\s*[:.)\-]?\s*([A-D])(?:\s*[—–\-:|]\s*(.*))?$/i
      );
      if (ansRowMatch) {
        const qId = Number(ansRowMatch[1]);
        const letter = ansRowMatch[2].toUpperCase();
        const explain = (ansRowMatch[3] || '').trim();
        answerMap.set(qId, {
          correctIndex: LETTER_TO_INDEX[letter],
          explanation: explain
        });
      }
      continue;
    }

    // 3. Kiểm tra tiêu đề phân mục (PHẦN I: LÝ THUYẾT / PHẦN II: VẬN DỤNG)
    const sec = detectSectionCategory(line);
    if (sec) {
      flushQuestion();
      currentSection = sec;
      continue;
    }

    // 4. Dòng đáp án inline ngay dưới câu hỏi: "Đáp án: A", "Đáp án đúng: B", "Answer: C"
    const inlineAnsMatch = line.match(
      /^(?:Đáp\s*án(?:\s*đúng)?|Answer)\s*[:\-]\s*([A-D])(?:\s*[—–\-:|]\s*(.*))?$/i
    );
    if (inlineAnsMatch && currentQuestion) {
      const letter = inlineAnsMatch[1].toUpperCase();
      currentQuestion.inlineCorrectIndex = LETTER_TO_INDEX[letter];
      if (inlineAnsMatch[2] && inlineAnsMatch[2].trim()) {
        currentQuestion.inlineExplanation = inlineAnsMatch[2].trim();
      }
      lastOptionIdx = -1;
      continue;
    }

    // 5. Dòng giải thích inline: "Giải thích: ..." / "Explain: ..."
    const inlineExpMatch = line.match(/^(?:Giải\s*thích|Explain(?:ation)?)\s*[:\-]\s*(.+)$/i);
    if (inlineExpMatch && currentQuestion) {
      currentQuestion.inlineExplanation = inlineExpMatch[1].trim();
      lastOptionIdx = -1;
      continue;
    }

    // 6. Dòng phương án A/B/C/D (có thể có dấu * ở đầu để đánh dấu đúng)
    const optMatch = line.match(/^(\*)?\s*([A-D])\s*[.)\:]\s*(.+)$/i);
    if (optMatch && currentQuestion) {
      const hasStar = Boolean(optMatch[1]);
      const letter = optMatch[2].toUpperCase();
      const idx = LETTER_TO_INDEX[letter];
      currentQuestion.options[idx] = optMatch[3].trim();
      if (hasStar) {
        currentQuestion.inlineCorrectIndex = idx;
      }
      lastOptionIdx = idx;
      continue;
    }

    // 7. Bắt đầu một câu hỏi mới: "Câu 1. ..." hoặc "Câu 1: ..." hoặc "1. ..." hoặc "1) ..."
    // Tránh nhầm với dòng bảng đáp án nếu không có chữ "BẢNG ĐÁP ÁN":
    // Dòng bảng đáp án luôn có dạng "Câu 1 : A — ..." (chỉ có 1 chữ A-D sau dấu hai chấm).
    const maybeTableEntry = line.match(/^(?:Câu\s*)?(\d+)\s*[:.]\s*([A-D])(?:\s*[—–\-:]|$)/i);
    if (maybeTableEntry && (!currentQuestion || currentQuestion.options.every(Boolean))) {
      const qId = Number(maybeTableEntry[1]);
      const letter = maybeTableEntry[2].toUpperCase();
      const restMatch = line.match(/^(?:Câu\s*)?\d+\s*[:.]\s*[A-D]\s*[—–\-:]\s*(.*)$/i);
      flushQuestion();
      inAnswerTable = true;
      answerMap.set(qId, {
        correctIndex: LETTER_TO_INDEX[letter],
        explanation: restMatch ? restMatch[1].trim() : ''
      });
      continue;
    }

    const qStartMatch = line.match(/^(?:Câu\s+(\d+)\s*[.:\-)]|\s*(\d+)\s*[.)])\s*(.+)$/i);
    if (qStartMatch) {
      flushQuestion();
      const qNum = Number(qStartMatch[1] || qStartMatch[2]);
      currentQuestion = {
        rawId: qNum,
        category: currentSection.category,
        categoryLabel: currentSection.categoryLabel,
        question: qStartMatch[3].trim(),
        options: ['', '', '', ''],
        inlineCorrectIndex: null,
        inlineExplanation: ''
      };
      lastOptionIdx = -1;
      continue;
    }

    // 8. Nối tiếp dòng nếu nội dung câu hỏi hoặc đáp án xuống dòng
    if (currentQuestion) {
      if (lastOptionIdx >= 0) {
        currentQuestion.options[lastOptionIdx] = `${currentQuestion.options[lastOptionIdx]} ${line}`.trim();
      } else if (currentQuestion.options.every((o) => !o)) {
        currentQuestion.question = `${currentQuestion.question} ${line}`.trim();
      }
    }
  }

  flushQuestion();

  if (parsedQuestions.length === 0) {
    return {
      error:
        'Không tìm thấy câu hỏi nào hợp lệ. Hãy kiểm tra định dạng "Câu 1. ..." và 4 đáp án A. B. C. D.'
    };
  }

  const finalQuestions = [];
  const usedIds = new Set();

  for (let idx = 0; idx < parsedQuestions.length; idx += 1) {
    const item = parsedQuestions[idx];
    const id = Number.isInteger(item.rawId) && item.rawId > 0 && !usedIds.has(item.rawId)
      ? item.rawId
      : idx + 1;
    usedIds.add(id);

    const missingOpts = item.options
      .map((text, optIdx) => (!text ? ['A', 'B', 'C', 'D'][optIdx] : null))
      .filter(Boolean);
    if (missingOpts.length > 0) {
      return {
        error: `Câu ${item.rawId || id} đang thiếu phương án ${missingOpts.join(', ')}.`
      };
    }

    const tableEntry = answerMap.get(item.rawId) || answerMap.get(id);
    const correctIndex =
      item.inlineCorrectIndex !== null
        ? item.inlineCorrectIndex
        : tableEntry
          ? tableEntry.correctIndex
          : null;

    if (correctIndex === null || correctIndex < 0 || correctIndex > 3) {
      return {
        error: `Câu ${item.rawId || id} chưa có đáp án đúng (hãy ghi "Đáp án: A/B/C/D", thêm dấu * trước đáp án đúng, hoặc bổ sung vào BẢNG ĐÁP ÁN cuối file).`
      };
    }

    const explanation =
      item.inlineExplanation ||
      (tableEntry && tableEntry.explanation) ||
      `Đáp án đúng là ${['A', 'B', 'C', 'D'][correctIndex]}.`;

    finalQuestions.push({
      id,
      category: item.category,
      categoryLabel: item.categoryLabel,
      question: item.question,
      options: item.options.slice(),
      correctIndex,
      explanation
    });
  }

  const theory = finalQuestions.filter((q) => q.category === 'theory').length;
  const application = finalQuestions.filter((q) => q.category === 'application').length;
  const general = finalQuestions.length - theory - application;

  return {
    questions: finalQuestions,
    stats: {
      total: finalQuestions.length,
      theory,
      application,
      general
    }
  };
}

module.exports = {
  parseQuestionsTxt,
  SAMPLE_TXT_TEMPLATE
};
