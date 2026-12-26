import { describe, expect, it } from 'vitest';
import {
  assignRolesWithAntiRepeat,
  fisherYatesShuffle,
  recordAssignedRoles,
  secureRandomInt,
} from '../roleAssignment';

describe('roleAssignment - CSPRNG Fisher-Yates & Soft Anti-Repeat', () => {
  it('secureRandomInt luôn trả về số nguyên trong [0, maxExclusive)', () => {
    for (let i = 0; i < 500; i++) {
      const val = secureRandomInt(7);
      expect(Number.isInteger(val)).toBe(true);
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(7);
    }
    expect(secureRandomInt(1)).toBe(0);
    expect(secureRandomInt(0)).toBe(0);
  });

  it('fisherYatesShuffle bảo toàn phần tử, không mutate mảng gốc và phân phối đều theo vị trí', () => {
    const input = ['A', 'B', 'C', 'D', 'E', 'F'];
    const snapshot = [...input];
    const counts = Array.from({ length: input.length }, () => new Map<string, number>());

    const trials = 6000;
    for (let t = 0; t < trials; t++) {
      const shuffled = fisherYatesShuffle(input);
      expect(shuffled).toHaveLength(input.length);
      expect([...shuffled].sort()).toEqual([...input].sort());
      for (let pos = 0; pos < shuffled.length; pos++) {
        const item = shuffled[pos]!;
        counts[pos]!.set(item, (counts[pos]!.get(item) ?? 0) + 1);
      }
    }

    expect(input).toEqual(snapshot);

    // Kỳ vọng mỗi phần tử ở mỗi vị trí là 6000 / 6 = 1000 (~16.67%)
    for (let pos = 0; pos < input.length; pos++) {
      for (const item of input) {
        const freq = counts[pos]!.get(item) ?? 0;
        expect(freq).toBeGreaterThan(800);
        expect(freq).toBeLessThan(1200);
      }
    }
  });

  it('assignRolesWithAntiRepeat bảo toàn đúng multiset vai trò đầu vào', () => {
    const players = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    const deck = ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'];
    const history = new Map<string, string[]>([
      ['p1', ['werewolf']],
      ['p2', ['werewolf']],
      ['p3', ['seer']],
      ['p4', ['bodyguard']],
      ['p5', ['villager']],
      ['p6', ['villager']],
    ]);

    for (let i = 0; i < 50; i++) {
      const assigned = assignRolesWithAntiRepeat(players, deck, history);
      expect(assigned).toHaveLength(deck.length);
      expect([...assigned].sort()).toEqual([...deck].sort());
    }
  });

  it('giảm mạnh tỷ lệ lặp vai liên tiếp so với random vô nhớ nhưng vẫn giữ xác suất nhỏ không thể suy luận 100%', () => {
    const players = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    const deck = ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'];
    const history = new Map<string, string[]>();

    let exactRepeats = 0;
    let totalAssignments = 0;
    let prevAssignment: string[] | null = null;

    const games = 300;
    for (let g = 0; g < games; g++) {
      const assigned = assignRolesWithAntiRepeat(players, deck, history);
      if (prevAssignment) {
        for (let i = 0; i < players.length; i++) {
          totalAssignments++;
          if (assigned[i] === prevAssignment[i]) {
            exactRepeats++;
          }
        }
      }
      recordAssignedRoles(history, players, assigned, 3);
      prevAssignment = assigned;
    }

    const repeatRate = exactRepeats / totalAssignments;
    // Random vô nhớ trên bộ 6 lá này có tỷ lệ lặp kỳ vọng = (4/36 + 4/36 + 1/36 + 1/36) * 6? = 10/36 ~= 27.8%
    // Với Soft Anti-Repeat 90/10, tỷ lệ lặp giảm mạnh (< 10%) nhưng vẫn > 0% để chống metagaming
    expect(repeatRate).toBeLessThan(0.1);
    expect(repeatRate).toBeGreaterThan(0);
  });

  it('xử lý an toàn khi có nhiều lá giống nhau (5 Dân thường + 1 Ma sói)', () => {
    const players = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    const deck = ['werewolf', 'villager', 'villager', 'villager', 'villager', 'villager'];
    const history = new Map<string, string[]>();

    for (let g = 0; g < 20; g++) {
      const assigned = assignRolesWithAntiRepeat(players, deck, history);
      expect([...assigned].sort()).toEqual([...deck].sort());
      recordAssignedRoles(history, players, assigned);
    }
  });

  it('recordAssignedRoles lưu vai mới nhất lên đầu và giới hạn tối đa historyLimit', () => {
    const history = new Map<string, string[]>();
    recordAssignedRoles(history, ['p1'], ['seer'], 3);
    recordAssignedRoles(history, ['p1'], ['witch'], 3);
    recordAssignedRoles(history, ['p1'], ['hunter'], 3);
    recordAssignedRoles(history, ['p1'], ['werewolf'], 3);

    expect(history.get('p1')).toEqual(['werewolf', 'hunter', 'witch']);
  });

  it('chặn triệt để chuỗi lặp 3 ván liên tiếp (3-peat) cho TẤT CẢ các vai trên bàn 13 người trong 500 ván', () => {
    const players = Array.from({ length: 13 }, (_, i) => `p${i + 1}`);
    const deck = [
      'werewolf',
      'werewolf',
      'werewolf',
      'seer',
      'witch',
      'bodyguard',
      'hunter',
      'fox',
      'tanner',
      'villager',
      'villager',
      'villager',
      'villager',
    ];
    const history = new Map<string, string[]>();
    let threePeats = 0;

    for (let g = 0; g < 500; g++) {
      const assigned = assignRolesWithAntiRepeat(players, deck, history);
      expect([...assigned].sort()).toEqual([...deck].sort());
      for (let i = 0; i < players.length; i++) {
        const h = history.get(players[i]!);
        if (h && h.length >= 2 && h[0] === assigned[i] && h[1] === assigned[i]) {
          threePeats++;
        }
      }
      recordAssignedRoles(history, players, assigned, 3);
    }

    expect(threePeats).toBe(0);
  });

  it('vẫn sửa 2-opt để chặn 3-peat ngay cả khi rơi vào nhánh ngẫu nhiên 100% (pureRandomChancePct: 100)', () => {
    const players = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'];
    const deck = ['werewolf', 'werewolf', 'seer', 'witch', 'villager', 'villager'];
    const history = new Map<string, string[]>([
      ['p1', ['seer', 'seer']],
      ['p2', ['villager', 'villager']],
      ['p3', ['werewolf', 'werewolf']],
    ]);

    for (let trial = 0; trial < 100; trial++) {
      const assigned = assignRolesWithAntiRepeat(players, deck, history, {
        pureRandomChancePct: 100,
      });
      expect([...assigned].sort()).toEqual([...deck].sort());
      expect(assigned[0]).not.toBe('seer');
      expect(assigned[1]).not.toBe('villager');
      expect(assigned[2]).not.toBe('werewolf');
    }
  });

  it('không crash và bảo toàn multiset khi cả bàn chỉ có 1 vai duy nhất', () => {
    const players = ['p1', 'p2', 'p3', 'p4'];
    const deck = ['villager', 'villager', 'villager', 'villager'];
    const history = new Map<string, string[]>(
      players.map((p) => [p, ['villager', 'villager']])
    );
    const assigned = assignRolesWithAntiRepeat(players, deck, history);
    expect(assigned).toEqual(deck);
  });
});
