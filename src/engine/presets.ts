import {
  calculateBalanceScore,
  calculateInfoScore,
  getNightHuntingWolfRoleIds,
  isMvpRole,
  ROLES_BY_ID,
} from './roles';
import {
  classifyInfoScore,
  computeBranchingMetrics,
  getInfoScoreBand,
  getRoleMechanismTags,
  validateAntiLinearConstraints,
  type InfoScoreStatus,
} from './balanceModel';

export type PresetTheme = 'CLASSIC' | 'DEDUCTION' | 'CHAOS' | 'WOLVES' | 'THIRD_PARTY';

export interface RolePreset {
  id: string;
  nameVi: string;
  theme: PresetTheme;
  playerCount: number;
  roles: string[];
  balanceScore: number;
  infoScore: number;
  infoStatus: InfoScoreStatus;
  branchingScore: number;
  isMultiDeviceOnly: boolean;
  descriptionVi?: string;
  branchingNotesVi?: string;
}

export interface DeckGeneratorOptions {
  playerCount: number;
  theme?: PresetTheme;
  isSingleDevice?: boolean;
  preferredRoleIds?: string[];
}

export const NIGHT_HUNTING_WOLF_IDS: readonly string[] = getNightHuntingWolfRoleIds();

export type NightHuntingWolfId = (typeof NIGHT_HUNTING_WOLF_IDS)[number];

export function isNightHuntingWolf(roleId: string): boolean {
  return getNightHuntingWolfRoleIds().includes(roleId);
}

export function isPresetMultiDeviceOnly(roles: string[]): boolean {
  return roles.some((rId) => Boolean(ROLES_BY_ID[rId]?.multiDeviceOnly));
}

interface RawPresetDef {
  id: string;
  nameVi: string;
  theme: PresetTheme;
  playerCount: number;
  roles: string[];
  descriptionVi?: string;
  branchingNotesVi?: string;
}

const RAW_PRESETS: RawPresetDef[] = [
  // ------------------ 6 NGƯỜI ------------------
  {
    id: '6_classic',
    nameVi: 'Cổ Điển Cân Bằng',
    theme: 'CLASSIC',
    playerCount: 6,
    roles: ['werewolf', 'werewolf', 'seer', 'bodyguard', 'villager', 'villager'],
    descriptionVi: 'Cổ điển chuẩn mực cho bàn 6 người, dễ chơi và công bằng.',
  },
  {
    id: '6_deduction',
    nameVi: 'Trinh Thám Cơ Bản',
    theme: 'DEDUCTION',
    playerCount: 6,
    roles: ['werewolf', 'dream_wolf', 'seer', 'pi', 'lycan', 'villager'],
    descriptionVi: 'Sói chiêm bao và Lai sói đối đầu cặp soi Tiên tri – Thám tử.',
    branchingNotesVi: 'Check chéo Tiên tri và Thám tử; Lai sói cùng Sói chiêm bao nhiễu kết quả soi',
  },
  {
    id: '6_chaos',
    nameVi: 'Đêm Đa Xác',
    theme: 'CHAOS',
    playerCount: 6,
    roles: ['werewolf', 'dire_wolf', 'fox', 'witch', 'troublemaker', 'villager'],
    descriptionVi: 'Cáo soi cụm ba ghế giữa áp lực Phá rối và Sói tuyết liên kết.',
    branchingNotesVi: 'Cáo soi cụm 3 ghế không cần Tiên tri; Phá rối và Sói tuyết tạo nhánh đa xác',
  },
  {
    id: '6_wolves',
    nameVi: 'Sói Tuyết Săn Mồi',
    theme: 'WOLVES',
    playerCount: 6,
    roles: ['werewolf', 'dire_wolf', 'seer', 'bodyguard', 'lycan', 'villager'],
    descriptionVi: 'Sói tuyết liên kết sinh tử cùng Lai sói nhiễu hướng soi Tiên tri.',
    branchingNotesVi: 'Lai sói nhiễu kết quả Tiên tri; Sói tuyết tạo nhánh chết chùm bất ngờ',
  },

  // ------------------ 7 NGƯỜI ------------------
  {
    id: '7_classic',
    nameVi: 'Cổ Điển Nguy Cơ',
    theme: 'CLASSIC',
    playerCount: 7,
    roles: ['werewolf', 'werewolf', 'seer', 'bodyguard', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Người lai sói gây nhiễu loạn thông tin soi của Tiên tri.',
  },
  {
    id: '7_deduction',
    nameVi: 'Gấu & Manh Mối',
    theme: 'DEDUCTION',
    playerCount: 7,
    roles: ['werewolf', 'werewolf', 'bear_tamer', 'fox', 'pi', 'villager', 'villager'],
    descriptionVi: 'Không có Tiên tri, cả làng ghép mảnh từ Thuần gấu, Cáo và Thám tử.',
    branchingNotesVi: 'Bỏ Tiên tri; Thuần gấu, Cáo và Thám tử ép ghép mảnh theo vòng ghế ngồi',
  },
  {
    id: '7_chaos',
    nameVi: 'Kẻ Chán Đời',
    theme: 'CHAOS',
    playerCount: 7,
    roles: ['werewolf', 'werewolf', 'fox', 'witch', 'hunter', 'tanner', 'villager'],
    descriptionVi: 'Kẻ chán đời bẫy treo cổ giữa màn đấu Cáo, Phù thủy và Thợ săn.',
    branchingNotesVi: 'Cáo soi cụm 3; Phù thủy và Thợ săn tạo nhiều nguyên nhân chết; Chán đời bẫy treo cổ',
  },
  {
    id: '7_wolves',
    nameVi: 'Sói Nguyền Trỗi Dậy',
    theme: 'WOLVES',
    playerCount: 7,
    roles: ['wolf_accursed', 'werewolf', 'seer', 'witch', 'hunter', 'lycan', 'villager'],
    descriptionVi: 'Sói nguyền biến nạn nhân thành Sói khiến thông tin cũ hết hạn.',
    branchingNotesVi: 'Đêm trắng có 2 nguyên nhân (Phù thủy hoặc Sói nguyền); Lai sói và hóa Sói làm thông tin cũ hết hạn',
  },

  // ------------------ 8 NGƯỜI ------------------
  {
    id: '8_classic',
    nameVi: 'Cổ Điển Cân Bằng',
    theme: 'CLASSIC',
    playerCount: 8,
    roles: ['werewolf', 'werewolf', 'seer', 'witch', 'tanner', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Đội hình kinh điển với Tiên tri, Phù thủy, Kẻ chán đời và Lai sói.',
  },
  {
    id: '8_deduction',
    nameVi: 'Cáo & Thám Tử',
    theme: 'DEDUCTION',
    playerCount: 8,
    roles: ['werewolf', 'werewolf', 'fox', 'aura_seer', 'pi', 'cursed', 'bodyguard', 'villager'],
    descriptionVi: 'Cáo, Hào quang và Thám tử đối chiếu chéo truy tìm bầy sói và Kẻ bị nguyền.',
    branchingNotesVi: 'Đêm trắng có 2 nguyên nhân (Bảo vệ hoặc Bị nguyền); Cáo, Hào quang và Thám tử đối chiếu chéo',
  },
  {
    id: '8_chaos',
    nameVi: 'Giáo Phái Bí Ẩn',
    theme: 'CHAOS',
    playerCount: 8,
    roles: ['werewolf', 'dire_wolf', 'cult_leader', 'fox', 'witch', 'bodyguard', 'pi', 'villager'],
    descriptionVi: 'Giáo chủ bí mật chiêu mộ tín đồ giữa vòng truy vết của Cáo và Thám tử.',
    branchingNotesVi: 'Đêm trắng có 2 lời giải (Phù thủy hoặc Bảo vệ); Cáo và Thám tử truy tìm Giáo phái và Sói tuyết',
  },
  {
    id: '8_wolves',
    nameVi: 'Sói Đại Ca Xuất Trận',
    theme: 'WOLVES',
    playerCount: 8,
    roles: ['big_bad_wolf', 'werewolf', 'seer', 'witch', 'hunter', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Sói đại ca cắn hai nạn nhân mỗi đêm đe dọa sinh tồn dân làng.',
    branchingNotesVi: 'Đêm 2 xác có 3 lời giải (Sói đại ca, Độc hoặc Thợ săn); Lai sói gây nhiễu kết quả soi',
  },

  // ------------------ 9 NGƯỜI ------------------
  {
    id: '9_classic',
    nameVi: 'Đêm Cổ Điển 9 Người',
    theme: 'CLASSIC',
    playerCount: 9,
    roles: ['werewolf', 'wolf_cub', 'seer', 'witch', 'hunter', 'tanner', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Cân bằng kinh điển giữa Tiên tri, Phù thủy, Thợ săn và Kẻ chán đời.',
  },
  {
    id: '9_deduction',
    nameVi: 'Hào Quang & Tiếng Gầm',
    theme: 'DEDUCTION',
    playerCount: 9,
    roles: ['werewolf', 'werewolf', 'sorcerer', 'seer', 'aura_seer', 'bear_tamer', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Pháp sư sói truy tìm Tiên tri, Hào quang và Thuần gấu kiểm chứng chéo.',
    branchingNotesVi: 'Hào quang và Thuần gấu kiểm chứng chéo; Pháp sư và Lai sói gây nhiễu hai chiều',
  },
  {
    id: '9_chaos',
    nameVi: 'Giáo Phái Huyền Bí',
    theme: 'CHAOS',
    playerCount: 9,
    roles: ['werewolf', 'werewolf', 'cult_leader', 'fox', 'witch', 'hunter', 'pi', 'troublemaker', 'villager'],
    descriptionVi: 'Trưởng giáo phái thu nạp tín đồ dưới áp lực Phá rối và Thợ săn.',
    branchingNotesVi: 'Cáo và Thám tử khoanh vùng không cần Tiên tri; Phá rối và Thợ săn ép nhịp không cho Giáo phái ngồi chờ',
  },
  {
    id: '9_wolves',
    nameVi: 'Bầy Sói Khát Máu',
    theme: 'WOLVES',
    playerCount: 9,
    roles: ['dire_wolf', 'werewolf', 'wolf_cub', 'bear_tamer', 'witch', 'bodyguard', 'hunter', 'tough_guy', 'villager'],
    descriptionVi: 'Sói tuyết và Sói con tạo đêm đa xác trước phòng tuyến Bảo vệ và Phù thủy.',
    branchingNotesVi: 'Đêm trắng có 3 lời giải (Phù thủy, Bảo vệ hoặc Cứng cỏi); đêm đa xác từ Sói con, Sói tuyết và Thợ săn',
  },

  // ------------------ 10 NGƯỜI ------------------
  {
    id: '10_classic',
    nameVi: 'Cổ Điển Đại Ngàn',
    theme: 'CLASSIC',
    playerCount: 10,
    roles: ['werewolf', 'werewolf', 'wolf_cub', 'seer', 'bodyguard', 'witch', 'elder', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Già làng hai mạng cùng bộ ba phòng thủ đối đầu bầy Sói và Lai sói.',
  },
  {
    id: '10_deduction',
    nameVi: 'Hội Tam Điểm & Tiên Tri',
    theme: 'DEDUCTION',
    playerCount: 10,
    roles: ['werewolf', 'werewolf', 'sorcerer', 'mason', 'mason', 'seer', 'apprentice_seer', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Hội Tam Điểm nhận diện đồng minh, Tiên tri tập sự sẵn sàng kế nghiệp.',
    branchingNotesVi: 'Hội Tam Điểm tạo trục sạch đối chiếu Pháp sư và Lai sói; Tiên tri tập sự tạo nhánh kế thừa',
  },
  {
    id: '10_chaos',
    nameVi: 'Giai Điệu & Bùa Chú',
    theme: 'CHAOS',
    playerCount: 10,
    roles: ['werewolf', 'werewolf', 'pied_piper', 'seer', 'witch', 'hunter', 'spellcaster', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Người phù phép khóa tiếng đối đầu tiếng sáo mê hoặc và phát súng Thợ săn.',
    branchingNotesVi: 'Phù phép khóa tiếng cùng Lai sói nhiễu soi; Thợ săn và Phù thủy ép tốc độ trước Người thổi sáo',
  },
  {
    id: '10_wolves',
    nameVi: 'Đêm Trăng Máu',
    theme: 'WOLVES',
    playerCount: 10,
    roles: ['big_bad_wolf', 'wolf_accursed', 'dream_wolf', 'seer', 'witch', 'hunter', 'tough_guy', 'rusty_knight', 'villager', 'villager'],
    descriptionVi: 'Song sát Sói đại ca và Sói nguyền cùng Sói chiêm bao ẩn mình trong làng.',
    branchingNotesVi: 'Đêm trắng có 3 lời giải (Phù thủy, Sói nguyền hoặc Cứng cỏi); hóa Sói khiến thông tin cũ hết hạn',
  },

  // ------------------ 11 NGƯỜI ------------------
  {
    id: '11_classic',
    nameVi: 'Làng Quê Sóng Gió',
    theme: 'CLASSIC',
    playerCount: 11,
    roles: ['werewolf', 'werewolf', 'wolf_cub', 'seer', 'bodyguard', 'witch', 'hunter', 'elder', 'tanner', 'villager', 'villager'],
    descriptionVi: 'Già làng hai mạng và Kẻ chán đời tạo nên chiều sâu chiến thuật.',
  },
  {
    id: '11_deduction',
    nameVi: 'Mạng Lưới Thám Tử',
    theme: 'DEDUCTION',
    playerCount: 11,
    roles: ['werewolf', 'werewolf', 'minion', 'mason', 'mason', 'seer', 'fox', 'lycan', 'tanner', 'villager', 'villager'],
    descriptionVi: 'Hội Tam Điểm, Cáo và Tiên tri đối đầu Kẻ phản bội, Lai sói và Chán đời.',
    branchingNotesVi: 'Tam Điểm đối trọng Kẻ phản bội; Cáo và Tiên tri ghép mảnh vượt bẫy Lai sói và Chán đời',
  },
  {
    id: '11_chaos',
    nameVi: 'Giáo Phái & Du Côn',
    theme: 'CHAOS',
    playerCount: 11,
    roles: ['werewolf', 'werewolf', 'cult_leader', 'hoodlum', 'seer', 'witch', 'hunter', 'pi', 'troublemaker', 'villager', 'villager'],
    descriptionVi: 'Du côn chọn mục tiêu ám sát, Giáo phái kết nạp tín đồ và Phá rối khuấy đảo.',
    branchingNotesVi: 'Tiên tri và Thám tử kiểm chứng chéo; Du côn, Giáo phái và Phá rối tạo 3 nhịp thắng cạnh tranh',
  },
  {
    id: '11_wolves',
    nameVi: 'Song Sói Hung Hãn',
    theme: 'WOLVES',
    playerCount: 11,
    roles: ['big_bad_wolf', 'dire_wolf', 'werewolf', 'fox', 'witch', 'bodyguard', 'hunter', 'tough_guy', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Không có Tiên tri; Cáo dò cụm ghế chống lại thế gọng kìm Sói đại ca và Sói tuyết.',
    branchingNotesVi: 'Bỏ Tiên tri; đêm trắng có 3 lời giải (Phù thủy, Bảo vệ hoặc Cứng cỏi); Cáo đối chiếu vòng ghế',
  },

  // ------------------ 12 NGƯỜI ------------------
  {
    id: '12_classic',
    nameVi: 'Bóng Đêm Sói Trắng',
    theme: 'CLASSIC',
    playerCount: 12,
    roles: ['werewolf', 'werewolf', 'white_wolf', 'seer', 'bodyguard', 'witch', 'elder', 'hunter', 'tanner', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Sói trắng đơn độc săn lùng cả làng lẫn đồng loại bầy sói.',
  },
  {
    id: '12_deduction',
    nameVi: 'Liên Minh Điều Tra',
    theme: 'DEDUCTION',
    playerCount: 12,
    roles: ['werewolf', 'werewolf', 'werewolf', 'sorcerer', 'mason', 'mason', 'seer', 'apprentice_seer', 'bear_tamer', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Liên minh điều tra gồm Người thuần gấu, Tiên tri và Hội Tam Điểm.',
    branchingNotesVi: 'Tam Điểm, Thuần gấu và Tiên tri ghép mảnh theo ghế; Pháp sư và Lai sói nhiễu tuyến soi',
  },
  {
    id: '12_chaos',
    nameVi: 'Khúc Sáo Trầm Luân',
    theme: 'CHAOS',
    playerCount: 12,
    roles: ['werewolf', 'werewolf', 'wolf_cub', 'pied_piper', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'troublemaker', 'spellcaster', 'villager'],
    descriptionVi: 'Kẻ phá rối kích hoạt bỏ phiếu kép giữa tiếng sáo mê hoặc và Thám tử truy vết.',
    branchingNotesVi: 'Đêm trắng có 2 nguyên nhân; Tiên tri và Thám tử kiểm chứng chéo; Phá rối và Thợ săn ép tiến độ trước Thổi sáo',
  },
  {
    id: '12_wolves',
    nameVi: 'Đế Chế Ma Sói',
    theme: 'WOLVES',
    playerCount: 12,
    roles: ['wolf_accursed', 'big_bad_wolf', 'werewolf', 'seer', 'witch', 'bodyguard', 'hunter', 'tough_guy', 'spellcaster', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Đế chế sói với Sói nguyền và Sói đại ca thử thách toàn diện dân làng.',
    branchingNotesVi: 'Đêm trắng có 4 lời giải; Sói nguyền làm thông tin Đêm 1 hết hạn; Phù phép khóa phản biện',
  },

  // ------------------ 13 NGƯỜI ------------------
  {
    id: '13_classic',
    nameVi: 'Cổ Điển Hoàng Gia',
    theme: 'CLASSIC',
    playerCount: 13,
    roles: ['werewolf', 'werewolf', 'werewolf', 'wolf_cub', 'seer', 'bodyguard', 'witch', 'hunter', 'elder', 'prince', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Hoàng tử và Già làng đối đầu bầy sói 4 con hung bạo.',
  },
  {
    id: '13_deduction',
    nameVi: 'Manh Mối Bủa Vây',
    theme: 'DEDUCTION',
    playerCount: 13,
    roles: ['werewolf', 'werewolf', 'werewolf', 'minion', 'sorcerer', 'mason', 'mason', 'seer', 'aura_seer', 'fox', 'bodyguard', 'villager', 'villager'],
    descriptionVi: 'Manh mối bủa vây từ Tiên tri, Hào quang và Cáo đối đầu Phản bội và Pháp sư.',
    branchingNotesVi: 'Ba lớp soi khác nhau (Tiên tri, Hào quang, Cáo) đối chiếu chéo với Tam Điểm, Phản bội và Pháp sư',
  },
  {
    id: '13_chaos',
    nameVi: 'Hội Kín & Du Côn',
    theme: 'CHAOS',
    playerCount: 13,
    roles: ['werewolf', 'werewolf', 'dire_wolf', 'cult_leader', 'hoodlum', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'troublemaker', 'prince', 'villager'],
    descriptionVi: 'Trưởng giáo phái và Du côn biến bàn cờ thành cuộc đấu đa phe khốc liệt.',
    branchingNotesVi: 'Tiên tri và Thám tử đối chiếu; đêm trắng và đa xác nhiều nguyên nhân; Giáo phái khác nhịp Du côn',
  },
  {
    id: '13_wolves',
    nameVi: 'Tứ Đại Ma Sói',
    theme: 'WOLVES',
    playerCount: 13,
    roles: ['big_bad_wolf', 'wolf_accursed', 'dire_wolf', 'werewolf', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'tough_guy', 'rusty_knight', 'villager', 'villager'],
    descriptionVi: 'Tứ đại ma sói gồm Sói đại ca, Sói nguyền, Sói tuyết và Sói thường.',
    branchingNotesVi: 'Tiên tri và Thám tử kiểm chứng chéo vượt Sói nguyền; đêm đa xác từ Sói đại ca, Sói tuyết, Độc và Kỵ sĩ',
  },

  // ------------------ 14 NGƯỜI ------------------
  {
    id: '14_classic',
    nameVi: 'Sói Trắng & Hoàng Tử',
    theme: 'CLASSIC',
    playerCount: 14,
    roles: ['werewolf', 'werewolf', 'werewolf', 'white_wolf', 'seer', 'bodyguard', 'witch', 'hunter', 'elder', 'prince', 'lycan', 'villager', 'villager', 'villager'],
    descriptionVi: 'Sói trắng đơn độc len lỏi giữa triều đình và bầy sói đói khát.',
  },
  {
    id: '14_deduction',
    nameVi: 'Cặp Chéo Trinh Thám',
    theme: 'DEDUCTION',
    playerCount: 14,
    roles: ['werewolf', 'werewolf', 'werewolf', 'minion', 'sorcerer', 'mason', 'mason', 'seer', 'apprentice_seer', 'fox', 'pi', 'bodyguard', 'villager', 'villager'],
    descriptionVi: 'Hội Tam Điểm liên minh cùng Tiên tri tập sự, Cáo và Thám tử.',
    branchingNotesVi: 'Cặp chéo Cáo, Thám tử, Tiên tri và Tam Điểm đối đầu Kẻ phản bội và Pháp sư',
  },
  {
    id: '14_chaos',
    nameVi: 'Sáo Mê & Phá Rối',
    theme: 'CHAOS',
    playerCount: 14,
    roles: ['werewolf', 'werewolf', 'wolf_cub', 'pied_piper', 'tanner', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'troublemaker', 'spellcaster', 'prince', 'villager'],
    descriptionVi: 'Người thổi sáo và Kẻ chán đời khuấy đảo nhịp ngày trước bộ đôi Phá rối – Phù phép.',
    branchingNotesVi: 'Tách biệt Thổi sáo khỏi Giáo phái; Tiên tri và Thám tử kiểm chứng chéo; Phá rối và Chán đời đổi nhịp ngày',
  },
  {
    id: '14_wolves',
    nameVi: 'Vương Triều Sói Ma',
    theme: 'WOLVES',
    playerCount: 14,
    roles: ['big_bad_wolf', 'wolf_accursed', 'dire_wolf', 'werewolf', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'tough_guy', 'rusty_knight', 'spellcaster', 'lycan', 'villager'],
    descriptionVi: 'Tứ đại ma sói kết hợp Phù phép và Lai sói tạo thử thách cực đại.',
    branchingNotesVi: 'Tiên tri và Thám tử bị nhiễu bởi Lai sói và Sói nguyền; đêm trắng và đêm đa xác đều có từ 3 lời giải',
  },

  // ------------------ 15 NGƯỜI ------------------
  {
    id: '15_classic',
    nameVi: 'Hào Khí Làng Quê',
    theme: 'CLASSIC',
    playerCount: 15,
    roles: ['werewolf', 'werewolf', 'werewolf', 'wolf_cub', 'seer', 'bodyguard', 'witch', 'hunter', 'elder', 'prince', 'rusty_knight', 'tanner', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Bàn chơi đông đúc tái hiện trọn vẹn hào khí làng quê ma sói truyền thống.',
  },
  {
    id: '15_deduction',
    nameVi: 'Đại Trận Trinh Thám',
    theme: 'DEDUCTION',
    playerCount: 15,
    roles: ['werewolf', 'werewolf', 'werewolf', 'minion', 'sorcerer', 'mason', 'mason', 'seer', 'apprentice_seer', 'bear_tamer', 'pi', 'bodyguard', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Trận đồ suy luận quy mô lớn với đầy đủ các vai thu thập manh mối.',
    branchingNotesVi: 'Đỉnh cao ghép mảnh: Thuần gấu, Thám tử, Tiên tri và Tam Điểm đối đầu Phản bội, Pháp sư và Lai sói',
  },
  {
    id: '15_chaos',
    nameVi: 'Loạn Thế Tranh Hùng',
    theme: 'CHAOS',
    playerCount: 15,
    roles: ['werewolf', 'werewolf', 'werewolf', 'pied_piper', 'tanner', 'hoodlum', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'troublemaker', 'spellcaster', 'prince', 'villager'],
    descriptionVi: 'Phe thứ ba đa dạng tạo nên kịch bản loạn thế tranh hùng khó đoán định.',
    branchingNotesVi: 'Ba nhịp thắng riêng (Thổi sáo, Chán đời, Du côn); Phá rối và Thợ săn ép tiến độ; Tiên tri và Thám tử kiểm chứng chéo',
  },
  {
    id: '15_wolves',
    nameVi: 'Liên Quân Sói Hắc Ám',
    theme: 'WOLVES',
    playerCount: 15,
    roles: ['big_bad_wolf', 'wolf_accursed', 'dire_wolf', 'wolf_cub', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'aura_seer', 'tough_guy', 'rusty_knight', 'lycan', 'villager', 'villager'],
    descriptionVi: 'Liên quân 4 dòng giống sói đặc biệt mang đến thử thách sinh tồn cực đại.',
    branchingNotesVi: 'Hào quang, Lai sói, Tiên tri và Thám tử tạo 2 cặp chéo; 4 dòng Sói tạo đa nhánh đêm trắng và đa xác',
  },

  // ------------------ 16 NGƯỜI ------------------
  {
    id: '16_classic',
    nameVi: 'Đại Chiến 16 Người',
    theme: 'CLASSIC',
    playerCount: 16,
    roles: ['werewolf', 'werewolf', 'werewolf', 'werewolf', 'white_wolf', 'seer', 'bodyguard', 'witch', 'hunter', 'elder', 'prince', 'rusty_knight', 'spellcaster', 'villager', 'villager', 'villager'],
    descriptionVi: 'Đại chiến 16 người quy mô tối đa với Sói trắng và toàn bộ tướng tài dân làng.',
  },
  {
    id: '16_deduction',
    nameVi: 'Thần Thám & Tam Điểm',
    theme: 'DEDUCTION',
    playerCount: 16,
    roles: ['werewolf', 'werewolf', 'werewolf', 'dream_wolf', 'minion', 'sorcerer', 'mason', 'mason', 'seer', 'apprentice_seer', 'bear_tamer', 'witch', 'hunter', 'villager', 'villager', 'villager'],
    descriptionVi: 'Đỉnh cao của nghệ thuật suy luận logic và phối hợp thông tin tổ chức.',
    branchingNotesVi: 'Tam Điểm, Thuần gấu và Tiên tri kiểm chứng chéo; Sói chiêm bao, Phản bội và Pháp sư giữ nhiễu sâu qua nhiều đêm',
  },
  {
    id: '16_chaos',
    nameVi: 'Hỗn Loạn Cực Đại',
    theme: 'CHAOS',
    playerCount: 16,
    roles: ['werewolf', 'werewolf', 'wolf_cub', 'cult_leader', 'tanner', 'hoodlum', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'troublemaker', 'spellcaster', 'prince', 'tough_guy', 'villager'],
    descriptionVi: 'Giáo phái, Chán đời và Du côn tạo thành thế trận hỗn loạn đa cực.',
    branchingNotesVi: 'Tách biệt Giáo phái khỏi Thổi sáo; đêm trắng có 3 lời giải; Phá rối, Thợ săn và Thám tử ép nhịp bàn lớn',
  },
  {
    id: '16_wolves',
    nameVi: 'Quân Đoàn Ma Sói',
    theme: 'WOLVES',
    playerCount: 16,
    roles: ['big_bad_wolf', 'wolf_accursed', 'dire_wolf', 'werewolf', 'werewolf', 'seer', 'witch', 'bodyguard', 'hunter', 'pi', 'aura_seer', 'tough_guy', 'rusty_knight', 'spellcaster', 'villager', 'villager'],
    descriptionVi: 'Quân đoàn ma sói 5 con hùng mạnh càn quét ngôi làng đông đúc.',
    branchingNotesVi: 'Quân đoàn 5 Sói đối đầu Tiên tri, Thám tử và Hào quang; Sói nguyền làm thông tin Đêm 1 hết hạn',
  },

  // ------------------ PHE THỨ 3 CHUYÊN BIỆT (8–16 NGƯỜI) ------------------
  {
    id: '8_third_party',
    nameVi: 'Ngọn Lửa Đêm Đen',
    theme: 'THIRD_PARTY',
    playerCount: 8,
    roles: ['shadow_wolf', 'dire_wolf', 'arsonist', 'seer', 'witch', 'priest', 'hunter', 'villager'],
    descriptionVi: 'Kẻ phóng hỏa đe dọa cả bàn cùng Sói ẩn mình, Sói tuyết và Mục sư.',
    branchingNotesVi: 'Phóng hỏa đan xen Sói tuyết, Độc và Thợ săn tạo đêm đa xác; Mục sư khắc chế Sói ẩn mình',
  },
  {
    id: '9_third_party',
    nameVi: 'Thiên Sứ & Du Côn',
    theme: 'THIRD_PARTY',
    playerCount: 9,
    roles: ['werewolf', 'dream_wolf', 'angel', 'hoodlum', 'seer', 'pi', 'bodyguard', 'villager', 'villager'],
    descriptionVi: 'Thiên sứ tạo bẫy treo cổ Ngày 1 trong lúc Du côn âm thầm chọn 2 mục tiêu.',
    branchingNotesVi: 'Bẫy treo cổ Thiên sứ Ngày 1; Du côn săn 2 mục tiêu giữa trục Tiên tri – Thám tử',
  },
  {
    id: '10_third_party',
    nameVi: 'Phóng Hỏa & Đổi Chỗ',
    theme: 'THIRD_PARTY',
    playerCount: 10,
    roles: ['dire_wolf', 'shadow_wolf', 'arsonist', 'seer', 'witch', 'medium', 'vigilante', 'transporter', 'villager', 'villager'],
    descriptionVi: 'Kẻ đổi chỗ làm nhiễu cả hướng tưới xăng, cắn đêm lẫn soi vai.',
    branchingNotesVi: 'Kẻ đổi chỗ đảo hướng xăng, cắn và soi; Tiên tri cùng Thầy đồng kiểm chứng hai chiều',
  },
  {
    id: '11_third_party',
    nameVi: 'Du Côn & Sói Trắng',
    theme: 'THIRD_PARTY',
    playerCount: 11,
    roles: ['werewolf', 'wolf_cub', 'white_wolf', 'hoodlum', 'bear_tamer', 'pi', 'witch', 'priest', 'bodyguard', 'villager', 'villager'],
    descriptionVi: 'Không có Tiên tri; Thuần gấu và Thám tử truy tìm Sói trắng phản bội đồng loại.',
    branchingNotesVi: 'Bỏ Tiên tri; Thuần gấu và Thám tử truy Sói trắng trong lúc Du côn âm thầm thanh toán mục tiêu',
  },
  {
    id: '12_third_party',
    nameVi: 'Hỏa Ngục Không Tiên Tri',
    theme: 'THIRD_PARTY',
    playerCount: 12,
    roles: ['dream_wolf', 'shadow_wolf', 'dire_wolf', 'arsonist', 'bear_tamer', 'fox', 'medium', 'witch', 'vigilante', 'priest', 'villager', 'villager'],
    descriptionVi: 'Bỏ Tiên tri; Thuần gấu, Cáo và Thầy đồng ghép mảnh trước ngọn lửa Phóng hỏa.',
    branchingNotesVi: 'Bỏ Tiên tri; Thuần gấu, Cáo và Thầy đồng đối chiếu chéo để chặn Phóng hỏa và Sói ẩn mình',
  },
  {
    id: '12_third_party_duo',
    nameVi: 'Nhân Bản & Giáo Phái',
    theme: 'THIRD_PARTY',
    playerCount: 12,
    roles: ['werewolf', 'dream_wolf', 'dire_wolf', 'cult_leader', 'doppelganger', 'seer', 'witch', 'pi', 'bodyguard', 'vigilante', 'villager', 'villager'],
    descriptionVi: 'Nhân bản đổi phe giữa ván làm lệch kèo Trưởng giáo phái và bầy Sói.',
    branchingNotesVi: 'Nhân bản đổi phe làm lệch cục diện Giáo phái và Sói; Tiên tri cùng Thám tử đối chiếu chéo',
  },
  {
    id: '13_third_party',
    nameVi: 'Đêm Lửa & Bẫy Treo Cổ',
    theme: 'THIRD_PARTY',
    playerCount: 13,
    roles: ['dream_wolf', 'shadow_wolf', 'dire_wolf', 'arsonist', 'tanner', 'seer', 'bear_tamer', 'witch', 'priest', 'hunter', 'bodyguard', 'villager', 'villager'],
    descriptionVi: 'Phóng hỏa và Chán đời tạo thế kiềng bốn phe trên bàn 13 người chơi mượt cả 1 máy.',
    branchingNotesVi: 'Tiên tri, Thuần gấu và Mục sư truy Phóng hỏa nhưng phải né bẫy treo cổ Chán đời',
  },
  {
    id: '13_third_party_duo',
    nameVi: 'Tiếng Sáo & Nhân Bản',
    theme: 'THIRD_PARTY',
    playerCount: 13,
    roles: ['werewolf', 'shadow_wolf', 'dire_wolf', 'pied_piper', 'doppelganger', 'seer', 'bear_tamer', 'witch', 'pi', 'vigilante', 'transporter', 'villager', 'villager'],
    descriptionVi: 'Kẻ đổi chỗ làm chệch hướng thôi miên và Sói cắn trong ván đấu nhiều biến số.',
    branchingNotesVi: 'Kẻ đổi chỗ đảo hướng thôi miên và Sói cắn; Báo thù và Thám tử ép tốc độ trước Thổi sáo',
  },
  {
    id: '14_third_party',
    nameVi: 'Song Sát Trăng Máu',
    theme: 'THIRD_PARTY',
    playerCount: 14,
    roles: ['wolf_cub', 'shadow_wolf', 'white_wolf', 'arsonist', 'seer', 'bear_tamer', 'witch', 'priest', 'vigilante', 'bodyguard', 'hunter', 'villager', 'villager', 'villager'],
    descriptionVi: 'Sói trắng và Kẻ phóng hỏa cùng săn độc lập, tạo đêm đa xác khó lường.',
    branchingNotesVi: 'Song sát độc lập Sói trắng và Phóng hỏa; đêm đa xác có tới 4 lời giải khác nhau',
  },
  {
    id: '14_third_party_duo',
    nameVi: 'Giáo Phái & Sói Nguyền',
    theme: 'THIRD_PARTY',
    playerCount: 14,
    roles: ['werewolf', 'wolf_accursed', 'dire_wolf', 'cult_leader', 'hoodlum', 'seer', 'fox', 'witch', 'hunter', 'priest', 'pi', 'bodyguard', 'villager', 'villager'],
    descriptionVi: 'Trưởng giáo phái và Du côn tranh nhịp giữa lúc Sói nguyền làm mờ thông tin soi.',
    branchingNotesVi: 'Giáo phái và Du côn chạy đua hai nhịp thắng khác nhau; Sói nguyền làm thông tin Đêm 1 hết hạn',
  },
  {
    id: '15_third_party',
    nameVi: 'Tam Giác Lửa, Chán Đời & Du Côn',
    theme: 'THIRD_PARTY',
    playerCount: 15,
    roles: ['werewolf', 'shadow_wolf', 'dire_wolf', 'arsonist', 'hoodlum', 'tanner', 'seer', 'bear_tamer', 'witch', 'priest', 'vigilante', 'medium', 'bodyguard', 'villager', 'villager'],
    descriptionVi: 'Bàn 15 người cho 1 máy với Phóng hỏa, Du côn và Chán đời đan xen nhiều lớp.',
    branchingNotesVi: 'Ba nhịp Phe Thứ 3 (Phóng hỏa, Du côn, Chán đời) đan xen trục kiểm chứng Tiên tri – Thầy đồng',
  },
  {
    id: '15_third_party_duo',
    nameVi: 'Nhân Bản, Thổi Sáo & Nguyền',
    theme: 'THIRD_PARTY',
    playerCount: 15,
    roles: ['werewolf', 'wolf_accursed', 'shadow_wolf', 'pied_piper', 'doppelganger', 'seer', 'aura_seer', 'witch', 'hunter', 'medium', 'pi', 'apprentice_seer', 'transporter', 'villager', 'villager'],
    descriptionVi: 'Sói nguyền, Nhân bản và Kẻ đổi chỗ liên tục đảo lộn bản đồ phe phái.',
    branchingNotesVi: 'Sói nguyền, Nhân bản và Đổi chỗ làm mới bảng phe liên tục trước áp lực Thổi sáo',
  },
  {
    id: '16_third_party',
    nameVi: 'Đại Chiến Bốn Thế Lực',
    theme: 'THIRD_PARTY',
    playerCount: 16,
    roles: ['big_bad_wolf', 'shadow_wolf', 'dire_wolf', 'white_wolf', 'arsonist', 'seer', 'bear_tamer', 'transporter', 'witch', 'priest', 'vigilante', 'medium', 'bodyguard', 'hunter', 'villager', 'villager'],
    descriptionVi: 'Bàn 16 người chơi 1 máy đỉnh cao với Sói trắng, Phóng hỏa, Đổi chỗ và Sói đại ca.',
    branchingNotesVi: 'Song sát Sói trắng – Phóng hỏa đối đầu Đổi chỗ, Thuần gấu và Thầy đồng giữa đêm đa xác',
  },
  {
    id: '16_third_party_duo',
    nameVi: 'Giáo Phái, Nhân Bản & Du Côn',
    theme: 'THIRD_PARTY',
    playerCount: 16,
    roles: ['werewolf', 'wolf_accursed', 'shadow_wolf', 'cult_leader', 'doppelganger', 'hoodlum', 'seer', 'bear_tamer', 'fox', 'witch', 'aura_seer', 'priest', 'bodyguard', 'transporter', 'villager', 'villager'],
    descriptionVi: 'Đại chiến 16 người Nhiều máy với Giáo phái, Nhân bản, Du côn và Sói nguyền.',
    branchingNotesVi: 'Giáo phái, Nhân bản và Du côn tạo 3 tuyến thắng cạnh tranh trước Sói nguyền và Sói ẩn mình',
  },
];

export const ROLE_PRESETS: RolePreset[] = RAW_PRESETS.map((preset) => {
  const infoScore = calculateInfoScore(preset.roles);
  const infoStatus = classifyInfoScore(infoScore, preset.playerCount);
  const { branchingScore } = computeBranchingMetrics(preset.roles, preset.theme);
  return {
    ...preset,
    balanceScore: calculateBalanceScore(preset.roles),
    infoScore,
    infoStatus,
    branchingScore,
    isMultiDeviceOnly: isPresetMultiDeviceOnly(preset.roles),
  };
});

export const PRESETS = ROLE_PRESETS;

export function getPresetsForPlayerCount(
  playerCount: number,
  options?: { theme?: PresetTheme; isSingleDevice?: boolean }
): RolePreset[] {
  return ROLE_PRESETS.filter((preset) => {
    if (preset.playerCount !== playerCount) return false;
    if (options?.theme && preset.theme !== options.theme) return false;
    if (options?.isSingleDevice && preset.isMultiDeviceOnly) return false;
    return true;
  });
}

// -----------------------------------------------------------------------------
// Backwards Compatibility Exports
// -----------------------------------------------------------------------------
export type SmartPreset = RolePreset;

export const SMART_PRESETS: Record<number, SmartPreset> = Object.fromEntries(
  ROLE_PRESETS.filter((p) => p.theme === 'CLASSIC').map((p) => [p.playerCount, p])
);

export function getSmartPreset(playerCount: number): SmartPreset | null {
  if (playerCount < 6 || playerCount > 16) return null;
  return SMART_PRESETS[playerCount] ?? null;
}

export function validateRoleList(roleIds: string[]): { isValid: boolean; reason?: string } {
  if (roleIds.length < 6 || roleIds.length > 16) {
    return { isValid: false, reason: `Số người chơi phải từ 6 đến 16 (hiện tại: ${roleIds.length})` };
  }

  for (const roleId of roleIds) {
    if (!isMvpRole(roleId)) {
      return { isValid: false, reason: `Vai trò [${roleId}] chưa được hỗ trợ trong engine MVP` };
    }
  }

  return { isValid: true };
}

// -----------------------------------------------------------------------------
// Thuật toán sinh ngẫu nhiên có ràng buộc (generateDynamicBalancedDeck)
// -----------------------------------------------------------------------------
function shuffleArray<T>(array: T[]): T[] {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

const MUTUALLY_EXCLUSIVE_PAIRS: ReadonlyArray<readonly [string, string]> = [
  ['lone_wolf', 'white_wolf'],
  ['cult_leader', 'pied_piper'],
];

function conflictsWithExistingRoles(roles: readonly string[], candidate: string): boolean {
  return MUTUALLY_EXCLUSIVE_PAIRS.some(
    ([a, b]) =>
      (candidate === a && roles.includes(b)) ||
      (candidate === b && roles.includes(a))
  );
}

function isReactiveRevealRole(roleId: string): boolean {
  return getRoleMechanismTags(roleId).includes('REACTIVE_REVEAL');
}

function getMaxReactiveCount(playerCount: number, theme: PresetTheme): number {
  const baseMax = playerCount <= 9 ? 1 : playerCount <= 12 ? 2 : 3;
  return theme === 'WOLVES' ? Math.min(baseMax, 2) : baseMax;
}

function wouldViolateDefenseCap(
  roles: readonly string[],
  candidate: string,
  playerCount: number,
  theme: PresetTheme
): boolean {
  if (candidate !== 'seer' && candidate !== 'witch' && candidate !== 'bodyguard') {
    return false;
  }
  const restricted = playerCount <= 9 || (theme !== 'CLASSIC' && playerCount <= 11);
  if (!restricted) return false;

  const hasSeer = candidate === 'seer' || roles.includes('seer');
  const hasWitch = candidate === 'witch' || roles.includes('witch');
  const hasBodyguard = candidate === 'bodyguard' || roles.includes('bodyguard');
  return hasSeer && hasWitch && hasBodyguard;
}

function canAddSingleRole(
  roles: readonly string[],
  candidate: string,
  playerCount: number,
  theme: PresetTheme,
  isSingleDevice?: boolean
): boolean {
  if (!ROLES_BY_ID[candidate]) return false;
  if (isSingleDevice && ROLES_BY_ID[candidate]?.multiDeviceOnly) return false;
  if (conflictsWithExistingRoles(roles, candidate)) return false;
  if (
    candidate !== 'werewolf' &&
    candidate !== 'villager' &&
    candidate !== 'mason' &&
    roles.includes(candidate)
  ) {
    return false;
  }
  if ((candidate === 'apprentice_seer' || candidate === 'sorcerer') && !roles.includes('seer')) {
    return false;
  }
  if (candidate === 'mason' && roles.filter((r) => r === 'mason').length === 0) {
    return false;
  }
  if (wouldViolateDefenseCap(roles, candidate, playerCount, theme)) {
    return false;
  }
  if (isReactiveRevealRole(candidate)) {
    const currentReactive = roles.filter(isReactiveRevealRole).length;
    if (currentReactive + 1 > getMaxReactiveCount(playerCount, theme)) {
      return false;
    }
  }
  return true;
}

function validateDeckConstraints(
  roles: string[],
  playerCount: number,
  isSingleDevice?: boolean,
  theme: PresetTheme = 'CLASSIC'
): boolean {
  if (roles.length !== playerCount) return false;

  // 1. Luôn có >= 1 sói săn đêm và >= 1 dân thường
  const hasHuntingWolf = roles.some((id) => isNightHuntingWolf(id));
  if (!hasHuntingWolf) return false;
  if (!roles.includes('villager')) return false;

  // 2. Cấm chọn đồng thời các cặp xung khắc (lone_wolf/white_wolf, cult_leader/pied_piper)
  if (roles.includes('lone_wolf') && roles.includes('white_wolf')) return false;
  if (roles.includes('cult_leader') && roles.includes('pied_piper')) return false;

  // 3. Ràng buộc phụ thuộc Tiên tri: apprentice_seer hoặc sorcerer CHỈ ĐƯỢC CHỌN KHI CÓ seer
  const hasSeer = roles.includes('seer');
  if (!hasSeer && (roles.includes('apprentice_seer') || roles.includes('sorcerer'))) {
    return false;
  }

  // 4. Nếu có mason, số lượng phải >= 2
  const masonCount = roles.filter((id) => id === 'mason').length;
  if (masonCount > 0 && masonCount < 2) return false;

  // 5. Nếu isSingleDevice === true, loại trừ vai multiDeviceOnly
  if (isSingleDevice && isPresetMultiDeviceOnly(roles)) return false;

  // 6. Điểm số cân bằng nằm trong [-2, +2]
  const score = calculateBalanceScore(roles);
  if (score < -2 || score > 2) return false;

  // 7. Tuân thủ 4 ràng buộc chống ván đấu tuyến tính
  if (validateAntiLinearConstraints(roles, playerCount, theme).length > 0) return false;

  return true;
}

export function generateDynamicBalancedDeck(options: DeckGeneratorOptions): RolePreset {
  const { playerCount, theme, isSingleDevice, preferredRoleIds = [] } = options;

  if (playerCount < 6 || playerCount > 16) {
    throw new Error(`Số lượng người chơi phải từ 6 đến 16 (hiện tại: ${playerCount})`);
  }

  // 1. Lọc và chuẩn hóa preferredRoleIds
  let sanitizedPreferred: string[] = [];
  for (const roleId of preferredRoleIds) {
    if (!ROLES_BY_ID[roleId]) continue;
    if (isSingleDevice && ROLES_BY_ID[roleId]?.multiDeviceOnly) continue;
    if (conflictsWithExistingRoles(sanitizedPreferred, roleId)) continue;
    if (
      roleId !== 'werewolf' &&
      roleId !== 'villager' &&
      roleId !== 'mason' &&
      sanitizedPreferred.includes(roleId)
    ) {
      continue;
    }
    sanitizedPreferred.push(roleId);
  }

  // Nếu có apprentice_seer hoặc sorcerer mà chưa có seer, cố gắng bổ sung seer
  if (
    (sanitizedPreferred.includes('apprentice_seer') || sanitizedPreferred.includes('sorcerer')) &&
    !sanitizedPreferred.includes('seer')
  ) {
    if (sanitizedPreferred.length < playerCount) {
      sanitizedPreferred.push('seer');
    } else {
      sanitizedPreferred = sanitizedPreferred.filter(
        (id) => id !== 'apprentice_seer' && id !== 'sorcerer'
      );
    }
  }

  // Nếu có 1 mason, cố gắng thêm mason thứ 2 nếu còn chỗ
  const initialMasonCount = sanitizedPreferred.filter((id) => id === 'mason').length;
  if (initialMasonCount === 1) {
    if (sanitizedPreferred.length < playerCount) {
      sanitizedPreferred.push('mason');
    } else {
      sanitizedPreferred = sanitizedPreferred.filter((id) => id !== 'mason');
    }
  }

  if (sanitizedPreferred.length > playerCount) {
    sanitizedPreferred = sanitizedPreferred.slice(0, playerCount);
  }

  // Tập sói săn đêm khả dụng
  const availableHuntingWolves = NIGHT_HUNTING_WOLF_IDS.filter((id) => {
    if (isSingleDevice && ROLES_BY_ID[id]?.multiDeviceOnly) return false;
    return true;
  });

  // Theme roles
  const themeRolePools: Record<PresetTheme, string[]> = {
    CLASSIC: [
      'werewolf',
      'wolf_cub',
      'white_wolf',
      'seer',
      'bodyguard',
      'witch',
      'hunter',
      'elder',
      'cupid',
      'village_idiot',
      'prince',
      'tough_guy',
      'tanner',
      'lycan',
      'villager',
    ],
    DEDUCTION: [
      'werewolf',
      'dream_wolf',
      'minion',
      'sorcerer',
      'lone_wolf',
      'seer',
      'apprentice_seer',
      'aura_seer',
      'fox',
      'pi',
      'bear_tamer',
      'mason',
      'lycan',
      'bodyguard',
      'witch',
      'rusty_knight',
      'tanner',
      'villager',
    ],
    CHAOS: [
      'werewolf',
      'wolf_cub',
      'dire_wolf',
      'white_wolf',
      'pied_piper',
      'cult_leader',
      'hoodlum',
      'tanner',
      'angel',
      'spellcaster',
      'troublemaker',
      'doppelganger',
      'cursed',
      'wild_child',
      'drunk',
      'seer',
      'witch',
      'bodyguard',
      'hunter',
      'pi',
      'fox',
      'prince',
      'elder',
      'tough_guy',
      'villager',
    ],
    WOLVES: [
      'big_bad_wolf',
      'wolf_accursed',
      'dire_wolf',
      'wolf_cub',
      'werewolf',
      'dream_wolf',
      'tough_guy',
      'rusty_knight',
      'elder',
      'prince',
      'hunter',
      'witch',
      'seer',
      'pi',
      'aura_seer',
      'bear_tamer',
      'spellcaster',
      'village_idiot',
      'bodyguard',
      'lycan',
      'villager',
    ],
    THIRD_PARTY: [
      'werewolf',
      'shadow_wolf',
      'dire_wolf',
      'wolf_cub',
      'arsonist',
      'white_wolf',
      'hoodlum',
      'tanner',
      'angel',
      'cult_leader',
      'pied_piper',
      'doppelganger',
      'seer',
      'bear_tamer',
      'fox',
      'pi',
      'medium',
      'priest',
      'vigilante',
      'witch',
      'bodyguard',
      'hunter',
      'transporter',
      'villager',
    ],
  };

  const rawSelectedTheme = theme ?? 'CLASSIC';
  const selectedTheme: PresetTheme =
    rawSelectedTheme === 'THIRD_PARTY' && playerCount < 8 ? 'CHAOS' : rawSelectedTheme;
  const rawThemePool = themeRolePools[selectedTheme] ?? themeRolePools.CLASSIC;
  const filteredThemePool = rawThemePool.filter((id) => {
    if (isSingleDevice && ROLES_BY_ID[id]?.multiDeviceOnly) return false;
    return true;
  });

  const positiveFillers = ['villager', 'tough_guy', 'hunter', 'bodyguard', 'prince', 'elder', 'witch', 'fox', 'pi', 'bear_tamer'];
  const negativeFillers = ['lycan', 'tanner', 'werewolf', 'cupid', 'angel', 'minion', 'hoodlum'];
  const infoBand = getInfoScoreBand(playerCount);

  interface DeckCandidate {
    roles: string[];
    balanceScore: number;
    infoScore: number;
    branchingScore: number;
  }

  const strictCandidates: DeckCandidate[] = [];
  const relaxedCandidates: DeckCandidate[] = [];

  // Thử sinh ngẫu nhiên tối đa 400 lần và chọn ứng viên có BranchingScore cao nhất
  for (let attempt = 0; attempt < 400; attempt++) {
    const roles = [...sanitizedPreferred];

    // Quyết định số sói săn đêm mục tiêu
    const targetWolves =
      playerCount <= 8
        ? Math.random() < 0.75
          ? 2
          : 1
        : playerCount <= 12
          ? Math.random() < 0.5
            ? 2
            : 3
          : Math.random() < 0.6
            ? 3
            : 4;

    let currentHuntingWolfCount = roles.filter((id) => isNightHuntingWolf(id)).length;
    const reserveVillagerSlot = roles.includes('villager') ? 0 : 1;

    while (currentHuntingWolfCount < targetWolves && roles.length < playerCount - reserveVillagerSlot) {
      const candidates = availableHuntingWolves.filter((id) => {
        if (conflictsWithExistingRoles(roles, id)) return false;
        if (id !== 'werewolf' && roles.includes(id)) return false;
        return true;
      });
      if (candidates.length === 0) break;
      const pick = candidates[Math.floor(Math.random() * candidates.length)];
      roles.push(pick);
      currentHuntingWolfCount++;
    }

    // Đảm bảo luôn có ít nhất 1 sói săn đêm
    if (!roles.some((id) => isNightHuntingWolf(id))) {
      if (roles.length < playerCount) {
        roles.push('werewolf');
      } else {
        roles[roles.length - 1] = 'werewolf';
      }
    }

    // Đảm bảo có ít nhất 1 Dân thường
    if (!roles.includes('villager') && roles.length < playerCount) {
      roles.push('villager');
    }

    // Thêm Seer (xác suất ~75% để vẫn cho phép kịch bản không Tiên tri ở các bàn phù hợp)
    if (
      !roles.includes('seer') &&
      roles.length < playerCount &&
      Math.random() < 0.75 &&
      !wouldViolateDefenseCap(roles, 'seer', playerCount, selectedTheme)
    ) {
      roles.push('seer');
    }

    // Điền các vai từ theme pool
    const shuffledThemePool = shuffleArray(filteredThemePool);
    for (const candidate of shuffledThemePool) {
      if (roles.length >= playerCount - 1) break;
      if (candidate === 'apprentice_seer' || candidate === 'sorcerer') {
        if (
          !roles.includes(candidate) &&
          !roles.includes('seer') &&
          roles.length <= playerCount - 2 &&
          !wouldViolateDefenseCap(roles, 'seer', playerCount, selectedTheme)
        ) {
          roles.push('seer');
          roles.push(candidate);
          continue;
        }
      }
      if (candidate === 'mason') {
        if (roles.length <= playerCount - 2 && roles.filter((id) => id === 'mason').length === 0) {
          roles.push('mason');
          roles.push('mason');
        }
        continue;
      }
      if (!canAddSingleRole(roles, candidate, playerCount, selectedTheme, isSingleDevice)) {
        continue;
      }
      roles.push(candidate);
    }

    // Điền nốt các slot còn lại để cân bằng balanceScore và hướng tới infoBand
    while (roles.length < playerCount) {
      const currentScore = calculateBalanceScore(roles);
      const currentInfo = calculateInfoScore(roles);
      const remainingSlots = playerCount - roles.length;

      if (remainingSlots === 1) {
        const minW = -2 - currentScore;
        const maxW = 2 - currentScore;
        const candidates = filteredThemePool.filter((id) => {
          const w = ROLES_BY_ID[id]?.balanceWeight ?? 0;
          if (w < minW || w > maxW) return false;
          return canAddSingleRole(roles, id, playerCount, selectedTheme, isSingleDevice);
        });

        const infoMatched = candidates.filter((id) => {
          const nextInfo = currentInfo + (ROLES_BY_ID[id]?.infoScore ?? 0);
          return nextInfo >= infoBand.min && nextInfo <= infoBand.max;
        });

        const pickPool = infoMatched.length > 0 ? infoMatched : candidates;
        if (pickPool.length > 0) {
          roles.push(pickPool[Math.floor(Math.random() * pickPool.length)]);
        } else {
          roles.push('villager');
        }
      } else {
        if (currentScore < -2) {
          const cands = positiveFillers.filter((id) =>
            canAddSingleRole(roles, id, playerCount, selectedTheme, isSingleDevice)
          );
          roles.push(cands.length > 0 ? cands[Math.floor(Math.random() * cands.length)] : 'villager');
        } else if (currentScore > 2) {
          const cands = negativeFillers.filter((id) =>
            canAddSingleRole(roles, id, playerCount, selectedTheme, isSingleDevice)
          );
          roles.push(cands.length > 0 ? cands[Math.floor(Math.random() * cands.length)] : 'werewolf');
        } else if (currentInfo < infoBand.min) {
          const infoCands = filteredThemePool.filter((id) => {
            if ((ROLES_BY_ID[id]?.infoScore ?? 0) <= 0) return false;
            return canAddSingleRole(roles, id, playerCount, selectedTheme, isSingleDevice);
          });
          roles.push(
            infoCands.length > 0
              ? infoCands[Math.floor(Math.random() * infoCands.length)]
              : 'villager'
          );
        } else {
          roles.push('villager');
        }
      }
    }

    // Kiểm tra tính hợp lệ toàn diện
    if (validateDeckConstraints(roles, playerCount, isSingleDevice, selectedTheme)) {
      const balanceScore = calculateBalanceScore(roles);
      const infoScore = calculateInfoScore(roles);
      const { branchingScore } = computeBranchingMetrics(roles, selectedTheme);
      const candidate: DeckCandidate = {
        roles,
        balanceScore,
        infoScore,
        branchingScore,
      };
      if (infoScore >= infoBand.min && infoScore <= infoBand.max) {
        strictCandidates.push(candidate);
      } else {
        relaxedCandidates.push(candidate);
      }
    }
  }

  const candidatePool = strictCandidates.length > 0 ? strictCandidates : relaxedCandidates;
  if (candidatePool.length > 0) {
    const maxBranchingScore = Math.max(...candidatePool.map((c) => c.branchingScore));
    const topCandidates = candidatePool.filter(
      (c) => c.branchingScore >= maxBranchingScore - 0.001
    );
    const chosen = topCandidates[Math.floor(Math.random() * topCandidates.length)];
    const finalRoles = shuffleArray(chosen.roles);

    return {
      id: `custom_${playerCount}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      nameVi: `Bộ bài Ngẫu nhiên ${playerCount} người`,
      theme: selectedTheme,
      playerCount,
      roles: finalRoles,
      balanceScore: chosen.balanceScore,
      infoScore: chosen.infoScore,
      infoStatus: classifyInfoScore(chosen.infoScore, playerCount),
      branchingScore: chosen.branchingScore,
      isMultiDeviceOnly: isPresetMultiDeviceOnly(finalRoles),
      descriptionVi: 'Bộ bài ngẫu nhiên được tối ưu hóa cân bằng và độ phân nhánh suy luận.',
    };
  }

  // Fallback an toàn 100%: chọn preset chuẩn từ catalog 44 presets
  const fallbackCandidates = ROLE_PRESETS.filter((p) => {
    if (p.playerCount !== playerCount) return false;
    if (isSingleDevice && p.isMultiDeviceOnly) return false;
    return true;
  });

  const fallbackPreset =
    fallbackCandidates.find((p) => p.theme === selectedTheme) ??
    fallbackCandidates.find((p) => p.theme === 'CLASSIC') ??
    fallbackCandidates[0];

  const fallbackRoles = shuffleArray(fallbackPreset.roles);
  const fallbackInfoScore = calculateInfoScore(fallbackRoles);
  const { branchingScore: fallbackBranchingScore } = computeBranchingMetrics(
    fallbackRoles,
    fallbackPreset.theme
  );

  return {
    id: `custom_${playerCount}_${Date.now()}_fallback`,
    nameVi: `Bộ bài Ngẫu nhiên ${playerCount} người`,
    theme: fallbackPreset.theme,
    playerCount,
    roles: fallbackRoles,
    balanceScore: calculateBalanceScore(fallbackRoles),
    infoScore: fallbackInfoScore,
    infoStatus: classifyInfoScore(fallbackInfoScore, playerCount),
    branchingScore: fallbackBranchingScore,
    isMultiDeviceOnly: isPresetMultiDeviceOnly(fallbackRoles),
    descriptionVi: 'Bộ bài ngẫu nhiên được sinh dựa trên mẫu chuẩn hóa.',
    branchingNotesVi: fallbackPreset.branchingNotesVi,
  };
}
