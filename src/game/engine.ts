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
  type SaveData,
  type SlicePiece,
  type Tentacle,
  type Vec2,
} from './types';
import { clamp, randRange, undirectedAngleDiff } from './math';
import { pointInPolygon } from './polygon';
import { FOOD_RECIPES, KNIFE_SKINS, pickNextFood } from './recipes';
import {
  applyBladeIndent,
  applyJiggleImpulse,
  applyRadialBounce,
  createFoodEntities,
  resetEntityIds,
  resolvePieceCollisions,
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

const SAVE_KEY = 'squishy_chef_save_v2';

interface ActivePointer {
  id: number;
  x: number;
  y: number;
  downX: number;
  downY: number;
  movedDist: number;
  lastTime: number;
  slicedAnything: boolean;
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
        totalSlices: 0,
        discoveredFoods: ['octopus'],
        settings: { ...DEFAULT_SETTINGS },
      };
    }
    const parsed = JSON.parse(raw) as Partial<SaveData>;
    return {
      bestScore: parsed.bestScore ?? 0,
      bestDishes: parsed.bestDishes ?? 0,
      bestCombo: parsed.bestCombo ?? 0,
      totalSlices: parsed.totalSlices ?? 0,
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
      totalSlices: 0,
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
 * 评定无虚线自由切割的特色刀工奖励（不束缚玩家，但切得好就给惊喜暴击！）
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
 * 《弹弹主厨》主游戏引擎（无虚线自由切割 + 差异化物理反馈版）
 */
export class SquishyChefEngine {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private renderer = new GameRenderer();
  private effects = new EffectsManager();
  private textures: ProceduralTextures;
  public sound = new SoundEngine();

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
  private score = 0;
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
  private nextBossAt: number = PHYSICS.bossEveryDishes;
  private hazardCooldown = 2;

  private pieces: SlicePiece[] = [];
  private tentacles: Tentacle[] = [];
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
    this.applySettingsToSound();

    this.resize();
    this.bindEvents();
    this.setupTitleScene();
    this.emitHud(true);

    (window as unknown as { __squishyChef?: unknown }).__squishyChef = {
      getState: () => ({
        phase: this.phase,
        mode: this.mode,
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
          topLagX: p.topLagX,
          tipReveal: p.tipReveal,
        })),
        tentacles: this.tentacles.length,
        oozePuddles: this.effects.oozePuddles.length,
        cheeseStrands: this.effects.cheeseStrands.length,
        inkBlots: this.effects.inkBlots.length,
        wipeActive: this.effects.wipe.active,
        viewport: { scale: this.scale, offsetX: this.offsetX, offsetY: this.offsetY },
      }),
      worldToClient: (wx: number, wy: number) => ({
        x: this.offsetX + wx * this.scale,
        y: this.offsetY + wy * this.scale,
      }),
      spawnFood: (id: FoodId, x?: number, y?: number) => {
        this.spawnDishNow(id, x, y, 0, 0, 12, 0);
      },
      clearBoard: () => {
        this.resetWorldObjects();
        this.spawnTimer = 999;
      },
      triggerFever: () => this.activateFever(),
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
    this.sound.setMusicState(false, false);
    this.resetWorldObjects();
    this.feverActive = false;
    this.fever = 0;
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
      inkTimer: 999,
      pieceCount: 1,
    });
    this.emitHud(true);
  }

  public startNewGame(mode?: GameMode, keepDemoSlices = false): void {
    if (mode) this.mode = mode;
    this.sound.unlock();
    this.phase = 'playing';
    this.score = 0;
    this.isNewBest = false;
    this.dishes = 0;
    this.slices = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.comboTimer = 0;
    this.perfectCount = 0;
    this.lives = PHYSICS.maxLives;
    this.fever = 0;
    this.feverActive = false;
    this.feverTimer = 0;
    this.dishesSinceWipe = 0;
    this.nextBossAt = PHYSICS.bossEveryDishes;
    this.hazardCooldown = 3;
    this.lastSpawnedFood = null;
    this.damageFlash = 0;
    this.garnishes.length = 0;

    if (!keepDemoSlices) {
      this.resetWorldObjects();
      this.nextFoodId = 'octopus';
      this.spawnTimer = 0.2;
    } else {
      // 刚切完标题页大章鱼，第一道紧接着送爆浆溏心蛋，惊喜感爆棚！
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
    this.pieces.length = 0;
    this.tentacles.length = 0;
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
      this.pointers.set(e.pointerId, {
        id: e.pointerId,
        x: w.x,
        y: w.y,
        downX: w.x,
        downY: w.y,
        movedDist: 0,
        lastTime: performance.now(),
        slicedAnything: false,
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
        // 高速甩刀会轻轻甩掉刀面残留汁水
        this.activeBlade.stainAlpha = Math.max(0, this.activeBlade.stainAlpha - dt * 1.4);
      }

      // 擦除章鱼墨汁 & 搅动流心蛋黄液洼涟漪！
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
        if (!piece.serving && !piece.removing) {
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
        if (!p.slicedAnything && p.movedDist < 14 && (this.phase === 'playing' || this.phase === 'title')) {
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
        else if (this.phase === 'paused') this.resumeGame();
      }
    });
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
    this.offsetY = extraH > 40 ? extraH * 0.36 : extraH * 0.5;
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
    if (this.phase === 'paused') return;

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
      (this.phase === 'playing' && (this.feverActive || this.hasActiveBoss()) && this.lastHudPush >= 0.08)
    ) {
      this.emitHud(false);
    }
  }

  private stepSimulation(dt: number): void {
    this.simTime += dt;
    const snappedCheese = this.effects.update(dt, this.pieces);
    if (snappedCheese) {
      this.sound.playCheeseSnap();
    }

    for (let i = this.hands.length - 1; i >= 0; i--) {
      const hand = this.hands[i];
      hand.progress += dt / hand.duration;
      if (!hand.released && hand.progress >= 0.44) {
        hand.released = true;
        this.releaseFoodFromHand(hand);
      }
      if (hand.progress >= 1) {
        this.hands.splice(i, 1);
      }
    }

    // 抹布扫过时轻推食材产生 Q 弹顶部摇摆！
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
      if (p.isMainBody && !p.serving && !p.removing) {
        hostMap.set(p.groupId, p);
      }
    }
    for (let i = this.tentacles.length - 1; i >= 0; i--) {
      const t = this.tentacles[i];
      const host = t.detached ? undefined : hostMap.get(t.groupId);
      if (!t.detached && !host) {
        t.detached = true;
        t.cutStart = true;
      }
      stepTentaclePhysics(t, host, dt, this.simTime, this.hoverWorld);
      if ((t.serving && t.serveT >= 1) || t.alpha <= 0.02) {
        this.tentacles.splice(i, 1);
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
        g.finishDelay -= dt;
        if (g.finishDelay <= 0) {
          this.serveGroup(g, true);
        }
      } else if (g.state === 'active') {
        if (this.mode === 'classic') {
          const speedFactor = this.feverActive && !g.isBoss ? 0.5 : 1;
          g.patience -= dt * speedFactor;

          const recipe = FOOD_RECIPES[g.recipeId];
          if (recipe.isOctopus && g.cutsDone < g.requiredCuts) {
            g.inkTimer -= dt;
            if (g.inkTimer <= 0) {
              g.inkTimer = g.isBoss ? 6.5 : 8.5;
              const host = hostMap.get(gid);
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
          this.tentacles.some((t) => t.groupId === gid);
        if (!stillHas) this.groups.delete(gid);
      }
    }

    this.stepSpawner(dt);
  }

  private stepSpawner(dt: number): void {
    const activeGroups = Array.from(this.groups.values()).filter(
      (g) => g.state === 'active' || g.state === 'entering'
    );
    const activeNormal = activeGroups.filter((g) => !g.isHazard);
    const hasBoss = activeGroups.some((g) => g.isBoss);
    const pendingHands = this.hands.length;

    if (hasBoss) return;

    if (
      this.mode === 'classic' &&
      this.dishes >= this.nextBossAt &&
      activeNormal.length === 0 &&
      pendingHands === 0
    ) {
      this.nextBossAt += PHYSICS.bossEveryDishes;
      this.spawnDishWithHand('boss_octopus');
      this.effects.spawnText(WORLD.width * 0.5, 224, '👑 章鱼王驾到！', '#ffe066', 26, '限时狂切回血');
      this.sound.playFeverStart();
      return;
    }

    const maxConcurrent =
      this.mode === 'zen'
        ? 2
        : this.feverActive
          ? 3
          : this.dishes < 3
            ? 1
            : this.dishes < 10
              ? 2
              : 3;

    if (activeNormal.length + pendingHands >= maxConcurrent) return;

    this.spawnTimer -= dt;
    if (activeNormal.length === 0 && pendingHands === 0 && this.spawnTimer > 0.28) {
      this.spawnTimer = 0.28;
    }

    if (this.spawnTimer <= 0) {
      const idToSpawn = this.nextFoodId;
      this.lastSpawnedFood = idToSpawn;
      this.nextFoodId = pickNextFood(this.dishes + 1, this.lastSpawnedFood);
      this.spawnDishWithHand(idToSpawn);

      if (this.mode === 'classic' && this.dishes >= 4) {
        this.hazardCooldown--;
        const hasHazard = activeGroups.some((g) => g.isHazard);
        if (this.hazardCooldown <= 0 && !hasHazard && Math.random() < 0.48) {
          this.hazardCooldown = Math.max(2, 4 - Math.floor(this.dishes / 12));
          this.spawnDishWithHand('puffer_bomb');
        }
      }

      const baseInterval =
        this.mode === 'zen'
          ? 1.9
          : this.feverActive
            ? 0.98
            : Math.max(1.25, 2.55 - this.dishes * 0.065);
      this.spawnTimer = baseInterval;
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
        y: randRange(WORLD.board.y + 102, WORLD.board.y + WORLD.board.h - 115),
      };
      let minD = 9999;
      for (const p of this.pieces) {
        if (p.serving || p.removing) continue;
        const d = Math.hypot(cand.x - p.x, cand.y - p.y);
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
      duration: recipe.isBoss ? 0.62 : 0.48,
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
    vz = 110
  ): void {
    const recipe = FOOD_RECIPES[recipeId];
    const spot =
      x !== undefined && y !== undefined ? { x, y } : this.pickFreeBoardSpot(recipe.isBoss ?? false);
    const gid = this.nextGroupId++;

    const { piece, tentacles } = createFoodEntities(recipeId, gid, spot.x, spot.y, {
      vx,
      vy,
      z,
      vz,
      angle: recipe.isBoss || recipe.id === 'shrimp' ? randRange(-0.12, 0.12) : randRange(-0.22, 0.22),
    });

    // 只有高空抛落时才施加落地前初始形变；静止放置时保持圆润饱满
    if (z > 20) applyRadialBounce(piece, 0.36);
    this.pieces.push(piece);
    this.tentacles.push(...tentacles);

    const patienceScale = recipe.isBoss || recipe.isHazard ? 1 : Math.max(0.68, 1 - this.dishes * 0.015);
    const maxPatience = this.mode === 'zen' ? 9999 : recipe.patience * patienceScale;

    this.groups.set(gid, {
      id: gid,
      recipeId,
      cutsDone: 0,
      requiredCuts: recipe.requiredCuts,
      craftBonusCount: 0,
      cutAngles: [],
      patience: maxPatience,
      maxPatience,
      state: 'active',
      finishDelay: 0,
      isBoss: recipe.isBoss ?? false,
      isHazard: recipe.isHazard ?? false,
      inkTimer: recipe.isBoss ? 5.2 : 6.8,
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

    // 1. 章鱼触手精准分段切断
    const newTentacles: Tentacle[] = [];
    for (let i = this.tentacles.length - 1; i >= 0; i--) {
      const t = this.tentacles[i];
      const res = trySliceTentacle(t, a, b);
      if (!res) continue;

      if (res.removeOriginal) this.tentacles.splice(i, 1);
      newTentacles.push(res.severed);
      hitsInThisSlash++;
      lastHitPos = res.hitPoint;
      if (ptr) ptr.slicedAnything = true;

      const group = this.groups.get(t.groupId);
      const recipe = FOOD_RECIPES[group?.recipeId ?? 'octopus'];
      const host = this.pieces.find((p) => p.groupId === t.groupId && p.isMainBody);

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

    // 2. 软体多边形任意切割 + 6 类差异化切割效果！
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

      if (piece.isTitleDemo) {
        demoHeadSliced = true;
      }

      const group = this.groups.get(piece.groupId);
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

      // 菜刀沾染对应食材汁液（手粉/干年糕不沾湿色）
      if (!recipe.cutEffects.powderPuff) {
        this.activeBlade.stainColor = recipe.cutEffects.ooze?.color ?? recipe.palette.juice;
        this.activeBlade.stainAlpha = recipe.cutEffects.ooze ? 0.95 : 0.78;
      }

      // 触发食材专属 6 类切割效果！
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

      // 浓稠流心液洼（溏心蛋黄 / 抹茶焦糖 / 西瓜汁）
      if (profile.ooze && piece.generation <= 1) {
        const shouldOoze = recipe.id !== 'onsen_egg' || !piece.oozeTriggered;
        if (shouldOoze) {
          childA.oozeTriggered = true;
          childB.oozeTriggered = true;
          const scale = piece.generation === 0 ? 1.0 : 0.65;
          this.effects.spawnOozePuddle(res.cutMidWorld.x, res.cutMidWorld.y + 8, profile.ooze, scale);
        }
      }

      // 弹性芝士拉丝（芝士烤年糕专属！）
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
      this.fever = Math.min(PHYSICS.feverMax, this.fever + (isBonus ? 13 : 6.8));
      if (this.fever >= PHYSICS.feverMax) {
        this.activateFever();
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
      // 溏心蛋和芝士年糕多留一点欣赏流心/拉丝的解压时间！
      const extraEnjoy =
        group.recipeId === 'onsen_egg' || group.recipeId === 'cheese_mochi' ? 0.45 : 0;
      group.finishDelay =
        (group.isBoss ? 0.88 : this.mode === 'zen' ? 1.35 : 0.72) + extraEnjoy;
    }

    this.hudDirty = true;
  }

  private activateFever(): void {
    this.feverActive = true;
    this.fever = PHYSICS.feverMax;
    this.feverTimer = PHYSICS.feverDuration;
    this.sound.playFeverStart();
    this.sound.setMusicState(true, true);
    this.sound.vibrate([16, 28, 22]);
    this.addTrauma(0.42);
    this.effects.spawnConfetti(WORLD.width * 0.5, 218, 28);
    this.effects.spawnText(WORLD.width * 0.5, 212, '狂热主厨时刻！', '#ffe066', 25, '得分 ×3 · 金刀无敌');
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
      this.enterGameOver();
    }
  }

  private enterGameOver(): void {
    this.phase = 'gameover';
    this.sound.setMusicState(false, false);
    if (this.dishes > this.save.bestDishes) this.save.bestDishes = this.dishes;
    writeSaveData(this.save);
    this.emitHud(true);
  }

  private serveGroup(group: DishGroup, awardPoints: boolean): void {
    if (group.state === 'served') return;
    group.state = 'served';
    const recipe = FOOD_RECIPES[group.recipeId];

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

    if (awardPoints) {
      this.dishes++;
      this.dishesSinceWipe++;
      this.servePlatePop = 1;
      const feverMult = this.feverActive ? 2 : 1;
      const bonus = (recipe.serveBonus + group.craftBonusCount * 25) * feverMult;
      this.addScore(bonus);
      this.sound.playServeBell(group.isBoss);

      const tx = count > 0 ? avgX / count : WORLD.width * 0.5;
      const ty = count > 0 ? avgY / count : 360;

      if (group.isBoss) {
        if (this.lives < PHYSICS.maxLives) {
          this.lives++;
          this.effects.spawnText(tx, ty - 26, '👑 章鱼王出餐!', '#ffe066', 28, `+${bonus} · 回复 ❤️`);
        } else {
          this.effects.spawnText(tx, ty - 26, '👑 章鱼王出餐!', '#ffe066', 28, `+${bonus}`);
        }
        this.effects.spawnConfetti(tx, ty, 38);
      } else {
        this.effects.spawnText(
          WORLD.servePlate.x - 10,
          WORLD.servePlate.y + 38,
          `上菜 +${bonus}`,
          '#b2f2bb',
          17
        );
      }

      if (this.dishesSinceWipe >= PHYSICS.wipeEveryDishes) {
        this.dishesSinceWipe = 0;
        this.effects.triggerClothWipe();
        this.sound.playWipe();
      }

      if (this.dishes > this.save.bestDishes) {
        this.save.bestDishes = this.dishes;
      }
      writeSaveData(this.save);
    }

    this.hudDirty = true;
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
      if (g.isBoss && (g.state === 'active' || g.state === 'finishing')) return true;
    }
    return false;
  }

  private getBossHud(): HudSnapshot['boss'] {
    for (const g of this.groups.values()) {
      if (g.isBoss && (g.state === 'active' || g.state === 'finishing')) {
        return {
          name: FOOD_RECIPES[g.recipeId].name,
          ratio: clamp(1 - g.cutsDone / g.requiredCuts, 0, 1),
          timeLeft: Math.max(0, g.patience),
        };
      }
    }
    return null;
  }

  private emitHud(force: boolean): void {
    if (!force && !this.hudDirty && this.lastHudPush < 0.08) return;
    this.hudDirty = false;
    this.lastHudPush = 0;

    this.onHudChange({
      phase: this.phase,
      mode: this.mode,
      score: this.score,
      bestScore: this.save.bestScore,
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
        shakeX,
        shakeY,
        shakeRoll,
        pieces: this.pieces,
        tentacles: this.tentacles,
        groups: this.groups,
        hands: this.hands,
        garnishes: this.garnishes,
        servePlatePop: this.servePlatePop,
        nextFoodId: this.nextFoodId,
        showPreview: this.phase === 'playing' || this.phase === 'paused',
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
