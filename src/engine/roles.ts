export type Faction = 'VILLAGER' | 'WEREWOLF' | 'THIRD_PARTY';

export type SeerResult = 'VILLAGER' | 'WEREWOLF' | 'PESTILENCE';

export type WakeFrequency =
  | 'NEVER'
  | 'FIRST_NIGHT_ONLY'
  | 'EVERY_NIGHT'
  | 'EVERY_OTHER_NIGHT'
  | 'CONDITIONAL'
  | 'ON_DEATH';

export type RolePack = 'BASIC' | 'DEDUCTION' | 'CHAOS';

export type RoleTier = 'core' | 'advanced';

export interface RoleDefinition {
  id: string;
  nameVi: string;
  nameEn: string;
  pack: RolePack;
  faction: Faction;
  seerResult: SeerResult;
  balanceWeight: number;
  infoScore: number;
  wakeFrequency: WakeFrequency;
  wakePriority: number | null;
  audioKey: string | null;
  shortDesc: string;
  edgeCases: string[];
  implementedInEngine: boolean;
  tier: RoleTier;
  playableInUI: boolean;
  multiDeviceOnly?: boolean;
  isNightHuntingWolf?: boolean;
  isWolfSpecies?: boolean;
  apparentFaction?: Faction;
  isThirdPartyKiller?: boolean;
}

export const CORE_ROLE_IDS = [
  'villager',
  'werewolf',
  'seer',
  'bodyguard',
  'witch',
  'hunter',
  'cupid',
  'wolf_cub',
] as const;

export type CoreRoleId = (typeof CORE_ROLE_IDS)[number];

export function isCoreRole(roleId: string): roleId is CoreRoleId {
  return (CORE_ROLE_IDS as readonly string[]).includes(roleId);
}

export const MVP_ROLE_IDS = [
  'villager',
  'werewolf',
  'seer',
  'bodyguard',
  'witch',
  'hunter',
  'cupid',
  'wolf_cub',
  'dream_wolf',
  'lycan',
  'minion',
  'sorcerer',
  'tanner',
  'white_wolf',
  'elder',
  'village_idiot',
] as const;

export type MvpRoleId = (typeof MVP_ROLE_IDS)[number];

export function isMvpRole(roleId: string): roleId is MvpRoleId {
  return (MVP_ROLE_IDS as readonly string[]).includes(roleId);
}

export interface RawRoleDefinition extends Omit<RoleDefinition, 'tier' | 'playableInUI' | 'multiDeviceOnly'> {
  playableInUI?: boolean;
  multiDeviceOnly?: boolean;
}

export const RAW_ROLES: RawRoleDefinition[] = [
  // =========================================================================
  // 1. GÓI CƠ BẢN (BASIC - 9 ROLES)
  // =========================================================================
  {
    id: 'villager',
    nameVi: 'Dân làng',
    nameEn: 'Villager',
    pack: 'BASIC',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 1,
    infoScore: 0,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Không có kỹ năng ban đêm. Ban ngày cùng làng tranh luận, tìm sơ hở và bỏ phiếu treo cổ Ma Sói.',
    edgeCases: [
      'Ban đêm màn hình luôn tắt, bạn chỉ mở mắt khi trời sáng.',
      'Nếu bị ghép đôi với Ma Sói hoặc Phe thứ ba, bạn đổi sang phe người yêu nhưng ban đêm vẫn không thức dậy.',
      'Khi rời ván đấu, bạn chuyển sang chế độ khán giả và không được tiết lộ thông tin cho người còn sống.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'werewolf',
    nameVi: 'Ma sói',
    nameEn: 'Werewolf',
    pack: 'BASIC',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -6,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 30,
    audioKey: 'night_werewolf',
    shortDesc: 'Ban ngày ẩn mình như Dân làng; ban đêm thức dậy cùng đồng đội chọn một người để cắn chết.',
    edgeCases: [
      'Nếu bầy Sói hòa phiếu, hệ thống sẽ chọn ngẫu nhiên một trong các mục tiêu được chọn.',
      'Khi phòng bật luật bỏ cắn, bầy Sói có thể không cắn ai để tạo đêm bình yên giả, đánh lừa Phù thủy và Bảo vệ.',
      'Khi bật luật tự cắn, Sói có thể cắn chính mình hoặc đồng đội. Nếu con Sói cuối cùng tự cắn mà không được cứu, phe Dân thắng ngay sáng hôm sau.',
      'Bầy Sói không biết mặt Kẻ phản bội (Minion) nên có thể cắn nhầm đồng minh.',
      'Khi một Sói ngã xuống hoặc mất kết nối, các Sói còn lại vẫn chọn mục tiêu bình thường.',
    ],
    implementedInEngine: true,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
  {
    id: 'seer',
    nameVi: 'Tiên tri',
    nameEn: 'Seer',
    pack: 'BASIC',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 7,
    infoScore: 3,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 40,
    audioKey: 'night_seer',
    shortDesc: 'Mỗi đêm soi 1 người để biết họ thuộc phe Dân hay Sói. Khéo léo dẫn dắt làng mà đừng lộ danh tính.',
    edgeCases: [
      'Người lai sói (Lycan) và Sói trắng soi ra Sói; Kẻ phản bội (Minion) soi ra Dân.',
      'Đêm bị cắn, bạn vẫn nhận kết quả soi bình thường trước khi trời sáng.',
      'Sau khi bạn rời ván đấu, hệ thống vẫn gọi lượt giả vờ để che giấu thông tin trước bầy Sói.',
      'Nếu Già làng chết oan, bạn mất năng lực soi nhưng hệ thống vẫn gọi lượt giả vờ để giữ bí mật.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'bodyguard',
    nameVi: 'Bảo vệ',
    nameEn: 'Bodyguard',
    pack: 'BASIC',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 20,
    audioKey: 'night_bodyguard',
    shortDesc: 'Mỗi đêm bảo vệ 1 người (có thể tự chọn mình) khỏi bị Sói cắn; không bảo vệ trùng 2 đêm liên tiếp.',
    edgeCases: [
      'Khiên chỉ chặn được vết cắn của bầy Sói, không chặn được bình độc Phù thủy hay đòn ám sát của Sói trắng.',
      'Đỡ trúng Kẻ bị nguyền khi bị cắn sẽ chặn hoàn toàn vết thương, ngăn người này biến thành Sói.',
      'Đêm Sói con chết (Sói cắn hai người), bạn chỉ đỡ được một mục tiêu đã chọn; người còn lại vẫn dính đòn.',
      'Bảo vệ trúng Già làng khi bị cắn giúp Già làng giữ nguyên điểm giáp.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'witch',
    nameVi: 'Phù thủy',
    nameEn: 'Witch',
    pack: 'BASIC',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 5,
    infoScore: 1,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 50,
    audioKey: 'night_witch',
    shortDesc: 'Có 2 bình dùng một lần cả ván: bình Cứu giải vết cắn của Sói và bình Độc giết một người bất kỳ.',
    edgeCases: [
      'Khi bật luật cứu diện rộng, bình cứu giải cứu toàn bộ nạn nhân bị bầy Sói cắn trong đêm.',
      'Bình độc luôn đè bình cứu: dùng cả hai bình lên cùng một người thì mục tiêu vẫn chết vì trúng độc.',
      'Bình độc hạ gục Già làng ngay lập tức và khiến toàn bộ phe Dân mất sạch năng lực.',
      'Khi tắt thấy nạn nhân và bật mất bình cứu hụt, bấm cứu lúc không ai bị cắn vẫn bị trừ bình.',
      'Khi phòng cấm tự cứu, bạn không thể dùng bình cứu cho mình; nếu cứu diện rộng, bạn cứu được người khác còn bản thân vẫn ngã xuống.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'hunter',
    nameVi: 'Thợ săn',
    nameEn: 'Hunter',
    pack: 'BASIC',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 0,
    wakeFrequency: 'ON_DEATH',
    wakePriority: null,
    audioKey: 'day_hunter_shoot',
    shortDesc: 'Khi chết (bị cắn, treo cổ hay trúng độc), bạn có 15 giây buổi sáng để bắn chết thêm 1 người kéo theo.',
    edgeCases: [
      'Buổi sáng có 15 giây để bạn chọn mục tiêu nổ súng. Hết giờ không chọn ai coi như bắn trượt.',
      'Chết chùm theo người yêu Cupid vẫn kích hoạt 15 giây để bạn nổ súng.',
      'Bắn trúng Thằng ngốc sẽ khiến Thằng ngốc chết thật (Thằng ngốc chỉ thoát chết khi bị treo cổ ban ngày).',
      'Bắn chết Già làng khiến Già làng ngã xuống ngay và phe Dân mất toàn bộ năng lực.',
      'Nếu bị con Sói cuối cùng cắn và bạn bắn hạ luôn con Sói đó khiến cả làng cùng chết, ván đấu xử Hòa.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'cupid',
    nameVi: 'Thần tình yêu',
    nameEn: 'Cupid',
    pack: 'BASIC',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: -3,
    infoScore: 0,
    wakeFrequency: 'FIRST_NIGHT_ONLY',
    wakePriority: 10,
    audioKey: 'night_cupid',
    shortDesc: 'Đêm 1 ghép đôi 2 người bất kỳ: 1 người chết thì người kia chết theo ngay; ghép Dân + Sói sẽ thành Phe Thứ 3.',
    edgeCases: [
      'Ghép đôi một người Dân và một người Sói sẽ tạo thành cặp đôi khác phe (Phe thứ ba), chỉ thắng khi là hai người sống sót cuối cùng.',
      'Một người chết vì bất kỳ lý do nào thì người kia chết theo ngay; nếu người chết theo là Thợ săn, phát súng vẫn được kích hoạt.',
      'Ngay sau lượt Cupid ở Đêm 1, hai người yêu nhau sẽ mở mắt nhận diện nhau.',
    ],
    implementedInEngine: true,
    multiDeviceOnly: true,
  },
  {
    id: 'tough_guy',
    nameVi: 'Người cứng cỏi',
    nameEn: 'Tough Guy',
    pack: 'BASIC',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 0,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Bị Sói cắn không chết ngay mà vẫn sống qua ngày hôm sau để tranh luận, rồi mới chết vào cuối đêm kế tiếp.',
    edgeCases: [
      'Bị cắn trong đêm, sáng hôm sau bạn vẫn sống và làng có một đêm bình yên giả, trước khi bạn thực sự ngã xuống vào cuối đêm kế tiếp.',
      'Nếu bị treo cổ vào ban ngày, bạn ngã xuống ngay lập tức do án phạt chứ không đợi đến đêm.',
      'Trúng độc Phù thủy khiến bạn chết ngay sáng hôm sau, vết độc không được hoãn lại như vết cắn của Sói.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'prince',
    nameVi: 'Hoàng tử',
    nameEn: 'Prince',
    pack: 'BASIC',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 1,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: 'day_prince_reveal',
    shortDesc: 'Lần đầu bị treo cổ ban ngày, tự lật bài thoát chết và vẫn giữ nguyên quyền bỏ phiếu các ngày sau.',
    edgeCases: [
      'Khác với Thằng ngốc bị tước quyền vote sau khi lật bài, Hoàng tử thoát chết vẫn được bỏ phiếu bình thường.',
      'Chỉ thoát chết đúng một lần; nếu những ngày sau tiếp tục bị treo cổ, bạn sẽ ngã xuống thật sự.',
      'Khi lật bài thoát chết, ngày thảo luận lập tức khép lại và bước vào ban đêm, hôm đó không ai bị treo cổ.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },

  // =========================================================================
  // 2. GÓI SUY LUẬN (DEDUCTION - 15 ROLES)
  // =========================================================================
  {
    id: 'wolf_cub',
    nameVi: 'Sói con',
    nameEn: 'Wolf Cub',
    pack: 'DEDUCTION',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -8,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 30,
    audioKey: 'night_werewolf',
    shortDesc: 'Đi săn cùng bầy Sói mỗi đêm. Nếu bạn chết vì bất kỳ lý do gì, đêm kế tiếp bầy Sói được cắn 2 người.',
    edgeCases: [
      'Quyền cắn hai người kích hoạt ở đêm kế tiếp dù bạn chết do treo cổ, trúng độc, bị bắn hay bị đồng đội cắn nhầm.',
      'Nếu là con Sói cuối cùng và bị treo cổ, phe Dân thắng ngay do đàn Sói không còn ai để cắn tiếp.',
      'Đêm cắn hai người, bầy Sói phải chọn hai mục tiêu khác nhau; nếu chọn trùng một người thì chỉ tính một phát cắn.',
    ],
    implementedInEngine: true,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
  {
    id: 'dream_wolf',
    nameVi: 'Sói chiêm bao',
    nameEn: 'Dream Wolf',
    pack: 'DEDUCTION',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -5,
    infoScore: 0,
    wakeFrequency: 'CONDITIONAL',
    wakePriority: 30,
    audioKey: 'night_werewolf',
    shortDesc: 'Phe Sói nhưng ban đầu ngủ say và không biết đồng đội; khi có 1 Sói ngã xuống, bạn thức tỉnh đi cắn từ đêm sau.',
    edgeCases: [
      'Khi chưa thức tỉnh, ban đêm màn hình luôn tối đen như một dân làng bình thường.',
      'Ngay khi một con Sói trong đàn bị tiêu diệt, từ đêm tiếp theo bạn sẽ thức dậy đi cắn cùng bầy.',
      'Nếu ván chỉ có một Sói thường và bạn, khi Sói kia chết phe Dân chưa thắng vì bạn sẽ thức tỉnh thành Sói săn mồi đơn độc.',
      'Kẻ bị nguyền hoặc Đứa con hoang hóa Sói không làm bạn thức tỉnh; chỉ khi có Sói trong đàn ngã xuống bạn mới tỉnh giấc.',
    ],
    implementedInEngine: true,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
  {
    id: 'lycan',
    nameVi: 'Người lai sói',
    nameEn: 'Lycan',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'WEREWOLF',
    apparentFaction: 'WEREWOLF',
    balanceWeight: -1,
    infoScore: -1,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Thuộc phe Dân làng nhưng mang dòng máu sói: Tiên tri soi vào bạn sẽ nhận kết quả là Ma Sói.',
    edgeCases: [
      'Giành chiến thắng cùng phe Dân khi toàn bộ bầy Sói bị tiêu diệt.',
      'Bầy Sói không biết danh tính của bạn và vẫn có thể cắn bạn như một dân làng bình thường.',
      'Pháp sư soi vào bạn sẽ nhận kết quả không phải Tiên tri.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'minion',
    nameVi: 'Kẻ phản bội',
    nameEn: 'Minion',
    pack: 'DEDUCTION',
    faction: 'WEREWOLF',
    seerResult: 'VILLAGER',
    balanceWeight: -4,
    infoScore: -1,
    wakeFrequency: 'FIRST_NIGHT_ONLY',
    wakePriority: 15,
    audioKey: 'night_minion',
    shortDesc: 'Phe Sói: Đêm 1 biết mặt bầy Sói để bao che ban ngày, không đi cắn và Tiên tri soi vẫn ra Dân làng.',
    edgeCases: [
      'Chỉ thức dậy ở Đêm 1 để biết mặt đàn Sói; các đêm sau ngủ suốt đêm và không tham gia cắn người.',
      'Không có răng nanh và không tính là Sói cắn: nếu toàn bộ Sói thật chết hết, phe Dân thắng ngay dù bạn vẫn còn sống.',
      'Khi phe Sói thắng chung cuộc, bạn vẫn được tính là thắng cùng đàn dù còn sống hay đã ngã xuống.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'sorcerer',
    nameVi: 'Pháp sư sói',
    nameEn: 'Sorcerer',
    pack: 'DEDUCTION',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -7,
    infoScore: -1,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 34,
    audioKey: 'night_sorcerer',
    isNightHuntingWolf: true,
    isWolfSpecies: true,
    shortDesc: 'Phe Sói: mỗi đêm thức dậy đi cắn cùng bầy Sói, sau đó soi riêng 1 người để tìm xem họ có phải Tiên tri thật không.',
    edgeCases: [
      'Thấy mặt và bỏ phiếu cắn đêm cùng bầy Sói; nếu các Sói khác đều chết hết, bạn vẫn tiếp tục đi cắn một mình được.',
      'Lượt soi riêng chỉ báo đúng Tiên tri hoặc không phải Tiên tri; soi trúng vai khác (kể cả Tiên tri tập sự) đều báo không phải.',
      'Khi Tiên tri thật đã chết, mọi lần soi sau đó đều trả về không phải Tiên tri.',
      'Tiên tri, Con cáo, Thám tử, Gấu thuần hóa và Mục sư đều nhận diện bạn là Ma Sói.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'cursed',
    nameVi: 'Kẻ bị nguyền',
    nameEn: 'Cursed',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: -3,
    infoScore: -1,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Ban đầu là Dân làng; nếu bị Sói cắn (không được cứu/đỡ), bạn không chết mà hóa Ma Sói từ đêm sau.',
    edgeCases: [
      'Được Bảo vệ che chắn hoặc Phù thủy cứu khi bị cắn sẽ vô hiệu hóa vết thương, ngăn bạn hóa Sói.',
      'Đêm bị cắn, Tiên tri soi vẫn thấy Dân; chỉ từ đêm sau khi đã hóa Sói mới soi ra Sói.',
      'Trúng độc Phù thủy hoặc bị Thợ săn bắn sẽ khiến bạn ngã xuống ngay chứ không hóa Sói.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: true,
  },
  {
    id: 'tanner',
    nameVi: 'Kẻ chán đời',
    nameEn: 'Tanner',
    pack: 'DEDUCTION',
    faction: 'THIRD_PARTY',
    seerResult: 'VILLAGER',
    balanceWeight: -2,
    infoScore: 0,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Phe Thứ 3: chỉ giành chiến thắng độc tôn ngay lập tức khi bị cả làng bỏ phiếu treo cổ vào ban ngày.',
    edgeCases: [
      'Ngay khi bị biểu quyết treo cổ, ván đấu lập tức kết thúc với chiến thắng độc tôn cho bạn; cả Dân và Sói đều thua.',
      'Nếu ngã xuống do Sói cắn, trúng độc, bị bắn hoặc chết chùm theo người yêu, bạn thất bại và ván đấu vẫn tiếp diễn.',
      'Nằm trong cặp đôi Cupid và bị treo cổ, bạn vẫn giành chiến thắng độc tôn ngay lập tức.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'pi',
    nameVi: 'Thám tử',
    nameEn: 'P.I.',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 1,
    wakeFrequency: 'CONDITIONAL',
    wakePriority: 42,
    audioKey: 'night_pi',
    shortDesc: 'Dùng 1 lần trong ván: chọn 1 người để kiểm tra người đó và 2 người sống ngồi cạnh có Ma Sói không (chỉ báo Có/Không).',
    edgeCases: [
      'Hai người ngồi cạnh tính theo những người còn sống quanh vòng tròn, tự động bỏ qua người đã rời ván đấu.',
      'Khi bàn chỉ còn ba người sống, kỹ năng kiểm tra toàn bộ những người còn lại.',
      'Hệ thống chỉ thông báo có Sói hay không chứ không chỉ đích danh ai. Sói trắng và Người lai sói đều tính là Sói.',
      'Sau khi kích hoạt, lượt kiểm tra sẽ khóa vĩnh viễn; các đêm sau hệ thống vẫn gọi giả vờ để che giấu thông tin.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'fox',
    nameVi: 'Con cáo',
    nameEn: 'Fox',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 4,
    infoScore: 2,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 43,
    audioKey: 'night_fox',
    shortDesc: 'Mỗi đêm soi 1 người cùng 2 người sống ngồi cạnh xem có Sói không; nếu cả 3 đều là Dân, bạn mất phép vĩnh viễn.',
    edgeCases: [
      'Hai người hai bên chỉ tính trên những người còn sống quanh bàn, tự động bỏ qua người đã ngã xuống.',
      'Soi trúng bộ ba toàn Dân khiến bạn mất năng lực từ đêm kế tiếp; hệ thống vẫn gọi giả vờ để giữ kín bí mật.',
      'Có thể tự chọn chính mình làm tâm điểm để kiểm tra hai người ngồi hai bên.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'bear_tamer',
    nameVi: 'Người thuần gấu',
    nameEn: 'Bear Tamer',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 4,
    infoScore: 2,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: 'day_bear_growl',
    shortDesc: 'Đầu mỗi sáng, tiếng gấu sẽ gầm vang nếu có ít nhất một Ma Sói còn sống ngồi ngay cạnh bạn.',
    edgeCases: [
      'Tiếng gầm kích hoạt sau khi đã giải quyết người chết đêm; nếu người bên cạnh vừa chết đêm qua, gấu sẽ kiểm tra người sống tiếp theo kế bên.',
      'Nếu bạn ngã xuống trong đêm, tiếng gấu sẽ hoàn toàn im lặng vào sáng hôm sau.',
      'Bị Sói nguyền biến thành Sói, gấu đánh hơi thấy mùi Sói trên chính bạn nên mỗi sáng đều cất tiếng gầm.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'aura_seer',
    nameVi: 'Tiên tri hào quang',
    nameEn: 'Aura Seer',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 4,
    infoScore: 2,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 41,
    audioKey: 'night_aura_seer',
    shortDesc: 'Mỗi đêm soi 1 người để phân biệt họ là Người thường (Dân thường, Sói thường) hay có vai trò Đặc biệt.',
    edgeCases: [
      'Hệ thống chỉ báo Người thường cho Dân thường và Sói thường; mọi vai trò còn lại đều báo Đặc biệt.',
      'Soi Kẻ say rượu ở hai đêm đầu sẽ ra Người thường; chỉ từ Đêm 3 khi tỉnh rượu nhận vai mới báo Đặc biệt (nếu vai đó đặc biệt).',
      'Khi bạn ngã xuống, ban đêm hệ thống vẫn gọi lượt giả vờ để che giấu thân phận.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'apprentice_seer',
    nameVi: 'Tiên tri tập sự',
    nameEn: 'Apprentice Seer',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 1,
    wakeFrequency: 'CONDITIONAL',
    wakePriority: 40,
    audioKey: 'night_seer',
    shortDesc: 'Ban đầu ngủ như Dân thường; khi Tiên tri thật ngã xuống, bạn kế thừa quyền soi tìm Sói từ đêm kế tiếp.',
    edgeCases: [
      'Khi Tiên tri thật còn sống, bạn ngủ suốt đêm như một dân làng.',
      'Từ đêm kế tiếp sau khi Tiên tri thật ngã xuống, bạn sẽ thức dậy ở đúng lượt Tiên tri để soi người.',
      'Tiên tri thật soi bạn ra Dân; Tiên tri hào quang soi bạn ra người có vai trò Đặc biệt.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'mason',
    nameVi: 'Hội Tam Điểm',
    nameEn: 'Mason',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 2,
    infoScore: 1,
    wakeFrequency: 'FIRST_NIGHT_ONLY',
    wakePriority: 14,
    audioKey: 'night_mason',
    shortDesc: 'Gồm 2–3 người phe Dân cùng thức dậy Đêm 1 để nhận diện chắc chắn nhau là Dân làng; các đêm sau ngủ suốt đêm.',
    edgeCases: [
      'Chỉ thức dậy cùng nhau ở Đêm 1; từ Đêm 2 trở đi ngủ suốt đêm như dân làng thường.',
      'Nếu một thành viên bị Sói nguyền hóa Sói, những người còn lại trong hội sẽ không nhận được thông báo.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'rusty_knight',
    nameVi: 'Kỵ sĩ gỉ sắt',
    nameEn: 'Rusty Knight',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 1,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Nếu bị Sói cắn chết trong đêm, con Sói còn sống ngồi gần nhất bên trái bạn sẽ nhiễm bệnh và chết cuối đêm sau.',
    edgeCases: [
      'Lời nguyền chỉ phát tác khi chết vì Sói cắn; nếu chết do treo cổ, trúng độc hay bị bắn, kiếm gỉ không lây nhiễm cho ai.',
      'Được Phù thủy cứu sống khi bị cắn, vết thương lành lặn và không con Sói nào bị lây nhiễm.',
      'Hệ thống quét theo chiều kim đồng hồ từ vị trí của bạn, bỏ qua người đã chết để tìm con Sói còn sống gần nhất.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'lone_wolf',
    nameVi: 'Sói cô đơn',
    nameEn: 'Lone Wolf',
    pack: 'DEDUCTION',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -5,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 30,
    audioKey: 'night_werewolf',
    shortDesc: 'Đi săn cùng bầy Sói mỗi đêm, nhưng chỉ thắng khi phe Sói thắng và chỉ còn duy nhất một mình bạn sống sót.',
    edgeCases: [
      'Khi phe Sói thắng mà vẫn còn Sói khác sống cùng, bạn không đạt được mục tiêu độc tôn.',
      'Tiên tri soi ra Ma Sói; Tiên tri hào quang soi ra Người thường như một Sói thường.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },

  // =========================================================================
  // 3. GÓI HỖN LOẠN / MỞ RỘNG (CHAOS - 15 ROLES)
  // =========================================================================
  {
    id: 'white_wolf',
    nameVi: 'Sói trắng',
    nameEn: 'White Wolf',
    pack: 'CHAOS',
    faction: 'THIRD_PARTY',
    seerResult: 'WEREWOLF',
    balanceWeight: -7,
    infoScore: -1,
    wakeFrequency: 'EVERY_OTHER_NIGHT',
    wakePriority: 35,
    audioKey: 'night_white_wolf',
    shortDesc: 'Đi săn cùng bầy Sói mỗi đêm; các đêm chẵn thức riêng để ám sát 1 Sói khác và thắng nếu là người sống sót cuối cùng.',
    edgeCases: [
      'Ở lượt thức dậy riêng, chỉ được chọn mục tiêu thuộc phe Sói hoặc bấm bỏ qua.',
      'Nạn nhân bị Sói trắng ám sát riêng không thể cứu bằng bình Phù thủy và Bảo vệ cũng không đỡ được.',
      'Nếu cuối ván chỉ còn bạn và một người Dân, bạn thắng ngay vì nắm chắc quyền cắn chết mục tiêu ở đêm sau.',
    ],
    implementedInEngine: true,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
    isThirdPartyKiller: true,
  },
  {
    id: 'elder',
    nameVi: 'Già làng',
    nameEn: 'Elder',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 0,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Chịu được 2 lần Sói cắn, nhưng nếu bị treo cổ, trúng độc hay Thợ săn bắn thì cả phe Dân mất hết kỹ năng.',
    edgeCases: [
      'Bị Sói cắn lần đầu chỉ trừ một điểm giáp, sáng hôm sau làng vẫn bình yên; dính vết cắn thứ hai mới thực sự ngã xuống.',
      'Bị treo cổ, trúng độc hoặc Thợ săn bắn sẽ khiến bạn ngã xuống ngay lập tức, đồng thời tước sạch năng lực của toàn bộ phe Dân.',
      'Khi phe Dân mất phép vì Già làng chết oan, ban đêm hệ thống vẫn gọi lượt giả vờ để che giấu trước bầy Sói.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'village_idiot',
    nameVi: 'Thằng ngốc',
    nameEn: 'Village Idiot',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 2,
    infoScore: 1,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Khi bị treo cổ ban ngày, tự lật bài thoát chết và không bị treo cổ lại, nhưng mất quyền bỏ phiếu các ngày sau.',
    edgeCases: [
      'Chỉ thoát chết khi bị biểu quyết treo cổ ban ngày; nếu bị Sói cắn, trúng độc hay bị bắn, bạn vẫn ngã xuống như thường.',
      'Sau khi đã lật bài thoát chết, dân làng không thể biểu quyết treo cổ bạn thêm lần nào nữa.',
      'Dù bị tước quyền bỏ phiếu, bạn vẫn tính là một dân làng còn sống khi xét điều kiện thắng thua.',
    ],
    implementedInEngine: true,
  },
  {
    id: 'wild_child',
    nameVi: 'Đứa con hoang',
    nameEn: 'Wild Child',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: -3,
    infoScore: -1,
    wakeFrequency: 'FIRST_NIGHT_ONLY',
    wakePriority: 12,
    audioKey: 'night_wild_child',
    shortDesc: 'Đêm 1 chọn 1 người làm thần tượng: họ còn sống bạn là Dân, nếu họ chết bạn hóa Ma Sói đi cắn từ đêm sau.',
    edgeCases: [
      'Không được tự chọn chính mình làm thần tượng.',
      'Bất kể thần tượng ngã xuống vì lý do gì (bị cắn, treo cổ hay trúng độc), bạn lập tức gia nhập phe Sói và đi săn cùng bầy từ đêm sau.',
      'Nếu ngã xuống trước thần tượng, bạn rời ván đấu với tư cách một dân làng bình thường.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: true,
  },
  {
    id: 'angel',
    nameVi: 'Thiên sứ',
    nameEn: 'Angel',
    pack: 'CHAOS',
    faction: 'THIRD_PARTY',
    seerResult: 'VILLAGER',
    balanceWeight: -2,
    infoScore: 0,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Thắng ngay nếu bị Sói cắn ở Đêm 1 hoặc treo cổ ở Ngày 1; nếu sống qua Ngày 1, bạn thành Dân thường.',
    edgeCases: [
      'Chỉ giành chiến thắng chớp nhoáng ở chu kỳ đầu (Đêm 1 hoặc Ngày 1); nếu vẫn sống sau giờ biểu quyết Ngày 1, bạn thành Dân làng thường đến hết ván.',
      'Từ Đêm 2 trở đi, nếu ngã xuống thì chỉ tính như một dân làng bình thường rời ván đấu.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'pied_piper',
    nameVi: 'Người thổi sáo',
    nameEn: 'Pied Piper',
    pack: 'CHAOS',
    faction: 'THIRD_PARTY',
    seerResult: 'VILLAGER',
    balanceWeight: -7,
    infoScore: -1,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 60,
    audioKey: 'night_pied_piper',
    shortDesc: 'Phe Thứ 3: mỗi đêm thôi miên 2 người sống; thắng độc tôn ngay khi mọi người còn sống đều đã dính bùa.',
    edgeCases: [
      'Người dính bùa nhận thông báo kín trên thiết bị nhưng vẫn giữ nguyên chức năng ban đêm.',
      'Điều kiện thắng kiểm tra sau mỗi cái chết: nếu những người chưa bị thôi miên đều ngã xuống, bạn giành chiến thắng ngay.',
      'Nếu bạn ngã xuống trước khi thôi miên cả làng, bạn thất bại và bùa mê lập tức tan biến.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: true,
  },
  {
    id: 'spellcaster',
    nameVi: 'Người phù phép',
    nameEn: 'Spellcaster',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 2,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 55,
    audioKey: 'night_spellcaster',
    shortDesc: 'Mỗi đêm phù phép cấm nói 1 người vào ngày hôm sau (chỉ được ra hiệu bằng tay, vẫn được bỏ phiếu).',
    edgeCases: [
      'Sáng hôm sau loa sẽ xướng tên người bị cấm nói; người này tuyệt đối không được lên tiếng suốt phiên thảo luận.',
      'Người dính phép cấm nói vẫn được biểu quyết treo cổ bình thường.',
      'Dù bạn ngã xuống trong đêm, mục tiêu được chọn vẫn chịu hiệu ứng cấm nói vào ngày hôm sau.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'troublemaker',
    nameVi: 'Kẻ phá rối',
    nameEn: 'Troublemaker',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 2,
    infoScore: 0,
    wakeFrequency: 'CONDITIONAL',
    wakePriority: 58,
    audioKey: 'night_troublemaker',
    shortDesc: 'Dùng 1 lần vào ban đêm để kích hoạt ngày hôm sau làng phải treo cổ tới 2 người thay vì 1.',
    edgeCases: [
      'Sáng hôm sau chia làm hai vòng biểu quyết riêng biệt: thảo luận và chốt treo cổ người thứ nhất xong mới bước vào vòng hai.',
      'Nếu vòng một treo cổ trúng Kẻ chán đời (Tanner), ván đấu dừng lại ngay với chiến thắng cho Tanner, vòng hai bị hủy.',
      'Nếu ở vòng một Hoàng tử hoặc Thằng ngốc lật bài thoát chết, cả làng vẫn tiếp tục bước vào vòng biểu quyết thứ hai.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'wolf_accursed',
    nameVi: 'Sói nguyền',
    nameEn: 'Accursed Wolf-Father',
    pack: 'CHAOS',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -9,
    infoScore: -2,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 32,
    audioKey: 'night_wolf_accursed',
    shortDesc: 'Đi săn cùng bầy Sói mỗi đêm; có 1 lần trong ván biến nạn nhân vừa bị cắn thành Ma Sói thay vì giết chết họ.',
    edgeCases: [
      'Sau khi bầy Sói chốt mục tiêu cắn, màn hình sẽ hỏi bạn có muốn truyền nọc độc nguyền rủa người đó hay không.',
      'Nếu nạn nhân đã được Bảo vệ che chở, nọc nguyền bị chặn hoàn toàn: bạn mất lượt nguyền và mục tiêu không hóa Sói.',
      'Nạn nhân bị nguyền thành công sẽ bình an qua đêm; từ đêm tiếp theo, người này mất năng lực cũ và thức dậy săn mồi cùng bầy Sói.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: true,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
  {
    id: 'big_bad_wolf',
    nameVi: 'Sói đại ca',
    nameEn: 'Big Bad Wolf',
    pack: 'CHAOS',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -9,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 33,
    audioKey: 'night_big_bad_wolf',
    shortDesc: 'Đi săn cùng đàn mỗi đêm; chừng nào chưa có Sói nào chết, bạn thức dậy thêm lượt riêng để cắn thêm 1 người.',
    edgeCases: [
      'Ngay khi có một con Sói trong bầy ngã xuống (do treo cổ, trúng độc hay bị bắn), bạn mất vĩnh viễn lượt cắn riêng này.',
      'Ở lượt cắn riêng, không được chọn trùng với mục tiêu mà cả bầy vừa cắn.',
      'Khi Phù thủy dùng bình cứu diện rộng, cả hai nạn nhân trong đêm đều có thể được cứu sống.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
  {
    id: 'dire_wolf',
    nameVi: 'Sói tuyết',
    nameEn: 'Dire Wolf',
    pack: 'CHAOS',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -5,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 16,
    audioKey: 'night_dire_wolf',
    shortDesc: 'Đêm 1 bí mật chọn 1 bạn đồng hành và đi săn cùng đàn mỗi đêm; nếu bạn đồng hành chết, bạn cũng chết theo ngay.',
    edgeCases: [
      'Bạn đồng hành chết thì bạn chết theo, nhưng nếu bạn ngã xuống trước thì bạn đồng hành không bị ảnh hưởng.',
      'Người được chọn hoàn toàn không biết mình đang là bạn đồng hành của Sói tuyết.',
      'Ban đêm bạn đi săn cùng bầy Sói và phải khéo léo lái mục tiêu để bầy không cắn nhầm bạn đồng hành.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
  {
    id: 'doppelganger',
    nameVi: 'Nhân bản',
    nameEn: 'Doppelganger',
    pack: 'CHAOS',
    faction: 'THIRD_PARTY',
    seerResult: 'VILLAGER',
    balanceWeight: -2,
    infoScore: -1,
    wakeFrequency: 'FIRST_NIGHT_ONLY',
    wakePriority: 11,
    audioKey: 'night_doppelganger',
    shortDesc: 'Đêm 1 chọn 1 người để sao chép: khi họ còn sống bạn là Dân thường, ngay khi họ chết bạn kế thừa trọn vai trò của họ.',
    edgeCases: [
      'Chừng nào mục tiêu còn sống, bạn vẫn là một dân làng bình thường.',
      'Ngay khi mục tiêu ngã xuống, bạn nhận vai của họ từ thời điểm tiếp theo: nếu họ là Sói, bạn đi cắn đêm cùng bầy; nếu là Phù thủy, bạn thừa hưởng số bình thuốc chưa dùng.',
      'Nếu ngã xuống trước mục tiêu sao chép, bạn rời ván đấu như một dân làng bình thường.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: true,
  },
  {
    id: 'cult_leader',
    nameVi: 'Trưởng giáo phái',
    nameEn: 'Cult Leader',
    pack: 'CHAOS',
    faction: 'THIRD_PARTY',
    seerResult: 'VILLAGER',
    balanceWeight: -7,
    infoScore: -1,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 62,
    audioKey: 'night_cult_leader',
    shortDesc: 'Phe Thứ 3: mỗi đêm kết nạp 1 người vào giáo phái; thắng độc tôn ngay khi toàn bộ người sống đều là tín đồ.',
    edgeCases: [
      'Thành viên giáo phái vẫn giữ nguyên vai trò và năng lực ban đêm, chỉ mang thêm dấu ấn giáo phái trên thiết bị.',
      'Điều kiện thắng kiểm tra sau mỗi cái chết: nếu bầy Sói cắn chết những người ngoài giáo phái khiến bàn chỉ còn lại tín đồ, bạn thắng ngay.',
      'Nếu Trưởng giáo phái ngã xuống, giáo phái tan rã và bạn thất bại; các tín đồ quay lại chiến đấu vì phe ban đầu của họ.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: true,
  },
  {
    id: 'hoodlum',
    nameVi: 'Du côn',
    nameEn: 'Hoodlum',
    pack: 'CHAOS',
    faction: 'THIRD_PARTY',
    seerResult: 'VILLAGER',
    balanceWeight: -2,
    infoScore: 0,
    wakeFrequency: 'FIRST_NIGHT_ONLY',
    wakePriority: 13,
    audioKey: 'night_hoodlum',
    shortDesc: 'Đêm 1 bí mật chọn 2 kẻ thù; khi ván kết thúc, nếu cả hai đều đã chết và bạn còn sống thì bạn thắng cùng phe thắng cuộc.',
    edgeCases: [
      'Không có vũ khí ban đêm, bạn cần khéo léo điều hướng thảo luận ban ngày để làng treo cổ hoặc để bầy Sói cắn trúng hai kẻ thù.',
      'Khi ván đấu kết thúc theo phe Dân, Sói hay Cặp đôi, nếu cả hai kẻ thù đều đã chết và bạn còn sống, bạn sẽ cùng thắng trận.',
      'Nếu một trong hai kẻ thù còn sống, hoặc bạn ngã xuống trước khi ván đấu khép lại, bạn thất bại.',
    ],
    implementedInEngine: true,
    playableInUI: true,
  },
  {
    id: 'drunk',
    nameVi: 'Kẻ say rượu',
    nameEn: 'Drunk',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: -1,
    infoScore: -1,
    wakeFrequency: 'CONDITIONAL',
    wakePriority: 18,
    audioKey: 'night_drunk',
    shortDesc: 'Ban đầu là Dân thường không kỹ năng; đến đầu Đêm 3 mới tỉnh rượu và nhận vai trò thật sự ngẫu nhiên.',
    edgeCases: [
      'Khi có Kẻ say rượu, hệ thống để thừa một lá bài úp ngầm làm thân phận thực sự cho bạn.',
      'Ở hai đêm và hai ngày đầu tiên, bạn hoàn toàn là Dân làng; Tiên tri soi vào cũng thấy Dân làng.',
      'Đầu Đêm 3, thân phận thực sự phát lộ: nếu là Sói, bạn thức dậy săn mồi cùng đàn; nếu là Tiên tri, bạn bắt đầu soi người.',
      'Nếu ngã xuống trước Đêm 3, bạn rời ván đấu như một dân làng bình thường và không bao giờ biết được thân phận thật.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: true,
  },
  // =========================================================================
  // 4. WAVE 4 EXPANSION ROLES (6 NEW ROLES)
  // =========================================================================
  {
    id: 'arsonist',
    nameVi: 'Kẻ phóng hỏa',
    nameEn: 'Arsonist',
    pack: 'CHAOS',
    faction: 'THIRD_PARTY',
    seerResult: 'VILLAGER',
    balanceWeight: -9,
    infoScore: -1,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 52,
    audioKey: 'night_arsonist',
    shortDesc: 'Phe Thứ 3: mỗi đêm tưới xăng (1 người ở bàn 6–7, 1–2 ở bàn 8+) hoặc châm lửa đốt hết người còn sống đang dính xăng để thắng một mình.',
    edgeCases: [
      'Bàn 6–7 người (tính theo tổng số người chơi ban đầu) chỉ tưới tối đa 1 người mỗi đêm; bàn từ 8 người trở lên được tưới 1 đến 2 người mỗi đêm.',
      'Đêm 1 chưa ai dính xăng nên chưa thể châm lửa; từ Đêm 2 trở đi có thể đốt nhiều lần miễn còn ít nhất 1 người sống đang dính xăng.',
      'Mỗi đêm chỉ được chọn một hành động: hoặc Tưới xăng, hoặc Châm lửa (không thể vừa tưới vừa đốt trong cùng đêm).',
      'Lửa cháy bỏ qua khiên Bảo vệ, bình cứu Phù thủy và giáp Già làng (không làm phe Dân mất phép); Kẻ đổi chỗ tráo được mục tiêu tưới xăng nhưng không tráo được lúc châm lửa.',
      'Thắng độc tôn khi toàn bộ người chơi còn lại bị thiêu rụi hoặc bạn là kẻ sống sót cuối cùng.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
    isThirdPartyKiller: true,
  },
  {
    id: 'shadow_wolf',
    nameVi: 'Sói ẩn mình',
    nameEn: 'Shadow Wolf',
    pack: 'DEDUCTION',
    faction: 'WEREWOLF',
    seerResult: 'VILLAGER',
    apparentFaction: 'VILLAGER',
    balanceWeight: -8,
    infoScore: -2,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 30,
    audioKey: 'night_wolf',
    shortDesc: 'Là Ma Sói thật đi săn cùng đàn mỗi đêm, nhưng mang hào quang giả khiến Tiên tri soi vẫn ra Dân làng.',
    edgeCases: [
      'Tiên tri và Tiên tri tập sự soi vào bạn luôn nhận kết quả Dân làng.',
      'Tiên tri hào quang vẫn phân biệt được bạn mang năng lực Đặc biệt, và Người thuần gấu vẫn đánh hơi thấy mùi Sói.',
      'Đứng chung chiến tuyến bầy Sói nên vẫn tính là Sói thực thụ khi xét điều kiện thắng.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
  {
    id: 'medium',
    nameVi: 'Thầy đồng',
    nameEn: 'Medium',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 2,
    wakeFrequency: 'CONDITIONAL',
    wakePriority: 44,
    audioKey: 'night_medium',
    shortDesc: 'Khi đã có người chết, mỗi đêm gọi hồn 1 người đã ngã xuống để nhìn thấy phe và vai trò thật của họ.',
    edgeCases: [
      'Chỉ thức dậy khi trong nghĩa địa có ít nhất một người chơi đã chết.',
      'Soi được thân phận thật của người đã chết, giúp bóc trần các vai ngụy trang như Sói ẩn mình hoặc Kẻ say rượu.',
      'Nếu Già làng chết oan làm phe Dân mất phép, năng lực chiêu hồn cũng bị vô hiệu hóa.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
  },
  {
    id: 'vigilante',
    nameVi: 'Kẻ báo thù',
    nameEn: 'Vigilante',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 4,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 53,
    audioKey: 'night_vigilante',
    shortDesc: 'Phe Dân giữ 2 viên đạn cả ván để bắn hạ nghi phạm ban đêm; nếu bắn nhầm người phe Dân bạn sẽ tự sát đêm sau.',
    edgeCases: [
      'Có thể bỏ qua ở bất kỳ đêm nào để giữ đạn.',
      'Nếu bắn chết người thuộc phe Dân, bạn tự kết liễu vào đêm kế tiếp (trừ khi phe Dân đã thắng ngay sáng hôm đó).',
      'Bắn trúng mục tiêu được Bảo vệ che chở hoặc Sói sẽ tùy vào tương tác tráo chỗ ban đêm.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
  },
  {
    id: 'priest',
    nameVi: 'Mục sư',
    nameEn: 'Priest',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 4,
    infoScore: 1,
    wakeFrequency: 'NEVER',
    wakePriority: null,
    audioKey: null,
    shortDesc: 'Dùng 1 lần vào ban ngày để ném Nước Thánh: trúng Sói thì Sói chết ngay, ném nhầm người không phải Sói chính bạn tử nạn.',
    edgeCases: [
      'Nước Thánh dùng công khai trong pha Thảo luận ban ngày trước khi biểu quyết kết thúc.',
      'Nếu mục tiêu không phải phe Sói, Mục sư chết ngược ngay lập tức và người bị ném vẫn bình an.',
      'Nếu Già làng chết oan khiến phe Dân mất phép, Nước Thánh không thể sử dụng.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
  },
  {
    id: 'transporter',
    nameVi: 'Kẻ đổi chỗ',
    nameEn: 'Transporter',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 2,
    infoScore: -1,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 19,
    audioKey: 'night_transporter',
    shortDesc: 'Đầu mỗi đêm đổi chỗ 2 người còn sống: mọi kỹ năng đơn mục tiêu nhắm vào người này sẽ dội sang người kia.',
    edgeCases: [
      'Thức dậy ở priority 19, trước Bảo vệ, bầy Sói, Tiên tri và Phù thủy.',
      'Mọi kỹ năng ban đêm nhắm vào mục tiêu A sẽ tác động lên mục tiêu B và ngược lại.',
      'Không thể đổi chỗ người đã chết; có thể chọn tự đổi chỗ chính mình với một người khác.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
  },
  {
    id: 'madman',
    nameVi: 'Thằng điên',
    nameEn: 'Madman',
    pack: 'CHAOS',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: -3,
    infoScore: -2,
    wakeFrequency: 'CONDITIONAL',
    wakePriority: null,
    audioKey: null,
    shortDesc:
      'Tưởng mình là một vai Dân có kỹ năng đêm trong bàn, nhưng kết quả soi bị trộn sai thật và phép can thiệp không có tác dụng.',
    edgeCases: [
      'Bạn không biết mình là Thằng điên. Màn hình vẫn gọi dậy và cho bấm nút giống hệt vai bạn đang tưởng mình cầm.',
      'Nếu tưởng mình cầm vai soi thông tin, kết quả bị trộn lẫn sai thật để khó đọc ngược, không bao giờ báo quá số Sói thật trên bàn và luôn có ít nhất một lần sai trong 2 lượt soi đầu.',
      'Nếu tưởng mình là Bảo vệ, Phù thủy hoặc Kẻ đổi chỗ, thuốc và lượt dùng vẫn bị trừ bình thường nhưng không tác động thật lên ván đấu.',
      'Chỉ giả 8 vai khó lộ có mặt trong bộ bài hiện tại. Bỏ qua Ma sói, Phe thứ ba, Người phù phép, Kẻ phá rối, Kẻ báo thù và các vai thụ động.',
      'Bàn từ 10 người trở lên xếp được tối đa 2 Thằng điên, mỗi người nhận một vai giả khác nhau.',
      'Khi có Thằng điên, một lượt đêm có thể gọi 2 người cùng thức trên điện thoại riêng. Cả bàn chỉ nhìn máy của mình, đừng ngước lên xem ai đang thao tác.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: true,
  },
  // =========================================================================
  // 5. WAVE 5 EXPANSION (2 NEW ROLES)
  // =========================================================================
  {
    id: 'plaguebearer',
    nameVi: 'Kẻ gieo dịch',
    nameEn: 'Plaguebearer',
    pack: 'CHAOS',
    faction: 'THIRD_PARTY',
    seerResult: 'VILLAGER',
    balanceWeight: -9,
    infoScore: -1,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 54,
    audioKey: 'night_plaguebearer',
    shortDesc:
      'Mỗi đêm gieo dịch cho một người; bệnh lan 1-2 bước qua chạm mặt. Nhiễm hết người sống thì hóa Thần Chết, bất tử đêm và giết xuyên khiên.',
    edgeCases: [
      'Trước khi biến hình, Tiên tri soi bạn ra Dân làng. Khi đã hóa Thần Chết, Tiên tri sẽ thấy thẳng Thần Chết.',
      'Bệnh lan qua các lần tương tác thật trong đêm. Hành động giả của Thằng điên và Thầy đồng soi người chết không làm lây thêm.',
      'Bàn 6–9 người lây 1 bước mỗi đêm; bàn 10–16 người lây tối đa 2 bước ngay trong cùng đêm (vẫn tối đa 1 con Sói mới nhiễm mỗi đêm).',
      'Mỗi đêm khi thức dậy (trước khi hóa Thần Chết), bạn thấy riêng danh sách người mới nhiễm ở đêm liền trước.',
      'Người đã chết và mục tiêu được Dưỡng Hồn Đan bảo vệ sẽ không lây hoặc bắc cầu sang bước 2.',
      'Mỗi đêm khi bầy Sói cắn trúng người mang bệnh, tối đa chỉ một con Sói bị lây.',
      'Nếu bạn chết trước khi hóa Thần Chết và không có Nhân bản kế thừa, toàn bộ mầm bệnh sẽ biến mất.',
      'Lên dạng Thần Chết, ban đêm không đòn nào giết được bạn. Mỗi đêm bạn hạ một người bất chấp Bảo vệ, bình cứu Phù thủy hay giáp Già làng (không làm phe Dân mất phép).',
      'Thắng một mình khi là người sống sót cuối cùng, hoặc còn tay đôi mà bên kia không giết được bạn.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
    isThirdPartyKiller: true,
  },
  {
    id: 'alchemist',
    nameVi: 'Luyện đan sư',
    nameEn: 'Alchemist',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 4,
    infoScore: 2,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 51,
    audioKey: 'night_alchemist',
    shortDesc:
      'Có 3 viên đan dùng một lần: Tẩy Tủy giải dấu xấu, Dưỡng Hồn kéo dài mạng sống hết buổi sáng, Hóa Công Tán giết ngay trước giờ bỏ phiếu.',
    edgeCases: [
      'Tẩy Tủy Đan gỡ các dấu xấu như cấm nói, xăng, mầm bệnh (trừ bản thân Kẻ gieo dịch và lúc đã hóa Thần Chết), thôi miên, giáo phái, uốn ván, vết cắn Người cứng cỏi và độc trễ, rồi báo riêng bạn có dính hay không.',
      'Dưỡng Hồn Đan chặn dấu xấu mới trong đêm. Nếu người uống bị Sói cắn, trúng độc Phù thủy hay đạn Kẻ báo thù, họ vẫn sống qua buổi sáng để nói lời cuối rồi mới chết trước giờ bỏ phiếu.',
      'Dưỡng Hồn Đan không cản được lửa Kẻ phóng hỏa hay Thần Chết.',
      'Hóa Công Tán làm nạn nhân chết ngay trước giờ bỏ phiếu cùng ngày, kèm cảnh báo riêng lúc bình minh để kịp trăn trối. Không giết được Thần Chết.',
      'Kẻ đổi chỗ tráo được mục tiêu của bạn. Nếu mục tiêu chết ngay trong đêm thì viên đan vẫn tính đã dùng.',
      'Tự uống Dưỡng Hồn Đan theo luật tự cứu của phòng. Không tự đầu độc bản thân bằng Hóa Công Tán.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
  },
  {
    id: 'night_rider',
    nameVi: 'Kỵ Sĩ Đêm',
    nameEn: 'Night Rider',
    pack: 'DEDUCTION',
    faction: 'VILLAGER',
    seerResult: 'VILLAGER',
    balanceWeight: 3,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 21,
    audioKey: 'night_night_rider',
    shortDesc:
      'Một lượt Bứt Tốc để tự thoát chết lần đầu hoặc băng qua nhà đỡ đòn thay. Chết vì Sói cắn tại nhà khi hết giáp sẽ kéo hàng xóm trái/phải.',
    edgeCases: [
      'Một lượt Bứt Tốc dùng chung cho cả ván: giữ ở nhà sẽ tự đỡ đòn Sói cắn đầu tiên, còn khi Băng qua nhà người khác thì mất giáp ngay trong đêm đó dù Sói có cắn trúng hay không.',
      'Khi Băng qua nhà mục tiêu bị Sói cắn (chưa có khiên Bảo vệ), đòn cắn dội sang bạn. Phù thủy vẫn thấy bạn bị cắn và có thể cứu; nếu bạn chết do đỡ đòn thay thì không kéo theo hàng xóm.',
      'Khi đã hết Bứt Tốc mà bị Sói cắn chết ngay tại nhà, người sống sát bên theo hướng Trái hoặc Phải bạn chọn đêm đó sẽ chết theo và không lộ vai trò.',
      'Chỉ cái chết do Sói cắn trực tiếp tại nhà mới kích hoạt đòn kéo theo Trái hoặc Phải. Treo cổ, độc Phù thủy, Sói trắng, Thợ săn hay dây chuyền Cupid đều không kích hoạt.',
      'Khiên Bảo vệ ưu tiên hơn pha Băng qua nhà: nếu Bảo vệ đã đỡ trúng mục tiêu thì Bứt Tốc của bạn không bị kích hoạt đỡ đòn thay (nhưng vẫn mất lượt nếu đã xuất phát băng qua nhà).',
      'Nếu Già làng chết oan khiến phe Dân mất phép, bạn mất cả giáp Bứt Tốc, quyền Băng qua nhà lẫn đòn kéo theo Trái hoặc Phải.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
  },
  // =========================================================================
  // 6. WAVE 6 EXPANSION (ALPHA WOLF & VOODOO WOLF)
  // =========================================================================
  {
    id: 'alpha_wolf',
    nameVi: 'Sói đầu đàn',
    nameEn: 'Alpha Werewolf',
    pack: 'CHAOS',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -8,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 30,
    audioKey: 'night_werewolf',
    shortDesc:
      'Đi săn cùng bầy Sói. Khi đã có ít nhất 1 Sói chết, dùng 1 lần ban ngày để hú nhân đôi phiếu toàn bộ bầy Sói hôm đó và ẩn tên người bầu.',
    edgeCases: [
      'Chỉ mở khóa khi đã có ít nhất 1 Ma Sói thuộc chủng tộc Sói ngã xuống trong ván.',
      'Dùng 1 lần duy nhất trong pha Thảo luận hoặc Bỏ phiếu ban ngày (không dùng lúc bầu Trưởng làng hay Thợ săn nổ súng).',
      'Áp dụng cho cả vòng bỏ phiếu chính và vòng Runoff trong ngày hôm đó; nếu Sói đồng thời là Trưởng làng thì tối đa 3 phiếu.',
      'Trong ngày cất tiếng hú, tên người bỏ phiếu bị ẩn hoàn toàn kể cả khi phòng bật công khai lá phiếu.',
      'Đêm kế tiếp bầy Sói vẫn thức dậy đi săn bình thường và hiệu ứng nhân đôi phiếu tự tắt.',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
  {
    id: 'voodoo_wolf',
    nameVi: 'Sói trù yểm',
    nameEn: 'Voodoo Wolf',
    pack: 'CHAOS',
    faction: 'WEREWOLF',
    seerResult: 'WEREWOLF',
    balanceWeight: -9,
    infoScore: 0,
    wakeFrequency: 'EVERY_NIGHT',
    wakePriority: 36,
    audioKey: 'night_voodoo_wolf',
    shortDesc:
      'Đi săn cùng bầy Sói; có 2 lần/ván (bàn 12+ là 3 lần) nguyền 1 người (kể cả Sói) bị cấm nói và mất quyền bỏ phiếu ngày hôm sau.',
    edgeCases: [
      'Có 2 lượt nguyền cho bàn 6–11 người và 3 lượt cho bàn 12–16 người; có thể bỏ qua đêm bất kỳ để giữ lượt.',
      'Được phép nguyền chính mình hoặc đồng đội Sói để tạo vỏ bọc, nhưng không được chọn trùng 1 người 2 đêm liên tiếp.',
      'Chạy song song với Người phù phép mà không ghi đè nhau; cả hai mục tiêu đều hiển thị danh sách bị cấm nói.',
      'Bị chặn nếu mục tiêu uống Dưỡng Hồn Đan (Trì Mệnh) đêm đó, và có thể bị gỡ bởi Tẩy Tủy Đan (Tẩy Trần) của Luyện đan sư.',
      'Nếu Sói trù yểm chết sau đó trong cùng đêm, lời nguyền vẫn có hiệu lực vào sáng hôm sau (trừ khi nạn nhân cũng chết trong đêm).',
    ],
    implementedInEngine: true,
    playableInUI: true,
    multiDeviceOnly: false,
    isNightHuntingWolf: true,
    isWolfSpecies: true,
  },
];

export const ROLES: RoleDefinition[] = RAW_ROLES.map((role) => ({
  ...role,
  tier: isCoreRole(role.id) ? 'core' : 'advanced',
  playableInUI: (role as { playableInUI?: boolean }).playableInUI ?? role.implementedInEngine,
  multiDeviceOnly: (role as { multiDeviceOnly?: boolean }).multiDeviceOnly ?? false,
}));

export const ROLES_BY_ID: Record<string, RoleDefinition> = Object.fromEntries(
  ROLES.map((role) => [role.id, role])
);

export const IMPLEMENTED_ROLE_IDS: readonly string[] = ROLES
  .filter((role) => role.implementedInEngine)
  .map((role) => role.id);

export function getEffectiveRoleIdForRound(
  player: { roleId: string; drunkRealRoleId?: string | null },
  roundNumber?: number
): string {
  if (
    player.roleId === 'drunk' &&
    roundNumber !== undefined &&
    roundNumber >= 3 &&
    player.drunkRealRoleId
  ) {
    return player.drunkRealRoleId;
  }
  return player.roleId;
}

export function getNightHuntingWolfRoleIds(): readonly string[] {
  return ROLES.filter((role) => role.isNightHuntingWolf).map((role) => role.id);
}

export function isWolfSpeciesRole(roleId: string): boolean {
  return Boolean(ROLES_BY_ID[roleId]?.isWolfSpecies);
}

export function isWolfSpeciesPlayer(
  player: { roleId: string; drunkRealRoleId?: string | null },
  roundNumber?: number
): boolean {
  return isWolfSpeciesRole(getEffectiveRoleIdForRound(player, roundNumber));
}

export function getApparentFaction(
  player: { roleId: string; faction: Faction; drunkRealRoleId?: string | null },
  roundNumber?: number
): Faction {
  const effectiveRoleId = getEffectiveRoleIdForRound(player, roundNumber);
  const def = ROLES_BY_ID[effectiveRoleId];
  if (def?.apparentFaction) {
    return def.apparentFaction;
  }
  if (effectiveRoleId !== player.roleId && def) {
    return def.faction;
  }
  return player.faction;
}

export function isThirdPartyKillerRole(roleId: string): boolean {
  return Boolean(ROLES_BY_ID[roleId]?.isThirdPartyKiller);
}

export function calculateBalanceScore(roleIds: string[]): number {
  return roleIds.reduce((sum, id) => sum + (ROLES_BY_ID[id]?.balanceWeight ?? 0), 0);
}

export function calculateInfoScore(roleIds: readonly string[]): number {
  return roleIds.reduce((sum, id) => sum + (ROLES_BY_ID[id]?.infoScore ?? 0), 0);
}

export function isBitingWolf(player: { faction: Faction; roleId: string; isAlive?: boolean }): boolean {
  if (player.roleId === 'minion') return false;
  return player.faction === 'WEREWOLF' || player.roleId === 'white_wolf';
}

export function isEngineSupportedRole(roleId: string): boolean {
  return ROLES_BY_ID[roleId]?.implementedInEngine === true;
}

/**
 * Giới hạn số mục tiêu Kẻ phóng hỏa được tưới xăng mỗi đêm theo tổng số người chơi ban đầu.
 * Bàn 6–7 người: tối đa 1 người/đêm; bàn 8+ người: 1–2 người/đêm.
 */
export function getArsonistMaxDousePerNight(playerCount: number): 1 | 2 {
  return playerCount <= 7 ? 1 : 2;
}
