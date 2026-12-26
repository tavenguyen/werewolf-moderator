import { describe, expect, test } from 'vitest';
import { computeCircularSeatLayout, type CircularSeatPlayer } from '../circularSeatLayout';

const makePlayers = (count: number): CircularSeatPlayer[] =>
  Array.from({ length: count }, (_, idx) => ({
    id: `p${idx + 1}`,
    name: `Player ${idx + 1}`,
    seatIndex: idx,
    isAlive: idx !== count - 1,
    isMayor: idx === 0,
  }));

describe('computeCircularSeatLayout', () => {
  test('sắp xếp ghế theo đúng seatIndex tăng dần', () => {
    const unsorted: CircularSeatPlayer[] = [
      { id: 'p3', name: 'C', seatIndex: 2, isAlive: true },
      { id: 'p1', name: 'A', seatIndex: 0, isAlive: true },
      { id: 'p2', name: 'B', seatIndex: 1, isAlive: true },
    ];
    const { items, isDense } = computeCircularSeatLayout({
      players: unsorted,
      targets: ['p1', 'p2', 'p3'],
    });

    expect(isDense).toBe(false);
    expect(items.map((item) => item.player.id)).toEqual(['p1', 'p2', 'p3']);
    // Ghế đầu tiên nằm đỉnh trên (12 giờ): left = 50, top < 50
    expect(items[0].leftPct).toBeCloseTo(50, 2);
    expect(items[0].topPct).toBeLessThan(50);
  });

  test('gắn cờ isSelf ở chế độ nhiều máy và ẩn ở chế độ 1 máy', () => {
    const players = makePlayers(6);
    const multi = computeCircularSeatLayout({
      players,
      targets: ['p1', 'p2', 'p3', 'p4', 'p5'],
      myPlayerId: 'p3',
      isSingleDevice: false,
    });
    expect(multi.items.find((i) => i.player.id === 'p3')?.isSelf).toBe(true);
    expect(multi.items.filter((i) => i.isSelf)).toHaveLength(1);

    const single = computeCircularSeatLayout({
      players,
      targets: ['p1', 'p2', 'p3', 'p4', 'p5'],
      myPlayerId: 'p3',
      isSingleDevice: true,
    });
    expect(single.items.filter((i) => i.isSelf)).toHaveLength(0);
  });

  test('tự chia 2 vòng so le khi bàn có từ 12 người trở lên', () => {
    const players = makePlayers(14);
    const { items, isDense } = computeCircularSeatLayout({
      players,
      targets: players.filter((p) => p.isAlive).map((p) => p.id),
    });

    expect(isDense).toBe(true);
    const dist = (item: (typeof items)[number]) =>
      Math.hypot(item.leftPct - 50, item.topPct - 50);
    expect(dist(items[0])).toBeCloseTo(44, 1);
    expect(dist(items[1])).toBeCloseTo(31, 1);
    expect(dist(items[2])).toBeCloseTo(44, 1);
  });

  test('chế độ xem bàn chơi (selectable = false) không chọn mục tiêu và giữ đúng trạng thái sống/chết', () => {
    const players = makePlayers(5); // p5 đã chết
    const { items } = computeCircularSeatLayout({
      players,
      selectedIds: ['p1'],
      selectable: false,
    });

    expect(items.find((i) => i.player.id === 'p1')?.isSelected).toBe(false);
    expect(items.find((i) => i.player.id === 'p1')?.isAvailable).toBe(true);
    expect(items.find((i) => i.player.id === 'p5')?.isDead).toBe(true);
    expect(items.find((i) => i.player.id === 'p5')?.isAvailable).toBe(false);
  });

  test('xoay 180 độ đối xứng tọa độ qua tâm (50, 50)', () => {
    const players = makePlayers(6);
    const normal = computeCircularSeatLayout({ players, isRotated: false });
    const rotated = computeCircularSeatLayout({ players, isRotated: true });

    normal.items.forEach((item, idx) => {
      expect(item.leftPct + rotated.items[idx].leftPct).toBeCloseTo(100, 2);
      expect(item.topPct + rotated.items[idx].topPct).toBeCloseTo(100, 2);
    });
  });

  test('tính toán kích thước động an toàn cho mọi số ghế 6..16 và kích thước khung 280..420px', () => {
    const sizes = [280, 320, 360, 420];
    for (const size of sizes) {
      for (let n = 6; n <= 16; n += 1) {
        const players = makePlayers(n);
        const { items, isDense, metrics } = computeCircularSeatLayout({
          players,
          targets: players.filter((p) => p.isAlive).map((p) => p.id),
          containerSizePx: size,
        });

        expect(metrics.containerSizePx).toBe(size);
        expect(metrics.useTwoRings).toBe(n >= 11);
        expect(isDense).toBe(n >= 12);

        // Node và tâm nằm trong ngưỡng an toàn đã clamp
        expect(metrics.nodeWidthPx).toBeGreaterThanOrEqual(48);
        expect(metrics.nodeWidthPx).toBeLessThanOrEqual(84);
        expect(metrics.centerSizePx).toBeGreaterThanOrEqual(58);
        expect(metrics.centerSizePx).toBeLessThanOrEqual(86);
        expect(metrics.nameMaxWidthPx).toBeGreaterThanOrEqual(40);
        expect(metrics.verticalPadPx).toBeGreaterThanOrEqual(14);

        // Mọi node nằm gọn trong khung [0, 100]%
        for (const item of items) {
          expect(item.leftPct).toBeGreaterThanOrEqual(0);
          expect(item.leftPct).toBeLessThanOrEqual(100);
          expect(item.topPct).toBeGreaterThanOrEqual(0);
          expect(item.topPct).toBeLessThanOrEqual(100);
        }

        // Vòng trong cách vòng tròn trung tâm ít nhất 6px
        const innerRadiusPx = (metrics.innerRadiusPct / 100) * size;
        const innerClearancePx = innerRadiusPx - metrics.nodeHeightPx / 2 - metrics.centerSizePx / 2;
        expect(innerClearancePx).toBeGreaterThanOrEqual(6);

        // Vòng ngoài không tràn quá mép container (cách biên ít nhất 4px)
        const outerRadiusPx = (metrics.outerRadiusPct / 100) * size;
        expect(outerRadiusPx).toBeLessThanOrEqual(size / 2 - metrics.nodeHeightPx / 2 - 4 + 1e-6);
      }
    }
  });
});
