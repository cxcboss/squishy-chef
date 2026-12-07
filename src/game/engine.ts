import {
  PHYSICS,
  WORLD,
  type DeliveryHand,
  type DishGroup,
  type FoodId,
  type GameMode,
  type GamePhase,
  type GameSettings,
  type HudSnapshot,
  type KnifeId,
  type PlatedGarnish,
  type PrepStrip,
  type PropId,
  type SaveData,
  type SlicePiece,
  type Tentacle,
  type Vec2,
} from './types';
import { clamp, pointToSegmentDist, randRange, undirectedAngleDiff } from './math';
import { pointInPolygon } from './polygon';
import { FOOD_RECIPES, KNIFE_SKINS, pickNextFood } from './recipes';
import { getStageConfig, type StageConfig } from './stages';
import { createEmptyAdStats, MockRewardedAdService, type AdPlacement } from './ads';
import {
  chopPrepStrip,
  createPrepStrip,
  hitTestStripPoint,
  hitTestStripSegment,
  patPrepStrip,
  resetStripIds,
  startStripServe,
  stepPrepStripPhysics,
} from './strips';
import {
  applyBladeIndent,
  applyJiggleImpulse,
  applyRadialBounce,
  createFoodEntities,
  resetEntityIds,
  resolvePieceCollisions,
  stepHazardStalker,
  stepPiecePhysics,
  stepTentaclePhysics,
  trySlicePiece,
  trySliceTentacle,
  worldToPieceLocal,
} from './entities';
import { EffectsManager } from './effects';
import { SoundEngine } from './audio';
import { buildProceduralTextures, type ProceduralTextures } from './textures';
import { GameRenderer } from './renderer';

const SAVE_KEY = 'squishy_chef_save_v3';
const MAX_REVIVES_PER_STAGE = 2;

/** 适合作为金边 VIP 精准刀数订单的食材（清晰好数、不让人抓狂） */
const VIP_ELIGIBLE_FOODS: readonly FoodId[] = [
  'daifuku',
  'onsen_egg',
  'cheese_mochi',
  'sakura_raindrop',
  'strawberry_jelly',
  'matcha_pudding',
  'watermelon',
  'salmon',
  'tamago',
  'shrimp',
  'tofu',
  'sushi_roll',
  'cucumber',
];

interface ActivePointer {
  id: number;
  x: number;
  y: number;
  downX: number;
  downY: number;
  movedDist: number;
  lastTime: number;
  slicedAnything: boolean;
  /** 本次按下是否已经敲击过冰壳或拍切过连切面团（避免抬手再触发普通 poke） */
  tappedIce: boolean;
  /** 同一笔画滑切连切食材的节流时间戳（支持 Z 字来回连锯！） */
  lastStripSlashAt: number;
}

interface QueuedSlash {
  pointerId: number;
  ax: number;
  ay: number;
  bx: number;
  by: number;
  speed: number;
}

const DEFAULT_SETTINGS: GameSettings = {
  sfx: true,
  bgm: true,
  vibe: true,
  showBlade: true,
  reducedShake: false,
  knifeId: 'hinoki',
};

export function loadSaveData(): SaveData {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    if (!raw) {
      return {
        bestScore: 0,
        bestDishes: 0,
        bestCombo: 0,
        currentDay: 1,
        bestDay: 1,
        totalSlices: 0,
        // 新手首次开玩：每样救命道具白送 1 次免费体验，用完后看激励广告领取
        props: { freeze: 1, slash: 1, fever: 1 },
        adStats: createEmptyAdStats(),
        discoveredFoods: ['octopus'],
        settings: { ...DEFAULT_SETTINGS },
      };
    }
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      bestScore: parsed.bestScore ?? 0,
      bestDishes: parsed.bestDishes ?? 0,
      bestCombo: parsed.bestCombo ?? 0,
      currentDay: Math.max(1, parsed.currentDay ?? 1),
      bestDay: Math.max(1, parsed.bestDay ?? 1),
      totalSlices: parsed.totalSlices ?? 0,
      props: {
        freeze: parsed.props?.freeze ?? 1,
        slash: parsed.props?.slash ?? 1,
        fever: parsed.props?.fever ?? 1,
      },
      adStats: parsed.adStats ?? createEmptyAdStats(),
      discoveredFoods: Array.isArray(parsed.discoveredFoods)
        ? parsed.discoveredFoods
        : ['octopus'],
      settings: { ...DEFAULT_SETTINGS, ...(parsed.settings ?? {}) },
    };
  } catch {
    return {
      bestScore: 0,
      bestDishes: 0,
      bestCombo: 0,
      currentDay: 1,
      bestDay: 1,
      totalSlices: 0,
      props: { freeze: 1, slash: 1, fever: 1 },
      adStats: createEmptyAdStats(),
      discoveredFoods: ['octopus'],
      settings: { ...DEFAULT_SETTINGS },
    };
  }
}

export function writeSaveData(data: SaveData): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data));
  } catch {
    // 隐私模式下静默忽略
  }
}

export function getChefRank(score: number, dishes: number): { rank: string; badge: string } {
  if (score >= 4200 || dishes >= 24) return { rank: '传说弹弹厨神', badge: '满堂喝彩' };
  if (score >= 2500 || dishes >= 16) return { rank: '米其林三星主厨', badge: '刀工封神' };
  if (score >= 1300 || dishes >= 10) return { rank: '金牌料理达人', badge: '手起刀落' };
  if (score >= 550 || dishes >= 5) return { rank: '元气副主厨', badge: '渐入佳境' };
  return { rank: '见习切菜学徒', badge: '今日打烊' };
}

/**
 * 评定无虚线自由切割的特色刀工奖励
 */
export function evaluateCraftBonus(
  recipeId: FoodId,
  group: DishGroup,
  balanceRatio: number,
  distToOrigCenter: number,
  cutAngle: number,
  generation: number
): string | null {
  const recipe = FOOD_RECIPES[recipeId];
  if (group.state === 'finishing') return null;

  if (recipe.id === 'onsen_egg' && generation === 0 && distToOrigCenter < recipe.rx * 0.45) {
    return '爆浆流心!';
  }
  if (recipe.id === 'cheese_mochi' && generation <= 1 && balanceRatio >= 0.48) {
    return '香浓拉丝!';
  }
  if (recipe.goalKind === 'even_split' && generation === 0 && balanceRatio >= 0.68) {
    return recipe.id === 'daifuku' ? '完美露草莓!' : '完美均分!';
  }
  if (recipe.goalKind === 'burst' && generation === 0 && balanceRatio >= 0.62) {
    return '爽脆爆汁!';
  }
  if (recipe.goalKind === 'dice' && group.cutAngles.length >= 1) {
    const hasCross = group.cutAngles.some((prev) => undirectedAngleDiff(prev, cutAngle) > 0.95);
    if (hasCross && group.craftBonusCount === 0) {
      return recipe.id === 'tofu' ? '豆腐花刀!' : '十字碎晶!';
    }
  }
  if (recipe.goalKind === 'slices' && balanceRatio >= 0.56 && generation <= 1) {
    return recipe.id === 'salmon' ? '完美刺身!' : recipe.id === 'shrimp' ? '弹牙虾段!' : '匀称厚切!';
  }
  return null;
}

/**
 * 《弹弹主厨》主游戏引擎
 * - 营业闯关制（Day 1 → Day 5+）+ 禅意解压模式
 * - 三大挑战机制：🧊 冰冻硬壳、👑 金边 VIP 精准刀数、🐡 贴身游走河豚 + 🔥 爆单高峰 + 压轴 BOSS
 * - 三大救命道具（冰镇急冻 / 厨神一闪 / 狂热金刀）+ 临门一脚复活 + 开局金刀试用（接入 AdService）
 */
export class SquishyChefEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer = new GameRenderer();
  private effects = new EffectsManager();
  private textures: ProceduralTextures;
  public sound = new SoundEngine();
  public ads: MockRewardedAdService;

  private viewW = 430;
  private viewH = 760;
  private scale = 1;
  private offsetX = 0;
  private offsetY = 0;

  private rafId = 0;
  private lastFrameMs = 0;
  private accumulator = 0;
  private simTime = 0;
  private hitStopTimer = 0;

  private phase: GamePhase = 'title';
  private mode: GameMode = 'classic';
  private stageConfig: StageConfig = getStageConfig(1);
  private stageDishes = 0;
  private stageSpawnedNormal = 0;
  private noodleSpawnedInStage = false;
  private bossSpawnedInStage = false;
  private isRushHour = false;
  private rushAnnounced = false;
  private reviveUsed = 0;
  private failStreak = 0;
  private freezeTimer = 0;
  private snowAccum = 0;
  private adPending = false;
  private lastDeflectAt = 0;

  private score = 0;
  private stageStartScore = 0;
  private isNewBest = false;
  private dishes = 0;
  private slices = 0;
  private combo = 0;
  private maxCombo = 0;
  private comboTimer = 0;
  private perfectCount = 0;
  private lives: number = PHYSICS.maxLives;
  private fever = 0;
  private feverActive = false;
  private feverTimer = 0;

  private nextGroupId = 1;
  private nextHandId = 1;
  private spawnTimer = 0;
  private lastSpawnedFood: FoodId | null = null;
  private nextFoodId: FoodId = 'octopus';
  private dishesSinceWipe = 0;
  private hazardCooldown = 2;

  private pieces: SlicePiece[] = [];
  private tentacles: Tentacle[] = [];
  private strips: PrepStrip[] = [];
  private groups = new Map<number, DishGroup>();
  private hands: DeliveryHand[] = [];
  private garnishes: PlatedGarnish[] = [];
  private servePlatePop = 0;

  private trauma = 0;
  private shakeClock = 0;
  private damageFlash = 0;

  private pointers = new Map<number, ActivePointer>();
  private slashQueue: QueuedSlash[] = [];
  private hoverWorld: Vec2 | null = null;
  private activeBlade = {
    x: 215,
    y: 420,
    angle: -0.4,
    speed: 0,
    visible: false,
    chopDip: 0,
    hideTimer: 0,
    stainColor: '#ff8a84',
    stainAlpha: 0,
  };

  public save: SaveData;
  private onHudChange: (snap: HudSnapshot) => void;
  private hudDirty = true;
  private lastHudPush = 0;

  constructor(canvas: HTMLCanvasElement, onHudChange: (snap: HudSnapshot) => void) {
    this.canvas = canvas;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('浏览器不支持 Canvas 2D');
    this.ctx = ctx;
    this.onHudChange = onHudChange;
    this.textures = buildProceduralTextures();
    this.save = loadSaveData();
    this.stageConfig = getStageConfig(this.save.currentDay);
    this.ads = new MockRewardedAdService(this.save.adStats, (stats) => {
      this.save.adStats = stats;
      writeSaveData(this.save);
    });
    this.applySettingsToSound();

    this.resize();
    this.bindEvents();
    this.setupTitleScene();
    this.emitHud(true);

    // 调试与自动化验证钩子
    (window as unknown as { __squishyChef?: unknown }).__squishyChef = {
      getState: () => ({
        phase: this.phase,
        mode: this.mode,
        day: this.stageConfig.day,
        stageDishes: this.stageDishes,
        targetDishes: this.stageConfig.targetDishes,
        isRushHour: this.isRushHour,
        freezeTimer: this.freezeTimer,
        reviveUsed: this.reviveUsed,
        props: { ...this.save.props },
        score: this.score,
        dishes: this.dishes,
        slices: this.slices,
        combo: this.combo,
        lives: this.lives,
        fever: this.fever,
        feverActive: this.feverActive,
        pieces: this.pieces.map((p) => ({
          id: p.id,
          recipeId: p.recipeId,
          x: p.x,
          y: p.y,
          area: p.area,
          generation: p.generation,
          isMainBody: p.isMainBody,
          serving: p.serving,
          removing: p.removing,
          iceHp: p.iceHp,
          isVip: p.isVip,
        })),
        tentacles: this.tentacles.length,
        strips: this.strips.map((s) => ({
          id: s.id,
          recipeId: s.recipeId,
          kind: s.kind,
          x: s.x,
          y: s.y,
          patDone: s.patDone,
          patNeeded: s.patNeeded,
          flatten: s.flatten,
          cutsDone: s.cutsDone,
          totalCuts: s.totalCuts,
          noodles: s.noodles.length,
          slices: s.slices.length,
          isVip: s.isVip,
          isSpecialOrder: s.isSpecialOrder,
          serving: s.serving,
        })),
        oozePuddles: this.effects.oozePuddles.length,
        cheeseStrands: this.effects.cheeseStrands.length,
        inkBlots: this.effects.inkBlots.length,
        megaSlashLife: this.effects.megaSlashLife,
        viewport: { scale: this.scale, offsetX: this.offsetX, offsetY: this.offsetY },
      }),
      getAdStats: () => this.ads.getStats(),
      setAdDuration: (ms: number) => {
        this.ads.durationMs = ms;
      },
      worldToClient: (wx: number, wy: number) => ({
        x: this.offsetX + wx * this.scale,
        y: this.offsetY + wy * this.scale,
      }),
      startDay: (day: number) => {
        this.startStage(day, false, false);
      },
      spawnFood: (
        id: FoodId,
        x?: number,
        y?: number,
        opts?: {
          iceHits?: number;
          isVip?: boolean;
          requiredCuts?: number;
          stalk?: boolean;
          isSpecialOrder?: boolean;
          preFlattened?: boolean;
          patience?: number;
        }
      ) => {
        this.spawnDishNow(id, x, y, 0, 0, 12, 0, opts);
      },
      setStageProgress: (done: number) => {
        this.stageDishes = done;
        this.stageSpawnedNormal = done;
        this.checkRushHour();
        this.hudDirty = true;
        this.emitHud(true);
      },
      clearBoard: () => {
        this.resetWorldObjects();
        this.spawnTimer = 999;
      },
      setProps: (freeze: number, slash: number, fever: number) => {
        this.save.props = { freeze, slash, fever };
        this.emitHud(true);
      },
      triggerReviveModal: () => {
        this.lives = 0;
        this.phase = 'revive';
        this.emitHud(true);
      },
      triggerStageClear: () => this.enterStageClear(),
      triggerFever: () => this.activateFever(12),
      triggerFreeze: () => this.applyFreeze(10),
      triggerMegaSlash: () => this.applyMegaSlash(),
      triggerWipe: () => this.triggerManualWipe(),
      spawnInk: () => this.effects.spawnInkBlot(318, 535),
      triggerGameOver: () => this.enterGameOver(),
    };
  }

  public startLoop(): void {
    if (this.rafId) return;
    this.lastFrameMs = performance.now();
    const tick = (now: number) => {
      const rawDt = (now - this.lastFrameMs) / 1000;
      this.lastFrameMs = now;
      const frameDt = clamp(rawDt, 0, PHYSICS.maxFrameDt);

      this.updateFrame(frameDt);
      this.renderFrame();

      this.rafId = requestAnimationFrame(tick);
    };
    this.rafId = requestAnimationFrame(tick);
  }

  public dispose(): void {
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.sound.dispose();
  }

  public setMode(mode: GameMode): void {
    this.mode = mode;
    this.sound.playClick();
    this.emitHud(true);
  }

  public getMode(): GameMode {
    return this.mode;
  }

  public getPhase(): GamePhase {
    return this.phase;
  }

  public selectDay(day: number): void {
    const safe = clamp(Math.floor(day), 1, Math.max(1, this.save.bestDay));
    this.save.currentDay = safe;
    this.stageConfig = getStageConfig(safe);
    writeSaveData(this.save);
    this.sound.playClick();
    this.emitHud(true);
  }

  public updateSettings(patch: Partial<GameSettings>): void {
    this.save.settings = { ...this.save.settings, ...patch };
    this.applySettingsToSound();
    writeSaveData(this.save);
  }

  public setKnife(knifeId: KnifeId): void {
    this.updateSettings({ knifeId });
    this.sound.playClick();
  }

  private applySettingsToSound(): void {
    this.sound.setOptions({
      sfx: this.save.settings.sfx,
      bgm: this.save.settings.bgm,
      vibe: this.save.settings.vibe,
    });
  }

  public setupTitleScene(): void {
    this.phase = 'title';
    this.stageConfig = getStageConfig(this.save.currentDay);
    this.sound.setMusicState(false, false);
    this.resetWorldObjects();
    this.feverActive = false;
    this.fever = 0;
    this.freezeTimer = 0;
    this.isRushHour = false;
    this.damageFlash = 0;
    this.trauma = 0;

    const gid = this.nextGroupId++;
    const cx = WORLD.board.x + WORLD.board.w * 0.5;
    const cy = WORLD.board.y + WORLD.board.h * 0.5;
    const { piece, tentacles } = createFoodEntities('octopus', gid, cx, cy, {
      z: 34,
      vz: 0,
      angle: 0,
      isTitleDemo: true,
    });
    this.pieces.push(piece);
    this.tentacles.push(...tentacles);
    this.groups.set(gid, {
      id: gid,
      recipeId: 'octopus',
      cutsDone: 0,
      requiredCuts: 1,
      craftBonusCount: 0,
      cutAngles: [],
      patience: 9999,
      maxPatience: 9999,
      state: 'active',
      finishDelay: 0,
      isBoss: false,
      isHazard: false,
      isVip: false,
      vipGraceTimer: 0,
      hazardStalk: false,
      inkTimer: 999,
      pieceCount: 1,
    });
    this.emitHud(true);
  }

  /**
   * 启动营业闯关的指定天数（或禅意模式）
   */
  public startNewGame(mode?: GameMode, keepDemoSlices = false): void {
    if (mode) this.mode = mode;
    if (this.mode === 'zen') {
      this.startZenMode(keepDemoSlices);
      return;
    }
    this.score = 0;
    this.dishes = 0;
    this.slices = 0;
    this.maxCombo = 0;
    this.perfectCount = 0;
    this.isNewBest = false;
    this.startStage(this.save.currentDay, keepDemoSlices, false);
  }

  public startNextDay(): void {
    const nextDay = this.stageConfig.day + 1;
    this.save.currentDay = nextDay;
    if (nextDay > this.save.bestDay) this.save.bestDay = nextDay;
    writeSaveData(this.save);
    this.failStreak = 0;
    this.startStage(nextDay, false, false);
  }

  public retryCurrentDay(withStarterFever = false): void {
    this.score = this.stageStartScore;
    this.startStage(this.stageConfig.day, false, withStarterFever);
  }

  /**
   * 失败后点击「免费试用狂热金刀重战」激励视频入口
   */
  public async requestStarterFeverRetry(): Promise<void> {
    if (this.adPending) return;
    this.sound.unlock();
    this.sound.playClick();
    this.adPending = true;
    const res = await this.ads.showRewardedAd('starter_fever', '开局试用【狂热金刀 10s】');
    this.adPending = false;
    if (res.rewarded) {
      this.retryCurrentDay(true);
    }
  }

  private startStage(day: number, keepDemoSlices: boolean, starterFever: boolean): void {
    this.sound.unlock();
    this.mode = 'classic';
    this.phase = 'playing';
    this.stageConfig = getStageConfig(day);
    this.stageStartScore = this.score;
    this.stageDishes = 0;
    this.stageSpawnedNormal = 0;
    this.noodleSpawnedInStage = false;
    this.bossSpawnedInStage = false;
    this.isRushHour = false;
    this.rushAnnounced = false;
    this.reviveUsed = 0;
    this.freezeTimer = 0;
    this.combo = 0;
    this.comboTimer = 0;
    this.lives = PHYSICS.maxLives;
    this.fever = 0;
    this.feverActive = false;
    this.feverTimer = 0;
    this.dishesSinceWipe = 0;
    this.hazardCooldown = day === 2 ? 1 : 2;
    this.lastSpawnedFood = null;
    this.damageFlash = 0;
    this.garnishes.length = 0;

    if (!keepDemoSlices) {
      this.resetWorldObjects();
      this.nextFoodId = this.pickStageFood(0);
      this.spawnTimer = 0.25;
    } else {
      this.nextFoodId = this.pickStageFood(1);
      this.spawnTimer = 0.5;
      this.slices = 1;
      this.score += 30;
      this.combo = 1;
      this.comboTimer = 2.4;
    }

    this.sound.setMusicState(true, false);
    this.effects.spawnText(
      WORLD.width * 0.5,
      235,
      `Day ${this.stageConfig.day} · ${this.stageConfig.title}`,
      '#fff8e1',
      24,
      this.stageConfig.subtitle
    );

    if (starterFever) {
      this.activateFever(10, '免费金刀已装备！');
    }

    this.emitHud(true);
  }

  private startZenMode(keepDemoSlices: boolean): void {
    this.sound.unlock();
    this.mode = 'zen';
    this.phase = 'playing';
    this.score = 0;
    this.isNewBest = false;
    this.dishes = 0;
    this.stageDishes = 0;
    this.slices = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.comboTimer = 0;
    this.perfectCount = 0;
    this.lives = PHYSICS.maxLives;
    this.fever = 0;
    this.feverActive = false;
    this.feverTimer = 0;
    this.freezeTimer = 0;
    this.isRushHour = false;
    this.dishesSinceWipe = 0;
    this.lastSpawnedFood = null;
    this.damageFlash = 0;
    this.garnishes.length = 0;

    if (!keepDemoSlices) {
      this.resetWorldObjects();
      this.nextFoodId = 'octopus';
      this.spawnTimer = 0.2;
    } else {
      this.nextFoodId = 'onsen_egg';
      this.spawnTimer = 0.48;
      this.slices = 1;
      this.score = 30;
      this.combo = 1;
      this.comboTimer = 2.4;
    }
    this.sound.setMusicState(true, false);
    this.emitHud(true);
  }

  private pickStageFood(index: number): FoodId {
    const scripted = this.stageConfig.scriptedFoods;
    if (scripted && index < scripted.length) {
      return scripted[index];
    }
    return pickNextFood(index + this.stageConfig.allowedUnlockDish, this.lastSpawnedFood);
  }

  /**
   * 使用底部 3 大救命道具：有免费库存直接扣用，库存为 0 时触发激励视频广告！
   */
  public async useProp(propId: PropId): Promise<boolean> {
    if (this.phase !== 'playing' || this.mode !== 'classic' || this.adPending) return false;
    this.sound.unlock();

    if (this.save.props[propId] > 0) {
      this.save.props[propId]--;
      writeSaveData(this.save);
      this.executePropEffect(propId);
      this.emitHud(true);
      return true;
    }

    // 库存为 0 → 暂停游戏并调用 AdService 激励视频
    const placementMap: Record<PropId, { placement: AdPlacement; title: string }> = {
      freeze: { placement: 'prop_freeze', title: '领取【冰镇急冻 10s】' },
      slash: { placement: 'prop_slash', title: '释放【厨神一闪清屏】' },
      fever: { placement: 'prop_fever', title: '激活【狂热金刀 12s】' },
    };
    const meta = placementMap[propId];
    this.adPending = true;
    this.sound.playClick();
    const prevPhase = this.phase;
    this.phase = 'paused';
    this.sound.setMusicState(false, false);

    const res = await this.ads.showRewardedAd(meta.placement, meta.title);
    this.adPending = false;
    this.phase = prevPhase;
    this.lastFrameMs = performance.now();
    this.sound.setMusicState(true, this.feverActive);

    if (res.rewarded) {
      this.executePropEffect(propId);
      this.emitHud(true);
      return true;
    }
    this.emitHud(true);
    return false;
  }

  private executePropEffect(propId: PropId): void {
    if (propId === 'freeze') this.applyFreeze(10);
    else if (propId === 'slash') this.applyMegaSlash();
    else if (propId === 'fever') this.activateFever(12, '金刀无敌 · 一刀破冰!');
  }

  /** ❄️ 道具 1：冰镇急冻（暂停倒计时 + 河豚与章鱼定身） */
  private applyFreeze(seconds: number): void {
    this.freezeTimer = Math.max(this.freezeTimer, seconds);
    this.sound.playFreezeCast();
    this.sound.vibrate([12, 24, 16]);
    for (const p of this.pieces) {
      const r = FOOD_RECIPES[p.recipeId];
      if (r.isHazard) {
        p.vx *= 0.1;
        p.vy *= 0.1;
      }
    }
    this.effects.spawnText(
      WORLD.width * 0.5,
      214,
      `❄️ 冰镇急冻 ${Math.round(seconds)}s!`,
      '#90e0ef',
      24,
      '倒计时暂停 · 河豚定身'
    );
    this.hudDirty = true;
  }

  /** ⚡ 道具 2：厨神一闪（全屏斩击，完美出餐全部普通菜 + 弹飞河豚 + 擦净黑墨液洼 + 重创 BOSS） */
  private applyMegaSlash(): void {
    this.sound.playMegaSlash();
    this.sound.vibrate([22, 20, 35]);
    this.effects.triggerMegaSlash();
    this.effects.clearStains();
    this.effects.inkBlots.length = 0;
    this.effects.oozePuddles.length = 0;
    this.addTrauma(0.68);
    this.triggerHitStop(0.065);

    let clearedNormal = 0;
    let clearedHazards = 0;
    let totalServeBonus = 0;

    for (const g of Array.from(this.groups.values())) {
      if (g.state !== 'active' && g.state !== 'finishing') continue;

      if (g.isHazard) {
        clearedHazards++;
        g.state = 'disarmed';
        for (const p of this.pieces) {
          if (p.groupId === g.id) {
            this.effects.spawnBombBurst(p.x, p.y, true);
            p.removing = true;
            p.vz = 260;
          }
        }
        this.addScore(100);
        continue;
      }

      if (g.isBoss) {
        // 对 BOSS 造成 4 刀重创并震断 3 条触手！
        let cutT = 0;
        for (const t of this.tentacles) {
          if (t.groupId === g.id && !t.detached && cutT < 3) {
            t.detached = true;
            t.cutStart = true;
            t.vz = 220;
            cutT++;
          }
        }
        const host = this.pieces.find((p) => p.groupId === g.id && p.isMainBody);
        if (host) {
          host.mood = 'ouch';
          host.moodTimer = 0.9;
          host.flash = 1;
          applyRadialBounce(host, 1.0);
          this.effects.spawnSliceBurst(host.x, host.y, -0.5, 110, '#ff6996', '#ffd1e0', {
            craftBonus: true,
            intensity: 1.4,
          });
        }
        g.cutsDone += 4;
        this.slices += 4;
        this.addScore(220);
        if (g.cutsDone >= g.requiredCuts) {
          g.state = 'finishing';
          g.finishDelay = 0.55;
        }
        continue;
      }

      // 贴板连切型食材（乌冬面团 / 太卷寿司 / 小黄瓜）：一闪瞬间整齐全切好 + 爆手粉/脆屑 + 完美上菜！
      if (g.isStrip) {
        const strip = this.strips.find((s) => s.groupId === g.id && !s.serving && !s.removing);
        if (strip) {
          strip.patDone = strip.patNeeded;
          strip.flatten = 1;
          while (strip.cutsDone < strip.totalCuts) {
            strip.cutCooldown = 0;
            chopPrepStrip(strip, false);
          }
          const r = FOOD_RECIPES[strip.recipeId];
          this.effects.spawnSliceBurst(strip.x, strip.y, Math.PI * 0.5, strip.fullHeight, r.palette.juice, r.palette.juiceLight, {
            craftBonus: true,
            profile: r.cutEffects,
            intensity: 1.0,
          });
        }
        clearedNormal++;
        g.cutsDone = g.requiredCuts;
        g.craftBonusCount++;
        this.slices += 3;
        totalServeBonus += this.serveGroup(g, true, true);
        continue;
      }

      // 普通 & VIP 食材：破冰 + 爆汁 + 完美上菜！
      clearedNormal++;
      for (const p of this.pieces) {
        if (p.groupId === g.id) {
          if (p.iceHp > 0) {
            this.effects.spawnIceHit(p.x, p.y, true);
            p.iceHp = 0;
          }
          const r = FOOD_RECIPES[p.recipeId];
          this.effects.spawnSliceBurst(p.x, p.y, -0.55, 84, r.palette.juice, r.palette.juiceLight, {
            craftBonus: true,
            intensity: 0.9,
          });
        }
      }
      g.cutsDone = g.requiredCuts;
      g.craftBonusCount++;
      this.slices += 2;
      totalServeBonus += this.serveGroup(g, true, true);
    }

    if (totalServeBonus > 0) {
      this.effects.spawnText(
        WORLD.servePlate.x - 8,
        WORLD.servePlate.y + 38,
        `清场出餐 +${totalServeBonus}`,
        '#b2f2bb',
        18
      );
    }

    const sub =
      clearedNormal > 0 || clearedHazards > 0
        ? `秒出 ${clearedNormal} 盘${clearedHazards > 0 ? ` · 弹飞 ${clearedHazards} 河豚` : ''}`
        : '全板洁净 · 强力震慑!';
    this.effects.spawnText(WORLD.width * 0.5, 250, '⚡ 厨神一闪!', '#ffe066', 29, sub);
    this.hudDirty = true;
  }

  /**
   * 临门一脚复活（看激励视频 → 恢复 2 颗心 + 清炸弹黑墨 + 补满耐心 + 3.5s 冰镇保护！）
   */
  public async requestRevive(): Promise<void> {
    if (this.phase !== 'revive' || this.adPending) return;
    this.sound.unlock();
    this.sound.playClick();
    this.adPending = true;

    const remain = Math.max(1, this.stageConfig.targetDishes - this.stageDishes);
    const res = await this.ads.showRewardedAd('revive', `续命冲刺（仅差 ${remain} 单）`);
    this.adPending = false;

    if (!res.rewarded) return;

    this.reviveUsed++;
    this.lives = 2;
    this.phase = 'playing';
    this.lastFrameMs = performance.now();
    this.damageFlash = 0;
    this.effects.inkBlots.length = 0;

    // 立即清除全部河豚炸弹（避免刚复活留残影误导玩家），并将活跃食材耐心拉满，BOSS 加 8.5 秒！
    const clearedHazardIds = new Set<number>();
    for (const g of this.groups.values()) {
      if (g.isHazard && g.state === 'active') {
        g.state = 'disarmed';
        clearedHazardIds.add(g.id);
      } else if (g.state === 'active') {
        g.patience =
          g.isBoss || g.isSpecialOrder
            ? Math.min(g.maxPatience + 4, g.patience + 8.5)
            : g.maxPatience;
      }
    }
    if (clearedHazardIds.size > 0) {
      this.pieces = this.pieces.filter((p) => {
        if (clearedHazardIds.has(p.groupId)) {
          this.effects.spawnBombBurst(p.x, p.y, true);
          return false;
        }
        return true;
      });
    }

    this.freezeTimer = Math.max(this.freezeTimer, 3.5);
    this.sound.playFeverStart();
    this.sound.setMusicState(true, this.feverActive);
    this.effects.spawnConfetti(WORLD.width * 0.5, 340, 28);
    this.effects.spawnText(WORLD.width * 0.5, 250, '❤️ 满血复活!', '#ffe066', 28, '已清炸弹 · 3.5s 冰镇保护');
    this.emitHud(true);
  }

  public declineRevive(): void {
    if (this.phase !== 'revive') return;
    this.sound.playClick();
    this.failStreak++;
    this.enterGameOver();
  }

  public pauseGame(): void {
    if (this.phase !== 'playing') return;
    this.phase = 'paused';
    this.sound.setMusicState(false, false);
    this.sound.playClick();
    this.emitHud(true);
  }

  public resumeGame(): void {
    if (this.phase !== 'paused') return;
    this.phase = 'playing';
    this.lastFrameMs = performance.now();
    this.sound.setMusicState(true, this.feverActive);
    this.sound.playClick();
    this.emitHud(true);
  }

  public triggerManualWipe(): void {
    this.sound.unlock();
    this.effects.triggerClothWipe();
    this.sound.playWipe();
    this.sound.vibrate(12);
  }

  public spawnExtraOctopus(): void {
    if (this.phase !== 'playing') return;
    this.sound.unlock();
    const activeCount = Array.from(this.groups.values()).filter(
      (g) => g.state === 'active' || g.state === 'entering'
    ).length;
    if (activeCount >= 3) {
      const oldest = Array.from(this.groups.values()).find((g) => g.state === 'active');
      if (oldest) this.serveGroup(oldest, false);
    }
    this.spawnDishWithHand('octopus');
  }

  private resetWorldObjects(): void {
    resetEntityIds();
    resetStripIds();
    this.pieces.length = 0;
    this.tentacles.length = 0;
    this.strips.length = 0;
    this.groups.clear();
    this.hands.length = 0;
    this.garnishes.length = 0;
    this.slashQueue.length = 0;
    this.effects.clearAll();
    this.hitStopTimer = 0;
    this.activeBlade.stainAlpha = 0;
  }

  private markDiscovered(id: FoodId): void {
    if (!this.save.discoveredFoods.includes(id)) {
      this.save.discoveredFoods.push(id);
      writeSaveData(this.save);
    }
  }

  private bindEvents(): void {
    window.addEventListener('resize', () => this.resize());
    window.addEventListener('orientationchange', () => setTimeout(() => this.resize(), 120));

    this.canvas.addEventListener(
      'touchstart',
      (e) => {
        if (this.phase === 'playing' || this.phase === 'title') e.preventDefault();
      },
      { passive: false }
    );
    this.canvas.addEventListener(
      'touchmove',
      (e) => {
        if (this.phase === 'playing' || this.phase === 'title') e.preventDefault();
      },
      { passive: false }
    );

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.phase !== 'playing' && this.phase !== 'title') return;
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      this.sound.unlock();
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // 忽略合成事件 capture 失败
      }
      const w = this.clientToWorld(e.clientX, e.clientY);

      // 🧊 敲冰 & 🍜 贴板连切（拍面团 / 哒哒哒连点剁切）在 pointerdown 立即响应零延迟！
      const tappedIce =
        this.phase === 'playing'
          ? this.tryTapIceAt(w.x, w.y) || this.tryTapStripAt(w.x, w.y)
          : false;

      this.pointers.set(e.pointerId, {
        id: e.pointerId,
        x: w.x,
        y: w.y,
        downX: w.x,
        downY: w.y,
        movedDist: 0,
        lastTime: performance.now(),
        slicedAnything: false,
        tappedIce,
        lastStripSlashAt: tappedIce ? this.simTime : -1,
      });
      this.hoverWorld = w;
      this.activeBlade.x = w.x;
      this.activeBlade.y = w.y;
      this.activeBlade.visible = true;
      this.activeBlade.hideTimer = 0.5;
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const w = this.clientToWorld(e.clientX, e.clientY);
      this.hoverWorld = w;

      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      if (this.phase !== 'playing' && this.phase !== 'title') return;

      const now = performance.now();
      const dt = Math.max(0.004, (now - p.lastTime) / 1000);
      const dx = w.x - p.x;
      const dy = w.y - p.y;
      const segDist = Math.hypot(dx, dy);
      if (segDist < 1.5) return;

      const speed = segDist / dt;
      p.movedDist += segDist;

      const skin = KNIFE_SKINS[this.save.settings.knifeId];
      this.effects.addTrailPoint(e.pointerId, w.x, w.y, speed, skin);

      this.activeBlade.x = w.x;
      this.activeBlade.y = w.y;
      this.activeBlade.angle = Math.atan2(dy, dx);
      this.activeBlade.speed = speed;
      this.activeBlade.visible = true;
      this.activeBlade.hideTimer = 0.42;

      if (speed > 760) {
        this.sound.playWhoosh(speed);
        this.activeBlade.stainAlpha = Math.max(0, this.activeBlade.stainAlpha - dt * 1.4);
      }

      if (this.effects.rubInkAt(w.x, w.y)) {
        this.addScore(15);
      }
      this.effects.disturbOozeAt(w.x, w.y);

      if (p.movedDist >= 8) {
        this.slashQueue.push({
          pointerId: e.pointerId,
          ax: p.x,
          ay: p.y,
          bx: w.x,
          by: w.y,
          speed,
        });
      }

      for (const piece of this.pieces) {
        if (!piece.serving && !piece.removing && piece.iceHp <= 0) {
          applyBladeIndent(piece, w.x, w.y, dx / dt, dy / dt);
        }
      }

      p.x = w.x;
      p.y = w.y;
      p.lastTime = now;
    });

    const endPointer = (e: PointerEvent) => {
      const p = this.pointers.get(e.pointerId);
      if (p) {
        if (
          !p.slicedAnything &&
          !p.tappedIce &&
          p.movedDist < 14 &&
          (this.phase === 'playing' || this.phase === 'title')
        ) {
          this.handlePoke(p.x, p.y);
        }
        this.pointers.delete(e.pointerId);
      }
      if (e.pointerType !== 'mouse' && this.pointers.size === 0) {
        this.hoverWorld = null;
      }
    };

    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' || e.key === 'p' || e.key === 'P') {
        if (this.phase === 'playing') this.pauseGame();
        else if (this.phase === 'paused' && !this.adPending) this.resumeGame();
      }
    });
  }

  /**
   * 🧊 轻点/连点敲碎冰冻硬壳（立即在 pointerdown 触发，带宽松触控热区）
   */
  private tryTapIceAt(wx: number, wy: number): boolean {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i];
      if (piece.iceHp <= 0 || piece.serving || piece.removing) continue;
      const d = Math.hypot(wx - piece.x, wy - piece.y);
      if (d > piece.boundRadius + 20) continue;

      piece.iceHp--;
      piece.iceFlash = 1;
      piece.vz = Math.max(piece.vz, 95);
      applyRadialBounce(piece, 0.55);

      if (piece.iceHp <= 0) {
        this.effects.spawnIceHit(piece.x, piece.y, true);
        this.effects.spawnText(piece.x, piece.y - 30, '破冰! +25', '#90e0ef', 21);
        this.sound.playIceShatter();
        this.sound.vibrate(16);
        this.addTrauma(0.28);
        this.addScore(25);
        piece.cutCooldown = 0.04;
      } else {
        this.effects.spawnIceHit(wx, wy, false);
        this.sound.playIceClink(false);
        this.sound.vibrate(8);
        this.addTrauma(0.14);
      }
      this.hudDirty = true;
      return true;
    }
    return false;
  }

  /**
   * 🍜🍣🥒 轻点/高频连点操作贴板连切食材（拍扁面团 / 哒哒哒自动推进剁切！）
   */
  private tryTapStripAt(wx: number, wy: number): boolean {
    for (let i = this.strips.length - 1; i >= 0; i--) {
      const strip = this.strips[i];
      if (!hitTestStripPoint(strip, wx, wy, 30)) continue;
      return this.interactWithStrip(strip);
    }
    return false;
  }

  /**
   * 统一执行一次连切食材交互（拍扁面团 或 切下一根面条/一片寿司/一片黄瓜）
   * - 支持 FEVER 狂热金刀一刀双切（极速连斩超爽！）
   * - 支持 VIP 精准段数过切判定（带 0.28s 防误判宽限）
   */
  private interactWithStrip(strip: PrepStrip): boolean {
    const group = this.groups.get(strip.groupId);
    if (!group || group.state === 'served' || group.state === 'expired') return false;
    const recipe = FOOD_RECIPES[strip.recipeId];

    // 阶段 ①：乌冬面团先拍扁 2 下展开成手打面皮（滑切也宽容帮忙拍 1 下，绝不卡死！）
    if (strip.patDone < strip.patNeeded) {
      // 冷却中返回 false，避免 pointerdown 误置 lastStripSlashAt 而吞掉紧随其后的滑切
      if (strip.cutCooldown > 0) return false;
      const res = patPrepStrip(strip);
      this.sound.playDoughPat(res.patDone);
      this.sound.vibrate(res.justFlattened ? 14 : 8);
      this.addTrauma(res.justFlattened ? 0.22 : 0.12);
      this.effects.spawnPokeRipple(strip.x, strip.y, '#fff8e8');
      this.effects.spawnSliceBurst(strip.x, strip.y, 0, 88, '#fffaf0', '#ffffff', {
        profile: recipe.cutEffects,
        intensity: res.justFlattened ? 0.95 : 0.55,
      });
      this.addScore(15);
      if (res.justFlattened) {
        this.effects.spawnText(
          strip.x,
          strip.y - strip.fullHeight * 0.5 - 18,
          `面皮展开! 快切 ${strip.totalCuts} 条!`,
          '#ffe066',
          19
        );
      } else {
        this.effects.spawnText(
          strip.x,
          strip.y - 44,
          `噗叽! 再拍 ${res.patNeeded - res.patDone} 下`,
          '#fff6dc',
          17
        );
      }
      this.hudDirty = true;
      return true;
    }

    // 阶段 ②：已完成状态下检查 VIP 过切
    if (group.state === 'finishing') {
      if (group.isVip && !this.feverActive && group.vipGraceTimer <= 0) {
        this.handleStripVipOvercut(strip, group);
        return true;
      }
      return false;
    }

    // FEVER 狂热金刀下，普通/特供连切一刀顶 2 刀（VIP 单保持单刀精准，防止失控！）
    const repeat = this.feverActive && !group.isVip ? 2 : 1;
    let didChop = false;

    for (let rIdx = 0; rIdx < repeat; rIdx++) {
      if (rIdx > 0) strip.cutCooldown = 0;
      const hit = chopPrepStrip(strip, false);
      if (!hit) break;
      didChop = true;

      // 主厨刀瞬移到落刀处干脆下压 + 沾染对应面粉/清汁！
      const cutX = hit.cutX;
      const cutY = hit.cutY;
      this.activeBlade.x = cutX;
      this.activeBlade.y = cutY;
      this.activeBlade.angle = -Math.PI * 0.46 + randRange(-0.08, 0.08);
      this.activeBlade.chopDip = 1;
      this.activeBlade.visible = true;
      this.activeBlade.hideTimer = 0.44;
      this.activeBlade.stainColor = recipe.palette.juice;
      this.activeBlade.stainAlpha = strip.kind === 'udon' ? 0.55 : 0.72;

      this.slices++;
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
      if (this.combo > this.save.bestCombo) this.save.bestCombo = this.combo;
      this.comboTimer = this.feverActive ? 2.8 : 2.15;

      const comboMult = 1 + Math.min(12, Math.floor(this.combo / 3)) * 0.2;
      const feverMult = this.feverActive ? 3 : 1;
      const earned = Math.round(recipe.slicePoints * comboMult * feverMult);
      this.addScore(earned);

      if (!this.feverActive && this.mode === 'classic') {
        this.fever = Math.min(PHYSICS.feverMax, this.fever + (strip.isSpecialOrder ? 5.6 : 4.2));
        if (this.fever >= PHYSICS.feverMax) {
          this.activateFever(PHYSICS.feverDuration);
        }
      }

      if (rIdx === 0) {
        this.sound.playSlice(recipe.sound, this.combo, hit.completed);
        this.sound.vibrate(hit.completed ? 16 : 6);
        this.addTrauma(hit.completed ? 0.28 : 0.085);
      }

      this.effects.spawnSliceBurst(
        cutX,
        cutY,
        Math.PI * 0.5,
        strip.fullHeight * 0.85,
        recipe.palette.juice,
        recipe.palette.juiceLight,
        {
          craftBonus: hit.completed,
          profile: recipe.cutEffects,
          intensity: strip.kind === 'udon' ? 0.58 : 0.52,
        }
      );

      group.cutsDone = strip.cutsDone;

      if (hit.completed) {
        group.state = 'finishing';
        group.craftBonusCount++;
        this.perfectCount++;
        if (group.isVip) {
          group.vipGraceTimer = 0.34;
          group.finishDelay = 0.96;
          this.effects.spawnText(strip.x, strip.y - strip.fullHeight * 0.5 - 22, '✋ VIP 停刀!', '#ffe066', 19);
        } else {
          const title =
            strip.kind === 'udon'
              ? '🍜 完美手打乌冬!'
              : strip.kind === 'sushi'
                ? '🍣 整齐太卷!'
                : '🥒 脆嫩满盘!';
          this.effects.spawnConfetti(strip.x, strip.y, strip.isSpecialOrder ? 32 : 14);
          this.effects.spawnText(strip.x, strip.y - strip.fullHeight * 0.5 - 22, title, '#ffe066', 22, `+${earned}`);
          group.finishDelay = strip.isSpecialOrder ? 0.95 : this.mode === 'zen' ? 1.15 : 0.72;
        }
        break;
      }
      // 底部顶层胶囊与顶部横幅已实时显示切段计数，连切中途不弹出 x/N 漂字以保持案面干净
    }

    if (didChop) {
      this.hudDirty = true;
    }
    return didChop;
  }

  private handleStripVipOvercut(strip: PrepStrip, group: DishGroup): void {
    group.state = 'expired';
    strip.removing = true;
    this.effects.spawnOvercutFail(strip.x, strip.y);
    this.effects.spawnText(
      strip.x,
      strip.y - 34,
      'VIP 过切作废!',
      '#ff6b6b',
      22,
      '切够段数要立刻停手哦'
    );
    this.sound.playOvercutFail();
    this.sound.vibrate([26, 30, 36]);
    this.addTrauma(0.5);
    this.combo = 0;
    this.loseLife();
  }

  public resize(): void {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    const w = Math.max(320, rect ? rect.width : window.innerWidth);
    const h = Math.max(480, rect ? rect.height : window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    this.viewW = w;
    this.viewH = h;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    this.scale = Math.min(w / WORLD.width, h / WORLD.height);
    this.offsetX = (w - WORLD.width * this.scale) * 0.5;
    const extraH = h - WORLD.height * this.scale;
    this.offsetY = extraH > 40 ? extraH * 0.34 : extraH * 0.5;
  }

  private clientToWorld(clientX: number, clientY: number): Vec2 {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - this.offsetX) / this.scale,
      y: (clientY - rect.top - this.offsetY) / this.scale,
    };
  }

  private handlePoke(wx: number, wy: number): void {
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i];
      if (piece.serving || piece.removing) continue;
      const local = worldToPieceLocal(piece, wx, wy);
      if (pointInPolygon(local.x, local.y, piece.vertices)) {
        const recipe = FOOD_RECIPES[piece.recipeId];
        applyRadialBounce(piece, 0.92);
        applyJiggleImpulse(
          piece,
          { x: wx, y: wy },
          (piece.x - wx) * 5.2,
          (piece.y - wy) * 5.2,
          72,
          0.28
        );
        piece.vz = Math.max(piece.vz, 125);
        if (recipe.isOctopus) {
          piece.mood = 'nervous';
          piece.moodTimer = 0.55;
        }
        this.effects.spawnPokeRipple(wx, wy, recipe.palette.juiceLight);
        this.sound.playBounce(0.88, recipe.stiffness < 180);
        this.sound.vibrate(6);
        return;
      }
    }
  }

  private addTrauma(amount: number): void {
    const factor = this.save.settings.reducedShake ? 0.35 : 1;
    this.trauma = clamp(this.trauma + amount * factor, 0, 1);
  }

  private triggerHitStop(durationSec: number): void {
    this.hitStopTimer = Math.max(this.hitStopTimer, durationSec);
  }

  private addScore(points: number): void {
    this.score += points;
    if (this.mode === 'classic' && this.score > this.save.bestScore) {
      this.save.bestScore = this.score;
      this.isNewBest = true;
    }
    this.hudDirty = true;
  }

  private updateFrame(frameDt: number): void {
    if (this.phase === 'paused' || this.phase === 'revive' || this.phase === 'stageclear') return;

    this.trauma = Math.max(0, this.trauma - frameDt * 2.4);
    this.shakeClock += frameDt * 38;
    this.damageFlash = Math.max(0, this.damageFlash - frameDt * 2.6);
    this.servePlatePop = Math.max(0, this.servePlatePop - frameDt * 4.2);
    this.activeBlade.chopDip = Math.max(0, this.activeBlade.chopDip - frameDt * 8.5);
    this.activeBlade.stainAlpha = Math.max(0, this.activeBlade.stainAlpha - frameDt * 0.22);

    if (this.pointers.size === 0 && this.activeBlade.visible) {
      this.activeBlade.hideTimer -= frameDt;
      if (this.activeBlade.hideTimer <= 0) this.activeBlade.visible = false;
    }

    if (this.slashQueue.length > 0 && (this.phase === 'playing' || this.phase === 'title')) {
      const queue = this.slashQueue.splice(0, this.slashQueue.length);
      for (const s of queue) {
        this.processSlashSegment(s);
      }
    }

    if (this.hitStopTimer > 0) {
      this.hitStopTimer = Math.max(0, this.hitStopTimer - frameDt);
      this.effects.update(frameDt * 0.22, this.pieces);
      return;
    }

    this.accumulator += frameDt;
    let steps = 0;
    while (this.accumulator >= PHYSICS.fixedDt && steps < 4) {
      this.stepSimulation(PHYSICS.fixedDt);
      this.accumulator -= PHYSICS.fixedDt;
      steps++;
    }

    this.lastHudPush += frameDt;
    if (
      this.hudDirty ||
      (this.phase === 'playing' &&
        (this.feverActive || this.freezeTimer > 0 || this.hasActiveBoss() || this.lastHudPush >= 0.2))
    ) {
      this.emitHud(false);
    }
  }

  private stepSimulation(dt: number): void {
    this.simTime += dt;
    const snappedCheese = this.effects.update(dt, this.pieces);
    if (snappedCheese) this.sound.playCheeseSnap();

    // ❄️ 冰镇急冻倒计时与飘雪
    const isFrozen = this.freezeTimer > 0;
    if (isFrozen && this.phase === 'playing') {
      this.freezeTimer = Math.max(0, this.freezeTimer - dt);
      this.snowAccum += dt;
      if (this.snowAccum >= 0.16) {
        this.snowAccum = 0;
        this.effects.spawnSnowflake();
      }
    }

    for (let i = this.hands.length - 1; i >= 0; i--) {
      const hand = this.hands[i];
      hand.progress += dt / hand.duration;
      if (!hand.released && hand.progress >= 0.44) {
        hand.released = true;
        this.releaseFoodFromHand(hand);
      }
      if (hand.progress >= 1) this.hands.splice(i, 1);
    }

    if (this.effects.wipe.active) {
      const sweepX = WORLD.board.x + this.effects.wipe.lastClearedX;
      for (const p of this.pieces) {
        if (!p.serving && !p.removing && Math.abs(p.x - sweepX) < 18) {
          applyJiggleImpulse(p, { x: sweepX, y: p.y }, 32, 0, 58, 0.09);
        }
      }
    }

    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i];
      const group = this.groups.get(piece.groupId);
      // 🐡 贴身游走河豚 AI（急冻或 FEVER 时不追击）
      if (group?.isHazard && group.hazardStalk && !this.feverActive && this.phase === 'playing') {
        stepHazardStalker(piece, this.pieces, dt, this.simTime, isFrozen);
      }

      const bounce = stepPiecePhysics(piece, dt, this.simTime);
      if (bounce > 0.34 && piece.generation <= 1) {
        this.sound.playBounce(bounce * 0.72, piece.stiffness < 175);
      }

      if (this.hoverWorld && piece.isMainBody && !piece.hasBeenCut && piece.mood === 'happy') {
        const recipe = FOOD_RECIPES[piece.recipeId];
        if (recipe.isOctopus) {
          const d = Math.hypot(this.hoverWorld.x - piece.x, this.hoverWorld.y - piece.y);
          if (d < 86) {
            piece.mood = 'nervous';
            piece.moodTimer = 0.2;
          }
        }
      }

      if ((piece.serving && piece.serveT >= 1) || (piece.removing && piece.alpha <= 0.02)) {
        if (piece.serving) this.addPlateGarnish(piece.recipeId);
        this.pieces.splice(i, 1);
      }
    }

    resolvePieceCollisions(this.pieces);

    const hostMap = new Map<number, SlicePiece>();
    for (const p of this.pieces) {
      if (p.isMainBody && !p.serving && !p.removing) hostMap.set(p.groupId, p);
    }
    for (let i = this.tentacles.length - 1; i >= 0; i--) {
      const t = this.tentacles[i];
      const host = t.detached ? undefined : hostMap.get(t.groupId);
      if (!t.detached && !host) {
        t.detached = true;
        t.cutStart = true;
      }
      // 急冻状态下触手极慢冻僵
      stepTentaclePhysics(t, host, isFrozen && !t.serving ? dt * 0.12 : dt, this.simTime, this.hoverWorld);
      if ((t.serving && t.serveT >= 1) || t.alpha <= 0.02) {
        this.tentacles.splice(i, 1);
      }
    }

    // 更新贴板连切型食材（面团拍扁弹簧 / 软体乌冬面条 / 骨牌寿司段与黄瓜片）
    for (let i = this.strips.length - 1; i >= 0; i--) {
      const strip = this.strips[i];
      stepPrepStripPhysics(strip, dt, this.simTime);
      if ((strip.serving && strip.serveT >= 1) || (strip.removing && strip.alpha <= 0.02)) {
        if (strip.serving) this.addPlateGarnish(strip.recipeId);
        this.strips.splice(i, 1);
      }
    }

    if (this.phase !== 'playing') return;

    if (this.combo > 0) {
      this.comboTimer -= dt;
      if (this.comboTimer <= 0) {
        this.combo = 0;
        this.hudDirty = true;
      }
    }

    if (this.feverActive) {
      this.feverTimer -= dt;
      this.fever = clamp((this.feverTimer / PHYSICS.feverDuration) * PHYSICS.feverMax, 0, PHYSICS.feverMax);
      if (this.feverTimer <= 0) {
        this.feverActive = false;
        this.fever = 0;
        this.sound.setMusicState(true, false);
        this.hudDirty = true;
      }
    }

    for (const [gid, g] of this.groups.entries()) {
      if (g.state === 'finishing') {
        if (g.vipGraceTimer > 0) g.vipGraceTimer = Math.max(0, g.vipGraceTimer - dt);
        g.finishDelay -= dt;
        if (g.finishDelay <= 0) {
          this.serveGroup(g, true);
        }
      } else if (g.state === 'active') {
        if (this.mode === 'classic' && !isFrozen) {
          const speedFactor = this.feverActive && !g.isBoss ? 0.5 : 1;
          g.patience -= dt * speedFactor;

          const recipe = FOOD_RECIPES[g.recipeId];
          const host = hostMap.get(gid);
          if (recipe.isOctopus && (!host || host.iceHp <= 0) && g.cutsDone < g.requiredCuts) {
            g.inkTimer -= dt;
            if (g.inkTimer <= 0) {
              g.inkTimer = g.isBoss ? 5.6 : 7.8;
              if (host) {
                const ang = randRange(0, Math.PI * 2);
                const dist = randRange(66, 108);
                this.effects.spawnInkBlot(host.x + Math.cos(ang) * dist, host.y + Math.sin(ang) * dist);
                this.sound.playInkSquirt();
                this.effects.spawnText(host.x, host.y - 52, '噗！喷墨了', '#d9c2ff', 16);
              }
            }
          }

          if (g.patience <= 0) {
            if (g.isHazard) {
              this.dismissGroup(g, '避开 +20', '#8ce99a');
              this.addScore(20);
            } else if (g.isBoss) {
              this.dismissGroup(g, '章鱼王溜走了!', '#ff8787');
              // BOSS 溜走扣心；若玩家复活，允许重新召唤 BOSS
              this.bossSpawnedInStage = false;
              this.loseLife();
            } else if (g.isSpecialOrder) {
              this.dismissGroup(g, '切面超时!', '#ff8787');
              this.loseLife();
            } else {
              this.dismissGroup(g, '超时漏单!', '#ff8787');
              this.loseLife();
            }
          }
        }
      } else if (g.state === 'served' || g.state === 'expired' || g.state === 'disarmed') {
        const stillHas =
          this.pieces.some((p) => p.groupId === gid) ||
          this.tentacles.some((t) => t.groupId === gid) ||
          this.strips.some((s) => s.groupId === gid);
        if (!stillHas) this.groups.delete(gid);
      }
    }

    if (this.phase === 'playing') {
      this.stepSpawner(dt);
    }
  }

  private checkRushHour(): void {
    if (this.mode !== 'classic' || this.stageConfig.rushThresholdRatio <= 0) return;
    const normalTarget = this.stageConfig.hasBoss
      ? this.stageConfig.targetDishes - 1
      : this.stageConfig.targetDishes;
    const remainRatio = Math.max(0, normalTarget - this.stageDishes) / Math.max(1, normalTarget);
    if (!this.isRushHour && remainRatio <= this.stageConfig.rushThresholdRatio && this.stageDishes < normalTarget) {
      this.isRushHour = true;
      if (!this.rushAnnounced) {
        this.rushAnnounced = true;
        this.effects.spawnText(WORLD.width * 0.5, 224, '🔥 爆单高峰!', '#ff9f43', 27, '最后冲刺 · 注意河豚');
        this.sound.playServeBell(true);
      }
    }
  }

  private stepSpawner(dt: number): void {
    const allGroups = Array.from(this.groups.values());
    const activeGroups = allGroups.filter(
      (g) => g.state === 'active' || g.state === 'entering'
    );
    const activeNormal = activeGroups.filter((g) => !g.isHazard && !g.isBoss);
    const activeHazards = activeGroups.filter((g) => g.isHazard);
    const finishingNormal = allGroups.some(
      (g) => g.state === 'finishing' && !g.isHazard && !g.isBoss
    );
    // 保护 BOSS 章鱼王与限时特供乌冬：在 finishing 撒花展示期间也不提前刷出重叠新单
    const hasBoss = allGroups.some(
      (g) =>
        (g.isBoss || g.isSpecialOrder) &&
        (g.state === 'active' || g.state === 'entering' || g.state === 'finishing')
    );
    const pendingNormalHands = this.hands.filter((h) => h.recipeId !== 'puffer_bomb').length;

    if (hasBoss) return;

    if (this.mode === 'classic') {
      const normalTarget = this.stageConfig.hasBoss
        ? this.stageConfig.targetDishes - 1
        : this.stageConfig.targetDishes;

      // 🍜 中场「限时特供·手打乌冬」独占连切挑战（等台面彻底清空后铺开一整张大面团！）
      const nc = this.stageConfig.noodleChallenge;
      if (nc && !this.noodleSpawnedInStage && this.stageDishes >= nc.triggerAtDish && this.stageDishes < normalTarget) {
        if (activeNormal.length === 0 && !finishingNormal && pendingNormalHands === 0) {
          this.noodleSpawnedInStage = true;
          this.stageSpawnedNormal++;
          this.spawnDishNow(
            'udon_dough',
            WORLD.board.x + WORLD.board.w * 0.5,
            WORLD.board.y + WORLD.board.h * 0.52,
            0,
            0,
            46,
            120,
            {
              requiredCuts: nc.cuts,
              isSpecialOrder: true,
              patience: nc.patience,
            }
          );
          this.effects.spawnText(
            WORLD.width * 0.5,
            228,
            '🍜 限时手打乌冬！',
            '#ffe066',
            25,
            `拍扁 2 下 · 狂切 ${nc.cuts} 条`
          );
          this.sound.playServeBell(true);
        }
        return;
      }

      // 普通订单已全部完成
      if (this.stageDishes >= normalTarget) {
        if (this.stageConfig.hasBoss && !this.bossSpawnedInStage && activeNormal.length === 0 && pendingNormalHands === 0) {
          this.bossSpawnedInStage = true;
          this.spawnDishWithHand('boss_octopus');
          this.effects.spawnText(
            WORLD.width * 0.5,
            224,
            '👑 压轴章鱼王！',
            '#ffe066',
            26,
            `限时狂切 ${this.stageConfig.bossCuts} 刀`
          );
          this.sound.playFeverStart();
          // Day 4+ 章鱼王登场时顺便放 1 只游走河豚干扰！
          if (this.stageConfig.day >= 4 && activeHazards.length === 0) {
            this.spawnDishWithHand('puffer_bomb');
          }
        }
        return;
      }

      // 在途+已出餐已够目标数时不再多递普通菜
      const inflightCount =
        this.stageDishes +
        activeNormal.length +
        Array.from(this.groups.values()).filter((g) => g.state === 'finishing' && !g.isHazard && !g.isBoss)
          .length +
        pendingNormalHands;
      if (inflightCount >= normalTarget) return;

      // 已有宽大贴板连切食材时适当控制同屏密度，保证切面条/寿司段不拥挤
      const hasActiveStrip = this.strips.some((s) => !s.serving && !s.removing);
      const maxConcurrent = hasActiveStrip
        ? 2
        : this.isRushHour
          ? Math.min(3, this.stageConfig.maxConcurrent + 1)
          : this.feverActive
            ? 3
            : this.stageConfig.day === 1 && this.stageDishes < 2
              ? 1
              : this.stageConfig.maxConcurrent;

      if (activeNormal.length + pendingNormalHands >= maxConcurrent) return;

      this.spawnTimer -= dt;
      if (activeNormal.length === 0 && pendingNormalHands === 0 && this.spawnTimer > 0.28) {
        this.spawnTimer = 0.28;
      }

      if (this.spawnTimer <= 0) {
        const idToSpawn = this.nextFoodId;
        this.lastSpawnedFood = idToSpawn;
        this.stageSpawnedNormal++;
        this.nextFoodId = this.pickStageFood(this.stageSpawnedNormal);
        this.spawnDishWithHand(idToSpawn);

        // 游走河豚调度
        if (this.stageConfig.maxHazards > 0) {
          this.hazardCooldown--;
          const chance = this.isRushHour
            ? Math.min(0.95, this.stageConfig.hazardChance + 0.18)
            : this.stageConfig.hazardChance;
          if (
            this.hazardCooldown <= 0 &&
            activeHazards.length < this.stageConfig.maxHazards &&
            Math.random() < chance
          ) {
            this.hazardCooldown = this.isRushHour ? 1 : 2;
            this.spawnDishWithHand('puffer_bomb');
          }
        }

        this.spawnTimer = this.feverActive
          ? this.stageConfig.spawnInterval * 0.68
          : this.isRushHour
            ? this.stageConfig.spawnInterval * 0.72
            : this.stageConfig.spawnInterval;
      }
      return;
    }

    // 禅意解压模式（舒缓无限）
    if (activeNormal.length + pendingNormalHands >= 2) return;
    this.spawnTimer -= dt;
    if (activeNormal.length === 0 && pendingNormalHands === 0 && this.spawnTimer > 0.28) {
      this.spawnTimer = 0.28;
    }
    if (this.spawnTimer <= 0) {
      const idToSpawn = this.nextFoodId;
      this.lastSpawnedFood = idToSpawn;
      this.nextFoodId = pickNextFood(this.dishes + 1, this.lastSpawnedFood);
      this.spawnDishWithHand(idToSpawn);
      this.spawnTimer = 1.9;
    }
  }

  private pickFreeBoardSpot(isBoss: boolean): Vec2 {
    const cx = WORLD.board.x + WORLD.board.w * 0.5;
    const cy = WORLD.board.y + WORLD.board.h * 0.5;
    if (isBoss) return { x: cx, y: cy + 8 };

    let best: Vec2 = { x: cx + randRange(-55, 55), y: cy + randRange(-85, 85) };
    let bestMinDist = -1;

    for (let attempt = 0; attempt < 12; attempt++) {
      const cand = {
        x: randRange(WORLD.board.x + 92, WORLD.board.x + WORLD.board.w - 92),
        y: randRange(WORLD.board.y + 102, WORLD.board.y + WORLD.board.h - 118),
      };
      let minD = 9999;
      for (const p of this.pieces) {
        if (p.serving || p.removing) continue;
        const d = Math.hypot(cand.x - p.x, cand.y - p.y);
        if (d < minD) minD = d;
      }
      for (const s of this.strips) {
        if (s.serving || s.removing) continue;
        const d = Math.hypot((cand.x - s.x) * 0.55, cand.y - s.y);
        if (d < minD) minD = d;
      }
      if (minD > bestMinDist) {
        bestMinDist = minD;
        best = cand;
      }
    }
    return best;
  }

  private spawnDishWithHand(recipeId: FoodId): void {
    const recipe = FOOD_RECIPES[recipeId];
    const target = this.pickFreeBoardSpot(recipe.isBoss ?? false);
    const sides: Array<'left' | 'right' | 'top'> = recipe.isBoss
      ? ['top']
      : target.x < WORLD.width * 0.45
        ? ['left', 'top']
        : ['right', 'left', 'top'];
    const fromSide = sides[Math.floor(Math.random() * sides.length)];

    this.hands.push({
      id: this.nextHandId++,
      fromSide,
      targetX: target.x,
      targetY: target.y,
      progress: 0,
      duration: recipe.isBoss ? 0.62 : 0.46,
      released: false,
      recipeId,
    });
  }

  private releaseFoodFromHand(hand: DeliveryHand): void {
    const startX =
      hand.fromSide === 'left'
        ? WORLD.board.x + 50
        : hand.fromSide === 'right'
          ? WORLD.board.x + WORLD.board.w - 50
          : hand.targetX;
    const startY = hand.fromSide === 'top' ? WORLD.board.y + 52 : hand.targetY;
    const vx = (hand.targetX - startX) * 4.2;
    const vy = (hand.targetY - startY) * 4.2;

    this.spawnDishNow(hand.recipeId, startX, startY, vx, vy, 34, 145);
  }

  private spawnDishNow(
    recipeId: FoodId,
    x?: number,
    y?: number,
    vx = 0,
    vy = 0,
    z = 42,
    vz = 110,
    override?: {
      iceHits?: number;
      isVip?: boolean;
      requiredCuts?: number;
      stalk?: boolean;
      isSpecialOrder?: boolean;
      preFlattened?: boolean;
      patience?: number;
    }
  ): void {
    const recipe = FOOD_RECIPES[recipeId];
    const gid = this.nextGroupId++;

    // 🍜🍣🥒 贴板连切型食材专用分支（手打乌冬面团 / 太卷寿司 / 冰脆小黄瓜）
    if (recipe.stripConfig) {
      const isSpecialOrder = Boolean(override?.isSpecialOrder);
      if (isSpecialOrder) this.noodleSpawnedInStage = true;
      const isVip =
        override?.isVip ??
        (!isSpecialOrder &&
          recipe.stripConfig.kind !== 'udon' &&
          this.mode === 'classic' &&
          this.stageConfig.vipChance > 0 &&
          Math.random() < this.stageConfig.vipChance * 0.65);

      const defaultSpot = (() => {
        const cx = WORLD.board.x + WORLD.board.w * 0.5;
        if (isSpecialOrder) return { x: cx, y: WORLD.board.y + WORLD.board.h * 0.52 };
        // 在上/中/下三个水平宽带中挑选最空旷的一行，绝不和其他菜挤在一起！
        const lanes = [
          WORLD.board.y + 128,
          WORLD.board.y + WORLD.board.h * 0.5,
          WORLD.board.y + WORLD.board.h - 122,
        ];
        let bestY = lanes[1];
        let bestClear = -1;
        for (const ly of lanes) {
          let clear = 9999;
          for (const p of this.pieces) {
            if (!p.serving && !p.removing) clear = Math.min(clear, Math.abs(p.y - ly));
          }
          for (const s of this.strips) {
            if (!s.serving && !s.removing) clear = Math.min(clear, Math.abs(s.y - ly));
          }
          if (clear > bestClear) {
            bestClear = clear;
            bestY = ly;
          }
        }
        return { x: cx, y: bestY };
      })();

      const spot = x !== undefined && y !== undefined ? { x, y } : defaultSpot;
      const requiredCuts =
        override?.requiredCuts ??
        (isVip
          ? recipe.stripConfig.kind === 'sushi'
            ? 5
            : 6
          : this.mode === 'classic' && this.stageConfig.day === 1 && recipe.id === 'udon_dough'
            ? 6
            : recipe.requiredCuts);

      const strip = createPrepStrip(recipeId, gid, spot.x, spot.y, {
        totalCuts: requiredCuts,
        isVip,
        isSpecialOrder,
        z,
        vz,
        preFlattened: override?.preFlattened,
      });
      this.strips.push(strip);

      const maxPatience =
        this.mode === 'zen'
          ? 9999
          : override?.patience ??
            recipe.patience * Math.max(0.78, this.stageConfig.patienceScale) + (isVip ? 0.8 : 0);

      this.groups.set(gid, {
        id: gid,
        recipeId,
        cutsDone: 0,
        requiredCuts,
        craftBonusCount: 0,
        cutAngles: [],
        patience: maxPatience,
        maxPatience,
        state: 'active',
        finishDelay: 0,
        isBoss: false,
        isHazard: false,
        isVip,
        vipGraceTimer: 0,
        hazardStalk: false,
        isStrip: true,
        isSpecialOrder,
        inkTimer: 99,
        pieceCount: 1,
      });

      this.markDiscovered(recipeId);
      this.sound.playBounce(0.55, recipe.stripConfig.kind === 'udon');
      this.hudDirty = true;
      return;
    }

    const spot =
      x !== undefined && y !== undefined ? { x, y } : this.pickFreeBoardSpot(recipe.isBoss ?? false);

    // 按当前关卡决定是否附带 🧊 冰冻硬壳 或 👑 VIP 精准刀数
    let iceHits = override?.iceHits ?? 0;
    let isVip = override?.isVip ?? false;
    if (
      override === undefined &&
      this.mode === 'classic' &&
      !recipe.isBoss &&
      !recipe.isHazard
    ) {
      const rushBoost = this.isRushHour ? 0.14 : 0;
      const canVip = VIP_ELIGIBLE_FOODS.includes(recipeId);
      // Day 2 第 2 单保底体验一次冰冻硬壳，Day 3 第 2 单保底体验一次 VIP 精准单
      if (this.stageConfig.day === 2 && this.stageSpawnedNormal === 2) {
        iceHits = this.stageConfig.iceHits;
      } else if (this.stageConfig.day === 3 && this.stageSpawnedNormal === 2 && canVip) {
        isVip = true;
      } else {
        if (Math.random() < this.stageConfig.iceChance + rushBoost) {
          iceHits = this.stageConfig.iceHits;
        }
        // Day 4+ 才允许冰冻 + VIP 双重叠加，前期错开保证清晰好上手
        const allowBoth = this.stageConfig.day >= 4;
        if (canVip && (allowBoth || iceHits === 0) && Math.random() < this.stageConfig.vipChance + rushBoost * 0.6) {
          isVip = true;
        }
      }
    }

    // VIP 订单刀数清晰好数（1 刀或 2 刀）
    const requiredCuts =
      override?.requiredCuts ??
      (recipe.isBoss
        ? this.stageConfig.bossCuts || recipe.requiredCuts
        : isVip
          ? recipe.requiredCuts === 1 || recipeId === 'daifuku'
            ? 1
            : 2
          : recipe.requiredCuts);

    const { piece, tentacles } = createFoodEntities(recipeId, gid, spot.x, spot.y, {
      vx,
      vy,
      z,
      vz,
      angle: recipe.isBoss || recipe.id === 'shrimp' ? randRange(-0.12, 0.12) : randRange(-0.22, 0.22),
      iceHits,
      isVip,
    });

    if (z > 20) applyRadialBounce(piece, 0.36);
    this.pieces.push(piece);
    this.tentacles.push(...tentacles);

    const maxPatience =
      this.mode === 'zen'
        ? 9999
        : recipe.isBoss
          ? this.stageConfig.bossPatience || recipe.patience
          : recipe.isHazard
            ? recipe.patience
            : recipe.patience * this.stageConfig.patienceScale + (iceHits > 0 ? 1.8 : 0);

    this.groups.set(gid, {
      id: gid,
      recipeId,
      cutsDone: 0,
      requiredCuts,
      craftBonusCount: 0,
      cutAngles: [],
      patience: maxPatience,
      maxPatience,
      state: 'active',
      finishDelay: 0,
      isBoss: recipe.isBoss ?? false,
      isHazard: recipe.isHazard ?? false,
      isVip,
      vipGraceTimer: 0,
      hazardStalk: override?.stalk ?? (recipe.isHazard ? this.stageConfig.hazardStalk : false),
      inkTimer: recipe.isBoss ? 4.8 : 6.6,
      pieceCount: 1,
    });

    this.markDiscovered(recipeId);
    this.sound.playBounce(0.55, recipe.stiffness < 180);
    this.enforcePieceCap();
    this.hudDirty = true;
  }

  private enforcePieceCap(): void {
    if (this.pieces.length <= PHYSICS.maxActivePieces) return;
    let excess = this.pieces.length - PHYSICS.maxActivePieces;
    for (const p of this.pieces) {
      if (excess <= 0) break;
      if (!p.isMainBody && !p.serving && !p.removing && p.generation >= 2) {
        p.removing = true;
        excess--;
      }
    }
  }

  private processSlashSegment(slash: QueuedSlash): void {
    const a: Vec2 = { x: slash.ax, y: slash.ay };
    const b: Vec2 = { x: slash.bx, y: slash.by };
    const skin = KNIFE_SKINS[this.save.settings.knifeId];
    const ptr = this.pointers.get(slash.pointerId);

    let hitsInThisSlash = 0;
    let craftBonusInSlash = false;
    let lastHitPos: Vec2 = b;
    let demoHeadSliced = false;

    // 0. 🧊 检测滑切撞上冰冻硬壳：FEVER 金刀直接一刀碎冰！普通刀清脆弹刀提示！
    for (const piece of this.pieces) {
      if (piece.iceHp <= 0 || piece.serving || piece.removing) continue;
      const proj = pointToSegmentDist(piece.x, piece.y, a.x, a.y, b.x, b.y);
      if (proj.dist > piece.boundRadius * 0.92) continue;

      if (this.feverActive) {
        piece.iceHp = 0;
        this.effects.spawnIceHit(piece.x, piece.y, true);
        this.effects.spawnText(piece.x, piece.y - 34, '金刀破冰!', '#ffe066', 20);
        this.sound.playIceShatter();
        this.addScore(35);
      } else {
        if (ptr) ptr.slicedAnything = true;
        if (this.simTime - this.lastDeflectAt > 0.22) {
          this.lastDeflectAt = this.simTime;
          piece.iceFlash = 1;
          const dx = piece.x - proj.cx;
          const dy = piece.y - proj.cy;
          const dl = Math.hypot(dx, dy) || 1;
          piece.vx += (dx / dl) * 90;
          piece.vy += (dy / dl) * 90;
          applyRadialBounce(piece, 0.4);
          this.effects.spawnIceHit(proj.cx, proj.cy, false);
          this.effects.spawnText(piece.x, piece.y - 38, '先点敲破冰!', '#90e0ef', 17);
          this.sound.playIceClink(true);
          this.sound.vibrate(10);
          this.addTrauma(0.16);
        }
      }
    }

    // 0b. 🍜🍣🥒 滑切穿过贴板连切食材（支持来回 Z 字锯切，自动 0.088s 节流防同一帧重复触发）
    if (this.phase === 'playing' && this.strips.length > 0) {
      for (let i = this.strips.length - 1; i >= 0; i--) {
        const strip = this.strips[i];
        if (!hitTestStripSegment(strip, a, b, 18)) continue;
        if (ptr && this.simTime - ptr.lastStripSlashAt < 0.145) continue;
        if (this.interactWithStrip(strip)) {
          if (ptr) {
            ptr.slicedAnything = true;
            ptr.lastStripSlashAt = this.simTime;
          }
          break;
        }
      }
    }

    // 1. 章鱼触手精准分段切断（被冰封的章鱼不能切触手）
    const newTentacles: Tentacle[] = [];
    for (let i = this.tentacles.length - 1; i >= 0; i--) {
      const t = this.tentacles[i];
      const host = this.pieces.find((p) => p.groupId === t.groupId && p.isMainBody);
      if (!t.detached && host && host.iceHp > 0) continue;

      const res = trySliceTentacle(t, a, b);
      if (!res) continue;

      if (res.removeOriginal) this.tentacles.splice(i, 1);
      newTentacles.push(res.severed);
      hitsInThisSlash++;
      lastHitPos = res.hitPoint;
      if (ptr) ptr.slicedAnything = true;

      const group = this.groups.get(t.groupId);
      const recipe = FOOD_RECIPES[group?.recipeId ?? 'octopus'];

      if (host) {
        host.mood = 'ouch';
        host.moodTimer = 0.65;
        applyJiggleImpulse(
          host,
          res.hitPoint,
          (host.x - res.hitPoint.x) * 2.4,
          (host.y - res.hitPoint.y) * 2.4,
          68,
          0.2
        );
        if (host.isTitleDemo && group) {
          group.cutsDone++;
          if (group.cutsDone >= 4) demoHeadSliced = true;
        }
      }

      const cutAngle = Math.atan2(b.y - a.y, b.x - a.x);
      this.activeBlade.stainColor = recipe.palette.juice;
      this.activeBlade.stainAlpha = 0.72;
      this.effects.spawnSliceBurst(
        res.hitPoint.x,
        res.hitPoint.y,
        cutAngle,
        38,
        recipe.palette.juice,
        recipe.palette.juiceLight,
        { intensity: 0.72, sparkColor: skin.sparkColor }
      );
      this.effects.stampBoardCut(res.hitPoint.x, res.hitPoint.y, cutAngle, 34, recipe.palette.juice);

      if (this.phase === 'playing' && group) {
        this.registerValidCut(group, recipe.slicePoints, null, res.hitPoint, recipe.sound, false, cutAngle);
      } else {
        this.sound.playSlice('wet', 2, false);
      }
    }
    this.tentacles.push(...newTentacles);

    // 2. 软体多边形任意切割 + VIP 过切判定 + 6 类差异化切割效果
    let titleTextSpawned = false;
    const addedPieces: SlicePiece[] = [];
    for (let i = this.pieces.length - 1; i >= 0; i--) {
      const piece = this.pieces[i];
      const recipe = FOOD_RECIPES[piece.recipeId];
      const res = trySlicePiece(piece, a, b);
      if (!res) continue;

      if (ptr) ptr.slicedAnything = true;

      if (recipe.isHazard && this.phase === 'playing') {
        this.handleBombHit(piece);
        this.pieces.splice(i, 1);
        continue;
      }

      const group = this.groups.get(piece.groupId);

      // 👑 金边 VIP 精准单过切判定（切够后另起一刀切碎 → 作废扣心；FEVER 金刀豁免！）
      if (this.phase === 'playing' && group && group.isVip && group.state === 'finishing') {
        if (group.vipGraceTimer > 0) continue; // 同一刀尾端防误判保护
        if (this.feverActive) {
          this.effects.spawnText(res.cutMidWorld.x, res.cutMidWorld.y - 26, '金刀护单!', '#ffe066', 20);
          this.serveGroup(group, true);
          continue;
        }
        this.handleVipOvercut(group, res.cutMidWorld);
        continue;
      }

      if (piece.isTitleDemo) demoHeadSliced = true;

      const craftLabel =
        this.phase === 'playing' && group
          ? evaluateCraftBonus(
              piece.recipeId,
              group,
              res.balanceRatio,
              res.distToOrigCenter,
              res.cutAngle,
              piece.generation
            )
          : null;
      if (craftLabel) craftBonusInSlash = true;

      this.pieces.splice(i, 1);
      const [childA, childB] = res.pieces;
      addedPieces.push(childA, childB);

      if (recipe.isOctopus && piece.isMainBody) {
        for (const t of this.tentacles) {
          if (t.groupId === piece.groupId && !t.detached) {
            t.detached = true;
            t.cutStart = true;
            t.gripActive = false;
            t.vz = randRange(130, 210);
          }
        }
      }

      hitsInThisSlash++;
      lastHitPos = res.cutMidWorld;

      if (!recipe.cutEffects.powderPuff) {
        this.activeBlade.stainColor = recipe.cutEffects.ooze?.color ?? recipe.palette.juice;
        this.activeBlade.stainAlpha = recipe.cutEffects.ooze ? 0.95 : 0.78;
      }

      const profile = recipe.cutEffects;
      this.effects.spawnSliceBurst(
        res.cutMidWorld.x,
        res.cutMidWorld.y,
        res.cutAngle,
        res.cutLength,
        recipe.palette.juice,
        recipe.palette.juiceLight,
        {
          craftBonus: Boolean(craftLabel),
          profile,
          intensity: recipe.isBoss ? 1.35 : 1.0,
          sparkColor: skin.sparkColor,
        }
      );

      if (profile.ooze && piece.generation <= 1) {
        const shouldOoze = recipe.id !== 'onsen_egg' || !piece.oozeTriggered;
        if (shouldOoze) {
          childA.oozeTriggered = true;
          childB.oozeTriggered = true;
          const scale = piece.generation === 0 ? 1.0 : 0.65;
          this.effects.spawnOozePuddle(res.cutMidWorld.x, res.cutMidWorld.y + 8, profile.ooze, scale);
        }
      }

      if (profile.cheeseStretch && res.strandAnchors.length > 0 && piece.generation <= 1) {
        this.effects.spawnCheeseStrands(childA, childB, res.strandAnchors, profile.cheeseStretch);
      }

      this.effects.stampBoardCut(
        res.cutMidWorld.x,
        res.cutMidWorld.y,
        res.cutAngle,
        res.cutLength,
        recipe.palette.juice,
        {
          isHeavy: recipe.isBoss,
          burst: profile.burstJuice,
          powder: profile.powderPuff,
          crumbColor: profile.crumbs?.kind === 'crumb' ? profile.crumbs.color : undefined,
        }
      );

      if (this.phase === 'playing' && group) {
        const isFineCut = group.state === 'finishing';
        this.registerValidCut(
          group,
          isFineCut ? 12 : recipe.slicePoints,
          craftLabel,
          res.cutMidWorld,
          recipe.sound,
          isFineCut,
          res.cutAngle
        );
        // VIP 刚切够时给新产生的两半加 0.28s 保护，防止同一刀尾端误判过切！
        if (group.isVip && group.state === 'finishing') {
          childA.cutCooldown = Math.max(childA.cutCooldown, 0.28);
          childB.cutCooldown = Math.max(childB.cutCooldown, 0.28);
        }
      } else if (demoHeadSliced && !titleTextSpawned) {
        titleTextSpawned = true;
        this.sound.playSlice('wet', 4, true);
        this.sound.vibrate(18);
        this.effects.spawnConfetti(res.cutMidWorld.x, res.cutMidWorld.y, 18);
        this.effects.spawnText(res.cutMidWorld.x, res.cutMidWorld.y - 32, '开切！', '#ffe066', 32);
      }
    }

    if (addedPieces.length > 0) {
      this.pieces.push(...addedPieces);
      this.enforcePieceCap();
    }

    if (hitsInThisSlash > 0) {
      this.activeBlade.chopDip = 1;
      if (hitsInThisSlash >= 3) {
        const bonus = hitsInThisSlash * 25;
        if (this.phase === 'playing') this.addScore(bonus);
        this.effects.spawnText(lastHitPos.x, lastHitPos.y - 34, `一刀${hitsInThisSlash}断!`, '#ffd43b', 25, `+${bonus}`);
        this.addTrauma(0.52);
        this.triggerHitStop(0.044);
        this.sound.vibrate(22);
      } else if (craftBonusInSlash) {
        this.addTrauma(0.36);
        this.triggerHitStop(0.036);
        this.sound.vibrate(15);
      } else if (hitsInThisSlash === 2) {
        if (this.phase === 'playing') this.addScore(20);
        this.effects.spawnText(lastHitPos.x, lastHitPos.y - 28, '双连断!', '#ffe8a3', 20);
        this.addTrauma(0.3);
        this.triggerHitStop(0.028);
        this.sound.vibrate(12);
      } else {
        this.addTrauma(0.2);
        this.triggerHitStop(0.022);
        this.sound.vibrate(8);
      }
    }

    if (this.phase === 'title' && demoHeadSliced) {
      if (!titleTextSpawned) {
        this.effects.spawnText(lastHitPos.x, lastHitPos.y - 30, '开切！', '#ffe066', 32);
      }
      for (const p of this.pieces) p.isTitleDemo = false;
      const demoGroup = Array.from(this.groups.values())[0];
      if (demoGroup) {
        demoGroup.state = 'finishing';
        demoGroup.finishDelay = 0.58;
        for (const p of this.pieces) p.cutCooldown = Math.max(p.cutCooldown, 0.22);
        for (const t of this.tentacles) t.cutCooldown = Math.max(t.cutCooldown, 0.22);
      }
      this.addTrauma(0.45);
      this.triggerHitStop(0.04);
      this.startNewGame(this.mode, true);
    }
  }

  private handleVipOvercut(group: DishGroup, hitPos: Vec2): void {
    group.state = 'expired';
    for (const p of this.pieces) {
      if (p.groupId === group.id) {
        p.removing = true;
        p.vz = 150;
      }
    }
    this.effects.spawnOvercutFail(hitPos.x, hitPos.y);
    this.effects.spawnText(hitPos.x, hitPos.y - 24, 'VIP 过切作废!', '#ff7575', 22, '切够刀数要停手哦');
    this.sound.playOvercutFail();
    this.sound.vibrate([26, 30, 42]);
    this.loseLife();
  }

  private registerValidCut(
    group: DishGroup,
    basePoints: number,
    craftLabel: string | null,
    hitPos: Vec2,
    soundMat: (typeof FOOD_RECIPES)[FoodId]['sound'],
    isFineCut: boolean,
    cutAngle: number
  ): void {
    const isBonus = Boolean(craftLabel);
    this.slices++;
    this.save.totalSlices++;
    this.combo++;
    if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    if (this.combo > this.save.bestCombo) this.save.bestCombo = this.combo;
    this.comboTimer = this.feverActive ? 2.8 : 2.15;

    const comboMult = 1 + Math.min(12, Math.floor(this.combo / 3)) * 0.2;
    const feverMult = this.feverActive ? 3 : 1;
    const bonusMult = isBonus ? 1.6 : 1;
    const earned = Math.round(basePoints * comboMult * feverMult * bonusMult);
    this.addScore(earned);

    if (!this.feverActive && this.mode === 'classic') {
      this.fever = Math.min(PHYSICS.feverMax, this.fever + (isBonus ? 12 : 6.2));
      if (this.fever >= PHYSICS.feverMax) {
        this.activateFever(PHYSICS.feverDuration);
      }
    }

    this.sound.playSlice(soundMat, this.combo, isBonus);

    if (craftLabel) {
      this.perfectCount++;
      this.effects.spawnText(hitPos.x, hitPos.y - 20, craftLabel, '#ffe066', 23, `+${earned}`);
    } else if (isFineCut) {
      this.effects.spawnText(hitPos.x, hitPos.y - 12, `细切 +${earned}`, '#fff3d6', 14);
    } else {
      this.effects.spawnText(hitPos.x, hitPos.y - 14, `+${earned}`, '#ffffff', 17);
    }

    group.cutsDone++;
    group.cutAngles.push(cutAngle);
    if (isBonus) group.craftBonusCount++;
    group.pieceCount++;

    if (group.state === 'active' && group.cutsDone >= group.requiredCuts) {
      group.state = 'finishing';
      if (group.isVip) {
        group.vipGraceTimer = 0.28;
        group.finishDelay = 0.98;
        for (const p of this.pieces) {
          if (p.groupId === group.id) p.cutCooldown = Math.max(p.cutCooldown, 0.28);
        }
        this.effects.spawnText(hitPos.x, hitPos.y - 44, '✋ VIP 停刀!', '#ffe066', 18);
      } else {
        const extraEnjoy =
          group.recipeId === 'onsen_egg' || group.recipeId === 'cheese_mochi' ? 0.42 : 0;
        group.finishDelay =
          (group.isBoss ? 0.82 : this.mode === 'zen' ? 1.35 : 0.66) + extraEnjoy;
      }
    }

    this.hudDirty = true;
  }

  private activateFever(duration: number, customSub?: string): void {
    this.feverActive = true;
    this.fever = PHYSICS.feverMax;
    this.feverTimer = Math.max(this.feverTimer, duration);
    this.sound.playFeverStart();
    this.sound.setMusicState(true, true);
    this.sound.vibrate([16, 28, 22]);
    this.addTrauma(0.42);
    this.effects.spawnConfetti(WORLD.width * 0.5, 218, 28);
    this.effects.spawnText(
      WORLD.width * 0.5,
      212,
      '狂热主厨时刻！',
      '#ffe066',
      25,
      customSub ?? '得分 ×3 · 一刀破冰'
    );
    this.hudDirty = true;
  }

  private handleBombHit(piece: SlicePiece): void {
    const group = this.groups.get(piece.groupId);
    if (group) group.state = 'disarmed';

    if (this.feverActive) {
      const bonus = 180;
      this.addScore(bonus);
      this.effects.spawnBombBurst(piece.x, piece.y, true);
      this.effects.spawnConfetti(piece.x, piece.y, 18);
      this.effects.spawnText(piece.x, piece.y - 18, `切爆金河豚 +${bonus}!`, '#ffe066', 23);
      this.sound.playServeBell(true);
      this.sound.vibrate(24);
      this.addTrauma(0.5);
      this.triggerHitStop(0.045);
      return;
    }

    this.effects.spawnBombBurst(piece.x, piece.y, false);
    this.effects.spawnText(piece.x, piece.y - 18, '噗嘭！切到河豚', '#ff7575', 22);
    this.sound.playBomb();
    this.sound.vibrate([32, 36, 55]);
    this.combo = 0;
    this.loseLife();
  }

  private loseLife(): void {
    if (this.mode !== 'classic' || this.phase !== 'playing') return;
    this.lives = Math.max(0, this.lives - 1);
    this.damageFlash = 1;
    this.addTrauma(0.75);
    this.triggerHitStop(0.055);
    this.combo = 0;
    this.hudDirty = true;

    if (this.lives <= 0) {
      if (this.reviveUsed < MAX_REVIVES_PER_STAGE) {
        this.phase = 'revive';
        this.sound.setMusicState(false, false);
        this.emitHud(true);
      } else {
        this.failStreak++;
        this.enterGameOver();
      }
    }
  }

  private enterStageClear(): void {
    this.phase = 'stageclear';
    this.sound.setMusicState(false, false);
    this.sound.playStageClear();
    this.effects.spawnConfetti(WORLD.width * 0.5, 320, 46);
    if (this.stageConfig.day + 1 > this.save.bestDay) {
      this.save.bestDay = this.stageConfig.day + 1;
    }
    if (this.dishes > this.save.bestDishes) this.save.bestDishes = this.dishes;
    writeSaveData(this.save);
    this.emitHud(true);
  }

  private enterGameOver(): void {
    this.phase = 'gameover';
    this.sound.setMusicState(false, false);
    if (this.dishes > this.save.bestDishes) this.save.bestDishes = this.dishes;
    writeSaveData(this.save);
    this.emitHud(true);
  }

  private serveGroup(group: DishGroup, awardPoints: boolean, silentText = false): number {
    if (group.state === 'served') return 0;
    group.state = 'served';
    const recipe = FOOD_RECIPES[group.recipeId];

    // 标题页演示章鱼不计入正式关卡目标数
    const isDemoDish = group.maxPatience > 9000 && this.mode === 'classic';

    let avgX = 0;
    let avgY = 0;
    let count = 0;

    for (const p of this.pieces) {
      if (p.groupId !== group.id) continue;
      p.serving = true;
      p.serveT = 0;
      p.serveStartX = p.x;
      p.serveStartY = p.y;
      p.serveTargetX = WORLD.servePlate.x + randRange(-42, 42);
      p.serveTargetY = WORLD.servePlate.y + randRange(-8, 8);
      avgX += p.x;
      avgY += p.y;
      count++;
    }
    for (const t of this.tentacles) {
      if (t.groupId !== group.id) continue;
      t.serving = true;
      t.serveT = 0;
      t.serveStartX = t.nodes[0]?.x ?? WORLD.width * 0.5;
      t.serveStartY = t.nodes[0]?.y ?? 380;
    }
    for (const s of this.strips) {
      if (s.groupId !== group.id) continue;
      startStripServe(s);
      avgX += s.x;
      avgY += s.y;
      count++;
    }

    let earnedBonus = 0;
    if (awardPoints && !isDemoDish) {
      this.dishes++;
      this.stageDishes++;
      this.dishesSinceWipe++;
      this.servePlatePop = 1;
      const feverMult = this.feverActive ? 2 : 1;
      const vipMult = group.isVip ? 2 : 1;
      const bonus = (recipe.serveBonus + group.craftBonusCount * 25) * feverMult * vipMult;
      earnedBonus = bonus;
      this.addScore(bonus);
      this.sound.playServeBell(group.isBoss || group.isVip);

      const tx = count > 0 ? avgX / count : WORLD.width * 0.5;
      const ty = count > 0 ? avgY / count : 360;

      if (!silentText) {
        if (group.isBoss) {
          if (this.lives < PHYSICS.maxLives) {
            this.lives++;
            this.effects.spawnText(tx, ty - 26, '👑 章鱼王出餐!', '#ffe066', 28, `+${bonus} · 回复 ❤️`);
          } else {
            this.effects.spawnText(tx, ty - 26, '👑 章鱼王出餐!', '#ffe066', 28, `+${bonus}`);
          }
          this.effects.spawnConfetti(tx, ty, 38);
        } else if (group.isVip) {
          this.effects.spawnConfetti(tx, ty, 16);
          this.effects.spawnText(tx, ty - 22, `👑 VIP 满分 +${bonus}!`, '#ffe066', 20);
        } else {
          this.effects.spawnText(
            WORLD.servePlate.x - 10,
            WORLD.servePlate.y + 38,
            `上菜 +${bonus}`,
            '#b2f2bb',
            17
          );
        }
      } else if (group.isVip) {
        this.effects.spawnConfetti(tx, ty, 12);
      }

      if (this.dishesSinceWipe >= PHYSICS.wipeEveryDishes) {
        this.dishesSinceWipe = 0;
        this.effects.triggerClothWipe();
        this.sound.playWipe();
      }

      if (this.dishes > this.save.bestDishes) this.save.bestDishes = this.dishes;
      writeSaveData(this.save);

      if (this.mode === 'classic') {
        this.checkRushHour();
        if (this.stageDishes >= this.stageConfig.targetDishes) {
          this.enterStageClear();
          return earnedBonus;
        }
      }
    }

    this.hudDirty = true;
    return earnedBonus;
  }

  private dismissGroup(group: DishGroup, label: string, color: string): void {
    group.state = 'expired';
    let lx = WORLD.width * 0.5;
    let ly = 360;
    for (const p of this.pieces) {
      if (p.groupId !== group.id) continue;
      p.removing = true;
      p.vz = 140;
      lx = p.x;
      ly = p.y;
    }
    for (const t of this.tentacles) {
      if (t.groupId !== group.id) continue;
      t.alpha = 0;
    }
    for (const s of this.strips) {
      if (s.groupId !== group.id) continue;
      s.removing = true;
      lx = s.x;
      ly = s.y;
    }
    this.effects.spawnText(lx, ly - 24, label, color, 20);
  }

  private addPlateGarnish(recipeId: FoodId): void {
    const recipe = FOOD_RECIPES[recipeId];
    this.garnishes.push({
      x: randRange(-WORLD.servePlate.w * 0.34, WORLD.servePlate.w * 0.34),
      y: randRange(-10, 10),
      r: randRange(6.5, 10.5),
      color: recipe.palette.outer,
      accent: recipe.palette.innerAccent || recipe.palette.inner,
      angle: randRange(0, Math.PI),
      scale: randRange(0.85, 1.15),
    });
    if (this.garnishes.length > 16) this.garnishes.shift();
    this.servePlatePop = Math.max(this.servePlatePop, 0.45);
  }

  private hasActiveBoss(): boolean {
    for (const g of this.groups.values()) {
      if ((g.isBoss || g.isSpecialOrder) && (g.state === 'active' || g.state === 'finishing')) return true;
    }
    return false;
  }

  private getBossHud(): HudSnapshot['boss'] {
    for (const g of this.groups.values()) {
      if (g.isBoss && (g.state === 'active' || g.state === 'finishing')) {
        return {
          name: FOOD_RECIPES[g.recipeId].name,
          ratio: clamp(1 - g.cutsDone / g.requiredCuts, 0, 1),
          cutsLeft: Math.max(0, g.requiredCuts - g.cutsDone),
          timeLeft: Math.max(0, g.patience),
          icon: '👑',
          accent: 'boss',
          actionHint: `剩 ${Math.max(0, g.requiredCuts - g.cutsDone)} 刀`,
        };
      }
      if (g.isSpecialOrder && (g.state === 'active' || g.state === 'finishing')) {
        const strip = this.strips.find((s) => s.groupId === g.id);
        const needPat = strip ? Math.max(0, strip.patNeeded - strip.patDone) : 0;
        const left = Math.max(0, g.requiredCuts - g.cutsDone);
        return {
          name: '限时手打乌冬',
          ratio: clamp(1 - g.cutsDone / g.requiredCuts, 0, 1),
          cutsLeft: left,
          timeLeft: Math.max(0, g.patience),
          icon: '🍜',
          accent: 'noodle',
          actionHint: needPat > 0 ? `先拍 ${needPat} 下` : left === 0 ? '✓ 完成!' : `剩 ${left} 条`,
        };
      }
    }
    return null;
  }

  /**
   * 计算 3 大救命道具的智能危机高亮（引导玩家在最紧张的时刻点道具）
   */
  private computeUrgentProps(): Record<PropId, boolean> {
    if (this.phase !== 'playing' || this.mode !== 'classic') {
      return { freeze: false, slash: false, fever: false };
    }
    let lowPatience = false;
    let activeNormal = 0;
    let hasHazard = false;
    let hasBoss = false;
    for (const g of this.groups.values()) {
      if (g.state !== 'active') continue;
      if (g.isHazard) hasHazard = true;
      else if (g.isBoss) {
        hasBoss = true;
        if (g.patience < 5.5) lowPatience = true;
      } else {
        activeNormal++;
        if (g.maxPatience < 900 && g.patience / g.maxPatience < 0.36) lowPatience = true;
      }
    }
    const icedCount = this.pieces.filter((p) => p.iceHp > 0 && !p.serving && !p.removing).length;
    return {
      freeze: this.freezeTimer <= 0 && lowPatience,
      slash: activeNormal >= 3 || this.effects.inkBlots.length > 0 || (activeNormal >= 2 && hasHazard),
      fever: !this.feverActive && (hasBoss || icedCount >= 2),
    };
  }

  private emitHud(force: boolean): void {
    if (!force && !this.hudDirty && this.lastHudPush < 0.08) return;
    this.hudDirty = false;
    this.lastHudPush = 0;

    this.onHudChange({
      phase: this.phase,
      mode: this.mode,
      day: this.stageConfig.day,
      dayTitle: this.stageConfig.title,
      daySubtitle: this.stageConfig.subtitle,
      nextDayHint: this.stageConfig.unlockHint ?? '',
      targetDishes: this.stageConfig.targetDishes,
      stageDishes: this.stageDishes,
      isRushHour: this.isRushHour,
      freezeTimer: this.freezeTimer,
      reviveUsed: this.reviveUsed,
      maxRevives: MAX_REVIVES_PER_STAGE,
      failStreak: this.failStreak,
      props: { ...this.save.props },
      urgentProps: this.computeUrgentProps(),
      score: this.score,
      stageScore: Math.max(0, this.score - this.stageStartScore),
      bestScore: this.save.bestScore,
      bestDay: this.save.bestDay,
      isNewBest: this.isNewBest,
      dishes: this.dishes,
      slices: this.slices,
      combo: this.combo,
      maxCombo: this.maxCombo,
      perfectCount: this.perfectCount,
      lives: this.lives,
      maxLives: PHYSICS.maxLives,
      fever: this.fever,
      feverActive: this.feverActive,
      boss: this.getBossHud(),
    });
  }

  private renderFrame(): void {
    const shakeMag = this.trauma * this.trauma;
    const shakeX = Math.sin(this.shakeClock * 1.7) * 10 * shakeMag;
    const shakeY = Math.sin(this.shakeClock * 2.3) * 8 * shakeMag;
    const shakeRoll = Math.sin(this.shakeClock * 1.1) * 0.018 * shakeMag;

    this.renderer.render(
      this.ctx,
      this.viewW,
      this.viewH,
      this.scale,
      this.offsetX,
      this.offsetY,
      {
        time: this.simTime,
        feverActive: this.feverActive,
        feverRatio: this.fever / PHYSICS.feverMax,
        freezeTimer: this.freezeTimer,
        isRushHour: this.isRushHour,
        shakeX,
        shakeY,
        shakeRoll,
        pieces: this.pieces,
        tentacles: this.tentacles,
        strips: this.strips,
        groups: this.groups,
        hands: this.hands,
        garnishes: this.garnishes,
        servePlatePop: this.servePlatePop,
        nextFoodId: this.nextFoodId,
        showPreview: this.phase !== 'title',
        pointerWorld: this.hoverWorld,
        activeBlade: this.activeBlade,
        knifeSkin: KNIFE_SKINS[this.save.settings.knifeId],
        showBlade: this.save.settings.showBlade,
        isTitle: this.phase === 'title',
        damageFlash: this.damageFlash,
        effects: this.effects,
        textures: this.textures,
      }
    );
  }
}
