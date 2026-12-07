/**
 * 游戏核心类型定义与全局常量
 */

export type GameMode = 'classic' | 'zen';

export type GamePhase = 'title' | 'playing' | 'paused' | 'gameover';

export type FoodId =
  | 'octopus'
  | 'strawberry_jelly'
  | 'salmon'
  | 'tofu'
  | 'daifuku'
  | 'tamago'
  | 'shrimp'
  | 'watermelon'
  | 'matcha_pudding'
  | 'boss_octopus'
  | 'puffer_bomb';

export type KnifeId = 'hinoki' | 'sakura' | 'jade' | 'gold';

export type SoundMaterial = 'squish' | 'jelly' | 'firm' | 'crisp' | 'wet' | 'bomb';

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
  traySpawn: {
    x: -36,
    y: 268,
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
  boardDrag: 4.8,
  angDrag: 5.4,
  minSliceArea: 260,
  pieceSliceCooldown: 0.095,
  maxActivePieces: 46,
  feverMax: 100,
  feverDuration: 8.5,
  wipeEveryDishes: 6,
  bossEveryDishes: 8,
  maxLives: 3,
} as const;

/**
 * 食材推荐切线（相对原始食材局部坐标，归一化到半径/宽高比例）
 */
export interface GuideLineDef {
  ax: number;
  ay: number;
  bx: number;
  by: number;
}

export interface FoodPalette {
  outer: string;
  outerDark: string;
  outerLight: string;
  side: string;
  inner: string;
  innerEdge: string;
  innerAccent: string;
  juice: string;
  juiceLight: string;
  specular: string;
  translucent?: number;
}

export interface FoodRecipe {
  id: FoodId;
  name: string;
  tag: string;
  description: string;
  sound: SoundMaterial;
  shape: 'circle' | 'roundedRect' | 'capsule' | 'oval' | 'dome';
  rx: number;
  ry: number;
  cornerRadius?: number;
  thickness: number;
  /** 弹性刚度（越小越软越慢晃） */
  stiffness: number;
  /** 阻尼（越小晃越久越 Q 弹） */
  damping: number;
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
  /** 是否为章鱼类（带可切断多节触手与动态眼睛） */
  isOctopus?: boolean;
  tentacleCount?: number;
  tentacleLength?: number;
  isBoss?: boolean;
  isHazard?: boolean;
  palette: FoodPalette;
  guides: GuideLineDef[];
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
  /** 节点列表（世界坐标，方便丝滑 Verlet/Spring 波动） */
  nodes: TentacleNode[];
  /** 切离后的冷却，允许继续把断腿再切段！ */
  cutCooldown: number;
  /** 垂直高度弹跳 */
  z: number;
  vz: number;
  /** 颜色覆盖 */
  color: string;
  colorDark: string;
  innerColor: string;
  /** 是否正在飞向出餐盘 */
  serving: boolean;
  serveT: number;
  serveStartX: number;
  serveStartY: number;
  /** 所属菜品组 ID */
  groupId: number;
  /** 离体后逐渐退场计时 */
  alpha: number;
  /** 是否属于被切出的残段（末端显示雪白圆切面） */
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
  /** 垂直高度（模拟落地弹跳与切飞立体感） */
  z: number;
  vz: number;
  angle: number;
  angularVel: number;
  /** 多边形顶点（相对质心，逆时针） */
  vertices: PolyVertex[];
  area: number;
  origArea: number;
  /** 近似外接半径 */
  boundRadius: number;
  /** 原始完整食材中心在当前切块局部坐标系中的位置（保证纹理切开后无缝衔接！） */
  texOriginX: number;
  texOriginY: number;
  /** 正交挤压拉伸弹簧（体积守恒） */
  squash: number;
  squashVel: number;
  squashAngle: number;
  /** 弹性参数 */
  stiffness: number;
  damping: number;
  /** 2.5D 厚度 */
  thickness: number;
  /** 切割闪白强度 0..1 */
  flash: number;
  /** 距离上次被切的冷却时间（防单次滑动连续误切同一块） */
  cutCooldown: number;
  /** 被切割的代数（0 为完整原食材） */
  generation: number;
  /** 是否为主体（承载表情眼睛与推荐切线） */
  isMainBody: boolean;
  /** 是否已被切过（决定是否显示完整章鱼触手/完整外环） */
  hasBeenCut: boolean;
  /** 表情状态 */
  mood: FaceMood;
  moodTimer: number;
  blinkTimer: number;
  /** 推荐切线是否已被完美命中 */
  guideHitFlags: boolean[];
  /** 是否正在飞入出餐盘 */
  serving: boolean;
  serveT: number;
  serveStartX: number;
  serveStartY: number;
  serveStartScale: number;
  serveTargetX: number;
  serveTargetY: number;
  /** 退场/淡出 */
  removing: boolean;
  alpha: number;
  /** 标题页展示用的章鱼标记 */
  isTitleDemo?: boolean;
  /** 呼吸动画相位 */
  breathPhase: number;
}

export interface DishGroup {
  id: number;
  recipeId: FoodId;
  cutsDone: number;
  requiredCuts: number;
  perfectCuts: number;
  patience: number;
  maxPatience: number;
  state: 'entering' | 'active' | 'finishing' | 'served' | 'expired' | 'disarmed';
  /** 切达标后留出一点额外“再狂切几刀”的爽感窗口 */
  finishDelay: number;
  isBoss: boolean;
  isHazard: boolean;
  /** 喷墨冷却（仅章鱼） */
  inkTimer: number;
  /** 已被切出的总碎块数 */
  pieceCount: number;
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

/** 留在屏幕/砧板上的可擦除章鱼墨汁 */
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
  totalSlices: number;
  discoveredFoods: FoodId[];
  settings: GameSettings;
}

export interface HudSnapshot {
  phase: GamePhase;
  mode: GameMode;
  score: number;
  bestScore: number;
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
    timeLeft: number;
  } | null;
}
