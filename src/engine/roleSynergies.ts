import { ROLES, ROLES_BY_ID } from './roles';

export interface RoleSynergyLink {
  readonly targetRoleId: string;
  readonly weight: number;
  readonly reasonVi: string;
}

export interface RoleRelationSpec {
  readonly requires?: readonly string[];
  readonly minCount?: number;
  readonly minPackWolves?: number;
  readonly requiresAnyOf?: readonly string[];
  readonly synergies: readonly RoleSynergyLink[];
  readonly conflicts?: readonly string[];
}

/**
 * Only these hunting wolves can function cleanly as a solo hunting wolf on 6-7 player tables
 * when a heavy Third-Party role forces reducing pack size to 1.
 */
export const SOLO_CAPABLE_HUNTING_WOLVES = ['werewolf', 'dire_wolf', 'shadow_wolf'] as const;

/**
 * Villager-faction roles that can switch allegiance mid-game.
 */
export const DEFECTOR_VILLAGER_ROLES: ReadonlySet<string> = new Set([
  'cupid',
  'cursed',
  'wild_child',
]);

const PACE_PRESSURE_TARGETS = [
  'dire_wolf',
  'pi',
  'hunter',
  'troublemaker',
  'bear_tamer',
  'fox',
  'aura_seer',
  'medium',
  'priest',
  'vigilante',
] as const;

const SHADOW_WOLF_COUNTER_TARGETS = [
  'bear_tamer',
  'aura_seer',
  'medium',
  'pi',
  'priest',
] as const;

const DEFAULT_RELATION: RoleRelationSpec = {
  synergies: [],
};

export const ROLE_SYNERGIES: Readonly<Record<string, RoleRelationSpec>> = {
  // ---------------- BASIC (9) ----------------
  villager: {
    synergies: [],
  },
  werewolf: {
    synergies: [
      { targetRoleId: 'lycan', weight: 1.5, reasonVi: 'Lai sói gây nhiễu hướng soi Tiên tri' },
      { targetRoleId: 'sorcerer', weight: 1.5, reasonVi: 'Pháp sư sói hỗ trợ truy tìm Tiên tri' },
    ],
  },
  seer: {
    synergies: [
      { targetRoleId: 'lycan', weight: 2.5, reasonVi: 'Lai sói tạo bẫy soi giả cho Tiên tri' },
      { targetRoleId: 'pi', weight: 2.5, reasonVi: 'Thám tử đối chiếu chéo kết quả với Tiên tri' },
      { targetRoleId: 'shadow_wolf', weight: 2.5, reasonVi: 'Sói ẩn mình đánh lừa lá soi Tiên tri' },
      { targetRoleId: 'medium', weight: 2.5, reasonVi: 'Thầy đồng kiểm chứng lại người đã ngã xuống' },
      { targetRoleId: 'apprentice_seer', weight: 2.0, reasonVi: 'Tiên tri tập sự kế nghiệp khi Tiên tri ngã xuống' },
    ],
  },
  bodyguard: {
    synergies: [
      { targetRoleId: 'cursed', weight: 2.5, reasonVi: 'Đêm không ai chết có thể do Bảo vệ hoặc Bị nguyền' },
      { targetRoleId: 'arsonist', weight: 2.5, reasonVi: 'Bảo vệ tạo thêm giả thuyết cho đêm không ai chết' },
      { targetRoleId: 'vigilante', weight: 2.0, reasonVi: 'Bảo vệ che chắn cho Kẻ báo thù cầm đạn' },
      { targetRoleId: 'bear_tamer', weight: 2.0, reasonVi: 'Bảo vệ giữ mạng cho Người thuần gấu' },
    ],
  },
  witch: {
    synergies: [
      { targetRoleId: 'wolf_accursed', weight: 2.5, reasonVi: 'Đêm trắng có nhiều lời giải giữa Phù thủy và Sói nguyền' },
      { targetRoleId: 'hunter', weight: 2.0, reasonVi: 'Phù thủy cùng Thợ săn tạo đêm đa xác khó lường' },
      { targetRoleId: 'transporter', weight: 2.5, reasonVi: 'Kẻ đổi chỗ làm đảo lộn bình độc và thuốc cứu' },
      { targetRoleId: 'dire_wolf', weight: 2.0, reasonVi: 'Sói tuyết và Phù thủy tạo nhiều kịch bản hai xác' },
    ],
  },
  hunter: {
    synergies: [
      { targetRoleId: 'witch', weight: 2.0, reasonVi: 'Thợ săn và Phù thủy tạo nhiều nguyên nhân tử vong' },
      { targetRoleId: 'wolf_cub', weight: 2.0, reasonVi: 'Sói con và Thợ săn kéo chuỗi chết dây chuyền' },
      { targetRoleId: 'pied_piper', weight: 2.0, reasonVi: 'Thợ săn ép nhịp không cho Người thổi sáo ngồi chờ' },
      { targetRoleId: 'cult_leader', weight: 2.0, reasonVi: 'Thợ săn tạo áp lực bắn tỉa lên Trưởng giáo phái' },
    ],
  },
  cupid: {
    synergies: [
      { targetRoleId: 'seer', weight: 2.0, reasonVi: 'Tiên tri dễ bị rối trước cặp đôi khác phe' },
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Bảo vệ tạo điểm tựa cho cặp đôi sinh tồn' },
      { targetRoleId: 'pi', weight: 2.0, reasonVi: 'Thám tử giúp dò ra cặp đôi khác phe' },
    ],
  },
  tough_guy: {
    synergies: [
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Cứng cỏi trễ nhịp chết gây nhiễu suy luận đêm trắng' },
      { targetRoleId: 'witch', weight: 2.0, reasonVi: 'Khó phân biệt người bị cắn trễ với người được cứu' },
      { targetRoleId: 'wolf_cub', weight: 2.0, reasonVi: 'Dễ chồng nhịp chết cùng Sói con' },
    ],
  },
  prince: {
    synergies: [
      { targetRoleId: 'tanner', weight: 2.5, reasonVi: 'Hoàng tử và Kẻ chán đời tạo tâm lý đảo chiều lúc treo cổ' },
      { targetRoleId: 'troublemaker', weight: 2.0, reasonVi: 'Kẻ phá rối dễ làm lộ sớm hoặc bẫy treo cổ' },
      { targetRoleId: 'pi', weight: 1.5, reasonVi: 'Thám tử xác minh nhanh trục sạch quanh Hoàng tử' },
    ],
  },

  // ---------------- DEDUCTION (15) ----------------
  wolf_cub: {
    minPackWolves: 2,
    synergies: [
      { targetRoleId: 'hunter', weight: 2.5, reasonVi: 'Sói con kết hợp Thợ săn tạo đêm nhiều xác' },
      { targetRoleId: 'vigilante', weight: 2.5, reasonVi: 'Sói con và Kẻ báo thù đẩy nhịp đêm đa xác' },
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Bảo vệ chặn đứng pha cắn đôi sau khi Sói con chết' },
    ],
  },
  dream_wolf: {
    minPackWolves: 2,
    synergies: [
      { targetRoleId: 'seer', weight: 2.0, reasonVi: 'Tiên tri phải dò Sói chiêm bao trước khi nó tỉnh giấc' },
      { targetRoleId: 'mason', weight: 2.0, reasonVi: 'Hội Tam Điểm thu hẹp vùng nghi ngờ Sói ẩn' },
      { targetRoleId: 'pi', weight: 2.0, reasonVi: 'Thám tử bắt chéo phe giữa Sói chiêm bao và bầy Sói' },
    ],
  },
  lycan: {
    synergies: [
      { targetRoleId: 'seer', weight: 3.0, reasonVi: 'Lai sói làm sai lệch kết quả soi của Tiên tri' },
      { targetRoleId: 'aura_seer', weight: 2.5, reasonVi: 'Tiên tri hào quang đối chiếu chéo bẫy Lai sói' },
      { targetRoleId: 'priest', weight: 2.5, reasonVi: 'Lai sói tạo áp lực thật-giả trước khi tạt Nước Thánh' },
    ],
  },
  minion: {
    minPackWolves: 2,
    synergies: [
      { targetRoleId: 'mason', weight: 3.0, reasonVi: 'Kẻ phản bội tung hỏa mù đối trọng Hội Tam Điểm' },
      { targetRoleId: 'priest', weight: 2.5, reasonVi: 'Kẻ phản bội đánh lạc hướng pha tạt Nước Thánh' },
      { targetRoleId: 'seer', weight: 2.0, reasonVi: 'Tiên tri soi Kẻ phản bội vẫn ra phe Dân' },
    ],
  },
  sorcerer: {
    requires: ['seer'],
    minPackWolves: 2,
    synergies: [
      { targetRoleId: 'seer', weight: 3.0, reasonVi: 'Pháp sư sói săn ngược Tiên tri trong đêm' },
      { targetRoleId: 'apprentice_seer', weight: 2.5, reasonVi: 'Cuộc đua giữa Pháp sư sói và Tiên tri tập sự' },
      { targetRoleId: 'mason', weight: 2.5, reasonVi: 'Hội Tam Điểm bảo kê trục thông tin trước Pháp sư sói' },
    ],
  },
  cursed: {
    synergies: [
      { targetRoleId: 'bodyguard', weight: 3.0, reasonVi: 'Đêm không ai chết để ngỏ khả năng Kẻ bị nguyền hóa Sói' },
      { targetRoleId: 'seer', weight: 2.5, reasonVi: 'Kẻ bị nguyền làm thông tin soi Đêm 1 nhanh hết hạn' },
      { targetRoleId: 'pi', weight: 2.5, reasonVi: 'Thám tử phải kiểm tra lại cụm ghế khi có đêm trắng' },
    ],
  },
  tanner: {
    synergies: [
      { targetRoleId: 'prince', weight: 2.5, reasonVi: 'Hoàng tử và Kẻ chán đời tạo bẫy tâm lý khi bỏ phiếu' },
      { targetRoleId: 'lycan', weight: 2.0, reasonVi: 'Lai sói dễ đẩy Kẻ chán đời vào thế nghi oan' },
      { targetRoleId: 'troublemaker', weight: 2.0, reasonVi: 'Kẻ phá rối nhân đôi rủi ro treo cổ nhầm Kẻ chán đời' },
    ],
  },
  pi: {
    synergies: [
      { targetRoleId: 'seer', weight: 2.5, reasonVi: 'Thám tử đối chiếu chéo kết quả soi Tiên tri' },
      { targetRoleId: 'bear_tamer', weight: 2.5, reasonVi: 'Thám tử và Thuần gấu ghép mảnh theo vòng ghế ngồi' },
      { targetRoleId: 'shadow_wolf', weight: 2.5, reasonVi: 'Thám tử bắt được Sói ẩn mình qua cụm ba ghế' },
    ],
  },
  fox: {
    synergies: [
      { targetRoleId: 'bear_tamer', weight: 3.0, reasonVi: 'Cáo và Người thuần gấu ghép mảnh không cần Tiên tri' },
      { targetRoleId: 'pi', weight: 2.5, reasonVi: 'Cáo và Thám tử kiểm chứng chéo theo cụm ba ghế' },
      { targetRoleId: 'aura_seer', weight: 2.0, reasonVi: 'Hào quang bổ trợ khoanh vùng cho Cáo' },
    ],
  },
  bear_tamer: {
    synergies: [
      { targetRoleId: 'shadow_wolf', weight: 3.5, reasonVi: 'Gấu vẫn gầm dù Sói ẩn mình ngồi cạnh' },
      { targetRoleId: 'fox', weight: 3.0, reasonVi: 'Thuần gấu và Cáo ép cả bàn đối chiếu vị trí ngồi' },
      { targetRoleId: 'pi', weight: 2.5, reasonVi: 'Thám tử xác minh hướng gấu gầm hai bên' },
    ],
  },
  aura_seer: {
    synergies: [
      { targetRoleId: 'shadow_wolf', weight: 3.5, reasonVi: 'Tiên tri hào quang đọc được Sói ẩn mình có phép' },
      { targetRoleId: 'lycan', weight: 2.5, reasonVi: 'Hào quang tách bạch Lai sói không có năng lực đêm' },
      { targetRoleId: 'bear_tamer', weight: 2.0, reasonVi: 'Thuần gấu và Hào quang kiểm chứng chéo' },
    ],
  },
  apprentice_seer: {
    requires: ['seer'],
    synergies: [
      { targetRoleId: 'seer', weight: 3.0, reasonVi: 'Tiên tri tập sự sẵn sàng nối nghiệp khi Tiên tri chết' },
      { targetRoleId: 'sorcerer', weight: 2.5, reasonVi: 'Pháp sư sói săn Tiên tri khiến vai trò kế nghiệp bật sáng' },
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Bảo vệ kéo dài thời gian chuyển giao cho Tiên tri tập sự' },
    ],
  },
  mason: {
    minCount: 2,
    synergies: [
      { targetRoleId: 'minion', weight: 3.0, reasonVi: 'Hội Tam Điểm đối trọng trực tiếp Kẻ phản bội' },
      { targetRoleId: 'sorcerer', weight: 2.5, reasonVi: 'Hội Tam Điểm tạo trục sạch đối chiếu Pháp sư sói' },
      { targetRoleId: 'wolf_accursed', weight: 2.5, reasonVi: 'Sói nguyền có thể bẻ gãy niềm tin Hội Tam Điểm' },
    ],
  },
  rusty_knight: {
    synergies: [
      { targetRoleId: 'big_bad_wolf', weight: 2.5, reasonVi: 'Kỵ sĩ gỉ sắt trừng phạt bầy Sói cắn hăng' },
      { targetRoleId: 'witch', weight: 2.0, reasonVi: 'Cái chết trễ của uốn ván gây nhiễu giả thuyết đêm' },
      { targetRoleId: 'wolf_cub', weight: 2.0, reasonVi: 'Chuỗi chết dây chuyền giữa Kỵ sĩ và Sói con' },
    ],
  },
  lone_wolf: {
    minPackWolves: 2,
    conflicts: ['white_wolf'],
    synergies: [
      { targetRoleId: 'seer', weight: 2.0, reasonVi: 'Sói cô đơn phải vừa săn cùng bầy vừa giấu mình' },
      { targetRoleId: 'pi', weight: 2.0, reasonVi: 'Thám tử truy tìm mảnh ghép Sói cô đơn cuối bầy' },
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Bảo vệ kéo dài ván đấu cho thế cô lập của Sói cô đơn' },
    ],
  },

  // ---------------- CHAOS (15) ----------------
  white_wolf: {
    minPackWolves: 2,
    requiresAnyOf: PACE_PRESSURE_TARGETS,
    conflicts: ['lone_wolf'],
    synergies: [
      { targetRoleId: 'bear_tamer', weight: 2.5, reasonVi: 'Thuần gấu tạo áp lực vị trí lên Sói trắng' },
      { targetRoleId: 'pi', weight: 2.5, reasonVi: 'Thám tử truy vết giữa Sói thường và Sói trắng' },
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Bảo vệ bảo kê mục tiêu vào các đêm chẵn' },
      { targetRoleId: 'arsonist', weight: 2.0, reasonVi: 'Song sát độc lập tạo đêm đa xác bốn thế lực' },
    ],
  },
  elder: {
    synergies: [
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Già làng hai mạng kết hợp Bảo vệ tăng nhiễu đêm trắng' },
      { targetRoleId: 'witch', weight: 2.0, reasonVi: 'Già làng mất mạng dễ kéo theo bài toán giữ phép làng' },
      { targetRoleId: 'priest', weight: 2.0, reasonVi: 'Mục sư giữ bài tẩy khi làng có nguy cơ mất phép' },
    ],
  },
  village_idiot: {
    synergies: [
      { targetRoleId: 'tanner', weight: 2.0, reasonVi: 'Thằng ngốc và Kẻ chán đời làm phép thử lúc bỏ phiếu' },
      { targetRoleId: 'spellcaster', weight: 2.0, reasonVi: 'Khóa miệng và mất phiếu tạo nhiễu biểu quyết' },
      { targetRoleId: 'troublemaker', weight: 1.5, reasonVi: 'Kẻ phá rối đẩy nhanh tình huống lộ Thằng ngốc' },
    ],
  },
  wild_child: {
    synergies: [
      { targetRoleId: 'seer', weight: 2.5, reasonVi: 'Đứa con hoang đổi phe khiến thông tin soi cũ hết hạn' },
      { targetRoleId: 'hunter', weight: 2.0, reasonVi: 'Thần tượng chết vì Thợ săn hay bỏ phiếu tạo bước ngoặt' },
      { targetRoleId: 'medium', weight: 2.0, reasonVi: 'Thầy đồng kiểm tra phe thật sau khi thần tượng ngã xuống' },
    ],
  },
  angel: {
    synergies: [
      { targetRoleId: 'hoodlum', weight: 2.5, reasonVi: 'Thiên sứ ép nhịp Ngày 1 song hành mục tiêu Du côn' },
      { targetRoleId: 'pi', weight: 2.0, reasonVi: 'Thám tử giúp làng phân biệt Thiên sứ với Sói giả dạng' },
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Bảo vệ bảo kê người nghi vấn tránh bẫy Đêm 1' },
    ],
  },
  pied_piper: {
    requiresAnyOf: PACE_PRESSURE_TARGETS,
    conflicts: ['cult_leader'],
    synergies: [
      { targetRoleId: 'hunter', weight: 2.5, reasonVi: 'Thợ săn ép tốc độ trước khi Người thổi sáo gom đủ làng' },
      { targetRoleId: 'vigilante', weight: 2.5, reasonVi: 'Kẻ báo thù rút ngắn thời gian tích lũy của Thổi sáo' },
      { targetRoleId: 'transporter', weight: 2.5, reasonVi: 'Kẻ đổi chỗ làm chệch hướng thôi miên trong đêm' },
      { targetRoleId: 'doppelganger', weight: 2.0, reasonVi: 'Nhân bản đảo cục diện phe giữa cuộc đua Thổi sáo' },
    ],
  },
  spellcaster: {
    synergies: [
      { targetRoleId: 'lycan', weight: 2.0, reasonVi: 'Phù phép khóa tiếng cùng Lai sói tăng áp lực tranh biện' },
      { targetRoleId: 'pied_piper', weight: 2.0, reasonVi: 'Khóa miệng người nghi vấn làm chậm truy vết Thổi sáo' },
      { targetRoleId: 'seer', weight: 2.0, reasonVi: 'Tiên tri bị khóa miệng buộc phải ra dấu sinh tồn' },
    ],
  },
  troublemaker: {
    synergies: [
      { targetRoleId: 'tanner', weight: 2.5, reasonVi: 'Treo cổ hai người tăng kịch tính với bẫy Kẻ chán đời' },
      { targetRoleId: 'fox', weight: 2.0, reasonVi: 'Cáo soi cụm ghế trước giờ Kẻ phá rối kích hoạt ngày đôi' },
      { targetRoleId: 'cult_leader', weight: 2.0, reasonVi: 'Kẻ phá rối ép nhịp không cho Giáo phái ngồi chờ' },
    ],
  },
  wolf_accursed: {
    synergies: [
      { targetRoleId: 'seer', weight: 3.0, reasonVi: 'Sói nguyền biến người bị cắn thành Sói làm soi cũ hết hạn' },
      { targetRoleId: 'witch', weight: 2.5, reasonVi: 'Đêm không người chết mở hai lời giải: Thuốc cứu hoặc Hóa Sói' },
      { targetRoleId: 'medium', weight: 2.0, reasonVi: 'Thầy đồng kiểm chứng lại người chết nghi bị nguyền' },
    ],
  },
  big_bad_wolf: {
    minPackWolves: 2,
    synergies: [
      { targetRoleId: 'witch', weight: 2.5, reasonVi: 'Đêm hai xác mở nhiều lời giải giữa Sói đại ca và Bình độc' },
      { targetRoleId: 'rusty_knight', weight: 2.5, reasonVi: 'Kỵ sĩ gỉ sắt khắc chế trực tiếp Sói đại ca cắn đôi' },
      { targetRoleId: 'hunter', weight: 2.0, reasonVi: 'Thợ săn và Sói đại ca tạo chuỗi chết nhiều mạng' },
    ],
  },
  dire_wolf: {
    synergies: [
      { targetRoleId: 'arsonist', weight: 2.5, reasonVi: 'Sói tuyết và Phóng hỏa cùng tạo đêm chết hàng loạt' },
      { targetRoleId: 'shadow_wolf', weight: 2.5, reasonVi: 'Bộ đôi Sói tuyết – Sói ẩn mình giấu nanh rất sâu' },
      { targetRoleId: 'witch', weight: 2.0, reasonVi: 'Phù thủy và Sói tuyết tạo đa nguyên nhân cho đêm 2 xác' },
    ],
  },
  doppelganger: {
    synergies: [
      { targetRoleId: 'cult_leader', weight: 2.5, reasonVi: 'Nhân bản đổi phe làm lệch kèo Giáo phái và bầy Sói' },
      { targetRoleId: 'pied_piper', weight: 2.5, reasonVi: 'Nhân bản tạo biến số giữa cuộc đua thôi miên' },
      { targetRoleId: 'medium', weight: 2.0, reasonVi: 'Thầy đồng lần ra vai thật sau khi Nhân bản đổi dạng' },
    ],
  },
  cult_leader: {
    requiresAnyOf: PACE_PRESSURE_TARGETS,
    conflicts: ['pied_piper'],
    synergies: [
      { targetRoleId: 'troublemaker', weight: 2.5, reasonVi: 'Kẻ phá rối ép tốc độ trước khi Giáo phái gom đủ tín đồ' },
      { targetRoleId: 'pi', weight: 2.5, reasonVi: 'Thám tử đối chiếu chéo dấu vết Trưởng giáo phái' },
      { targetRoleId: 'hoodlum', weight: 2.0, reasonVi: 'Du côn và Giáo phái tạo hai nhịp thắng cạnh tranh' },
      { targetRoleId: 'doppelganger', weight: 2.0, reasonVi: 'Nhân bản làm biến động số tín đồ cần thiết' },
    ],
  },
  hoodlum: {
    synergies: [
      { targetRoleId: 'white_wolf', weight: 2.5, reasonVi: 'Sói trắng làm tăng xác suất mục tiêu của Du côn ngã xuống' },
      { targetRoleId: 'arsonist', weight: 2.0, reasonVi: 'Lửa Phóng hỏa giúp Du côn đẩy nhanh thanh toán mục tiêu' },
      { targetRoleId: 'angel', weight: 2.0, reasonVi: 'Thiên sứ và Du côn tạo thế kiềng Phe Thứ 3 cân bằng' },
    ],
  },
  drunk: {
    synergies: [
      { targetRoleId: 'seer', weight: 2.0, reasonVi: 'Kẻ say rượu nhận vai thật từ Đêm 3 làm mới cục diện' },
      { targetRoleId: 'medium', weight: 2.0, reasonVi: 'Thầy đồng soi được vai thật của Kẻ say rượu sau khi chết' },
      { targetRoleId: 'pi', weight: 1.5, reasonVi: 'Thám tử thu hẹp nghi vấn trước khi Kẻ say rượu tỉnh táo' },
    ],
  },

  // ---------------- WAVE 4 EXPANSION (6) ----------------
  arsonist: {
    requiresAnyOf: PACE_PRESSURE_TARGETS,
    synergies: [
      { targetRoleId: 'bodyguard', weight: 3.0, reasonVi: 'Bảo vệ tạo thêm nguyên nhân cho đêm không ai chết' },
      { targetRoleId: 'dire_wolf', weight: 2.5, reasonVi: 'Sói tuyết nhân đôi ẩn số cho đêm chết nhiều người' },
      { targetRoleId: 'transporter', weight: 2.5, reasonVi: 'Kẻ đổi chỗ làm chệch hướng tưới xăng trong đêm' },
      { targetRoleId: 'vigilante', weight: 2.0, reasonVi: 'Kẻ báo thù rút ngắn thời gian tích xăng của Phóng hỏa' },
      { targetRoleId: 'priest', weight: 2.0, reasonVi: 'Mục sư dồn áp lực vạch mặt giữa ban ngày' },
    ],
  },
  shadow_wolf: {
    requiresAnyOf: SHADOW_WOLF_COUNTER_TARGETS,
    synergies: [
      { targetRoleId: 'bear_tamer', weight: 3.5, reasonVi: 'Người thuần gấu khắc chế tự nhiên dù Sói ẩn mình qua mặt Tiên tri' },
      { targetRoleId: 'aura_seer', weight: 3.0, reasonVi: 'Tiên tri hào quang đọc được Sói ẩn mình' },
      { targetRoleId: 'pi', weight: 2.5, reasonVi: 'Thám tử bắt chéo cụm ghế có Sói ẩn mình' },
      { targetRoleId: 'medium', weight: 2.5, reasonVi: 'Thầy đồng vạch trần Sói ẩn mình sau khi ngã xuống' },
      { targetRoleId: 'priest', weight: 2.5, reasonVi: 'Nước Thánh Mục sư tiêu diệt thẳng Sói ẩn mình' },
    ],
  },
  medium: {
    synergies: [
      { targetRoleId: 'seer', weight: 3.0, reasonVi: 'Tiên tri soi người sống, Thầy đồng xác minh người đã chết' },
      { targetRoleId: 'shadow_wolf', weight: 2.5, reasonVi: 'Thầy đồng kiểm chứng lại người bị nghi là Sói ẩn mình' },
      { targetRoleId: 'priest', weight: 2.5, reasonVi: 'Thầy đồng kiểm chứng hậu quả sau các pha nghi ngờ ban ngày' },
      { targetRoleId: 'wolf_accursed', weight: 2.0, reasonVi: 'Thầy đồng phát hiện người chết có thực sự thuộc phe Dân hay không' },
    ],
  },
  vigilante: {
    synergies: [
      { targetRoleId: 'wolf_cub', weight: 2.5, reasonVi: 'Kẻ báo thù và Sói con tạo đêm nhiều xác khó đoán' },
      { targetRoleId: 'medium', weight: 2.5, reasonVi: 'Thầy đồng xác minh nạn nhân của Kẻ báo thù' },
      { targetRoleId: 'transporter', weight: 2.5, reasonVi: 'Kẻ đổi chỗ tạo tình huống bắn lệch mục tiêu kịch tính' },
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Bảo vệ bảo kê Kẻ báo thù giữ hai viên đạn' },
    ],
  },
  priest: {
    synergies: [
      { targetRoleId: 'shadow_wolf', weight: 3.5, reasonVi: 'Có Sói ẩn mình để thử thách pha tạt Nước Thánh' },
      { targetRoleId: 'lycan', weight: 2.5, reasonVi: 'Lai sói tạo áp lực thật-giả trước khi Mục sư ra tay' },
      { targetRoleId: 'minion', weight: 2.0, reasonVi: 'Kẻ phản bội đánh lạc hướng phán đoán của Mục sư' },
      { targetRoleId: 'medium', weight: 2.5, reasonVi: 'Thầy đồng kiểm chứng lại người đã ngã xuống' },
    ],
  },
  transporter: {
    synergies: [
      { targetRoleId: 'seer', weight: 2.5, reasonVi: 'Kẻ đổi chỗ đảo hướng soi của Tiên tri tạo thế hack não' },
      { targetRoleId: 'witch', weight: 2.5, reasonVi: 'Kẻ đổi chỗ làm chệch mục tiêu thuốc độc Phù thủy' },
      { targetRoleId: 'vigilante', weight: 2.5, reasonVi: 'Kẻ đổi chỗ tạo pha bẻ hướng đạn Báo thù kinh điển' },
      { targetRoleId: 'arsonist', weight: 2.0, reasonVi: 'Kẻ đổi chỗ làm rối kế hoạch tưới xăng của Phóng hỏa' },
    ],
  },
  madman: {
    synergies: [
      { targetRoleId: 'seer', weight: 3.0, reasonVi: 'Thằng điên tạo nguồn thông tin đảo ngược gây nhiễu Tiên tri thật' },
      { targetRoleId: 'witch', weight: 2.5, reasonVi: 'Thằng điên tưởng mình là Phù thủy khiến làng rối loạn khi đối chiếu đêm' },
      { targetRoleId: 'medium', weight: 2.5, reasonVi: 'Thầy đồng kiểm chứng người chết để bóc trần thông tin sai của Thằng điên' },
      { targetRoleId: 'pi', weight: 2.5, reasonVi: 'Thám tử giúp đối chiếu chéo để phát hiện kết quả soi ngược của Thằng điên' },
    ],
  },
  plaguebearer: {
    synergies: [
      { targetRoleId: 'bodyguard', weight: 2.5, reasonVi: 'Bảo vệ tương tác ban đêm có thể vô tình lây dịch bệnh' },
      { targetRoleId: 'transporter', weight: 2.5, reasonVi: 'Kẻ đổi chỗ làm đảo lộn đường lây dịch và mục tiêu của Thần Chết' },
      { targetRoleId: 'seer', weight: 2.5, reasonVi: 'Tiên tri phân biệt được Kẻ gieo dịch trước và sau khi hóa Thần Chết' },
      { targetRoleId: 'vigilante', weight: 2.0, reasonVi: 'Kẻ báo thù tạo áp lực kết liễu Kẻ gieo dịch trước khi dịch bùng phát' },
    ],
  },
  alchemist: {
    synergies: [
      { targetRoleId: 'witch', weight: 2.5, reasonVi: 'Luyện đan sư có thể Trì Mệnh hoãn độc Phù thủy để nạn nhân kịp trăn trối' },
      { targetRoleId: 'bodyguard', weight: 2.0, reasonVi: 'Kết hợp Trì Mệnh và Bảo vệ tạo nhiều giả thuyết cho đêm không người chết' },
      { targetRoleId: 'spellcaster', weight: 2.5, reasonVi: 'Tẩy Trần gỡ phép câm lặng giúp nhân chứng then chốt kịp lên tiếng' },
      { targetRoleId: 'arsonist', weight: 2.5, reasonVi: 'Tẩy Trần rửa sạch xăng nhưng Trì Mệnh không chặn được lửa thiêu' },
      { targetRoleId: 'plaguebearer', weight: 3.0, reasonVi: 'Tẩy Trần làm chậm tốc độ lây dịch nhưng Độc Đan vô hiệu trước Thần Chết' },
    ],
  },
  night_rider: {
    synergies: [
      { targetRoleId: 'bodyguard', weight: 2.5, reasonVi: 'Bảo vệ và Kỵ Sĩ Đêm tạo thêm lớp chắn và nhiều giả thuyết đêm không người chết' },
      { targetRoleId: 'witch', weight: 2.5, reasonVi: 'Phù thủy có thể cứu Kỵ Sĩ Đêm khi băng qua nhà đỡ đòn thay' },
      { targetRoleId: 'bear_tamer', weight: 2.0, reasonVi: 'Người thuần gấu tận dụng hướng Trái hoặc Phải quanh ghế ngồi cùng Kỵ Sĩ Đêm' },
      { targetRoleId: 'fox', weight: 2.0, reasonVi: 'Con cáo khoanh vùng hàng xóm giúp Kỵ Sĩ Đêm chọn hướng bẻ lái chính xác' },
      { targetRoleId: 'lycan', weight: 1.5, reasonVi: 'Người lai sói tạo áp lực phán đoán trước khi bẻ lái sang người sát bên' },
    ],
  },
  alpha_wolf: {
    minPackWolves: 2,
    synergies: [
      { targetRoleId: 'wolf_cub', weight: 2.5, reasonVi: 'Sói con chết mở khóa cả cắn đôi ban đêm lẫn tiếng hú nhân đôi phiếu ban ngày' },
      { targetRoleId: 'dream_wolf', weight: 2.0, reasonVi: 'Khi 1 Sói ngã xuống, Sói chiêm bao tỉnh dậy cùng lúc Sói đầu đàn mở khóa tiếng hú' },
      { targetRoleId: 'troublemaker', weight: 2.0, reasonVi: 'Kẻ phá rối tạo ngày treo cổ đôi đầy kịch tính trước tiếng hú nhân đôi phiếu' },
      { targetRoleId: 'village_idiot', weight: 1.5, reasonVi: 'Thằng ngốc mất phiếu làm tăng sức nặng pha lật kèo phiếu bầu của bầy Sói' },
    ],
  },
  voodoo_wolf: {
    minPackWolves: 2,
    synergies: [
      { targetRoleId: 'spellcaster', weight: 2.5, reasonVi: 'Sói trù yểm và Người phù phép chạy song song tạo màn sương câm lặng khó đoán' },
      { targetRoleId: 'alchemist', weight: 2.5, reasonVi: 'Luyện đan sư có thể dùng Tẩy Trần giải lời nguyền hoặc Trì Mệnh chặn khóa phiếu' },
      { targetRoleId: 'seer', weight: 2.0, reasonVi: 'Sói trù yểm có thể khóa miệng và tước phiếu Tiên tri ở lượt bỏ phiếu then chốt' },
      { targetRoleId: 'transporter', weight: 2.0, reasonVi: 'Kẻ đổi chỗ có thể bẻ hướng lời nguyền trù yểm sang người khác' },
    ],
  },
};

export function getRoleRelation(roleId: string): RoleRelationSpec {
  return ROLE_SYNERGIES[roleId] ?? DEFAULT_RELATION;
}

export function areRolesConflicting(roleA: string, roleB: string): boolean {
  if (roleA === roleB) return false;
  const specA = getRoleRelation(roleA);
  const specB = getRoleRelation(roleB);
  return Boolean(
    specA.conflicts?.includes(roleB) || specB.conflicts?.includes(roleA)
  );
}

/**
 * Computes synergy score and a concise 1-line Vietnamese explanation tailored to the seed roles.
 */
export function computeSynergyAnalysis(
  seedRoles: readonly string[],
  deckRoles: readonly string[]
): { synergyScore: number; explanationVi: string } {
  const deckSet = new Set(deckRoles);
  const normalizedSeeds = Array.from(new Set(seedRoles));
  const seedSet = new Set(normalizedSeeds);

  let synergyScore = 0;
  const scoredReasons: Array<{ weight: number; reasonVi: string }> = [];
  const seenReasons = new Set<string>();

  // 1. Direct synergies radiating from seed roles (highest priority for score & explanation)
  for (const seedId of normalizedSeeds) {
    const spec = getRoleRelation(seedId);
    for (const link of spec.synergies) {
      if (!deckSet.has(link.targetRoleId)) continue;
      synergyScore += link.weight;
      if (!seenReasons.has(link.reasonVi)) {
        seenReasons.add(link.reasonVi);
        scoredReasons.push({ weight: link.weight, reasonVi: link.reasonVi });
      }
    }
  }

  // 2. Inbound synergies from other roles in deck pointing back to seed roles
  for (const roleId of deckSet) {
    if (seedSet.has(roleId)) continue;
    const spec = getRoleRelation(roleId);
    for (const link of spec.synergies) {
      if (seedSet.has(link.targetRoleId)) {
        synergyScore += link.weight * 0.6;
        if (!seenReasons.has(link.reasonVi)) {
          seenReasons.add(link.reasonVi);
          scoredReasons.push({ weight: link.weight * 0.6, reasonVi: link.reasonVi });
        }
      } else if (deckSet.has(link.targetRoleId)) {
        // Subtle background chemistry bonus between non-seed roles
        synergyScore += link.weight * 0.25;
      }
    }
  }

  scoredReasons.sort((a, b) => b.weight - a.weight);
  const topReasons = scoredReasons.slice(0, 2).map((item) => item.reasonVi);

  let explanationVi = topReasons.join(' · ');
  if (!explanationVi) {
    const seedNames = normalizedSeeds
      .map((id) => ROLES_BY_ID[id]?.nameVi ?? id)
      .join(' & ');
    explanationVi =
      normalizedSeeds.length > 0
        ? `Cân bằng Dân–Sói quanh ${seedNames}, bảo đảm đủ kênh kiểm chứng chéo.`
        : 'Đội hình cân bằng ba trục Dân–Sói, thông tin và chiều sâu suy luận.';
  }

  return {
    synergyScore: Math.round(synergyScore * 100) / 100,
    explanationVi,
  };
}

/**
 * Sanity helper exported for tests to ensure all catalog roles exist in ROLE_SYNERGIES.
 */
export function getMissingSynergyRoleIds(): string[] {
  return ROLES.map((r) => r.id).filter((id) => !(id in ROLE_SYNERGIES));
}
