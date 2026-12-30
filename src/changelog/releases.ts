import type { ReleaseNote } from './releaseSchema';

export const APP_VERSION = 'v3.20.0' as const;

export const RAW_RELEASE_NOTES: ReadonlyArray<ReleaseNote> = [
  {
    version: 'v3.20.0',
    releaseType: 'minor',
    date: '2026-12-30',
    title: 'Tối ưu tốc độ, vá bảo mật & siết chặt kiểm định tự động',
    items: [
      {
        id: 'v3200-ci-and-deterministic-gates',
        tag: 'update',
        summary: 'Thiết lập quy trình kiểm tra tự động khi có thay đổi mới (kiểm tra lỗi code nghiêm ngặt, đối chiếu ảnh/âm thanh/manifest, fuzz dữ liệu độc hại vào máy chủ và bắt buộc kiểm tra sạch trước khi đóng gói lên server).',
      },
      {
        id: 'v3200-fix-engine-exploit-and-win-conditions',
        tag: 'security',
        summary: 'Vá lỗi nghiêm trọng ở vai Người Thổi Sáo (trước đây có thể chọn hơn 2 mục tiêu trong một đêm để thắng ngay), siết chặt điều kiện kiểm tra lượt hành động đêm, sửa các ca xử thắng/hòa sớm của Đốt Nhà, Kẻ Gieo Dịch, Nhà Giả Kim và Cặp Đôi, đồng thời sửa lỗi Kẻ Song Trùng kế thừa số lượt Sói Trù Yểm.',
      },
      {
        id: 'v3200-fix-server-freeze-and-leaks',
        tag: 'fix',
        summary: 'Xử lý triệt để tình trạng máy chủ bị khựng khi nhiều người cùng vào phòng có mật khẩu, vá rò rỉ bộ đếm thời gian khi xóa phòng, chặn gửi cài đặt rác/quá khổ và thêm giới hạn tần suất để phòng chơi luôn mượt khi đông người.',
      },
      {
        id: 'v3200-fix-client-audio-and-type-bugs',
        tag: 'fix',
        summary: 'Sửa 4 lỗi âm thanh từng không kêu do lệch tên sự kiện (nước thánh của Mục Sư, cặp đôi tan vỡ và lời nguyền Kỵ Sĩ Gỉ Sắt), đồng bộ hiển thị Sticker trên ghế ở màn Ban Ngày và sửa toàn bộ 25 lỗi kiểm tra mã nguồn.',
      },
      {
        id: 'v3200-slim-assets-and-faster-load',
        tag: 'ux',
        summary: 'Giảm hơn 4 MB tài nguyên ảnh dư thừa (nén lại ảnh Thợ Hồ và Sói Mơ từ gần 1.5 MB xuống còn ~59 KB đúng chuẩn WebP, xóa 8 ảnh cũ không dùng), sửa lỗi phân phát file GIF động và thêm bộ nhớ đệm ảnh để vào web qua 4G nhanh hơn hẳn. Cắt bỏ thao tác lưu bộ nhớ thừa mỗi giây trên điện thoại và tách gọn bảng Luật & Vai Trò tải sau khi cần.',
      },
      {
        id: 'v3200-audio-lru-and-server-cache',
        tag: 'update',
        summary: 'Giới hạn bộ nhớ đệm âm thanh trên trình duyệt (tối đa 16 mục gần nhất, không ghim nhạc nền nặng trong RAM), thêm bộ nhớ đệm ngắn cho danh sách phòng và nhật ký ván đấu trên máy chủ, đồng thời giảm vẽ lại không cần thiết ở Vòng tròn ghế.',
      },
      {
        id: 'v3200-modal-accessibility-and-leak-gate',
        tag: 'ux',
        summary: 'Cải thiện khả năng thao tác bằng bàn phím và trình đọc màn hình trên 5 hộp thoại chính (Rời/Đóng phòng, Kết thúc sớm, Link vào lại ghế, Mẫu bộ bài, Cài đặt luật phòng) và bổ sung bài kiểm tra tự động chống rò rỉ bộ nhớ máy chủ sau nhiều vòng đời phòng.',
      },
    ],
  },
  {
    version: 'v3.19.1',
    releaseType: 'patch',
    date: '2026-12-28',
    title: 'Đồng bộ icon Sound Meme & lọc tiếng bàn phím',
    items: [
      {
        id: 'v3191-unslop-meme-sound-icons',
        tag: 'ux',
        summary: 'Thay các icon emoji rời trên 28 nút Sound Meme bằng biểu tượng loa nét mảnh đồng bộ tông tối và ánh đèn lồng của game, giúp danh sách gọn và dễ đọc hơn.',
      },
      {
        id: 'v3191-trim-meme-keyboard-noise',
        tag: 'fix',
        summary: 'Cắt sạch tiếng gõ bàn phím chuyển cảnh còn dính ở đầu/đuôi 18 câu Sound Meme để âm thanh bật lên gọn và dứt khoát ngay từ chữ đầu tiên.',
      },
    ],
  },
  {
    version: 'v3.19.0',
    releaseType: 'minor',
    date: '2026-12-28',
    title: 'Đủ voice 3 vai mới & bộ 28 Sound Meme tiếng Việt',
    items: [
      {
        id: 'v3190-missing-role-voices',
        tag: 'audio',
        summary: 'Hoàn thiện 100% giọng đọc dẫn truyện cho toàn bộ vai trò trong game bằng cách bổ sung 3 câu còn thiếu: gọi dậy Kỵ Sĩ Đêm, gọi dậy Sói Trù Yểm và thông báo tiếng hú ban ngày của Sói Đầu Đàn.',
      },
      {
        id: 'v3190-vietnamese-meme-soundboard-28',
        tag: 'update',
        summary: 'Bổ sung 27 câu Sound Meme tiếng Việt vào tab Meme (tổng cộng 28 nút bấm cùng câu "Tao là bố của chúng mày"), gồm nhóm phản ứng nhanh (Ảo thật đấy, Ối giời ôi, Chết cha bây giờ, Ghê chưa, Ghê ghê ghê chưa, Cười mất xác, Sợ quá sợ quá, Đéo tin, Hí chào cậu, Vỗ tay vỗ tay), nhóm bắt bài/cà khịa (Mày lừa bố mày, Tham lam, Ngu dốt, Nhiều thằng thấy rồi, Còn đúng cái nịt, Đừng có bốc phét, Giỏi nhất bốc phét, Cực kỳ thuyết phục, Sự lươn lẹo, Sao mày ngu thế, Hơn 70 tuổi chưa gặp, Còn ống nước chưa sửa) và nhóm chốt hạ (Thế mới là hảo hán, Xách ba lô đi, Thì ra chọn cái chết, Toang rồi bu em ạ, Không thoát được đâu).',
      },
      {
        id: 'v3190-audio-lightweight-note',
        tag: 'ux',
        summary: 'Cắt gọn đầu/đuôi sạch tiếng chuyển cảnh và nén nhẹ toàn bộ 27 âm thanh meme xuống dưới 1 MB để phát nhanh, không tốn mạng khi chơi qua 4G. Trong phòng chờ và màn tổng kết chỉ loa Chủ phòng phát; sang pha Ngày mọi máy đang bật tiếng đều nghe được.',
      },
    ],
  },
  {
    version: 'v3.18.1',
    releaseType: 'patch',
    date: '2026-12-28',
    title: 'Phóng to Sticker, GIF và Meme khi spam',
    items: [
      {
        id: 'v3181-giant-meme-spam-pop',
        tag: 'ux',
        summary: 'Tăng kích thước Sticker, GIF và biểu tượng Sound Meme bay lên màn hình cho rõ hơn gần gấp đôi; khi cả phòng thả liên tiếp hoặc trúng lượt bất ngờ, hình sẽ tự phình to nổi bật hơn (có giới hạn an toàn để không che màn hình điện thoại nhỏ).',
      },
    ],
  },
  {
    version: 'v3.18.0',
    releaseType: 'minor',
    date: '2026-12-28',
    title: 'Tách tab Sticker/GIF/Meme, Lưu tủ riêng & đồng bộ loa pha Ngày',
    items: [
      {
        id: 'v3180-split-sticker-gif-meme-tabs',
        tag: 'update',
        summary: 'Tách bảng phản ứng thành 3 tab rõ ràng: Sticker (90 ảnh tĩnh meme), GIF (35 ảnh động) và Meme (âm thanh vui). Mỗi tab nhớ riêng bộ tìm kiếm và chỉ tải ảnh khi bạn mở tab đó nên cuộn rất nhẹ trên điện thoại 4G.',
      },
      {
        id: 'v3180-personal-saved-stickers',
        tag: 'update',
        summary: 'Thêm nút Lưu tủ ngay cạnh ô tìm kiếm để mỗi người tự ghim tối đa 24 sticker hoặc GIF yêu thích lên đầu bảng (lưu sẵn trên máy, sang phòng khác vẫn còn). Bảng cũng tự nhớ 8 mục bạn vừa dùng gần đây để bấm lại nhanh, không bị trùng với mục Đã lưu.',
      },
      {
        id: 'v3180-day-meme-audio-and-sync-toast',
        tag: 'audio',
        summary: 'Sửa lại cách phát tiếng Sound Meme cho hợp khi chơi thật: ở sảnh chờ và màn tổng kết chỉ loa máy Chủ phòng phát để tránh dội tiếng lệch nhịp; sang pha Ngày mọi máy đang bật tiếng đều nghe được. Thanh thông báo tên câu meme cũng được đưa lên lớp trên cùng để mọi người trong phòng thấy đồng bộ.',
      },
      {
        id: 'v3180-ui-polish-folk-horror',
        tag: 'ux',
        summary: 'Làm gọn giao diện bảng phản ứng theo đúng tông tối của game: thay các icon emoji rời trên nút mở bảng và thông báo bằng nét vẽ đồng bộ, bỏ bớt ký hiệu trang trí thừa để dễ nhìn trong phòng tối.',
      },
    ],
  },
  {
    version: 'v3.17.0',
    releaseType: 'minor',
    date: '2026-12-28',
    title: 'Sticker Meme & GIF động bay trôi tự do',
    items: [
      {
        id: 'v3170-custom-sticker-and-gif-pack',
        tag: 'update',
        summary: 'Bổ sung 125 sticker meme và GIF động phổ biến (90 ảnh PNG và 35 GIF), chia trang 32 ảnh mỗi lượt và tự tải lười khi mở bảng để giữ máy nhẹ khi chơi qua 4G.',
      },
      {
        id: 'v3170-floating-emoji-effects',
        tag: 'update',
        summary: 'Sticker và GIF bay trôi tự do khắp màn hình với 6 kiểu chuyển động ngẫu nhiên (bay lắc lư, pháo chùm, mưa rơi, lướt chéo, nổ tung, xoay lốc) và không hiện tên đè lên hình bay cho thoáng mắt.',
      },
      {
        id: 'v3170-glowing-seat-highlight',
        tag: 'ux',
        summary: 'Khi ai đó thả phản ứng, viền và tên ghế của người đó trên Vòng tròn ghế sáng vàng lên để cả bàn nhận ra ngay.',
      },
      {
        id: 'v3170-soundboard-tao-la-bo',
        tag: 'audio',
        summary: 'Thêm Sound Meme "Tao là bố của chúng mày" vào tab Meme.',
      },
      {
        id: 'v3170-fix-reduced-motion-and-overlay',
        tag: 'fix',
        summary: 'Sửa lỗi sticker không hiện bay ra trên điện thoại hoặc máy tính đang bật Giảm chuyển động / Tiết kiệm pin; đưa lớp hiệu ứng lên trên cùng để không bị cắt khung và tự ẩn ảnh lỗi khi mạng yếu.',
      },
    ],
  },
  {
    version: 'v3.16.0',
    releaseType: 'minor',
    date: '2026-12-28',
    title: 'Thả Emoji kiểu Discord & khung Sound Meme vui',
    items: [
      {
        id: 'v3160-discord-emoji-picker',
        tag: 'update',
        summary: 'Thêm nút tròn nổi góc dưới-phải ở Sảnh chờ, Pha Ngày và Màn Tổng kết để thả gần 100 Emoji hài kiểu Discord theo 5 danh mục, có mục Gần đây, tìm nhanh bằng từ khóa Việt/Anh và nhập 1 emoji bất kỳ từ bàn phím.',
      },
      {
        id: 'v3160-seat-reaction-bubbles-and-soundboard',
        tag: 'update',
        summary: 'Emoji và Sound Meme sẽ hiện bong bóng bay ngay trên ghế của người bấm trong Vòng tròn ghế kèm thông báo gọn tên người thả. Sẵn sàng bộ khung Sound Meme để gắn thêm file âm thanh .mp3 phát qua loa Host mà không chồng tiếng.',
      },
      {
        id: 'v3160-reaction-rules-and-host-mute',
        tag: 'ux',
        summary: 'Khóa hoàn toàn phản ứng vào Ban Đêm, với người đã chết và người đang bị cấm nói trong ván. Có thời gian chờ chống spam (3 giây cho Emoji, 8 giây cá nhân và 4 giây toàn phòng cho Sound Meme) cùng nút Tắt/Bật phản ứng vui ngay trong menu của Quản trò.',
      },
    ],
  },
  {
    version: 'v3.15.0',
    releaseType: 'minor',
    date: '2026-12-28',
    title: 'Danh sách phòng trực tiếp & mật khẩu 4 số random',
    items: [
      {
        id: 'v3150-room-browser-bottom-sheet',
        tag: 'update',
        summary: 'Mở rộng nút Vào bàn thành Bottom Sheet gọn trên điện thoại với 2 tab: Danh sách phòng và Nhập mã 4 số. Bạn có thể xem các phòng Đang chờ, Đang chơi, Đang tổng kết ngay trên máy chủ, lọc nhanh phòng đang chờ, tìm theo tên hoặc mã bàn, rồi chạm cả thẻ để vào (phòng Đang chơi mở sẵn nút Xin Quản trò cho vào lại ghế).',
      },
      {
        id: 'v3150-random-4digit-pin-password',
        tag: 'update',
        summary: 'Khi lập bàn nhiều máy, bạn có thể bật mật khẩu phòng 4 chữ số ngẫu nhiên (kèm nút đổi mã). Trên điện thoại, màn hình nhập mật khẩu dùng 1 ô phủ trên 4 khung số lớn để tự bật bàn phím số to, dán nhanh và báo rung khi gõ sai.',
      },
      {
        id: 'v3150-qr-invite-bypass-and-lobby-copy',
        tag: 'ux',
        summary: 'Quét mã QR hoặc mở link mời trong Phòng chờ sẽ vào thẳng mà không cần nhập mật khẩu (trừ khi Host bấm Khóa phòng). Trong Phòng chờ của Host có thêm mục xem/ẩn mật khẩu và nút Copy mã + MK để gửi nhanh qua Zalo hay Messenger.',
      },
      {
        id: 'v3150-mobile-ergonomics-and-safety',
        tag: 'ux',
        summary: 'Tự thu gọn tên đã lưu thành một dòng nhỏ để không che danh sách phòng, giữ phòng hiện trên danh sách 90 giây nếu Host tạm thoát sang app khác gửi mã, và tự ẩn phòng trống quá thời gian đó.',
      },
    ],
  },
  {
    version: 'v3.14.0',
    releaseType: 'minor',
    date: '2026-12-27',
    title: 'Thêm 2 vai Ma Sói mới: Sói Đầu Đàn & Sói Trù Yểm',
    items: [
      {
        id: 'v3140-add-alpha-wolf',
        tag: 'update',
        summary: 'Thêm Sói Đầu Đàn (phe Ma Sói). Sau khi có ít nhất 1 đồng đội Sói ngã xuống, bạn mở khóa nút hú ẩn trong menu pha Ngày (dùng 1 lần/ván) để thông báo toàn bàn nhân đôi phiếu bầu của toàn bộ bầy Sói hôm đó và ẩn tên người bỏ phiếu (tối đa 3 phiếu nếu kiêm Trưởng làng).',
      },
      {
        id: 'v3140-add-voodoo-wolf',
        tag: 'update',
        summary: 'Thêm Sói Trù Yểm (phe Ma Sói). Ngoài lượt đi săn cùng bầy, bạn có 2 lần/ván (bàn 12–16 người là 3 lần) nguyền 1 người sống bất kỳ — kể cả chính mình hay đồng đội Sói — bị cấm nói và khóa luôn quyền bỏ phiếu ngày hôm sau. Không chọn trùng 2 đêm liên tiếp, chạy song song cùng Người phù phép và có thể bị Luyện đan sư chặn hoặc giải.',
      },
      {
        id: 'v3140-wolf-icons-and-ui',
        tag: 'ux',
        summary: 'Bổ sung ảnh biểu tượng Sói Đầu Đàn và Sói Trù Yểm theo bộ vector viền vàng – xanh ngọc chung của web, kèm giao diện chọn lượt đêm, banner công khai ngày Sói hú và khóa nút bỏ phiếu cho người bị trù yểm.',
      },
    ],
  },
  {
    version: 'v3.13.0',
    releaseType: 'minor',
    date: '2026-12-27',
    title: 'Thêm vai trò mới Kỵ Sĩ Đêm',
    items: [
      {
        id: 'v3130-add-night-rider',
        tag: 'update',
        summary: 'Thêm vai trò Kỵ Sĩ Đêm (phe Dân, gói Suy Luận). Bạn có một lượt Bứt Tốc dùng chung cho cả ván: giữ ở nhà thì thoát chết lần đầu khi bị Sói cắn, còn khi băng qua nhà người khác để đỡ đòn thay thì mất giáp ngay dù Sói có cắn trúng hay không.',
      },
      {
        id: 'v3130-night-rider-steer',
        tag: 'balance',
        summary: 'Mỗi đêm Kỵ Sĩ Đêm chọn sẵn hướng Trái hoặc Phải. Nếu đã hết Bứt Tốc mà bị Sói cắn chết tại nhà, người còn sống ngồi sát bên theo hướng đó sẽ chết theo và không thông báo vai trò. Khi đỡ đòn thay ở nhà người khác thì Phù thủy vẫn thấy và cứu được bình thường.',
      },
      {
        id: 'v3130-night-rider-art-ui',
        tag: 'ux',
        summary: 'Bổ sung ảnh biểu tượng Kỵ Sĩ Đêm theo phong cách viền vàng – xanh ngọc chung của web, kèm giao diện chọn hướng Trái/Phải và danh sách người băng qua nhà gọn trên điện thoại.',
      },
      {
        id: 'v3130-fix-role-image-count-test',
        tag: 'fix',
        summary: 'Sửa lại mô tả ngắn của Kỵ Sĩ Đêm cho gọn trên màn hình xem vai và đồng bộ danh sách kiểm tra ảnh đủ 49 vai trò.',
      },
      {
        id: 'v3130-plaguebearer-2hop-large-tables',
        tag: 'balance',
        summary: 'Trên bàn đông từ 10 người trở lên, mầm bệnh của Kẻ Gieo Dịch giờ lan được tối đa 2 bước ngay trong cùng một đêm qua các tương tác thật. Mỗi đêm vẫn giữ giới hạn tối đa một con Sói mới bị lây, giữ nguyên mốc lây 100% để hóa Thần Chết và hoàn toàn âm thầm với cả bàn.',
      },
      {
        id: 'v3130-plaguebearer-last-night-intel',
        tag: 'ux',
        summary: 'Khi tỉnh dậy mỗi đêm (trước lúc hóa Thần Chết), Kẻ Gieo Dịch được xem riêng danh sách những người mới bị lây từ đêm trước ngay trong khung trạng thái ban đêm.',
      },
    ],
  },
  {
    version: 'v3.12.6',
    releaseType: 'patch',
    date: '2026-12-27',
    title: 'Giảm RAM âm thanh trên điện thoại & giữ kết nối tốt hơn khi tắt màn hình',
    items: [
      {
        id: 'v3126-audio-ram-preload',
        tag: 'audio',
        summary: 'Giảm bộ nhớ âm thanh trên máy phát loa bằng cách giữ sẵn bản nén trong máy thay vì giải mã toàn bộ giọng đầu đêm. Khi chuyển giữa sảnh chờ và ban đêm, nhạc nền cũ cũng được giải phóng ngay, còn nhạc đang phát vẫn lặp mượt và tự hạ nhỏ khi gọi vai trên iPhone.',
      },
      {
        id: 'v3126-audio-cache-cleanup',
        tag: 'audio',
        summary: 'Giữ lại âm thanh đã tải khi chơi tiếp ván mới để đỡ tốn 4G, và dọn sạch bộ nhớ âm thanh tạm khi rời phòng hoặc đóng bàn.',
      },
      {
        id: 'v3126-longer-recovery-window',
        tag: 'fix',
        summary: 'Tăng thời gian giữ kết nối tạm trên máy chủ từ 2 phút lên 5 phút. Điện thoại lỡ tắt màn hình giữa đêm dài của bàn 12–16 người sẽ nối lại nhanh và ít bị văng hơn.',
      },
      {
        id: 'v3126-server-sweep-and-logs',
        tag: 'fix',
        summary: 'Máy chủ tự dọn bộ đệm giới hạn truy cập cũ mỗi 5 phút và ghi thêm thông số RAM cùng lý do rớt mạng vào log nội bộ (không lưu tên, mã phòng riêng hay vai trò) để tiện theo dõi khi chơi đông.',
      },
    ],
  },
  {
    version: 'v3.12.5',
    releaseType: 'patch',
    date: '2026-12-27',
    title: 'Sửa lỗi 2 Host, dễ vào lại bàn & chỉnh Pháp sư sói, Bảo vệ',
    items: [
      {
        id: 'v3125-fix-dual-host',
        tag: 'fix',
        summary: 'Sửa lỗi phòng chờ hiện 2 nhãn HOST cùng lúc sau khi đổi Quản trò. Quản trò mới giờ có thể mời rời bàn hoặc cấp link vào lại cho ghế #00 bình thường.',
      },
      {
        id: 'v3125-session-recovery-and-reclaim',
        tag: 'ux',
        summary: 'Giữ nút Khôi phục ván đấu xuyên suốt khi chơi liên tiếp nhiều ván, kể cả lúc rớt 4G hay tải lại trang. Nếu mất hẳn phiên trên máy, bạn có thể bấm Xin Quản trò cho vào lại ghế để chủ bàn duyệt ngay, hoặc Quản trò cấp link QR trực tiếp trong menu ⋮.',
      },
      {
        id: 'v3125-connection-bar-and-retry',
        tag: 'fix',
        summary: 'Thêm thanh báo mất kết nối kèm nút thử nối lại ngay giữa ván, đồng thời tự ngắt kết nối kẹt khi mở lại từ ứng dụng nền để vào bàn nhanh hơn.',
      },
      {
        id: 'v3125-sorcerer-wolf-pack',
        tag: 'balance',
        summary: 'Pháp sư sói giờ thức dậy đi cắn chung cùng bầy Sói, thấy mặt đồng đội và soi tìm Tiên tri ngay sau lượt cắn thay vì tách riêng cuối đêm. Các bộ bài gợi ý có Pháp sư sói cũng được cân lại số Sói cho hợp lý.',
      },
      {
        id: 'v3125-bodyguard-mandatory-protect',
        tag: 'balance',
        summary: 'Bảo Vệ bắt buộc chọn 1 người để che chắn mỗi đêm khi vẫn còn mục tiêu hợp lệ.',
      },
      {
        id: 'v3125-ui-rematch-seatmap-fixes',
        tag: 'fix',
        summary: 'Sửa lỗi bấm Chơi ván mới ở màn tổng kết khi phòng đã về sảnh, giữ tiêu đề gọn trên điện thoại, và đánh số ghế người chơi từ #01 cho cả chế độ 1 máy lẫn nhiều máy.',
      },
      {
        id: 'v3125-dynamic-seatmap-and-lobby-buttons',
        tag: 'ux',
        summary: 'Vòng tròn ghế giờ tự co giãn kích thước ô, bán kính và khoảng cách theo đúng số người (6 đến 16) cùng chiều rộng màn hình nên bớt cắt tên và không đè nhãn. Ba nút Gợi ý bài, Luật phòng, Đặt lại trong Phòng chờ cũng được làm thành nút bấm lớn, có màu và icon rõ ràng hơn.',
      },
      {
        id: 'v3125-lighter-broadcast-large-tables',
        tag: 'fix',
        summary: 'Giảm lượng dữ liệu gửi lại cho cả bàn khi có người rớt mạng hoặc vào lại ở phòng 11–16 người, đồng thời phát hiện kết nối kẹt nhanh hơn để hạn chế rớt mạng dây chuyền.',
      },
      {
        id: 'v3125-anti-repeat-all-roles',
        tag: 'balance',
        summary: 'Chặn tình trạng 1 người chơi nhận trùng 1 vai 3 ván liên tiếp cho tất cả các vai (kể cả Dân làng và Ma sói) khi chơi nhiều ván liền nhau trong cùng phòng.',
      },
      {
        id: 'v3125-night-voice-reliability',
        tag: 'fix',
        summary: 'Sửa lỗi đôi lúc mất tiếng gọi dậy ở Phù thủy và các vai ban đêm trên 4G. Giọng các vai trong bộ bài giờ được tải sẵn từ lúc xem vai, tải chậm vẫn phát đầy đủ từ đầu câu thay vì bỏ lỡ, và tự chuyển sang kênh phát dự phòng khi trình duyệt chặn âm thanh nền.',
      },
    ],
  },
  {
    version: 'v3.12.4',
    releaseType: 'patch',
    date: '2026-12-26',
    title: 'Tự tăng thời gian thảo luận theo số người sống',
    items: [
      {
        id: 'v3124-auto-scale-day-discussion',
        tag: 'ux',
        summary: 'Bàn trên 6 người sống giờ sẽ tự có thêm 30 giây thảo luận cho mỗi người (tối đa 10 phút), rồi ngắn dần khi ít người lại. Phiên Xử Gấp cũng tự chia đôi theo mức này. Bạn có thể chọn thêm mốc 360 giây hoặc tắt tự tăng trong Cài đặt phòng.',
      },
    ],
  },
  {
    version: 'v3.12.3',
    releaseType: 'patch',
    date: '2026-12-26',
    title: 'Giọng đọc vai mới & gọn lại sự kiện Tuần Trăng',
    items: [
      {
        id: 'v3123-plaguebearer-alchemist-voice',
        tag: 'audio',
        summary: 'Quản trò giờ đã gọi tên trực tiếp Kẻ gieo dịch và Luyện đan sư vào ban đêm để cả bàn dễ bắt nhịp hơn.',
      },
      {
        id: 'v3123-lunar-dead-and-reveal-guards',
        tag: 'balance',
        summary: 'Mặc định tắt các sự kiện bắt người chết thao tác (Cầu Hồn, Oan Hồn Chỉ Mặt, Lời Trăng Trối). Khi phòng tắt lộ vai lúc chết, các sự kiện gây lộ vai như Trăng Máu, Thừa Thắng Xông Lên và Đao Phủ cũng tự ẩn đi.',
      },
      {
        id: 'v3123-sleepwalker-secrecy-fix',
        tag: 'fix',
        summary: 'Sửa Tiên Tri Mộng Du không còn đọc thẳng các vai ẩn như Sói ẩn mình, Người lai sói hay Thằng điên lên loa, và gọi đúng tên Thần Chết khi dịch bệnh đã bùng phát.',
      },
    ],
  },
  {
    version: 'v3.12.2',
    releaseType: 'patch',
    date: '2026-12-26',
    title: 'Làm gọn vai Thằng điên cho dễ suy luận hơn',
    items: [
      {
        id: 'v3122-madman-pool-and-logical-noise',
        tag: 'balance',
        summary: 'Thằng điên giờ chỉ giả 8 vai khó lộ (bỏ Người phù phép, Kẻ phá rối và Kẻ báo thù vì sáng ra rất dễ bị phát hiện). Khi soi, máy không bao giờ báo quá số Sói thật trên bàn và sẽ cài ít nhất một kết quả sai trong 2 lần soi đầu để tránh ăn may soi đúng cả ván.',
      },
      {
        id: 'v3122-madman-cache-and-state-fixes',
        tag: 'fix',
        summary: 'Soi lại cùng một người sẽ giữ nguyên kết quả cũ, chỉ đổi khi có người tráo chỗ hoặc nạn nhân biến thành Sói. Nhân bản kế thừa Thằng điên cũng được làm mới sạch bộ đếm.',
      },
      {
        id: 'v3122-madman-lobby-warning-and-docs',
        tag: 'ux',
        summary: 'Hiện lời nhắc nhẹ khi xếp Thằng điên vào bàn dưới 8 người và viết lại phần giải thích vai trò cho dễ hiểu hơn.',
      },
    ],
  },
  {
    version: 'v3.12.1',
    releaseType: 'patch',
    date: '2026-12-26',
    title: 'Nhiễu có trọng số, tối đa 2 Thằng điên & vá logic vai giả',
    items: [
      {
        id: 'v3121-madman-weighted-noise-and-cap',
        tag: 'balance',
        summary: 'Chuyển kết quả soi của Thằng điên từ đảo ngược 100% sang Nhiễu có trọng số theo noiseSeed CSPRNG (Sói 80% ra Dân, Sói ẩn mình 85% ra Dân, Dân 65% ra Dân / 35% ra Sói, EXACT_ROLE lấy vai trong deck) để triệt tiêu lỗi tự đoán ngược Reverse-Oracle; cho phép tối đa 2 Thằng điên ở bàn từ 10 người (chia 2 vai giả khác nhau).',
      },
      {
        id: 'v3121-madman-fake-role-fixes',
        tag: 'fix',
        summary: 'Vá các lỗi logic vai giả của Thằng điên: khóa bình thứ 2 cùng đêm cho Phù thủy giả (action.heal/.poisonTargetId), sinh 2 nạn nhân giả đêm cắn 2, kiểm tra allowWitchSelfHeal & allowBodyguardSelfProtect, cô lập lastMutedPlayerId của Người phù phép giả, đồng bộ foxKeptPower, fallback targetIds cho Kẻ đổi chỗ, và giữ log đêm cuối khi Thằng điên chết cùng đêm hành động.',
      },
      {
        id: 'v3121-madman-lobby-counter-ux',
        tag: 'ux',
        summary: 'Thêm bộ đếm - count + (0–2) cho Thằng điên ngay trong modal Vai trò nâng cao & tìm kiếm ở Lobby, kèm kiểm tra chặn chọn 2 Thằng điên ở bàn < 10 hoặc thiếu vai giả khác nhau.',
      },
    ],
  },
  {
    version: 'v3.12.0',
    releaseType: 'minor',
    date: '2026-12-24',
    title: 'Vai trò mới #48: Luyện đan sư (Alchemist)',
    items: [
      {
        id: 'v3120-alchemist-role',
        tag: 'update',
        summary: 'Thêm vai trò mới #48 phe Dân Luyện đan sư (alchemist) với bộ 3 đan dược 1–1–1: Tẩy Tủy Đan (giải 7 hiệu ứng xấu thật + báo CÓ/KHÔNG), Dưỡng Hồn Đan (miễn debuff đêm + kéo dài sinh mệnh 1 buổi sáng khi bị giết), và Hóa Công Tán (độc trễ, báo bí mật cho nạn nhân lúc bình minh và chết trước giờ bỏ phiếu).',
      },
      {
        id: 'v3120-alchemist-ui-and-assets',
        tag: 'ux',
        summary: 'Thêm icon Art-Deco alchemist.webp, UI 3 tab đan dược trong NightScreen, banner cảnh báo bí mật kèm nút ẩn trong DayScreen, mô tả từ điển (⚗️) và cảnh báo nhẹ bàn < 9 người chọn chung witch + alchemist.',
      },
      {
        id: 'v3120-alchemist-balance',
        tag: 'balance',
        summary: 'Tách bạch rõ với Phù Thủy (không thấy nạn nhân Sói, không cứu AOE, giữ mỗi loại đan đúng 1 lần/ván để không làm yếu arsonist, plaguebearer, pied_piper, cult_leader, spellcaster, rusty_knight); Hóa Công Tán không xuyên bất tử của Thần Chết.',
      },
    ],
  },
  {
    version: 'v3.11.0',
    releaseType: 'minor',
    date: '2026-12-24',
    title: 'Vai trò mới #47: Kẻ gieo dịch → Thần Chết (Phe Thứ 3)',
    items: [
      {
        id: 'v3110-plaguebearer-role',
        tag: 'update',
        summary: 'Thêm vai trò mới #47 Phe Thứ 3 Kẻ gieo dịch (plaguebearer): mỗi đêm gieo mầm cho 1 người; khi tương tác đêm (soi, cắn, cứu, độc, bảo vệ, phù phép, tưới xăng, thôi miên, cải đạo, đổi chỗ), mầm bệnh lan ngầm 1 bước. Khi 100% người sống còn lại nhiễm bệnh, cuối đêm phát thông báo công khai "Dịch bệnh đã bùng phát! Thần Chết đã giáng thế!" (không lộ tên) và thắng độc tôn (PLAGUEBEARER) khi sống sót cuối cùng hoặc thắng 1v1 cuối ván',
      },
      {
        id: 'v3110-pestilence-form-and-seer',
        tag: 'update',
        summary: 'Ở hình thái Thần Chết: bất tử ban đêm (miễn Sói cắn, Sói trắng, Sói đại ca, Sói nguyền, độc Phù thủy, đạn Kẻ báo thù, lửa Phóng hỏa) và mỗi đêm giết 1 người xuyên khiên Bảo vệ, bình cứu Phù thủy và giáp Già làng (không làm mất phép phe Dân). Tiên tri soi trước biến hình thấy Dân làng; sau biến hình thấy thẳng ☠️ THẦN CHẾT (PHE THỨ 3) (Thằng điên giả Tiên tri đảo thành Dân làng)',
      },
      {
        id: 'v3110-plaguebearer-ui-and-assets',
        tag: 'ux',
        summary: 'Thêm icon Art-Deco 50/50 chia đôi (bác sĩ dịch hạch / Thần Chết) plaguebearer.webp, mô tả từ điển vai trò (🦠), tiến độ "Đã nhiễm: X/N" bí mật chỉ riêng chủ vai thấy trong NightScreen, tiêu đề lượt đêm giữ an toàn không lộ biến hình, banner "THẦN CHẾT CHIẾN THẮNG!" ở SummaryScreen và định dạng nhật ký lây bệnh/bùng phát/kết liễu',
      },
      {
        id: 'v3110-plaguebearer-balance',
        tag: 'balance',
        summary: 'Cân bằng cho bàn 6–16 người (balanceWeight: -9, infoScore: -1): giới hạn lây tối đa 1 con Sói/đêm khi Bầy Sói cắn trúng người nhiễm; chưa bật phản sát hàng loạt khi bị ghé thăm; hành động ảo của Thằng điên không lây bệnh; Thầy đồng soi người chết không lây; dấu nhiễm tự xóa nếu Kẻ gieo dịch chết trước khi biến hình (trừ khi Nhân bản kế thừa); cảnh báo nhẹ khi bàn dưới 10 người chọn chung Kẻ phóng hỏa + Kẻ gieo dịch',
      },
    ],
  },
  {
    version: 'v3.10.0',
    releaseType: 'minor',
    date: '2026-12-24',
    title: 'Vai trò mới #46: Thằng điên (Madman)',
    items: [
      {
        id: 'v3100-madman-role',
        tag: 'update',
        summary: 'Thêm vai trò mới #46 Thằng điên (madman) — phe Dân, luôn ảo tưởng mình là 1 trong 11 vai Dân có thao tác đêm (bao gồm Phù thủy), mọi kết quả soi bị đảo ngược và mọi phép can thiệp vô hiệu; giữ nguyên Kẻ say rượu (drunk) cũ',
      },
      {
        id: 'v3100-madman-assets-ui-summary',
        tag: 'update',
        summary: 'Thêm ảnh minh họa riêng madman.webp, mô tả trong từ điển vai trò, bảng cân bằng/tương tác và tiết lộ vai giả tại màn Tổng kết cùng nhật ký ván đấu',
      },
      {
        id: 'v3100-madman-isolation-and-timing-safety',
        tag: 'fix',
        summary: 'Tách kết quả soi theo từng người chơi (investigationResultsByPlayer), cô lập tài nguyên/nạn nhân giả cho Phù thủy ảo, đồng bộ chờ đủ người trong lượt chung (chống timing leak) và bảo mật tuyệt đối không lộ vai madman trong suốt ván',
      },
    ],
  },
  {
    version: 'v3.9.1',
    releaseType: 'patch',
    date: '2026-12-24',
    title: 'Chuẩn hóa thuật toán chia vai CSPRNG & giảm lặp vai liên tiếp',
    items: [
      {
        id: 'v391-csprng-fisher-yates-shuffle',
        tag: 'fix',
        summary: 'Thay thế thuật toán xáo bài .sort(Math.random() - 0.5) bị sai lệch phân phối ở chế độ 1 máy và chuẩn hóa presets.ts sang Fisher-Yates dùng crypto.getRandomValues (rejection sampling loại bỏ modulo bias)',
      },
      {
        id: 'v391-soft-anti-repeat-role-assignment',
        tag: 'ux',
        summary: 'Bổ sung cơ chế Soft Anti-Repeat (90/10) theo lịch sử 3 ván gần nhất trên cả Server và 1 máy: giảm mạnh tỷ lệ trùng vai liên tiếp (~75–85% ít lặp hơn) nhưng vẫn giữ 10% ngẫu nhiên thuần để chống suy luận loại trừ vai ván trước',
      },
      {
        id: 'v391-hunter-death-taunt-audio',
        tag: 'audio',
        summary: 'Thêm âm thanh mới (hunter_death_taunt) phát ngay khi Thợ săn vừa chết hoặc lật bài chuẩn bị rút súng bắn trên cả chế độ 1 máy và Nhiều máy',
      },
      {
        id: 'v391-third-party-win-audio',
        tag: 'audio',
        summary: 'Cập nhật âm thanh chiến thắng phe Thứ 3 (game_over_third_party, cắt gọn từ clip 00:01.35–00:14.64) phát khi phe Thứ 3 giành chiến thắng trên cả chế độ 1 máy và Nhiều máy',
      },
    ],
  },
  {
    version: 'v3.9.0',
    releaseType: 'minor',
    date: '2026-12-23',
    title: 'Xác nhận 2 bước Bầy Sói, chuyển Host tự động, đồng bộ âm thanh & đại tu di động',
    items: [
      {
        id: 'v390-wolf-pack-two-step-confirm',
        tag: 'update',
        summary: 'Tách lượt Bầy Ma Sói ở chế độ Nhiều máy (khi còn từ 2 Sói sống) thành 2 bước: Bước 1 chọn nạn nhân, Bước 2 hiển thị nạn nhân dự kiến để 100% Sói bấm Xác nhận chốt mới qua lượt (đổi mục tiêu tự hủy chốt; hết 120 giây tự chốt theo Bước 1)',
      },
      {
        id: 'v390-host-auto-failover',
        tag: 'update',
        summary: 'Tự động chuyển quyền Quản trò sang người chơi đang kết nối khi Host rời phòng hoặc mất kết nối quá 30 giây (tự nâng lên PLAYER_HOST, mở loa quản trò, bảo toàn ghế/vai nếu Host cũ quay lại và không lộ vai trò)',
      },
      {
        id: 'v390-spellcaster-mute-announcement-option',
        tag: 'update',
        summary: 'Thêm tùy chọn phòng cho Người phù phép (chỉ hiện trong Cài đặt khi bộ bài có vai này): cho phép tắt thông báo công khai ai bị cấm nói vào buổi sáng (mặc định vẫn BẬT công khai; khi tắt, chỉ riêng người bị cấm nói nhận cảnh báo bí mật kèm nút ẩn tránh lộ màn hình)',
      },
      {
        id: 'v390-audio-sync-and-kick-eviction',
        tag: 'fix',
        summary: 'Đồng bộ hóa âm thanh giữa các máy trong chế độ Nhiều máy bằng audio:cue từ server (dùng chung biến thể lời dẫn và hẹn giờ theo serverClockOffsetMs / Web Audio clock); sửa lỗi xóa người chơi khỏi phòng nhưng máy họ chưa tự thoát ngay (phát room:kicked, rời room và xóa phiên)',
      },
      {
        id: 'v390-perf-stability-and-room-hardening',
        tag: 'update',
        summary: 'Cải thiện độ mượt và ổn định kết nối di động (gộp snapshot giảm 3–4x re-render, chống bão auto-resume khi mở khóa máy, tăng ngưỡng ping chịu tắt màn hình, tách presence, lazy-load màn hình, cache âm thanh /media/*.dat kèm LRU RAM, tra cứu disconnect O(1)) và gia cố phòng chơi (rate limit, trần số phòng, mã phòng CSPRNG, khóa phòng Lobby, đá socket cũ, thông báo cleanup/shutdown)',
      },
      {
        id: 'v390-untimed-special-phases-and-skip',
        tag: 'update',
        summary: 'Gỡ đồng hồ đếm ngược 6 pha đặc biệt buổi sáng kèm nút bỏ qua khi AFK có xác nhận 2 bước cho Quản trò; sửa kẹt mềm khi trục xuất khẩn cấp và dọn timer cuối ván (từ PR #39 9ea71b3)',
      },
      {
        id: 'v390-mobile-ui-overhaul',
        tag: 'ux',
        summary: 'Đại tu giao diện di động (thanh Host 48px kèm bảng trượt, đồng hồ gọn DayScreen, HostScreen 3 tab, Phù thủy 2 tab Bình Cứu / Bình Độc) và sửa lỗi ảnh bài Android WebView, cắt chữ, tràn header, lag blur/pulse (từ PR #39 fac73ac, fb94176)',
      },
      {
        id: 'v390-mobile-reconnect-and-reclaim-ticket',
        tag: 'update',
        summary: 'Thêm phiếu khôi phục ghế dùng 1 lần (ReclaimTicketModal), nhãn AFK 10 phút, cảnh báo mở bằng Chrome trên trình duyệt nhúng Android; sửa lỗi mất chạm, dán mã phòng và snapshot cũ khi kết nối lại (từ PR #39 ce4e453)',
      },
      {
        id: 'v390-engine-rules-and-role-locks',
        tag: 'fix',
        summary: 'Khóa luật treo cổ đa số (MAJORITY), chọn ngẫu nhiên khi hòa bầu Trưởng làng, banner Nước Thánh Mục Sư và nhắc sáng Sói nguyền; sửa Bình Cứu/Bảo vệ chặn Sói nguyền và khóa tự đầu độc, tự cắn, câm 2 đêm liên tiếp (từ PR #39 8a1d159, bd138d8)',
      },
    ],
  },
  {
    version: 'v3.8.4',
    releaseType: 'patch',
    date: '2026-12-18',
    title: 'Chống chụp đa nhiệm, dư ảnh vai cũ, ánh màu phe & jitter nhịp đêm',
    items: [
      {
        id: 'v384-app-switcher-night-hide',
        tag: 'fix',
        summary: 'Tự động thu màn hình hành động ban đêm về nền tối sleep ngay khi chuyển tab, vuốt đa nhiệm (App Switcher) hoặc kéo Control Center để hệ điều hành không chụp lộ thẻ vai trò',
      },
      {
        id: 'v384-no-stale-role-image-flash',
        tag: 'fix',
        summary: 'Gắn key theo người chơi/vai và ẩn ảnh khi đang nạp trên NightScreen & RoleRevealScreen để triệt tiêu hiện tượng chớp dư ảnh vai cũ khi chuyền máy ở mạng chậm',
      },
      {
        id: 'v384-night-stealth-low-glare-palette',
        tag: 'ux',
        summary: 'Áp dụng bảng màu tối trầm đồng nhất (Night Stealth Palette) cho màn hình hành động ban đêm, giảm độ chói nút bấm và loại bỏ ánh đỏ/xanh lá/tím hắt lên mặt hoặc tròng kính',
      },
      {
        id: 'v384-multi-device-post-action-jitter',
        tag: 'fix',
        summary: 'Thêm độ trễ ngẫu nhiên (jitter 0–3 giây) vào sàn lượt thật phía Server ở chế độ Nhiều máy để phân phối thời gian trùng khớp với lượt giả, chống đoán thời điểm bấm sớm',
      },
    ],
  },
  {
    version: 'v3.8.3',
    releaseType: 'patch',
    date: '2026-12-18',
    title: 'Chống lộ vai qua màn hình, rung máy & đồng hồ ban đêm',
    items: [
      {
        id: 'v383-hide-night-deadline-public',
        tag: 'fix',
        summary: 'Ẩn hoàn toàn đồng hồ đếm ngược lượt đêm (30s vs 11s) khỏi PublicRoomView, TimerSnapshot và bảng HostScreen để không lộ vai còn sống/đã chết; chỉ gửi turnDeadlineAt riêng cho đúng người đang thức',
      },
      {
        id: 'v383-no-vibrate-or-auto-open-night',
        tag: 'fix',
        summary: 'Bỏ rung máy (vibrate) và không tự bật sáng lá bài ở chế độ Nhiều máy khi đến lượt đêm; người chơi nghe gọi tên vai rồi chủ động chạm mở, xong đóng về màn tối sau 250ms và Bầy Sói có nút ẩn màn hình khi chờ đồng đội',
      },
      {
        id: 'v383-single-device-neutral-sleep-and-reveal-sync',
        tag: 'fix',
        summary: 'Ở chế độ 1 máy: màn hình chờ tự xóa dòng "✓ Đã ghi nhận" sau 2.5 giây để giống hệt lượt giả, và khóa đồng bộ playerId khi chuyền máy xem vai để tránh lóe vai người trước',
      },
      {
        id: 'v383-day-stealth-priest-doused-and-hold-peek',
        tag: 'ux',
        summary: 'Ẩn nút Tạt Nước Thánh (Mục sư) vào menu tùy chọn ⋮ ở chế độ Nhiều máy, thêm nút thu gọn cảnh báo tẩm dầu và đặt ngưỡng giữ 200ms cho "Giữ để xem vai" để tránh quẹt nhầm làm lộ bài ban ngày',
      },
    ],
  },
  {
    version: 'v3.8.2',
    releaseType: 'patch',
    date: '2026-12-18',
    title: 'Chống cắt tiếng Quản trò & bịt kẽ hở lộ vai qua loa ở chế độ 1 máy',
    items: [
      {
        id: 'v382-no-cut-voice-on-confirm',
        tag: 'fix',
        summary: 'Sửa lỗi tiếng Quản trò bị cắt ngang khi người chơi bấm xác nhận mục tiêu trong lúc loa đang đọc ở chế độ 1 máy, tránh làm lộ vai đang thức',
      },
      {
        id: 'v382-voice-guard-before-advance',
        tag: 'fix',
        summary: 'Chờ giọng Quản trò (kể cả câu night_start và câu nhắc night_hurry_up) đọc xong hoàn toàn + khoảng lặng an toàn trước khi chuyển sang vai tiếp theo',
      },
      {
        id: 'v382-anti-leak-hurry-and-replay',
        tag: 'fix',
        summary: 'Đồng nhất nhịp thời gian và câu nhắc night_hurry_up giữa lượt thật và lượt giả; chặn loa tự phát lại câu cũ khi người chơi chạm mở lượt và ẩn nút tắt loa trên màn hình chọn mục tiêu 1 máy',
      },
      {
        id: 'v382-bluetooth-keepalive-and-intro-warn',
        tag: 'ux',
        summary: 'Giữ kết nối DAC loa Bluetooth/iOS ổn định suốt đêm 1 máy và hiển thị nút bật loa nhanh ngay ở màn hình chuẩn bị đi ngủ nếu loa đang tắt',
      },
      {
        id: 'v382-multi-device-server-voice-floor',
        tag: 'fix',
        summary: 'Chế độ Nhiều máy: nâng thời gian vào giấc ngủ mặc định lên 9 giây (đủ cho mọi biến thể night_start) và giữ sàn thời gian phía Server theo độ dài lời gọi từng vai (tới 13 giây) để không cắt ngang loa máy Host khi người chơi bấm nhanh hoặc ở lượt giả',
      },
      {
        id: 'v382-multi-device-hurry-guard',
        tag: 'fix',
        summary: 'Chế độ Nhiều máy: chờ giọng chính trên máy Host đọc xong mới phát câu nhắc night_hurry_up và chặn phát bù câu cũ khi Host kiêm người chơi (PLAYER_HOST) chạm mở lượt',
      },
    ],
  },
  {
    version: 'v3.8.1',
    releaseType: 'patch',
    date: '2026-12-18',
    title: 'Cố định thanh bỏ phiếu, sơ đồ bàn tròn pha Ngày & nhãn vị trí (Bạn)',
    items: [
      {
        id: 'v381-fixed-vote-dock',
        tag: 'fix',
        summary: 'Sửa lỗi thanh xác nhận bỏ phiếu trên điện thoại bị trượt theo trang khi cuộn: chuyển sang footer dock cố định ở đáy màn hình cho cả chế độ Nhiều máy và 1 máy',
      },
      {
        id: 'v381-day-circular-table',
        tag: 'ux',
        summary: 'Sắp xếp người chơi theo sơ đồ ngồi bàn tròn thống nhất ở toàn bộ pha Ngày (bỏ phiếu treo cổ, bầu Trưởng làng, bỏ phiếu lại, tab Bàn chơi và các pha chọn mục tiêu đặc biệt), hỗ trợ xoay 180° và chuyển nhanh sang dạng lưới',
      },
      {
        id: 'v381-self-seat-badge',
        tag: 'ux',
        summary: 'Hiển thị rõ nhãn "(Bạn)" kèm viền nổi bật tại đúng vị trí ghế của người chơi trên sơ đồ bàn tròn, dạng lưới (cả Ngày & Đêm) và danh sách phòng chờ để không quên chỗ ngồi',
      },
    ],
  },
  {
    version: 'v3.8.0',
    releaseType: 'minor',
    date: '2026-12-18',
    title: 'Đồng bộ đồng hồ toàn pha, tối ưu thao tác & tùy chọn tẩm dầu Kẻ phóng hỏa',
    items: [
      {
        id: 'v380-arsonist-doused-option',
        tag: 'update',
        summary: 'Thêm tùy chọn phòng cho Kẻ phóng hỏa: bật/tắt việc người bị tẩm dầu có biết mình dính dầu hay không (mặc định Tắt); khi bật, điện thoại nạn nhân hiện cảnh báo trực quan và tự biến mất nếu Kẻ phóng hỏa bị loại',
      },
      {
        id: 'v380-server-clock-sync',
        tag: 'update',
        summary: 'Đồng bộ đồng hồ thời gian thực Server–Client (serverNow) cho mọi pha để loại bỏ sai lệch đếm ngược giữa các thiết bị',
      },
      {
        id: 'v380-auto-flow-no-extra-buttons',
        tag: 'ux',
        summary: 'Gỡ nút xác nhận xem vai của Quản trò và nút "Chốt kết quả bỏ phiếu" ở Nhiều máy: tự động vào Đêm 1 khi đủ 100% xem vai và tự chốt phiếu sang Đêm (rút chờ kết quả xuống 5 giây)',
      },
      {
        id: 'v380-reduce-player-taps',
        tag: 'ux',
        summary: 'Giảm thao tác trên điện thoại: hiển thị tiến độ Đã vote X/Y, bỏ nút khóa "Đổi phiếu" để chạm đổi trực tiếp, ghim nút xác nhận dưới mép màn hình và hỗ trợ 1 chạm Bỏ qua cho Sói nguyền / Kẻ phá rối',
      },
      {
        id: 'v380-night-intro-and-turn-jump-fix',
        tag: 'fix',
        summary: 'Sửa lỗi chớp/kẹt 0 giây lúc vào giấc ngủ sau khi xem vai và lỗi lượt đêm (như Sói tuyết) nhảy vai sớm do lệch đồng hồ hoặc bộ đếm rớt mạng 30 giây cắt ngang lượt dài hơn',
      },
      {
        id: 'v380-all-phase-countdown-fixes',
        tag: 'fix',
        summary: 'Sửa lỗi đồng hồ khóa vote ban ngày bị đóng băng ở 60s, sửa tỷ lệ vòng đếm giờ thảo luận khi tùy chỉnh thời lượng/+30s, bổ sung đồng hồ 10s pha truyền Trưởng làng, hiển thị đúng pha Tuần Trăng trên Bảng Host và sửa kẹt Pause/Resume trước khi vào Đêm',
      },
      {
        id: 'v380-vote-tally-accuracy-fix',
        tag: 'fix',
        summary: 'Sửa triệt để lỗi đủ người vote nhưng báo chưa đủ phiếu (CANNOT_TALLY_YET): lọc người rời phòng/chết giữa ngày khỏi voteProgress, tự chốt sau Nước Thánh Mục sư, không báo nhầm đã vote khi tạm dừng và chặn phiếu không hợp lệ',
      },
    ],
  },
  {
    version: 'v3.7.3',
    releaseType: 'patch',
    date: '2026-12-18',
    title: 'Cân bằng Kẻ phóng hỏa theo cỡ bàn & chống lách luật hết giờ ban đêm',
    items: [
      {
        id: 'v373-arsonist-table-scale',
        tag: 'balance',
        summary: 'Điều chỉnh Kẻ phóng hỏa theo kích cỡ bàn: bàn 6–7 người chỉ tưới tối đa 1 người/đêm, bàn từ 8 người trở lên tưới 1–2 người/đêm và có thể châm lửa nhiều lần từ Đêm 2 trở đi',
      },
      {
        id: 'v373-arsonist-clarity',
        tag: 'ux',
        summary: 'Làm rõ mô tả kỹ năng, điều kiện tưới xăng/châm lửa và các tương tác (Bảo vệ, Phù thủy, Già làng, Kẻ đổi chỗ, Nhân bản) của Kẻ phóng hỏa ngay trên thẻ nhận vai, màn ban đêm và sổ tay vai trò',
      },
      {
        id: 'v373-night-timeout-anti-bypass',
        tag: 'fix',
        summary: 'Chống lách luật khi hết giờ hoặc rớt mạng ban đêm: Bầy Sói (khi cấm bỏ cắn) và 5 vai Setup Đêm 1 bắt buộc tự chốt theo phiếu/bản nháp hoặc chọn ngẫu nhiên; vai tùy chọn như Kẻ phóng hỏa tự bỏ qua an toàn; chế độ 1 máy không tự cắt lượt khi đang cầm máy',
      },
    ],
  },
  {
    version: 'v3.7.2',
    releaseType: 'patch',
    date: '2026-12-18',
    title: 'Sửa lỗi sau bỏ phiếu, bàn tròn Nhiều máy & hẹn giờ lượt đêm',
    items: [
      {
        id: 'v372-post-vote-fix',
        tag: 'fix',
        summary: 'Sửa lỗi treo màn hình sau khi bỏ phiếu ban ngày và hiển thị đúng thẻ chờ sang Đêm cho cả Quản trò lẫn người chơi',
      },
      {
        id: 'v372-role-reveal-gate',
        tag: 'fix',
        summary: 'Bắt buộc đủ 100% người chơi xác nhận đã xem vai trước khi vào Đêm 1 để Quản trò không bấm bắt đầu sớm',
      },
      {
        id: 'v372-night-timers',
        tag: 'fix',
        summary: 'Thêm đồng hồ cố định cho từng lượt đêm (Sói 2 phút, vai khác 30 giây, báo đỏ 10 giây cuối, tùy chỉnh được trong Cài đặt phòng) và giảm chờ nhắm mắt đầu đêm xuống 7 giây',
      },
      {
        id: 'v372-multi-night-ux',
        tag: 'ux',
        summary: 'Ở Nhiều máy: tự mở thẳng chức năng khi đến lượt, bỏ nút bấm thừa và hiển thị sơ đồ bàn tròn đầy đủ ghế',
      },
      {
        id: 'v372-wolf-undo',
        tag: 'ux',
        summary: 'Bầy Ma Sói có nút "Quay lại chọn lại" khi chưa chốt đủ bầy và hiện cảnh báo nếu các Sói chọn khác mục tiêu (đa số thắng, hòa chọn ngẫu nhiên)',
      },
      {
        id: 'v372-vote-flow',
        tag: 'ux',
        summary: 'Tự chốt kết quả ngay khi người cuối bỏ phiếu ở Nhiều máy; rút gọn bỏ phiếu 1 máy thành chọn trực tiếp người cần vote hoặc bỏ qua',
      },
      {
        id: 'v372-role-descriptions',
        tag: 'ux',
        summary: 'Viết lại mô tả 45 vai trò ngắn gọn, rõ nghĩa hơn (như Kẻ phóng hỏa, Thám tử...) và hiển thị đủ câu trên thẻ xem vai',
      },
    ],
  },
  {
    version: 'v3.7.1',
    releaseType: 'patch',
    date: '2026-12-16',
    title: 'Bổ sung giọng đọc Quản trò cho 6 vai trò mới',
    items: [
      {
        id: 'v371-new-roles-voice',
        tag: 'audio',
        summary: 'Thêm giọng đọc gọi lượt ban đêm cho Kẻ đổi chỗ, Thầy đồng, Kẻ phóng hỏa, Kẻ báo thù và thông báo Nước Thánh của Mục sư kèm phụ đề đồng bộ thời lượng',
      },
    ],
  },
  {
    version: 'v3.7.0',
    releaseType: 'minor',
    date: '2026-12-15',
    title: 'Đồng bộ trải nghiệm Nhiều máy: chống kẹt phòng, phối hợp Bầy Sói & âm thanh đầy đủ',
    items: [
      {
        id: 'v370-wolf-draft',
        tag: 'update',
        summary: 'Bầy Ma Sói ở nhiều máy có thể thấy mục tiêu nháp của đồng đội theo thời gian thực và đổi lựa chọn trước khi cả bầy chốt',
      },
      {
        id: 'v370-dusk-verdict',
        tag: 'update',
        summary: 'Bổ sung màn tổng kết cuối ngày 10 giây trước khi vào Đêm để cả bàn xem kết quả treo cổ / lật bài và Host có thể bấm Sang Đêm ngay',
      },
      {
        id: 'v370-audio-parity',
        tag: 'audio',
        summary: 'Đồng bộ đủ giọng đọc Quản trò cho Nhiều máy (đêm yên bình/có người chết, Nước Thánh Mục Sư, Tuần Trăng, Tình nhân, Kỵ sĩ rỉ sét, kết quả treo cổ)',
      },
      {
        id: 'v370-day-vote-change',
        tag: 'ux',
        summary: 'Cho phép người chơi bấm Đổi phiếu khi hòm phiếu ban ngày hoặc bầu Trưởng làng vẫn đang mở',
      },
      {
        id: 'v370-stealth-night-ui',
        tag: 'ux',
        summary: 'Thêm bước chạm mở lượt kèm rung nhẹ ở Ban Đêm Nhiều máy để tránh lóe sáng màn hình và hiện cảnh báo giữ sáng màn hình trên điện thoại',
      },
      {
        id: 'v370-disconnect-grace-and-skip',
        tag: 'fix',
        summary: 'Chống kẹt ván khi người chơi rời phòng hoặc rớt mạng (tự đếm 30 giây chờ kết nối lại và thêm nút Bỏ qua lượt đêm cho Quản trò)',
      },
      {
        id: 'v370-lunar-timers-and-secrecy',
        tag: 'fix',
        summary: 'Bổ sung đồng hồ 15 giây cho Oan Hồn Chỉ Mặt / Bóng Ma Đêm Đen, giữ sàn thời gian lượt đêm tối thiểu và khóa rò rỉ thông tin Mục Sư ở chế độ Nhiều máy',
      },
    ],
  },
  {
    version: 'v3.6.1',
    releaseType: 'patch',
    date: '2026-12-15',
    title: 'Mở rộng gợi ý bộ bài: chọn nhiều vai hạt giống tùy ý',
    items: [
      {
        id: 'v361-multi-seed-recommender',
        tag: 'ux',
        summary: 'Cho phép chọn từ 1 đến tối đa đủ số người chơi trong mục Phải có vai (giữ khay mở khi chọn nhiều vai liên tiếp kèm nút Xong và Xóa hết)',
      },
      {
        id: 'v361-multi-seed-balance',
        tag: 'balance',
        summary: 'Kiểm tra xung khắc mọi cặp vai và tự động cân bằng các ghế còn lại khi khóa nhiều vai cùng lúc',
      },
    ],
  },
  {
    version: 'v3.6.0',
    releaseType: 'minor',
    date: '2026-12-15',
    title: 'Gợi ý bộ bài theo vai trò & 14 mẫu Phe Thứ 3 (từ 8–16 người)',
    items: [
      {
        id: 'v360-role-deck-recommender',
        tag: 'update',
        summary: 'Chọn 1–2 vai muốn chơi ngay trong Mẫu bộ bài hoặc khi xem mô tả vai để nhận 2–3 bộ bài cân bằng kèm lý do ghép vai',
      },
      {
        id: 'v360-third-party-presets',
        tag: 'balance',
        summary: 'Thêm 14 bộ bài mẫu chuyên biệt Phe Thứ 3 từ 8–16 người (hỗ trợ cả 1 máy lẫn Nhiều máy, giữ gọn 4 mẫu cho bàn 6–7 người)',
      },
      {
        id: 'v360-recommender-safety',
        tag: 'ux',
        summary: 'Tự báo rõ khi vai cần chế độ Nhiều máy, gợi ý cỡ bàn tối thiểu nếu cặp vai quá tải và nhắc nhẹ khi lệch Luật phòng',
      },
    ],
  },
  {
    version: 'v3.5.0',
    releaseType: 'minor',
    date: '2026-12-15',
    title: 'Ra mắt 6 vai trò mới: Phóng Hỏa, Sói Ẩn Mình, Thầy Đồng, Báo Thù, Mục Sư & Đổi Chỗ',
    items: [
      {
        id: 'v350-new-roles-night',
        tag: 'update',
        summary: 'Thêm 5 vai ban đêm mới: Kẻ Phóng Hỏa, Sói Ẩn Mình, Thầy Đồng, Kẻ Báo Thù và Kẻ Đổi Chỗ',
      },
      {
        id: 'v350-priest-day-skill',
        tag: 'update',
        summary: 'Thêm Mục Sư với kỹ năng tạt Nước Thánh giữa giờ thảo luận ban ngày, chơi được cả 1 máy lẫn Nhiều máy',
      },
      {
        id: 'v350-role-icons-audio',
        tag: 'ux',
        summary: 'Bổ sung đầy đủ 6 ảnh chân dung tarot, lời gọi Quản trò và hướng dẫn từng vai trong Luật & Vai trò',
      },
    ],
  },
  {
    version: 'v3.4.2',
    releaseType: 'patch',
    date: '2026-12-14',
    title: 'Cân bằng lại điểm vai trò, điểm thông tin & 44 mẫu bộ bài sâu hơn',
    items: [
      {
        id: 'v342-role-weights',
        tag: 'balance',
        summary: 'Chỉnh lại điểm sức mạnh cho 14 vai trò (Phù thủy, Sói tuyết, Kẻ phản bội, Sói trắng, Sói nguyền, Cáo...) cho sát thực tế chơi',
      },
      {
        id: 'v342-dynamic-info-score',
        tag: 'balance',
        summary: 'Điểm thông tin tự điều chỉnh theo số người (6–16 người) và không cho chọn trùng Trưởng giáo phái với Người thổi sáo',
      },
      {
        id: 'v342-presets-branching',
        tag: 'ux',
        summary: 'Làm mới 44 mẫu bộ bài và tạo bài ngẫu nhiên: nhiều hướng suy luận hơn (có thêm bàn không Tiên tri), luôn giữ Dân thường và hiện rõ điểm thông tin',
      },
    ],
  },
  {
    version: 'v3.4.1',
    releaseType: 'patch',
    date: '2026-12-14',
    title: 'Bổ sung giải thích 20 Sự kiện Tuần Trăng trong Luật Làng',
    items: [
      {
        id: 'v341-lunar-events-guide',
        tag: 'ux',
        summary: 'Thêm danh sách gọn 20 Sự kiện Tuần Trăng trong Luật Làng: bấm từng tên để xem chi tiết và lướt nhanh giữa các lá trăng',
      },
      {
        id: 'v341-humanized-rules',
        tag: 'ux',
        summary: 'Viết lại phần Cách chơi và Tuần Trăng gọn gàng, tự nhiên, khớp cả chế độ 1 máy lẫn Nhiều máy',
      },
      {
        id: 'v341-active-lunar-highlight',
        tag: 'ux',
        summary: 'Tự động ghim lá trăng đang áp dụng ngay đầu Luật Làng khi mở tra cứu giữa ván',
      },
    ],
  },
  {
    version: 'v3.4.0',
    releaseType: 'minor',
    date: '2026-12-14',
    title: 'Đồng bộ Nhiều máy, hoàn thiện dừng/rời phòng & thêm Bỏ qua vai trò',
    items: [
      {
        id: 'v340-multi-reveal-sync',
        tag: 'update',
        summary: 'Chế độ Nhiều máy thêm bước xem vai và xác nhận sẵn sàng trước khi cả làng đi ngủ, kèm nút dự phòng cho Quản trò',
      },
      {
        id: 'v340-multi-lifecycle',
        tag: 'update',
        summary: 'Quản trò chế độ Nhiều máy có thể lật bài kết thúc sớm, đưa cả bàn về Phòng chờ hoặc đóng phòng từ menu ⋮; người chơi có nút Rời phòng an toàn giữ nguyên ghế',
      },
      {
        id: 'v340-multi-device-voice',
        tag: 'audio',
        summary: 'Mọi máy đều có nút bật/tắt giọng Quản trò (mặc định mở ở máy Quản trò, người chơi khác tự bật khi cần nghe)',
      },
      {
        id: 'v340-role-skip-white-wolf',
        tag: 'ux',
        summary: 'Thêm nút Bỏ qua đêm nay cho Thám tử, Sói Trắng và các vai ban đêm; gộp gọn nút Con cáo, hiện danh sách Sói cho Kẻ phản bội và giữ nhịp chống lộ khi Sói Trắng hết đồng đội',
      },
      {
        id: 'v340-single-confirm-delay',
        tag: 'fix',
        summary: 'Chế độ 1 máy chờ 6–8 giây sau khi xác nhận rồi mới gọi vai tiếp theo, tránh lộ khi chưa kịp đặt máy xuống',
      },
    ],
  },
  {
    version: 'v3.3.4',
    releaseType: 'patch',
    date: '2026-12-05',
    title: 'Chờ vai trò ban đêm không giới hạn thời gian',
    items: [
      {
        id: 'v334-unlimited-night-wait',
        tag: 'fix',
        summary: 'Ban đêm ở cả chế độ 1 máy và nhiều máy sẽ chờ người chơi thao tác xong mới qua lượt, không còn tự động bỏ qua khi suy nghĩ lâu',
      },
      {
        id: 'v334-fake-turn-pacing',
        tag: 'ux',
        summary: 'Các vai trò đã bị loại vẫn giữ nhịp chuyển lượt giả tự động để tránh lộ thông tin và giữ mạch ván đấu',
      },
    ],
  },
  {
    version: 'v3.3.3',
    releaseType: 'patch',
    date: '2026-12-05',
    title: 'Hiển thị số người online & Credit mã nguồn',
    items: [
      {
        id: 'v333-online-presence',
        tag: 'ux',
        summary: 'Hiển thị số người đang online theo thời gian thực ở góc dưới bên phải Trang chủ (thay cho nút Ban Đêm/Ban Ngày)',
      },
      {
        id: 'v333-repo-credits',
        tag: 'ux',
        summary: 'Bổ sung liên kết Credit tới repository gốc tavenguyen/werewolf-moderator tại Trang chủ, Nhật ký cập nhật, Luật chơi, Góp ý và Tổng kết',
      },
    ],
  },
  {
    version: 'v3.3.2',
    releaseType: 'patch',
    date: '2026-12-05',
    title: 'Nâng cấp công nghệ khuếch đại giọng Quản trò chuẩn NELE / SSDRC',
    items: [
      {
        id: 'v332-change-1',
        tag: 'audio',
        summary: 'Chuỗi DSP 7 tầng theo nghiên cứu khoa học (cắt ù loa nhỏ, nâng rõ lời SII 2.8 kHz, nén RMS 2 tầng + gain bù, gọt đỉnh mềm tanh 2x, giới hạn đỉnh -1 dBTP và tự cân bằng âm lượng 72 câu gọi vai) giúp loa điện thoại to hơn +5 đến +6 LUFS và 0 vỡ tiếng',
      },
    ],
  },
  {
    version: 'v3.3.1',
    releaseType: 'patch',
    date: '2026-12-05',
    title: 'Sửa lỗi thử loa trên điện thoại & tối ưu hiển thị di động',
    items: [
      {
        id: 'v331-change-1',
        tag: 'fix',
        summary: 'Khắc phục triệt để lỗi không test được loa trên iOS/Android/WebView (nút gạt im lặng iPhone, touchend unlock, fallback HTML5 & chuông) và sửa lỗi hiển thị giao diện điện thoại',
      },
    ],
  },
  {
    version: 'v3.3.0',
    releaseType: 'minor',
    date: '2026-12-04',
    title: 'Hệ thống Góp ý tự tạo GitHub Issues kèm dán ảnh chụp',
    items: [
      {
        id: 'v330-change-1',
        tag: 'update',
        summary: 'Nút Góp ý nổi bật trên Trang chủ tự động tạo GitHub Issues, hỗ trợ dán ảnh Ctrl+V (tự gỡ EXIF/GPS), đính kèm chẩn đoán an toàn và chống spam nhiều lớp',
      },
    ],
  },
  {
    version: 'v3.2.0',
    releaseType: 'minor',
    date: '2026-12-04',
    title: 'Khuếch đại loa Quản trò, Tạm dừng toàn pha & Cập nhật chuẩn SemVer',
    items: [
      {
        id: 'v320-audio-amp',
        tag: 'audio',
        summary: 'Bộ khuếch đại giọng Quản trò (0%–350%) kèm bộ chống rè tự động cho loa điện thoại',
      },
      {
        id: 'v320-pause-all-phases',
        tag: 'update',
        summary: 'Nút Tạm dừng / Tiếp tục ở mọi pha (kể cả màn đợi ngủ), dừng và nối tiếp âm thanh đúng đoạn đang phát dở',
      },
      {
        id: 'v320-single-device-night-privacy',
        tag: 'security',
        summary: 'Tự động tắt nhạc nền ban đêm ở chế độ 1 máy để chống lộ thông tin lượt chơi',
      },
      {
        id: 'v320-changelog-semver',
        tag: 'ux',
        summary: 'Bảng Nhật ký cập nhật chuẩn SemVer kèm bộ lọc theo nhóm thay đổi ngay tại màn hình chính',
      },
    ],
  },
  {
    version: 'v3.1.1',
    releaseType: 'patch',
    date: '2026-12-04',
    title: 'Tự bật lại giọng đêm & Tối giản thẻ phán quyết ngày',
    items: [
      {
        id: 'v311-night-auto-unmute',
        tag: 'fix',
        summary: 'Tự động bật lại giọng đọc Quản trò khi bước vào pha Đêm để không bỏ sót lời gọi vai',
      },
      {
        id: 'v311-day-verdict-simplify',
        tag: 'ux',
        summary: 'Rút gọn thẻ công bố phán quyết cuối ngày cho dễ nhìn trên điện thoại',
      },
    ],
  },
  {
    version: 'v3.1.0',
    releaseType: 'minor',
    date: '2026-12-03',
    title: 'Tắt riêng giọng Quản trò & Tối ưu bố cục ban đêm',
    items: [
      {
        id: 'v310-selective-voice-mute',
        tag: 'update',
        summary: 'Cho phép tắt/bật riêng giọng đọc Quản trò mà vẫn giữ nhạc nền & chuông chuyển lượt',
      },
      {
        id: 'v310-night-action-layout',
        tag: 'fix',
        summary: 'Sửa bố cục màn hình hành động ban đêm gọn gàng hơn trên màn hình nhỏ',
      },
    ],
  },
  {
    version: 'v3.0.0',
    releaseType: 'major',
    date: '2026-11-28',
    title: 'Sự kiện Tuần Trăng & Gia cố độ ổn định di động',
    breaking: true,
    items: [
      {
        id: 'v300-lunar-events',
        tag: 'update',
        summary: 'Bổ sung hệ thống Sự kiện Tuần Trăng (Lunar Events) với nhiều biến thể ngày và đêm',
      },
      {
        id: 'v300-mobile-reliability',
        tag: 'fix',
        summary: 'Gia cố kết nối thời gian thực, khôi phục phiên F5 và mở khóa âm thanh trên iOS Safari',
      },
    ],
  },
];
