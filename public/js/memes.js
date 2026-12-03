(function () {
  'use strict';

  const POOLS = {
    question: [
      { src: '/memes/question-buttons.jpg', caption: 'Toát mồ hôi hột... A, B, C hay D đây ta?! 😅' },
      { src: '/memes/question-boromir.jpg', caption: 'Đọc thật kỹ đề kẻo bay 100 Vàng oan uổng nha!' },
      { src: '/memes/wrong-fry.jpg', caption: 'Nheo mắt phân tích... câu này có bẫy không đây?' },
      { src: '/memes/wrong-grandma.jpg', caption: 'Đeo kính lên soi từng chữ, cấm bấm đại!' },
      { src: '/memes/correct-rollsafe.jpg', caption: 'Bật chế độ não to 200% để ăn rương x3 nào!' },
      { src: '/memes/wrong-aliens.jpg', caption: 'Vận dụng toàn bộ kiến thức vũ trụ cho câu này!' }
    ],
    correct: [
      { src: '/memes/correct-cinema.jpg', caption: 'Tuyệt đối điện ảnh! Mở rương hốt Vàng thôi!' },
      { src: '/memes/correct-rollsafe.jpg', caption: 'Não to siêu cấp VIP Pro! Chuẩn không cần chỉnh!' },
      { src: '/memes/correct-scientist.jpg', caption: 'Ta đây cũng thuộc hàng học giả đó nhé!' },
      { src: '/memes/correct-cheers.jpg', caption: 'Nâng ly chúc mừng pha chốt đáp án quá khét!' },
      { src: '/memes/correct-leo.jpg', caption: 'Dễ ợt! Xem nhân phẩm mở rương tới đâu nào!' },
      { src: '/memes/correct-gus.jpg', caption: 'Đẳng cấp khác biệt! Quá uy tín luôn!' },
      { src: '/memes/correct-spongebob.jpg', caption: 'Kiến thức tràn trề! Bốc ngay rương x3 nào!' },
      { src: '/memes/correct-captain.jpg', caption: 'Top 1 chuẩn bị nhường ghế đi là vừa!' }
    ],
    wrong: [
      { src: '/memes/wrong-thisisfine.jpg', caption: 'Không sao đâu... chỉ bay 100 Vàng thôi mà 🔥' },
      { src: '/memes/wrong-harold.jpg', caption: 'Cười lên cho đời bớt khổ... mất 100 Vàng rồi 🥲' },
      { src: '/memes/wrong-pablo.jpg', caption: 'Ngồi suy ngẫm về cuộc đời và -100 Vàng vừa bay...' },
      { src: '/memes/wrong-disaster.jpg', caption: 'Tạm mất 100 Vàng, câu sau lật kèo gấp đôi!' },
      { src: '/memes/wrong-grandma.jpg', caption: 'Nheo mắt đọc kỹ lại đề câu sau nhé bạn ơi!' },
      { src: '/memes/wrong-brian.jpg', caption: 'Chắc nịch 100% đáp án... mà lại bấm nhầm ô 💀' },
      { src: '/memes/wrong-fry.jpg', caption: 'Không biết là do đề lừa hay do tay mình nhanh nữa...' },
      { src: '/memes/wrong-aliens.jpg', caption: 'Chắc chắn là do thế lực tâm linh bấm hộ rồi!' }
    ],
    chest_jackpot: [
      { src: '/memes/correct-cinema.jpg', caption: 'NỔ HŨ TUYỆT ĐỐI ĐIỆN ẢNH! Cả phòng nhìn mà trầm trồ! 💎' },
      { src: '/memes/correct-cheers.jpg', caption: 'Nhân phẩm 1000 điểm! Chúc mừng pha hốt Vàng cực khủng! 🥂' },
      { src: '/memes/correct-leo.jpg', caption: 'Cười tươi hết cỡ! Rương này gánh cả trận đấu luôn!' },
      { src: '/memes/correct-captain.jpg', caption: 'Bùng nổ tài sản! Ai đuổi kịp tốc độ này đây?! 🚀' }
    ],
    chest_trap: [
      { src: '/memes/wrong-thisisfine.jpg', caption: 'Mở rương lấy hên mà dẫm trúng ngay kiếp nạn! 💣🔥' },
      { src: '/memes/wrong-harold.jpg', caption: 'Cười ra nước mắt... vừa cày xong đã bay Vàng rồi 🥲' },
      { src: '/memes/wrong-pablo.jpg', caption: 'Đứng hình mất 5 giây trước chiếc rương định mệnh...' },
      { src: '/memes/wrong-brian.jpg', caption: '3 cái rương đẹp thế mà chọn đúng ngay rương Bẫy 💀' }
    ],
    chest_reward: [
      { src: '/memes/correct-gus.jpg', caption: 'Lên đồ chắc kèo! Tích tiểu thành đại, chậm mà chắc! 🛡️' },
      { src: '/memes/correct-spongebob.jpg', caption: 'Vàng về túi rủng rỉnh! Tinh thần lên cao ngút trời! ✨' },
      { src: '/memes/correct-scientist.jpg', caption: 'Tính toán chuẩn từng nước đi! Quá hợp lý luôn!' },
      { src: '/memes/correct-rollsafe.jpg', caption: 'Có khiên có vàng, an tâm cày tiếp câu sau!' }
    ],
    chest_swap: [
      { src: '/memes/chest-trade.jpg', caption: 'GIAO KÈO HOÁN ĐỔI: Tôi nhận Vàng bạn, bạn nhận Vàng tôi! 🔄' },
      { src: '/memes/correct-captain.jpg', caption: 'Nhìn kỹ vào mắt ta: Từ giờ kho Vàng đó là của ta! 🔄' }
    ],
    chest_steal: [
      { src: '/memes/wrong-disaster.jpg', caption: 'Ánh mắt kẻ đi săn... Chọn ai để "mượn tạm" 25% Vàng đây? 🥷' },
      { src: '/memes/correct-leo.jpg', caption: 'Xin nhẹ 25% Vàng làm quà giao lưu nhé người bạn tốt! 🥷' }
    ],
    chest_blocked: [
      { src: '/memes/correct-gus.jpg', caption: 'Tưởng dễ ăn hả? Đụng trúng Khiên Bảo Hộ rồi nha! 🛡️' },
      { src: '/memes/wrong-harold.jpg', caption: 'Bắn trúng ngay Khiên Thép... thôi cười trừ đi tiếp! 🥲' }
    ]
  };

  function shuffleCopy(list) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  const queues = {};
  let preloaded = false;

  function pick(kind) {
    const key = POOLS[kind] ? kind : 'correct';
    if (!queues[key] || !queues[key].length) {
      queues[key] = shuffleCopy(POOLS[key]);
    }
    return queues[key].pop();
  }

  function preload() {
    if (preloaded || typeof Image === 'undefined') return;
    preloaded = true;
    const seen = new Set();
    Object.values(POOLS).forEach((list) => {
      list.forEach((m) => {
        if (seen.has(m.src)) return;
        seen.add(m.src);
        const img = new Image();
        img.decoding = 'async';
        img.src = m.src;
      });
    });
  }

  window.MemeDeck = {
    pick,
    preload,
    POOLS,
    CORRECT_MEMES: POOLS.correct,
    WRONG_MEMES: POOLS.wrong
  };
})();
