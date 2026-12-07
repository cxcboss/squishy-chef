/**
 * 游戏核心类型定义与全局常量（次世代 2.5D 穹顶软体版）
 */

import type { AdStatsMap } from './ads';

export type GameMode = 'classic' | 'zen';

export type GamePhase = 'title' | 'playing' | 'paused' | 'revive' | 'stageclear' | 'gameover';

export type PropId = 'freeze' | 'slash' | 'fever';

export interface PropInventory {
  freeze: number;
  slash: number;
  fever: number;
}

export type FoodId =
  | 'octopus'
  | 'onsen_egg'
  | 'strawberry_jelly'
  | 'cheese_mochi'
  | 'sakura_raindrop'
  | 'salmon'
  | 'tofu'
  | 'daifuku'
  | 'tamago'
  | 'shrimp'
  | 'watermelon'
  | 'matcha_pudding'
  | 'udon_dough'
  | 'sushi_roll'
  | 'cucumber'
  | 'boss_octopus'
  | 'puffer_bomb';

export type KnifeId = 'hinoki' | 'sakura' | 'jade' | 'gold';

export type SoundMaterial = 'squish' | 'jelly' | 'firm' | 'crisp' | 'wet' | 'ooze' | 'dough' | 'bomb';

/** 食材表面材质渲染类型（打破统一塑料高光，形成强烈食欲反差） */
export type SurfaceFinish = 'glossy' | 'matte_powder' | 'translucent' | 'crystal' | 'jade' | 'toasted';

/** 食材自由切工目标类型（无虚线束缚，达成特色刀工触发惊喜暴击！） */
export type CutGoalKind =
  | 'even_split'
  | 'slices'
  | 'dice'
  | 'tentacles'
  | 'ooze'
  | 'stretch'
  | 'burst'
  | 'noodles'
  | 'segments'
  | 'avoid';

/** 贴板连切型食材种类（面团切面条 / 太卷切段 / 黄瓜切片） */
export type StripKind = 'udon' | 'sushi' | 'cucumber';

export interface StripConfig {
  kind: StripKind;
  /** 切之前需要拍扁的次数（如乌冬面团先拍 2 下压成面皮，寿司/黄瓜为 0） */
  patNeeded: number;
  /** 展开后主体的逻辑宽度 */
  width: number;
  /** 展开后主体的逻辑高度 */
  height: number;
  /** 进度单位词（条 / 段 / 片） */
  unitLabel: string;
}

/** 差异化切割物理反馈配置 */
export interface CutEffectProfile {
  /** 高压喷射爆汁（西瓜/果冻） */
  burstJuice?: boolean;
  /** 切开后在砧板上缓慢流淌蔓延的浓稠液洼（溏心蛋黄/抹茶焦糖/西瓜汁） */
  ooze?: {
    color: string;
    highlight: string;
    edgeColor: string;
    maxRadius: number;
    viscosity: number; // 越小流得越快
  };
  /** 切开两半之间拉出并绷断的弹性拉丝（芝士烤年糕） */
  cheeseStretch?: {
    color: string;
    strandCount: number;
    maxLen: number;
  };
  /** 飞散碎屑（玉子蛋屑 / 烤年糕焦皮屑 / 虎虾脆壳点 / 豆腐葱花） */
  crumbs?: {
    color: string;
    altColor?: string;
    count: number;
    sizeMin: number;
    sizeMax: number;
    kind: 'crumb' | 'flake' | 'crystal';
  };
  /** 细腻手粉烟雾（草莓雪媚娘糯米粉） */
  powderPuff?: string;
  /** 飞散黑籽（西瓜） */
  seeds?: boolean;
  /** 飘落花瓣（樱花水信玄饼） */
  petals?: string;
  /** 切后侧翻展露大剖面的幅度（0..1，1 表示翻开最大横截面） */
  tipRevealAmount: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

/**
 * 逻辑世界坐标系常量（以手机竖屏 430x760 为核心安全区，外围桌面自适应铺满）
 */
export const WORLD = {
  width: 430,
  height: 760,
  board: {
    x: 20,
    y: 178,
    w: 390,
    h: 492,
    radius: 34,
    thickness: 18,
  },
  previewTray: {
    x: 78,
    y: 141,
    r: 25,
  },
  servePlate: {
    x: 326,
    y: 138,
    w: 158,
    h: 52,
  },
} as const;

export const PHYSICS = {
  fixedDt: 1 / 60,
  maxFrameDt: 0.05,
  gravityZ: 1580,
  boardDrag: 4.9,
  angDrag: 5.5,
  minSliceArea: 250,
  pieceSliceCooldown: 0.095,
  maxActivePieces: 48,
  feverMax: 100,
  feverDuration: 8.5,
  wipeEveryDishes: 6,
  bossEveryDishes: 8,
  maxLives: 3,
} as const;

export interface FoodPalette {
  outer: string;
  outerDark: string;
  outerLight: string;
  side: string;
  sideLight?: string;
  inner: string;
  innerEdge: string;
  innerAccent: string;
  juice: string;
  juiceLight: string;
  specular: string;
  /** 底部木板暖光反射（Bounce Light），让球面穹顶无比立体 */
  bounceLight?: string;
  translucent?: number;
}

export interface FoodRecipe {
  id: FoodId;
  name: string;
  tag: string;
  /** 砧板下方极简刀工目标文字（如 "对半流心" / "厚切 3 刀" / "断腿 4 刀"） */
  goalLabel: string;
  goalKind: CutGoalKind;
  description: string;
  sound: SoundMaterial;
  finish: SurfaceFinish;
  shape: 'circle' | 'roundedRect' | 'wedge' | 'fluted' | 'oval' | 'egg' | 'pillow' | 'shrimp_arc';
  /** 顶面相对底面的收窄比例（<1 形成真实圆台/穹顶，告别硬边圆柱！） */
  topTaper: number;
  /** 是否以饱满球面穹顶方式过渡侧壁与顶面 */
  isDomeCap?: boolean;
  rx: number;
  ry: number;
  cornerRadius?: number;
  thickness: number;
  /** 弹性刚度（越小越软越慢晃） */
  stiffness: number;
  /** 阻尼（越小晃越久越 Q 弹） */
  damping: number;
  /** 「底稳顶晃」顶面相对底面的果冻摇摆倍率 */
  wobbleGain: number;
  /** 完成出餐所需最少有效切数 */
  requiredCuts: number;
  /** 经典模式耐心倒计时（秒） */
  patience: number;
  /** 出餐基础分 */
  serveBonus: number;
  /** 单刀基础分 */
  slicePoints: number;
  /** 最小可出现的出餐波次 */
  unlockDish: number;
  /** 出现权重 */
  weight: number;
  /** 是否为贴板连切型食材（面团切面条 / 寿司切段 / 黄瓜切片） */
  stripConfig?: StripConfig;
  /** 是否为章鱼类（带可切断多节触手与动态眼睛） */
  isOctopus?: boolean;
  tentacleCount?: number;
  tentacleLength?: number;
  isBoss?: boolean;
  isHazard?: boolean;
  palette: FoodPalette;
  cutEffects: CutEffectProfile;
}

export interface KnifeSkin {
  id: KnifeId;
  name: string;
  subtitle: string;
  unlockScore: number;
  trailOuter: string;
  trailMid: string;
  trailCore: string;
  sparkColor: string;
  bladeMetal: string;
  bladeMetalDark: string;
  bladeEdge: string;
  handleColor: string;
  handleAccent: string;
  petalEffect?: 'sakura' | 'water' | 'ember';
}

export interface PolyVertex {
  /** 相对当前切块质心的静止局部坐标 */
  x: number;
  y: number;
  /** 从该顶点到下一顶点的边是否为新切出的剖面边 */
  isCut: boolean;
  /** 局部 Q 弹形变位移与速度（用于果冻波动） */
  ox: number;
  oy: number;
  vox: number;
  voy: number;
}

export interface TentacleNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
}

export interface Tentacle {
  id: number;
  /** 附着在章鱼头上的局部角度 */
  baseAngle: number;
  /** 附着距离系数 */
  baseDist: number;
  /** 蠕动相位 */
  phase: number;
  /** 是否已被切离母体 */
  detached: boolean;
  /** 吸盘抓板锚点（活物爬行感！） */
  gripX: number;
  gripY: number;
  gripActive: boolean;
  gripTimer: number;
  /** 节点列表（世界坐标） */
  nodes: TentacleNode[];
  cutCooldown: number;
  z: number;
  vz: number;
  color: string;
  colorLight: string;
  colorDark: string;
  innerColor: string;
  serving: boolean;
  serveT: number;
  serveStartX: number;
  serveStartY: number;
  groupId: number;
  alpha: number;
  cutStart: boolean;
  cutEnd: boolean;
}

export type FaceMood = 'happy' | 'nervous' | 'ouch' | 'dizzy' | 'angry';

export interface SlicePiece {
  id: number;
  groupId: number;
  recipeId: FoodId;
  /** 世界坐标（质心） */
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** 上一帧速度（用于自动驱动「底稳顶晃」惯性偏移！） */
  prevVx: number;
  prevVy: number;
  /** 「底稳顶晃」顶面相对贴板底面的 2D 剪切弹簧（世界方向） */
  topLagX: number;
  topLagY: number;
  topLagVx: number;
  topLagVy: number;
  /** 垂直高度（模拟落地弹跳与切飞立体感） */
  z: number;
  vz: number;
  angle: number;
  angularVel: number;
  /** 多边形顶点（相对质心，逆时针） */
  vertices: PolyVertex[];
  area: number;
  origArea: number;
  boundRadius: number;
  /** 原始完整食材中心在当前切块局部坐标系中的位置（保证纹理切开后无缝衔接） */
  texOriginX: number;
  texOriginY: number;
  /** 正交挤压拉伸弹簧（体积守恒） */
  squash: number;
  squashVel: number;
  squashAngle: number;
  /** 切后微侧翻展露大剖面进度 0..1（如雪媚娘翻出超大草莓心！） */
  tipReveal: number;
  tipRevealTarget: number;
  /** 弹性参数 */
  stiffness: number;
  damping: number;
  /** 2.5D 基础厚度 */
  thickness: number;
  /** 切割闪白强度 0..1 */
  flash: number;
  /** 距离上次被切的冷却时间 */
  cutCooldown: number;
  /** 被切割的代数（0 为完整原食材） */
  generation: number;
  /** 是否为主体 */
  isMainBody: boolean;
  /** 是否已被切过 */
  hasBeenCut: boolean;
  /** 表情状态 */
  mood: FaceMood;
  moodTimer: number;
  blinkTimer: number;
  /** 是否正在飞入出餐盘 */
  serving: boolean;
  serveT: number;
  serveStartX: number;
  serveStartY: number;
  serveStartScale: number;
  serveTargetX: number;
  serveTargetY: number;
  removing: boolean;
  alpha: number;
  isTitleDemo?: boolean;
  breathPhase: number;
  /** 切开溏心蛋后是否已放出蛋黄流心 */
  oozeTriggered?: boolean;
  /** 🧊 冰冻硬壳剩余敲击次数（0 表示无冰壳/已破冰；>0 时滑切会弹刀，需先连点敲碎） */
  iceHp: number;
  iceMaxHp: number;
  /** 敲冰/弹刀瞬间冰壳闪烁强度 0..1 */
  iceFlash: number;
  /** 👑 金边 VIP 精准单标记（不画虚线，但切够刀数后需立刻停刀！） */
  isVip: boolean;
  /** 游走河豚绕圈相位 */
  stalkPhase: number;
}

export interface DishGroup {
  id: number;
  recipeId: FoodId;
  cutsDone: number;
  requiredCuts: number;
  /** 特色刀工暴击次数（完美均分 / 豆腐花刀 / 流心 / 拉丝 / 刺身均切） */
  craftBonusCount: number;
  /** 记录已切角度，用于判定豆腐/果冻的“十字花刀” */
  cutAngles: number[];
  patience: number;
  maxPatience: number;
  state: 'entering' | 'active' | 'finishing' | 'served' | 'expired' | 'disarmed';
  finishDelay: number;
  isBoss: boolean;
  isHazard: boolean;
  /** 👑 金边 VIP 精准刀数订单 */
  isVip: boolean;
  /** VIP 切够后的一小段防同一刀尾端误判保护（秒） */
  vipGraceTimer: number;
  /** 游走河豚是否主动贴近食材 */
  hazardStalk: boolean;
  /** 是否为贴板连切型订单（面团/寿司卷/黄瓜） */
  isStrip?: boolean;
  /** 是否为独占砧板 C 位的限时特供连切挑战（如手打乌冬面） */
  isSpecialOrder?: boolean;
  inkTimer: number;
  pieceCount: number;
}

/** 切出的单根 Q 弹软体乌冬面条节点（相对 strip 中心的世界偏移） */
export interface NoodleNode {
  x: number;
  y: number;
  vx: number;
  vy: number;
}

/** 从手打面皮上切下的一根柔软弹性粗乌冬面 */
export interface NoodleStrand {
  id: number;
  nodes: NoodleNode[];
  /** 目标整齐排列的 X 坐标（世界系） */
  targetX: number;
  baseY: number;
  length: number;
  thickness: number;
  /** 微弯波浪相位 */
  phase: number;
  curlSign: 1 | -1;
  /** 切下瞬间弹跳高度 */
  z: number;
  vz: number;
  /** 上菜飞盘插值 */
  serveStartX: number;
  serveStartY: number;
}

/** 从寿司卷 / 小黄瓜上切下的一片微微侧倒圆段（多米诺骨牌斜叠排开！） */
export interface CutDiscPiece {
  id: number;
  kind: 'sushi' | 'cucumber';
  x: number;
  y: number;
  targetX: number;
  targetY: number;
  z: number;
  vz: number;
  rx: number;
  ry: number;
  thick: number;
  /** 微侧翻露大剖面的倾角进度 0..1 */
  tilt: number;
  rot: number;
  squash: number;
  squashVel: number;
  seedOffset: number;
  serveStartX: number;
  serveStartY: number;
}

/** 贴板连切型食材实体（支持快速连点剁切 + 来回滑切双操作，切完整齐排开不散飞！） */
export interface PrepStrip {
  id: number;
  groupId: number;
  recipeId: FoodId;
  kind: StripKind;
  x: number;
  y: number;
  z: number;
  vz: number;
  angle: number;
  /** 展开后总宽/总高 */
  fullWidth: number;
  fullHeight: number;
  thickness: number;
  /** 拍扁阶段（乌冬面团先拍 2 下压扁成面皮） */
  patNeeded: number;
  patDone: number;
  /** 0 = 圆鼓胖面团，1 = 展开宽阔手打面皮（弹簧驱动！） */
  flatten: number;
  flattenVel: number;
  /** 规定切割刀数与当前已切刀数 */
  totalCuts: number;
  cutsDone: number;
  /** 剩余未切主体左缘推进比例 0..1 */
  cutRatio: number;
  cutRatioVisual: number;
  /** Q 弹挤压与颤动弹簧 */
  squash: number;
  squashVel: number;
  wobbleX: number;
  wobbleVx: number;
  wobbleY: number;
  wobbleVy: number;
  flash: number;
  /** 最近一次落刀的高光闪痕残留 0..1 */
  cutFlash: number;
  lastCutWorldX: number;
  cutCooldown: number;
  breathPhase: number;
  isVip: boolean;
  isSpecialOrder: boolean;
  /** 切下的 Q 弹粗乌冬面条列表 */
  noodles: NoodleStrand[];
  /** 切下的寿司段 / 黄瓜圆片列表 */
  slices: CutDiscPiece[];
  /** 上菜/退场状态 */
  serving: boolean;
  serveT: number;
  serveStartX: number;
  serveStartY: number;
  serveTargetX: number;
  serveTargetY: number;
  removing: boolean;
  alpha: number;
}

/** 助手推木盘递菜动画 */
export interface DeliveryHand {
  id: number;
  fromSide: 'left' | 'right' | 'top';
  targetX: number;
  targetY: number;
  progress: number;
  duration: number;
  released: boolean;
  recipeId: FoodId;
}

/** 留在砧板上的可擦除章鱼墨汁 */
export interface InkBlot {
  id: number;
  x: number;
  y: number;
  radius: number;
  alpha: number;
  maxLife: number;
  life: number;
  seed: number;
  blobs: Array<{ dx: number; dy: number; r: number }>;
}

/** 在砧板上缓慢流淌扩散的浓稠液洼（溏心蛋黄、琥珀焦糖、西瓜汁） */
export interface OozePuddle {
  id: number;
  x: number;
  y: number;
  radius: number;
  targetRadius: number;
  viscosity: number;
  color: string;
  highlight: string;
  edgeColor: string;
  alpha: number;
  life: number;
  maxLife: number;
  lobes: Array<{ angle: number; reach: number; spread: number }>;
  /** 被刀划过时的涟漪抖动 */
  ripple: number;
}

/** 切开芝士烤年糕后在两半切口间实时拉伸并绷断的弹性芝士丝！ */
export interface CheeseStrand {
  id: number;
  pieceAId: number;
  pieceBId: number;
  localAx: number;
  localAy: number;
  localBx: number;
  localBy: number;
  color: string;
  baseWidth: number;
  maxLen: number;
  sag: number;
  snapped: boolean;
  /** 绷断后两头迅速弹回的进度 0..1 */
  snapT: number;
  lastAx: number;
  lastAy: number;
  lastBx: number;
  lastBy: number;
}

/** 已经摆在右上角陶瓷盘里的迷你战利品 */
export interface PlatedGarnish {
  x: number;
  y: number;
  r: number;
  color: string;
  accent: string;
  angle: number;
  scale: number;
}

export interface GameSettings {
  sfx: boolean;
  bgm: boolean;
  vibe: boolean;
  showBlade: boolean;
  reducedShake: boolean;
  knifeId: KnifeId;
}

export interface SaveData {
  bestScore: number;
  bestDishes: number;
  bestCombo: number;
  /** 已解锁/最高到达的营业天数 */
  currentDay: number;
  bestDay: number;
  totalSlices: number;
  /** 局内免费道具库存（新号每样送 1 次体验，用完后看激励广告免费领） */
  props: PropInventory;
  /** 累计激励广告埋点统计 */
  adStats?: AdStatsMap;
  discoveredFoods: FoodId[];
  settings: GameSettings;
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  day: number;
  dayTitle: string;
  daySubtitle: string;
  nextDayHint: string;
  targetDishes: number;
  stageDishes: number;
  isRushHour: boolean;
  freezeTimer: number;
  reviveUsed: number;
  maxRevives: number;
  /** 本关连败次数（≥1 时提供“免费试用狂热金刀开局”激励广告按钮） */
  failStreak: number;
  props: PropInventory;
  /** 智能危机高亮（提醒玩家最合适的救命道具） */
  urgentProps: Record<PropId, boolean>;
  score: number;
  stageScore: number;
  bestScore: number;
  bestDay: number;
  isNewBest: boolean;
  dishes: number;
  slices: number;
  combo: number;
  maxCombo: number;
  perfectCount: number;
  lives: number;
  maxLives: number;
  fever: number;
  feverActive: boolean;
  boss: {
    name: string;
    ratio: number;
    cutsLeft: number;
    timeLeft: number;
    icon?: string;
    accent?: 'boss' | 'noodle';
    actionHint?: string;
  } | null;
}
