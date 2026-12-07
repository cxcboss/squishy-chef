import type { FoodId } from './types';

/**
 * 营业闯关关卡配置（遵循 IAA 漏斗曲线）：
 * - Day 1：必过解压爽局（25s，招牌菜全体验，零挫败）
 * - Day 2：升温教学（引入 🧊 冰冻硬壳 + 🐡 游走河豚）
 * - Day 3：核心挑战关（引入 👑 VIP 精准刀数 + 爆单高峰 + 压轴 BOSS 章鱼王）
 * - Day 4+：高转化爆单夜宵关（多机制联动 + 残血 BOSS 压迫）
 */
export interface StageConfig {
  day: number;
  title: string;
  subtitle: string;
  /** 本关需要出餐的目标总数（若 hasBoss=true，最后 1 单为章鱼王） */
  targetDishes: number;
  /** 最大同屏普通食材数 */
  maxConcurrent: number;
  /** 基础递菜间隔（秒） */
  spawnInterval: number;
  /** 耐心时间倍率 */
  patienceScale: number;
  /** 冰冻硬壳出现概率 0..1 */
  iceChance: number;
  /** 冰壳敲击次数（2 或 3） */
  iceHits: number;
  /** 金边 VIP 精准刀数订单概率 0..1 */
  vipChance: number;
  /** 游走河豚出现概率 0..1 */
  hazardChance: number;
  /** 最多同时存在的游走河豚数 */
  maxHazards: number;
  /** 河豚是否主动缓慢贴近食材绕圈 */
  hazardStalk: boolean;
  /** 触发「爆单高峰 Rush Hour」的剩余比例（如 0.35 表示最后 35% 订单） */
  rushThresholdRatio: number;
  /** 是否有压轴 BOSS 章鱼王 */
  hasBoss: boolean;
  /** BOSS 需切刀数 */
  bossCuts: number;
  /** BOSS 倒计时（秒） */
  bossPatience: number;
  /** 下一天新机制预告文案 */
  unlockHint?: string;
  /** 指定前几道菜顺序 */
  scriptedFoods?: FoodId[];
  /** 允许出现的食材池（按关卡逐步丰富） */
  allowedUnlockDish: number;
}

const PRESET_STAGES: StageConfig[] = [
  {
    day: 1,
    title: '元气开业',
    subtitle: '轻松切菜，感受 Q 弹手感！',
    targetDishes: 6,
    maxConcurrent: 2,
    spawnInterval: 1.95,
    patienceScale: 1.22,
    iceChance: 0,
    iceHits: 2,
    vipChance: 0,
    hazardChance: 0,
    maxHazards: 0,
    hazardStalk: false,
    rushThresholdRatio: 0,
    hasBoss: false,
    bossCuts: 0,
    bossPatience: 0,
    unlockHint: '明天解锁：🧊 冰冻硬壳 & 🐡 游走河豚',
    scriptedFoods: ['octopus', 'onsen_egg', 'cheese_mochi', 'daifuku', 'sakura_raindrop', 'watermelon'],
    allowedUnlockDish: 3,
  },
  {
    day: 2,
    title: '冰鲜早市',
    subtitle: '先连点敲碎冰壳，小心游走河豚！',
    targetDishes: 8,
    maxConcurrent: 2,
    spawnInterval: 1.8,
    patienceScale: 1.0,
    iceChance: 0.42,
    iceHits: 3,
    vipChance: 0,
    hazardChance: 0.55,
    maxHazards: 1,
    hazardStalk: true,
    rushThresholdRatio: 0.3,
    hasBoss: false,
    bossCuts: 0,
    bossPatience: 0,
    unlockHint: '明天解锁：👑 金边 VIP 精准单 & 章鱼王 BOSS！',
    allowedUnlockDish: 3,
  },
  {
    day: 3,
    title: '午市爆单',
    subtitle: 'VIP 单切够立刻停刀！章鱼王压轴',
    targetDishes: 10,
    maxConcurrent: 3,
    spawnInterval: 1.52,
    patienceScale: 0.86,
    iceChance: 0.36,
    iceHits: 3,
    vipChance: 0.4,
    hazardChance: 0.65,
    maxHazards: 1,
    hazardStalk: true,
    rushThresholdRatio: 0.38,
    hasBoss: true,
    bossCuts: 11,
    bossPatience: 12.2,
    unlockHint: '明天解锁：双河豚夹击 · 深夜地狱高峰！',
    allowedUnlockDish: 3,
  },
  {
    day: 4,
    title: '深夜食堂',
    subtitle: '冰壳 + VIP + 双河豚，手速与急刹考验！',
    targetDishes: 12,
    maxConcurrent: 3,
    spawnInterval: 1.32,
    patienceScale: 0.77,
    iceChance: 0.44,
    iceHits: 3,
    vipChance: 0.45,
    hazardChance: 0.78,
    maxHazards: 2,
    hazardStalk: true,
    rushThresholdRatio: 0.42,
    hasBoss: true,
    bossCuts: 13,
    bossPatience: 11.4,
    unlockHint: '明天继续升级：主厨星级地狱考级！',
    allowedUnlockDish: 3,
  },
];

/**
 * 根据营业天数返回对应关卡配置（第 5 天起自动按平滑高难曲线生成）
 */
export function getStageConfig(day: number): StageConfig {
  const safeDay = Math.max(1, Math.floor(day));
  if (safeDay <= PRESET_STAGES.length) {
    return PRESET_STAGES[safeDay - 1];
  }
  const extra = safeDay - PRESET_STAGES.length;
  return {
    day: safeDay,
    title: `厨神考级 · 第 ${safeDay} 夜`,
    subtitle: '全员高能爆单，善用底部救命道具！',
    targetDishes: Math.min(20, 12 + extra * 2),
    maxConcurrent: 3,
    spawnInterval: Math.max(0.96, 1.28 - extra * 0.06),
    patienceScale: Math.max(0.6, 0.74 - extra * 0.025),
    iceChance: Math.min(0.58, 0.45 + extra * 0.03),
    iceHits: 3,
    vipChance: Math.min(0.52, 0.45 + extra * 0.02),
    hazardChance: Math.min(0.88, 0.8 + extra * 0.02),
    maxHazards: 2,
    hazardStalk: true,
    rushThresholdRatio: 0.48,
    hasBoss: true,
    bossCuts: Math.min(20, 13 + extra * 2),
    bossPatience: Math.max(9.6, 11.2 - extra * 0.25),
    unlockHint: '挑战更高营业天数，冲击传说主厨！',
    allowedUnlockDish: 3,
  };
}
