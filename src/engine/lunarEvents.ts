import { appendMatchEvent, snapshotPlayer } from './matchLog';
import { ROLES_BY_ID } from './roles';
import { getAliveNeighbors } from './seating';
import type {
  GameState,
  LunarEventCategory,
  LunarEventId,
  LunarEventState,
  PlayerId,
  PlayerState,
  SeanceQuestionId,
} from './types';
import { createInitialDayState, tallyDayVotes } from './voting';
import { executeDayVote } from './gameEngine';

export const SEANCE_QUESTIONS: Record<SeanceQuestionId, string> = {
  Q1_SUSPECT_ALIVE: 'Người làm bạn nghi ngờ nhất khi còn sống hiện vẫn đang sống đúng không?',
  Q2_WOLVES_CAUSE: 'Bạn có tin rằng nguyên nhân cái chết của mình đến từ bầy Sói không?',
  Q3_NEIGHBOR_WOLF:
    'Trong hai người ngồi cạnh bạn lúc còn sống, bạn có nghi ngờ ít nhất một người thuộc phe Sói không?',
  Q4_PROTECT_IMPORTANT:
    'Cái chết của bạn đêm qua có liên quan đến việc bảo vệ một người quan trọng trong làng không?',
};

export interface LunarEventDefinition {
  id: LunarEventId;
  category: LunarEventCategory;
  titleVi: string;
  summaryVi: string;
  readonly ruleGuideVi: string;
  readonly conditionBadgeVi: string;
  readonly durationBadgeVi: string;
  readonly multiDeviceOnly?: boolean;
}

export const LUNAR_EVENT_CATALOG: ReadonlyArray<LunarEventDefinition> = [
  {
    id: 'dawns_guarantee',
    category: 'FULL_MOON',
    titleVi: 'Bình Minh Chỉ Điểm',
    summaryVi: 'Bình minh chỉ ra 2 người chơi trong làng, đảm bảo ít nhất 1 trong 2 người là Dân làng thật sự.',
    ruleGuideVi:
      'Sáng ra hệ thống nêu tên hai người còn sống, chắc chắn có ít nhất một người thuộc phe Dân làng thật sự (không tính Kẻ say rượu ẩn vai phe khác).',
    conditionBadgeVi: 'Còn từ 2 người sống',
    durationBadgeVi: 'Trong ngày hôm đó',
  },
  {
    id: 'midnight_echo',
    category: 'FULL_MOON',
    titleVi: 'Vọng Âm Đêm Khuya',
    summaryVi: 'Tiết lộ tổng số người còn sống đã dùng năng lực đặc biệt trong đêm qua (không nêu tên).',
    ruleGuideVi:
      'Hệ thống báo tổng số kỹ năng đặc biệt đã được kích hoạt trong đêm vừa qua. Chỉ có con số chung, không nêu tên ai đã dùng phép.',
    conditionBadgeVi: 'Từ Ngày 2',
    durationBadgeVi: 'Trong ngày hôm đó',
  },
  {
    id: 'neighbors_fury',
    category: 'FULL_MOON',
    titleVi: 'Hàng Xóm Phẫn Nộ',
    summaryVi: 'Những người ngồi ngay cạnh nạn nhân vừa chết đêm qua sẽ có lá phiếu tính gấp đôi trọng lượng trong hôm nay.',
    ruleGuideVi:
      'Hai người còn sống ngồi sát bên nạn nhân vừa chết đêm qua sẽ có phiếu bầu tính gấp đôi hôm nay. Thằng ngốc đã mất quyền bỏ phiếu sẽ không nhận hiệu ứng này.',
    conditionBadgeVi: 'Có người chết trong đêm',
    durationBadgeVi: 'Trong ngày hôm đó',
  },
  {
    id: 'flash_trial',
    category: 'FULL_MOON',
    titleVi: 'Phiên Xử Gấp',
    summaryVi: 'Thời gian thảo luận ban ngày hôm nay bị rút ngắn một nửa.',
    ruleGuideVi:
      'Thời gian thảo luận hôm nay giảm còn 90 giây và hòm phiếu mở sớm sau 15 giây, buộc cả làng chốt nghi phạm nhanh hơn bình thường.',
    conditionBadgeVi: 'Từ Ngày 2',
    durationBadgeVi: 'Trong ngày hôm đó',
  },
  {
    id: 'open_ballot',
    category: 'CRESCENT',
    titleVi: 'Bỏ Phiếu Công Khai',
    summaryVi: 'Mọi lá phiếu treo cổ hôm nay sẽ được công khai danh tính người bỏ phiếu.',
    ruleGuideVi:
      'Đến lúc chốt phiếu hôm nay, bảng kết quả hiện rõ ai đã bỏ phiếu cho ai thay vì chỉ hiện tổng số phiếu.',
    conditionBadgeVi: 'Chỉ Nhiều máy (khi phòng đang ẩn phiếu)',
    durationBadgeVi: 'Dùng một lần (cuối ngày / đêm tới)',
    multiDeviceOnly: true,
  },
  {
    id: 'blood_oath',
    category: 'CRESCENT',
    titleVi: 'Lời Thề Máu',
    summaryVi: 'Nếu hôm nay không ai bị treo cổ, đêm nay bầy Sói sẽ được cắn 2 nạn nhân.',
    ruleGuideVi:
      'Nếu hôm nay làng bỏ phiếu hòa hoặc không treo cổ được ai, đêm tới bầy Sói sẽ được cắn hai người.',
    conditionBadgeVi: 'Còn từ 7 người sống',
    durationBadgeVi: 'Dùng một lần (cuối ngày / đêm tới)',
  },
  {
    id: 'blood_moon',
    category: 'CRESCENT',
    titleVi: 'Trăng Máu',
    summaryVi: 'Đêm nay bầy Sói được cắn 2 nạn nhân và toàn bộ nạn nhân đêm nay sẽ bị lật vai trò khi bình minh.',
    ruleGuideVi:
      'Đêm tới bầy Sói được cắn hai nạn nhân. Sáng hôm sau, ai chết trong đêm đó đều bị lật vai trò thật (chỉ xuất hiện khi phòng bật Lộ vai khi chết).',
    conditionBadgeVi: 'Từ 7 người sống, bật Lộ vai khi chết',
    durationBadgeVi: 'Dùng một lần (cuối ngày / đêm tới)',
  },
  {
    id: 'silver_shield',
    category: 'CRESCENT',
    titleVi: 'Khiên Bạc',
    summaryVi: 'Đêm nay Bảo vệ được phép bảo vệ cùng một người hai đêm liên tiếp.',
    ruleGuideVi:
      'Riêng đêm tới, Bảo vệ được phép che chở lại đúng người mình vừa bảo vệ ở đêm trước đó.',
    conditionBadgeVi: 'Bảo vệ còn sống và còn phép',
    durationBadgeVi: 'Dùng một lần (cuối ngày / đêm tới)',
  },
  {
    id: 'misty_moon',
    category: 'CRESCENT',
    titleVi: 'Trăng Sương Mù',
    summaryVi: 'Đêm nay mọi phép soi đều bị nhiễu thành soi cụm 3 người; Con cáo không bị mất phép.',
    ruleGuideVi:
      'Đêm tới mọi phép soi (Tiên tri, Tiên tri tập sự, Pháp sư sói, Con cáo) đều đổi thành kiểm tra cụm ba người ngồi cạnh nhau xem có Sói hay không. Nếu Con cáo soi hụt đêm này, Cáo vẫn giữ nguyên phép.',
    conditionBadgeVi: 'Còn vai soi hoạt động',
    durationBadgeVi: 'Dùng một lần (cuối ngày / đêm tới)',
  },
  {
    id: 'mirror_moon',
    category: 'CRESCENT',
    titleVi: 'Trăng Phản Chiếu',
    summaryVi: 'Nếu đêm nay Tiên tri soi trúng Ma Sói, sáng mai sẽ có thông báo ẩn danh về cặp mắt đỏ (không lộ ai bị soi).',
    ruleGuideVi:
      'Nếu đêm tới Tiên tri soi trúng Ma Sói, sáng mai làng nhận tin báo có cặp mắt đỏ phản chiếu trong ánh trăng. Hệ thống không tiết lộ ai là người soi hay ai bị soi.',
    conditionBadgeVi: 'Tiên tri còn sống và còn phép',
    durationBadgeVi: 'Dùng một lần (cuối ngày / đêm tới)',
  },
  {
    id: 'last_echo',
    category: 'NEW_MOON',
    titleVi: 'Lời Trăng Trối',
    summaryVi: 'Từ nay đến hết ván, mỗi người bị treo cổ được chọn 1 người còn sống để gán sẵn 1 phiếu treo cổ cho ngày hôm sau.',
    ruleGuideVi:
      'Từ lúc này đến hết ván, mỗi người bị treo cổ ban ngày được chỉ định một người còn sống để gán sẵn 1 phiếu phạt vào ngày hôm sau. Cần bật Cho phép người chết tương tác.',
    conditionBadgeVi: 'Bật Cho phép người chết tương tác',
    durationBadgeVi: 'Hiệu lực đến hết ván',
  },
  {
    id: 'seance',
    category: 'SPIRITISM',
    titleVi: 'Cầu Hồn',
    summaryVi: 'Linh hồn người mới khuất được triệu hồi để trả lời một câu hỏi Có/Không từ làng.',
    ruleGuideVi:
      'Trưởng làng (hoặc một người sống được chọn ngẫu nhiên) gọi hồn người vừa chết gần nhất trong 20 giây để hỏi một trong bốn câu có sẵn. Linh hồn chỉ được bấm trả lời "Có" hoặc "Không".',
    conditionBadgeVi: 'Đã có người chết, bật Cho phép người chết tương tác',
    durationBadgeVi: 'Trong 20 giây lúc rút lá',
  },
  {
    id: 'miracle',
    category: 'CRESCENT',
    titleVi: 'Phép Màu',
    summaryVi:
      'Đêm nay nạn nhân đầu tiên bị Sói cắn sẽ thoát chết nhưng mất năng lực đặc biệt vĩnh viễn (trừ Già làng, Thợ săn và Người thổi sáo).',
    ruleGuideVi:
      'Đêm tới, nạn nhân đầu tiên bị bầy Sói cắn sẽ sống sót nhưng mất năng lực đặc biệt đến hết ván (trừ Già làng, Thợ săn và Người thổi sáo). Chế độ 1 máy báo tin chung không nêu tên; chế độ Nhiều máy báo kín trên máy người thoát nạn.',
    conditionBadgeVi: 'Mọi ván bật Tuần Trăng',
    durationBadgeVi: 'Dùng một lần (cuối ngày / đêm tới)',
  },
  {
    id: 'sleepwalker',
    category: 'NEW_MOON',
    titleVi: 'Tiên Tri Mộng Du',
    summaryVi:
      'Từ nay đến hết ván, mỗi sáng loa công bố tên vai trò mà Tiên tri vừa soi được đêm qua (ẩn tên người chơi).',
    ruleGuideVi:
      'Từ lúc này đến hết ván, mỗi sáng hệ thống đọc công khai tên vai trò mà Tiên tri vừa soi ra đêm qua, nhưng giấu tên người chơi bị soi.',
    conditionBadgeVi: 'Tiên tri còn sống',
    durationBadgeVi: 'Hiệu lực đến hết ván',
  },
  {
    id: 'executioner',
    category: 'NEW_MOON',
    titleVi: 'Đao Phủ',
    summaryVi:
      'Từ nay đến hết ván, 1 người sống được chọn làm Đao Phủ và sẽ thấy bí mật vai trò thật của mỗi người bị treo cổ ban ngày.',
    ruleGuideVi:
      'Hệ thống chọn kín một người còn sống làm Đao Phủ. Từ đó về sau, mỗi khi có người bị treo cổ ban ngày, chỉ mình Đao Phủ nhìn thấy vai trò thật của người đó. Cần bật Lộ vai khi chết.',
    conditionBadgeVi: 'Chỉ Nhiều máy, từ 4 người sống, bật Lộ vai khi chết',
    durationBadgeVi: 'Hiệu lực đến hết ván',
    multiDeviceOnly: true,
  },
  {
    id: 'total_mistrust',
    category: 'FULL_MOON',
    titleVi: 'Hoài Nghi Tuyệt Đối',
    summaryVi:
      'Hôm nay cả làng bỏ phiếu chọn người mình tin tưởng nhất; người nhận được ít phiếu tin tưởng nhất sẽ bị treo cổ.',
    ruleGuideVi:
      'Cách bỏ phiếu đảo ngược hoàn toàn: mỗi người chọn ra ai mình tin tưởng nhất. Người nhận ít phiếu tin tưởng nhất trong làng sẽ lên giàn treo cổ.',
    conditionBadgeVi: 'Còn từ 4 người sống',
    durationBadgeVi: 'Trong ngày hôm đó',
  },
  {
    id: 'euphoria',
    category: 'FULL_MOON',
    titleVi: 'Thừa Thắng Xông Lên',
    summaryVi:
      'Nếu người bị treo cổ hôm nay thuộc phe Ma Sói, làng lập tức mở thêm 1 lượt bỏ phiếu treo cổ nữa (30 giây).',
    ruleGuideVi:
      'Nếu người bị treo cổ hôm nay thuộc phe Ma Sói, cả làng lập tức có thêm một lượt bỏ phiếu 30 giây để treo cổ tiếp người thứ hai (không chạy trùng ngày Kẻ phá rối). Cần bật Lộ vai khi chết.',
    conditionBadgeVi: 'Từ 7 người sống, bật Lộ vai khi chết',
    durationBadgeVi: 'Trong ngày hôm đó',
  },
  {
    id: 'heads_or_tails',
    category: 'CRESCENT',
    titleVi: 'Sấp Hay Ngửa',
    summaryVi:
      'Sau khi chốt người bị treo cổ, tung đồng xu công khai: Ngửa thì được tha sống, Sấp thì bị treo cổ.',
    ruleGuideVi:
      'Sau khi làng chốt người lên giàn, hệ thống tung đồng xu công khai. Ra Ngửa thì người đó được tha về chỗ; ra Sấp thì bị treo cổ ngay.',
    conditionBadgeVi: 'Còn từ 4 người sống',
    durationBadgeVi: 'Dùng một lần (cuối ngày / đêm tới)',
  },
  {
    id: 'retribution',
    category: 'FULL_MOON',
    titleVi: 'Oan Hồn Chỉ Mặt',
    summaryVi:
      'Người chết gần nhất chỉ định 1 người sống lên giàn. Phải có ít nhất 2 người sống khác bảo lãnh trong 45 giây để cứu người này.',
    ruleGuideVi:
      'Người chết gần nhất chỉ đích danh một người còn sống lên giàn. Trong 45 giây, cần ít nhất 2 người sống khác bấm bảo lãnh thì người bị chỉ mặt mới thoát nạn. Cần bật Cho phép người chết tương tác.',
    conditionBadgeVi: 'Đã có người chết, từ 5 người sống, bật Cho phép người chết tương tác',
    durationBadgeVi: 'Trong ngày hôm đó',
  },
  {
    id: 'nightmare',
    category: 'FULL_MOON',
    titleVi: 'Ác Mộng',
    summaryVi:
      'Bỏ qua thời gian thảo luận: cả làng chỉ điểm tuần tự theo vòng tròn (10 giây/người) từ người bên trái nạn nhân gần nhất.',
    ruleGuideVi:
      'Bỏ hẳn giờ thảo luận. Cả làng chỉ điểm lần lượt theo vòng tròn từ người bên trái nạn nhân gần nhất, mỗi người có 10 giây để chốt một cái tên.',
    conditionBadgeVi: 'Đã có người chết, còn từ 4 người sống',
    durationBadgeVi: 'Trong ngày hôm đó',
  },
];

function createSeededRng(seed: number): () => number {
  let a = (seed >>> 0) || 1;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function isTrueVillagerForDawnsGuarantee(player: PlayerState): boolean {
  if (player.faction !== 'VILLAGER') return false;
  if (player.roleId !== 'drunk') return true;
  if (!player.drunkRealRoleId) return false;
  return ROLES_BY_ID[player.drunkRealRoleId]?.faction === 'VILLAGER';
}

function getEligibleNeighborsFuryIds(state: GameState): PlayerId[] {
  const nonLynchRoundDeaths = state.deaths.filter(
    (d) =>
      d.roundNumber === state.roundNumber &&
      d.cause !== 'VILLAGE_VOTE' &&
      d.cause !== 'EMERGENCY_ELIMINATE'
  );
  if (nonLynchRoundDeaths.length === 0) return [];

  const furySet = new Set<PlayerId>();
  for (const death of nonLynchRoundDeaths) {
    const tempPlayers = state.players.map((p) =>
      p.id === death.playerId ? { ...p, isAlive: true } : p
    );
    const neighbors = getAliveNeighbors(tempPlayers, death.playerId);
    if (!neighbors) continue;
    for (const candidate of [neighbors.left, neighbors.right]) {
      if (candidate.id === death.playerId) continue;
      const realPlayer = state.players.find((p) => p.id === candidate.id && p.isAlive);
      if (!realPlayer) continue;
      if (realPlayer.roleId === 'village_idiot' && realPlayer.voteWeight === 0) continue;
      furySet.add(realPlayer.id);
    }
  }
  return Array.from(furySet);
}

function isEventEligible(
  eventId: LunarEventId,
  state: GameState,
  deviceMode: 'MULTI_DEVICE' | 'SINGLE_DEVICE'
): boolean {
  const lunarState = state.lunarState;
  const living = state.players.filter((p) => p.isAlive);
  const hasAliveRole = (roleId: string) => living.some((p) => p.roleId === roleId);

  switch (eventId) {
    case 'dawns_guarantee':
      return living.length >= 2 && living.some((p) => isTrueVillagerForDawnsGuarantee(p));
    case 'midnight_echo':
      return state.roundNumber >= 2;
    case 'neighbors_fury': {
      const hasNonLynchDeath = state.deaths.some(
        (d) =>
          d.roundNumber === state.roundNumber &&
          d.cause !== 'VILLAGE_VOTE' &&
          d.cause !== 'EMERGENCY_ELIMINATE'
      );
      return hasNonLynchDeath && getEligibleNeighborsFuryIds(state).length > 0;
    }
    case 'flash_trial':
      return state.roundNumber >= 2;
    case 'open_ballot':
      return deviceMode === 'MULTI_DEVICE' && !state.settings.revealVoterIdentities;
    case 'blood_oath':
      return living.length >= 7;
    case 'blood_moon':
      return (
        state.settings.revealOnDeath === true &&
        living.length >= 7 &&
        !state.wolfCubDoubleKillNextNight
      );
    case 'silver_shield':
      return !state.villagePowerStripped && hasAliveRole('bodyguard');
    case 'misty_moon':
      return (
        hasAliveRole('sorcerer') ||
        (!state.villagePowerStripped &&
          (hasAliveRole('seer') ||
            hasAliveRole('apprentice_seer') ||
            (hasAliveRole('fox') && !state.foxLostPower)))
      );
    case 'mirror_moon':
      return !state.villagePowerStripped && (hasAliveRole('seer') || hasAliveRole('apprentice_seer'));
    case 'last_echo':
      return (
        state.settings.lunarAllowSpiritism === true &&
        !lunarState?.lastEchoPermanentActive
      );
    case 'seance':
      return (
        state.settings.lunarAllowSpiritism === true &&
        state.deaths.length >= 1 &&
        living.length >= 1
      );
    case 'miracle':
      return true;
    case 'sleepwalker':
      return (
        !lunarState?.sleepwalkerActive &&
        !state.villagePowerStripped &&
        (hasAliveRole('seer') || hasAliveRole('apprentice_seer'))
      );
    case 'executioner':
      return (
        state.settings.revealOnDeath === true &&
        deviceMode === 'MULTI_DEVICE' &&
        !lunarState?.executionerPlayerId &&
        living.length >= 4
      );
    case 'total_mistrust':
      return living.length >= 4;
    case 'euphoria':
      return (
        state.settings.revealOnDeath === true &&
        living.length >= 7 &&
        !state.doubleVoteDay
      );
    case 'heads_or_tails':
      return living.length >= 4;
    case 'retribution':
      return (
        state.settings.lunarAllowSpiritism === true &&
        state.deaths.length >= 1 &&
        living.length >= 5
      );
    case 'nightmare':
      return state.deaths.length >= 1 && living.length >= 4;
    default:
      return false;
  }
}

export function createInitialLunarState(): LunarEventState {
  return {
    usedEventIds: [],
    currentDayEvent: null,
    lastNightActivatedSkillCount: 0,
    neighborsFuryPlayerIds: [],
    flashTrialActiveToday: false,
    openBallotActiveToday: false,
    bloodOathPendingToday: false,
    wolfDoubleKillTonight: false,
    bloodMoonRevealTonight: false,
    bloodMoonRevealedPlayerIds: [],
    silverShieldActiveTonight: false,
    mistyMoonActiveTonight: false,
    mirrorMoonActiveTonight: false,
    mirrorMoonReflectedPending: false,
    lastEchoPermanentActive: false,
    lastEchoState: null,
    penaltyVotesNextDay: {},
    todayPenaltyVotes: {},
    seanceState: null,
    miracleActiveTonight: false,
    miracleSavedPlayerId: null,
    silencedAbilityPlayerIds: [],
    sleepwalkerActive: false,
    sleepwalkerRevealedRoleName: null,
    executionerPlayerId: null,
    dayVoteVariant: 'NORMAL',
    euphoriaActiveToday: false,
    euphoriaUsedToday: false,
    headsOrTailsActiveToday: false,
    lastCoinFlipResult: null,
    retributionState: null,
    nightmareState: null,
  };
}

export function shouldDrawLunarEvent(state: GameState): boolean {
  if (!state.settings.lunarEventsEnabled) return false;
  if (state.roundNumber < 2) return false;
  const cadence = state.settings.lunarEventCadence ?? 'ALTERNATE_DAYS';
  return cadence === 'EVERY_DAY' || state.roundNumber % 2 === 0;
}

export function resetDayLunarFlagsOnNightStart(state: GameState): void {
  if (!state.lunarState) return;
  state.lunarState.currentDayEvent = null;
  state.lunarState.neighborsFuryPlayerIds = [];
  state.lunarState.flashTrialActiveToday = false;
  state.lunarState.openBallotActiveToday = false;
  state.lunarState.bloodOathPendingToday = false;
  state.lunarState.todayPenaltyVotes = {};
  state.lunarState.seanceState = null;
  state.lunarState.lastEchoState = null;
  state.lunarState.miracleSavedPlayerId = null;
  state.lunarState.dayVoteVariant = 'NORMAL';
  state.lunarState.euphoriaActiveToday = false;
  state.lunarState.euphoriaUsedToday = false;
  state.lunarState.headsOrTailsActiveToday = false;
  state.lunarState.lastCoinFlipResult = null;
  state.lunarState.retributionState = null;
  state.lunarState.nightmareState = null;
}

export function drawLunarEventIfNeeded(
  state: GameState,
  randomSeed: number = 42,
  deviceMode: 'MULTI_DEVICE' | 'SINGLE_DEVICE' = 'MULTI_DEVICE'
): GameState {
  const nextState: GameState = structuredClone(state);
  if (!nextState.lunarState) {
    nextState.lunarState = createInitialLunarState();
  }

  // Luôn chuyển phiếu phạt từ ngày hôm trước sang hôm nay khi bắt đầu Ngày >= 2
  if (nextState.roundNumber >= 2) {
    nextState.lunarState.todayPenaltyVotes = { ...nextState.lunarState.penaltyVotesNextDay };
    nextState.lunarState.penaltyVotesNextDay = {};
  }

  // Phát thông báo phản chiếu của Trăng Soi Gương (Mirror Moon) nếu có từ đêm qua
  if (nextState.lunarState.mirrorMoonReflectedPending) {
    const mirrorText = 'Ánh trăng đêm qua đã phản chiếu một cặp mắt đỏ!';
    nextState.historyLogs.push(mirrorText);
    appendMatchEvent(nextState, {
      roundNumber: nextState.roundNumber,
      stage: 'DAY_ANNOUNCEMENT',
      actionType: 'LUNAR_MIRROR_REFLECTION',
      visibility: 'PUBLIC',
      actor: null,
      targets: [],
      outcome: 'SUCCESS',
      metadata: {
        lunar: {
          eventId: 'mirror_moon',
          category: 'CRESCENT',
          titleVi: 'Trăng Phản Chiếu',
          summaryVi: mirrorText,
          detailLineVi: mirrorText,
        },
      },
    });
    nextState.lunarState.mirrorMoonReflectedPending = false;
  }

  // Phát thông báo Tiên Tri Mộng Du (Sleepwalker) nếu có kết quả soi từ đêm qua
  if (nextState.lunarState.sleepwalkerRevealedRoleName) {
    const revealedRoleName = nextState.lunarState.sleepwalkerRevealedRoleName;
    const sleepText = `Trong giấc mơ, có người vừa gọi tên vai trò: ${revealedRoleName}.`;
    nextState.historyLogs.push(sleepText);
    appendMatchEvent(nextState, {
      roundNumber: nextState.roundNumber,
      stage: 'DAY_ANNOUNCEMENT',
      actionType: 'LUNAR_SLEEPWALKER',
      visibility: 'PUBLIC',
      actor: null,
      targets: [],
      outcome: 'SUCCESS',
      metadata: {
        lunar: {
          eventId: 'sleepwalker',
          category: 'NEW_MOON',
          titleVi: 'Tiên Tri Mộng Du',
          revealedRoleName,
        },
      },
    });
    nextState.lunarState.sleepwalkerRevealedRoleName = null;
  }

  // Phát thông báo Phép Màu nếu đêm qua có người thoát chết nhờ sự kiện này
  if (nextState.lunarState.miracleSavedPlayerId) {
    const savedPlayer = nextState.players.find(
      (p) => p.id === nextState.lunarState!.miracleSavedPlayerId
    );
    if (deviceMode === 'SINGLE_DEVICE') {
      const miracleText =
        'Đêm qua có một Phép Màu: nạn nhân bị Sói cắn đã thoát chết nhưng có thể đã mất năng lực đặc biệt.';
      nextState.historyLogs.push(miracleText);
      appendMatchEvent(nextState, {
        roundNumber: nextState.roundNumber,
        stage: 'DAY_ANNOUNCEMENT',
        actionType: 'LUNAR_MIRACLE',
        visibility: 'PUBLIC',
        actor: null,
        targets: [],
        outcome: 'SUCCESS',
        metadata: {
          lunar: {
            eventId: 'miracle',
            category: 'CRESCENT',
            titleVi: 'Phép Màu',
          },
        },
      });
    } else if (savedPlayer) {
      appendMatchEvent(nextState, {
        roundNumber: nextState.roundNumber,
        stage: 'DAY_ANNOUNCEMENT',
        actionType: 'LUNAR_MIRACLE',
        visibility: 'SECRET_NIGHT',
        actor: null,
        targets: [snapshotPlayer(savedPlayer)],
        outcome: 'SUCCESS',
        metadata: {
          lunar: {
            eventId: 'miracle',
            category: 'CRESCENT',
            titleVi: 'Phép Màu',
          },
        },
      });
    }
  }

  if (!shouldDrawLunarEvent(nextState)) {
    return nextState;
  }

  let usedSet = new Set(nextState.lunarState.usedEventIds);
  let pool = LUNAR_EVENT_CATALOG.filter(
    (ev) => !usedSet.has(ev.id) && isEventEligible(ev.id, nextState, deviceMode)
  );

  if (pool.length === 0) {
    const permanentUsed: LunarEventId[] = [];
    if (nextState.lunarState.lastEchoPermanentActive) permanentUsed.push('last_echo');
    if (nextState.lunarState.sleepwalkerActive) permanentUsed.push('sleepwalker');
    if (nextState.lunarState.executionerPlayerId) permanentUsed.push('executioner');
    nextState.lunarState.usedEventIds = permanentUsed;
    usedSet = new Set(nextState.lunarState.usedEventIds);
    pool = LUNAR_EVENT_CATALOG.filter(
      (ev) => !usedSet.has(ev.id) && isEventEligible(ev.id, nextState, deviceMode)
    );
    if (pool.length === 0) {
      return nextState;
    }
  }

  const rng = createSeededRng(randomSeed + nextState.roundNumber * 101);
  const chosen = pool[Math.floor(rng() * pool.length) % pool.length]!;
  nextState.lunarState.usedEventIds.push(chosen.id);

  const living = nextState.players.filter((p) => p.isAlive);
  let detailLineVi = '';

  switch (chosen.id) {
    case 'dawns_guarantee': {
      const guaranteedPool = living.filter((p) => isTrueVillagerForDawnsGuarantee(p));
      const guaranteed = guaranteedPool[Math.floor(rng() * guaranteedPool.length) % guaranteedPool.length]!;
      const others = living.filter((p) => p.id !== guaranteed.id);
      const other = others[Math.floor(rng() * others.length) % others.length]!;
      const pair = rng() < 0.5 ? [guaranteed, other] : [other, guaranteed];
      detailLineVi = `Ít nhất 1 trong 2 người là Dân làng thật sự: [${pair[0].name}] hoặc [${pair[1].name}].`;
      break;
    }
    case 'midnight_echo': {
      const count = nextState.lunarState.lastNightActivatedSkillCount;
      detailLineVi = `Đêm qua có ${count} kỹ năng đặc biệt đã được kích hoạt.`;
      break;
    }
    case 'neighbors_fury': {
      const furyIds = getEligibleNeighborsFuryIds(nextState);
      nextState.lunarState.neighborsFuryPlayerIds = furyIds;
      const names = furyIds
        .map((id) => nextState.players.find((p) => p.id === id)?.name ?? id)
        .join(', ');
      detailLineVi = `Hàng xóm phẫn nộ (x2 phiếu hôm nay): ${names}.`;
      break;
    }
    case 'flash_trial': {
      nextState.lunarState.flashTrialActiveToday = true;
      break;
    }
    case 'open_ballot': {
      nextState.lunarState.openBallotActiveToday = true;
      break;
    }
    case 'blood_oath': {
      nextState.lunarState.bloodOathPendingToday = true;
      break;
    }
    case 'blood_moon': {
      nextState.lunarState.wolfDoubleKillTonight = true;
      nextState.lunarState.bloodMoonRevealTonight = true;
      break;
    }
    case 'silver_shield': {
      nextState.lunarState.silverShieldActiveTonight = true;
      break;
    }
    case 'misty_moon': {
      nextState.lunarState.mistyMoonActiveTonight = true;
      break;
    }
    case 'mirror_moon': {
      nextState.lunarState.mirrorMoonActiveTonight = true;
      break;
    }
    case 'last_echo': {
      nextState.lunarState.lastEchoPermanentActive = true;
      break;
    }
    case 'seance': {
      const aliveMayor = nextState.mayorId
        ? living.find((p) => p.id === nextState.mayorId)
        : undefined;
      const medium = aliveMayor ?? living[Math.floor(rng() * living.length) % living.length]!;
      const deadTargetId = nextState.deaths[nextState.deaths.length - 1]!.playerId;
      const deadTarget = nextState.players.find((p) => p.id === deadTargetId);
      nextState.lunarState.seanceState = {
        stage: 'PICK_QUESTION',
        mediumPlayerId: medium.id,
        targetDeadPlayerId: deadTargetId,
        selectedQuestionId: null,
        selectedQuestionText: null,
        answer: null,
      };
      nextState.phase = 'LUNAR_SEANCE';
      detailLineVi = `[${medium.name}] triệu hồi linh hồn [${deadTarget?.name ?? deadTargetId}] để hỏi 1 câu Có/Không.`;
      break;
    }
    case 'miracle': {
      nextState.lunarState.miracleActiveTonight = true;
      nextState.lunarState.miracleSavedPlayerId = null;
      break;
    }
    case 'sleepwalker': {
      nextState.lunarState.sleepwalkerActive = true;
      break;
    }
    case 'executioner': {
      const chosenExec = living[Math.floor(rng() * living.length) % living.length]!;
      nextState.lunarState.executionerPlayerId = chosenExec.id;
      detailLineVi = 'Một người sống trong làng đã bí mật được chọn làm Đao Phủ.';
      break;
    }
    case 'total_mistrust': {
      nextState.lunarState.dayVoteVariant = 'TOTAL_MISTRUST';
      break;
    }
    case 'euphoria': {
      nextState.lunarState.euphoriaActiveToday = true;
      nextState.lunarState.euphoriaUsedToday = false;
      break;
    }
    case 'heads_or_tails': {
      nextState.lunarState.headsOrTailsActiveToday = true;
      nextState.lunarState.lastCoinFlipResult = null;
      break;
    }
    case 'retribution': {
      const accuserId = nextState.deaths[nextState.deaths.length - 1]!.playerId;
      const accuser = nextState.players.find((p) => p.id === accuserId);
      nextState.lunarState.dayVoteVariant = 'RETRIBUTION';
      nextState.lunarState.retributionState = {
        stage: 'PICK_TARGET',
        accuserId,
        targetId: null,
        guarantorIds: [],
      };
      nextState.phase = 'DAY_VOTE';
      detailLineVi = `[${accuser?.name ?? accuserId}] sẽ chỉ mặt 1 người sống lên giàn; cần 2 người sống khác bảo lãnh trong 45 giây.`;
      break;
    }
    case 'nightmare': {
      const deadId = nextState.deaths[nextState.deaths.length - 1]!.playerId;
      const deadPlayer = nextState.players.find((p) => p.id === deadId);
      const aliveSorted = [...living].sort((a, b) => a.seatIndex - b.seatIndex);
      let startIdx = 0;
      if (deadPlayer) {
        const idxAfter = aliveSorted.findIndex((p) => p.seatIndex > deadPlayer.seatIndex);
        startIdx = idxAfter === -1 ? 0 : idxAfter;
      }
      const queuePlayerIds = [
        ...aliveSorted.slice(startIdx),
        ...aliveSorted.slice(0, startIdx),
      ].map((p) => p.id);
      nextState.lunarState.dayVoteVariant = 'NIGHTMARE';
      nextState.lunarState.nightmareState = {
        queuePlayerIds,
        activeVoterId: queuePlayerIds[0] ?? null,
        votes: {},
      };
      nextState.dayState = createInitialDayState();
      nextState.phase = 'DAY_VOTE';
      const firstVoter = aliveSorted[startIdx];
      detailLineVi = `Bỏ qua thảo luận! Bắt đầu chỉ điểm tuần tự từ [${firstVoter?.name ?? queuePlayerIds[0]}].`;
      break;
    }
  }

  nextState.lunarState.currentDayEvent = {
    eventId: chosen.id,
    category: chosen.category,
    titleVi: chosen.titleVi,
    summaryVi: chosen.summaryVi,
    detailLineVi,
    roundDrawn: nextState.roundNumber,
  };

  nextState.historyLogs.push(`Sự kiện Tuần Trăng [${chosen.titleVi}]: ${detailLineVi}`);
  appendMatchEvent(nextState, {
    roundNumber: nextState.roundNumber,
    stage: 'DAY_ANNOUNCEMENT',
    actionType: 'LUNAR_EVENT_DRAWN',
    visibility: 'PUBLIC',
    actor: null,
    targets: [],
    outcome: 'SUCCESS',
    metadata: {
      lunar: {
        eventId: chosen.id,
        category: chosen.category,
        titleVi: chosen.titleVi,
        summaryVi: chosen.summaryVi,
        detailLineVi,
      },
    },
  });

  return nextState;
}

export function applySeancePickQuestion(
  state: GameState,
  actorId: PlayerId,
  questionId: SeanceQuestionId
): GameState {
  const nextState: GameState = structuredClone(state);
  const seance = nextState.lunarState?.seanceState;
  if (
    nextState.phase !== 'LUNAR_SEANCE' ||
    !seance ||
    seance.stage !== 'PICK_QUESTION' ||
    seance.mediumPlayerId !== actorId ||
    !Object.prototype.hasOwnProperty.call(SEANCE_QUESTIONS, questionId)
  ) {
    return nextState;
  }

  seance.selectedQuestionId = questionId;
  seance.selectedQuestionText = SEANCE_QUESTIONS[questionId];
  seance.stage = 'WAIT_ANSWER';
  return nextState;
}

export function applySeanceAnswer(
  state: GameState,
  actorId: PlayerId,
  answer: 'YES' | 'NO'
): GameState {
  const nextState: GameState = structuredClone(state);
  const seance = nextState.lunarState?.seanceState;
  if (
    nextState.phase !== 'LUNAR_SEANCE' ||
    !seance ||
    seance.stage !== 'WAIT_ANSWER' ||
    seance.targetDeadPlayerId !== actorId ||
    (answer !== 'YES' && answer !== 'NO')
  ) {
    return nextState;
  }

  seance.answer = answer;
  seance.stage = 'RESOLVED';

  const deadPlayer = nextState.players.find((p) => p.id === seance.targetDeadPlayerId);
  const mediumPlayer = nextState.players.find((p) => p.id === seance.mediumPlayerId);
  const questionText = seance.selectedQuestionText ?? '';
  const answerLabel = answer === 'YES' ? 'CÓ' : 'KHÔNG';

  nextState.historyLogs.push(
    `Cầu Hồn: [${deadPlayer?.name ?? seance.targetDeadPlayerId}] trả lời "${answerLabel}" cho câu hỏi "${questionText}".`
  );
  appendMatchEvent(nextState, {
    roundNumber: nextState.roundNumber,
    stage: 'DAY_ANNOUNCEMENT',
    actionType: 'LUNAR_SEANCE_RESULT',
    visibility: 'PUBLIC',
    actor: deadPlayer ? snapshotPlayer(deadPlayer) : null,
    targets: mediumPlayer ? [snapshotPlayer(mediumPlayer)] : [],
    outcome: 'SUCCESS',
    metadata: {
      lunar: {
        eventId: 'seance',
        category: 'SPIRITISM',
        titleVi: 'Cầu Hồn',
        questionText,
        answer,
      },
    },
  });

  if (!nextState.dayState) {
    nextState.dayState = createInitialDayState();
  }
  nextState.phase = 'DAY_DISCUSS';
  return nextState;
}

export function resolveSeanceTimeout(
  state: GameState,
  options?: { reason?: 'TIMEOUT' | 'HOST_SKIP' }
): GameState {
  const nextState: GameState = structuredClone(state);
  const seance = nextState.lunarState?.seanceState;
  if (nextState.phase !== 'LUNAR_SEANCE' || !seance || seance.stage === 'RESOLVED') {
    return nextState;
  }

  seance.answer = null;
  seance.stage = 'RESOLVED';

  const deadPlayer = nextState.players.find((p) => p.id === seance.targetDeadPlayerId);
  const mediumPlayer = nextState.players.find((p) => p.id === seance.mediumPlayerId);
  const isHostSkip = options?.reason === 'HOST_SKIP';

  nextState.historyLogs.push(
    isHostSkip
      ? 'Quản trò đã bỏ qua lượt Cầu Hồn, linh hồn đã tan biến.'
      : 'Cầu Hồn hết thời gian, linh hồn đã tan biến.'
  );
  appendMatchEvent(nextState, {
    roundNumber: nextState.roundNumber,
    stage: 'DAY_ANNOUNCEMENT',
    actionType: 'LUNAR_SEANCE_RESULT',
    visibility: 'PUBLIC',
    actor: deadPlayer ? snapshotPlayer(deadPlayer) : null,
    targets: mediumPlayer ? [snapshotPlayer(mediumPlayer)] : [],
    outcome: 'NO_EFFECT',
    metadata: {
      lunar: {
        eventId: 'seance',
        category: 'SPIRITISM',
        titleVi: 'Cầu Hồn',
        questionText: seance.selectedQuestionText ?? undefined,
        answer: null,
      },
      note: isHostSkip ? 'Quản trò đã bỏ qua lượt Cầu Hồn' : 'Hết thời gian Cầu Hồn',
    },
  });

  if (!nextState.dayState) {
    nextState.dayState = createInitialDayState();
  }
  nextState.phase = 'DAY_DISCUSS';
  return nextState;
}

export function applyLastEchoChoice(
  state: GameState,
  executorId: PlayerId,
  targetPlayerId: PlayerId | null
): GameState {
  const nextState: GameState = structuredClone(state);
  const lastEcho = nextState.lunarState?.lastEchoState;
  if (
    nextState.phase !== 'LAST_ECHO_MARK' ||
    !nextState.lunarState ||
    !lastEcho ||
    lastEcho.activeExecutorId !== executorId
  ) {
    return nextState;
  }

  const executor = nextState.players.find((p) => p.id === executorId);
  const target = targetPlayerId
    ? nextState.players.find((p) => p.id === targetPlayerId && p.isAlive)
    : undefined;

  if (target) {
    nextState.lunarState.penaltyVotesNextDay[target.id] =
      (nextState.lunarState.penaltyVotesNextDay[target.id] ?? 0) + 1;
    nextState.historyLogs.push(
      `Lời Trăng Trối: [${executor?.name ?? executorId}] để lại 1 phiếu phạt cho [${target.name}] vào ngày mai.`
    );
    appendMatchEvent(nextState, {
      roundNumber: nextState.roundNumber,
      stage: 'DAY_VOTE',
      actionType: 'LUNAR_LAST_ECHO',
      visibility: 'PUBLIC',
      actor: executor ? snapshotPlayer(executor) : null,
      targets: [snapshotPlayer(target)],
      outcome: 'SUCCESS',
      metadata: {
        lunar: {
          eventId: 'last_echo',
          category: 'NEW_MOON',
          titleVi: 'Lời Trăng Trối',
        },
      },
    });
  }

  lastEcho.pendingQueuePlayerIds = lastEcho.pendingQueuePlayerIds.filter((id) => id !== executorId);
  lastEcho.activeExecutorId = lastEcho.pendingQueuePlayerIds[0] ?? null;

  if (lastEcho.pendingQueuePlayerIds.length === 0) {
    const hasAlivePlayers = nextState.players.some((p) => p.isAlive);
    if (nextState.pendingHunterShotPlayerId && hasAlivePlayers) {
      nextState.phase = 'HUNTER_SHOT';
      nextState.previousPhaseBeforeHunter = 'NIGHT';
    } else if (nextState.pendingMayorSuccessionPlayerId && hasAlivePlayers) {
      nextState.phase = 'MAYOR_SUCCESSION';
      nextState.previousPhaseBeforeMayorSuccession = 'NIGHT';
    } else {
      nextState.roundNumber += 1;
      nextState.phase = 'NIGHT';
      resetDayLunarFlagsOnNightStart(nextState);
    }
  }

  return nextState;
}

export function isAbilitySilencedByMiracle(state: GameState, playerId: PlayerId): boolean {
  return Boolean(state.lunarState?.silencedAbilityPlayerIds?.includes(playerId));
}

export function emitExecutionerRevealIfNeeded(
  state: GameState,
  executedPlayer: PlayerState
): void {
  const execId = state.lunarState?.executionerPlayerId;
  if (!execId || execId === executedPlayer.id) return;
  const execPlayer = state.players.find((p) => p.id === execId && p.isAlive);
  if (!execPlayer) return;

  const targetRoleId =
    executedPlayer.roleId === 'drunk' && executedPlayer.drunkRealRoleId
      ? executedPlayer.drunkRealRoleId
      : executedPlayer.roleId;
  const targetRoleName = ROLES_BY_ID[targetRoleId]?.nameVi ?? targetRoleId;

  appendMatchEvent(state, {
    roundNumber: state.roundNumber,
    stage: 'DAY_VOTE',
    actionType: 'LUNAR_EXECUTIONER_REVEAL',
    visibility: 'SECRET_NIGHT',
    actor: snapshotPlayer(execPlayer),
    targets: [snapshotPlayer(executedPlayer)],
    outcome: 'SUCCESS',
    metadata: {
      lunar: {
        eventId: 'executioner',
        category: 'NEW_MOON',
        titleVi: 'Đao Phủ',
        targetRoleId,
        targetRoleName,
      },
    },
  });
}

export function pickRetributionTarget(
  state: GameState,
  accuserId: PlayerId,
  targetId: PlayerId
): GameState {
  const nextState: GameState = structuredClone(state);
  const ret = nextState.lunarState?.retributionState;
  if (!ret || ret.stage !== 'PICK_TARGET' || ret.accuserId !== accuserId) {
    return nextState;
  }
  const target = nextState.players.find((p) => p.id === targetId && p.isAlive);
  if (!target) return nextState;

  ret.targetId = target.id;
  ret.stage = 'GUARANTEE';
  ret.guarantorIds = [];

  const accuser = nextState.players.find((p) => p.id === accuserId);
  nextState.historyLogs.push(
    `Oan Hồn Chỉ Mặt: [${accuser?.name ?? accuserId}] chỉ định [${target.name}] lên giàn. Cần 2 người sống bảo lãnh trong 45s!`
  );
  appendMatchEvent(nextState, {
    roundNumber: nextState.roundNumber,
    stage: 'DAY_VOTE',
    actionType: 'LUNAR_RETRIBUTION_ACCUSE',
    visibility: 'PUBLIC',
    actor: accuser ? snapshotPlayer(accuser) : null,
    targets: [snapshotPlayer(target)],
    outcome: 'SUCCESS',
    metadata: {
      lunar: {
        eventId: 'retribution',
        category: 'FULL_MOON',
        titleVi: 'Oan Hồn Chỉ Mặt',
      },
    },
  });
  return nextState;
}

export function submitRetributionGuarantee(
  state: GameState,
  guarantorId: PlayerId
): GameState {
  const nextState: GameState = structuredClone(state);
  const ret = nextState.lunarState?.retributionState;
  if (!ret || ret.stage !== 'GUARANTEE' || !ret.targetId) {
    return nextState;
  }
  if (guarantorId === ret.targetId) return nextState;
  const guarantor = nextState.players.find((p) => p.id === guarantorId && p.isAlive);
  if (!guarantor) return nextState;
  if (ret.guarantorIds.includes(guarantorId)) return nextState;

  ret.guarantorIds.push(guarantorId);
  const target = nextState.players.find((p) => p.id === ret.targetId);

  appendMatchEvent(nextState, {
    roundNumber: nextState.roundNumber,
    stage: 'DAY_VOTE',
    actionType: 'LUNAR_RETRIBUTION_GUARANTEE',
    visibility: 'PUBLIC',
    actor: snapshotPlayer(guarantor),
    targets: target ? [snapshotPlayer(target)] : [],
    outcome: 'SUCCESS',
    metadata: {
      lunar: {
        eventId: 'retribution',
        category: 'FULL_MOON',
        titleVi: 'Oan Hồn Chỉ Mặt',
      },
    },
  });

  if (ret.guarantorIds.length >= 2) {
    ret.stage = 'RESOLVED';
    nextState.historyLogs.push(
      `Oan Hồn Chỉ Mặt: Đủ 2 người bảo lãnh — [${target?.name ?? ret.targetId}] thoát án treo cổ!`
    );
    return executeDayVote(nextState, null).nextState;
  }

  return nextState;
}

export function resolveRetributionTimeout(
  state: GameState,
  randomSeed: number = 42
): GameState {
  const nextState: GameState = structuredClone(state);
  const ret = nextState.lunarState?.retributionState;
  if (!ret || ret.stage === 'RESOLVED') return nextState;

  if (ret.stage === 'PICK_TARGET') {
    const living = nextState.players.filter((p) => p.isAlive);
    if (living.length === 0) {
      ret.stage = 'RESOLVED';
      return executeDayVote(nextState, null).nextState;
    }
    const rng = createSeededRng(randomSeed + nextState.roundNumber * 53);
    const chosen = living[Math.floor(rng() * living.length) % living.length]!;
    return pickRetributionTarget(nextState, ret.accuserId, chosen.id);
  }

  // stage === 'GUARANTEE': hết 45s
  ret.stage = 'RESOLVED';
  if (ret.guarantorIds.length >= 2 || !ret.targetId) {
    return executeDayVote(nextState, null).nextState;
  }

  const target = nextState.players.find((p) => p.id === ret.targetId);
  nextState.historyLogs.push(
    `Oan Hồn Chỉ Mặt: Không đủ 2 người bảo lãnh — [${target?.name ?? ret.targetId}] bị treo cổ!`
  );
  return executeDayVote(nextState, [ret.targetId]).nextState;
}

export function submitNightmarePoint(
  state: GameState,
  voterId: PlayerId,
  targetId: PlayerId | null
): GameState {
  const nextState: GameState = structuredClone(state);
  const nm = nextState.lunarState?.nightmareState;
  if (!nm || nm.activeVoterId !== voterId) {
    return nextState;
  }

  const voter = nextState.players.find((p) => p.id === voterId && p.isAlive);
  let validTargetId: PlayerId | null = null;
  if (targetId) {
    const target = nextState.players.find((p) => p.id === targetId && p.isAlive);
    if (target) {
      validTargetId = target.id;
      if (voter) {
        appendMatchEvent(nextState, {
          roundNumber: nextState.roundNumber,
          stage: 'DAY_VOTE',
          actionType: 'LUNAR_NIGHTMARE_POINT',
          visibility: 'PUBLIC',
          actor: snapshotPlayer(voter),
          targets: [snapshotPlayer(target)],
          outcome: 'SUCCESS',
          metadata: {
            lunar: {
              eventId: 'nightmare',
              category: 'FULL_MOON',
              titleVi: 'Ác Mộng',
            },
          },
        });
      }
    }
  }

  nm.votes[voterId] = validTargetId;
  nm.queuePlayerIds = nm.queuePlayerIds.filter((id) => id !== voterId);
  nm.activeVoterId = nm.queuePlayerIds[0] ?? null;

  if (nm.activeVoterId !== null) {
    return nextState;
  }

  // Hết vòng chỉ điểm: đổ kết quả sang dayState.ballots và tally theo tieVoteMode phòng
  if (!nextState.dayState) {
    nextState.dayState = createInitialDayState();
  }
  for (const [vId, tId] of Object.entries(nm.votes)) {
    if (tId) {
      nextState.dayState.ballots[vId] = tId;
    }
  }

  const tally = tallyDayVotes(nextState);
  if (tally.outcome.type === 'EXECUTE') {
    return executeDayVote(
      tally.nextState,
      tally.outcome.targetPlayerId ? [tally.outcome.targetPlayerId] : null
    ).nextState;
  }
  if (tally.outcome.type === 'RUNOFF') {
    return tally.nextState;
  }
  return executeDayVote(tally.nextState, null).nextState;
}

export function resolveLastEchoTimeout(state: GameState): GameState {
  const activeExecutorId = state.lunarState?.lastEchoState?.activeExecutorId;
  if (state.phase !== 'LAST_ECHO_MARK' || !activeExecutorId) {
    return structuredClone(state);
  }
  return applyLastEchoChoice(state, activeExecutorId, null);
}
