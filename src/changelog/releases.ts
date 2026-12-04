import type { ReleaseNote } from './releaseSchema';

export const APP_VERSION = 'v3.1.1' as const;

export const RAW_RELEASE_NOTES: ReadonlyArray<ReleaseNote> = [
  {
    version: 'v3.1.1',
    date: '2026-12-04',
    title: 'Khuếch đại loa Quản trò, Tạm dừng toàn pha & Bảo mật đêm 1 máy',
    isMajor: false,
    items: [
      {
        id: 'v311-audio-amp',
        tag: 'audio',
        summary: 'Bộ khuếch đại giọng Quản trò (0%–350%) kèm bộ chống rè tự động cho loa điện thoại',
      },
      {
        id: 'v311-pause-all-phases',
        tag: 'update',
        summary: 'Nút Tạm dừng / Tiếp tục khả dụng ở mọi pha trong ván (kể cả Đêm, Bầu cử, Thợ săn và chế độ 1 máy)',
      },
      {
        id: 'v311-single-device-night-privacy',
        tag: 'security',
        summary: 'Tự động tắt nhạc nền ban đêm ở chế độ 1 máy để tránh lộ thông tin lượt chơi',
      },
      {
        id: 'v311-changelog-bell',
        tag: 'ux',
        summary: 'Hệ thống thông báo cập nhật & sửa lỗi theo tag phiên bản ngay tại màn hình chính',
      },
    ],
  },
  {
    version: 'v3.1.0',
    date: '2026-12-03',
    title: 'Tắt riêng giọng Quản trò & Tối giản phán quyết ngày',
    items: [
      {
        id: 'v310-narrator-mute',
        tag: 'audio',
        summary: 'Cho phép tắt riêng giọng đọc Quản trò (giữ BGM & chuông) và tự bật lại khi sang Đêm mới',
      },
      {
        id: 'v310-verdict-ux',
        tag: 'ux',
        summary: 'Rút gọn thẻ công bố phán quyết cuối ngày và sắp xếp lại bố cục hành động ban đêm',
      },
    ],
  },
  {
    version: 'v3.0.0',
    date: '2026-11-28',
    title: 'Sự kiện Tuần Trăng & Gia cố độ ổn định di động',
    isMajor: true,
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
