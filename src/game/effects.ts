import {
  WORLD,
  type CheeseStrand,
  type CutEffectProfile,
  type InkBlot,
  type KnifeSkin,
  type OozePuddle,
  type SlicePiece,
  type Vec2,
} from './types';
import { clamp, easeInOutCubic, hexToRgba, randRange, seededRandom, TAU } from './math';
import { pieceLocalToWorld } from './entities';

export interface TrailPoint {
  x: number;
  y: number;
  life: number;
  maxLife: number;
  width: number;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  z: number;
  vz: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  kind:
    | 'droplet'
    | 'spray'
    | 'spark'
    | 'seed'
    | 'petal'
    | 'ring'
    | 'confetti'
    | 'steam'
    | 'powder'
    | 'crumb'
    | 'flake'
    | 'crystal'
    | 'bubble';
  angle: number;
  angVel: number;
}

export interface SlashFlash {
  x: number;
  y: number;
  angle: number;
  length: number;
  color: string;
  life: number;
  maxLife: number;
  perfect: boolean;
}

export interface FloatingText {
  x: number;
  y: number;
  vy: number;
  text: string;
  subText?: string;
  color: string;
  stroke: string;
  size: number;
  life: number;
  maxLife: number;
  scale: number;
}

export interface ClothWipe {
  active: boolean;
  progress: number;
  duration: number;
  lastClearedX: number;
  /** 擦拭后砧板上清爽水光挥发倒计时（秒） */
  wetSheenLife: number;
}

let nextInkId = 1;
let nextOozeId = 1;
let nextStrandId = 1;

/**
 * 差异化切割特效管理器
 * - 支持 6 大切割反馈：高压爆汁水柱、缓慢流淌液洼（溏心蛋/焦糖/西瓜汁）、弹性绷断芝士拉丝、
 *   脆皮/蛋屑/葱花/晶块、细腻糯米手粉雾、飞散黑籽与盐渍樱花瓣
 * - 离屏 stainCanvas 缓存刀痕与汁水污渍，抹布擦拭时同步清除液洼与墨汁并留下清爽挥发水光
 */
export class EffectsManager {
  public trails = new Map<number, TrailPoint[]>();
  public particles: Particle[] = [];
  public flashes: SlashFlash[] = [];
  public texts: FloatingText[] = [];
  public inkBlots: InkBlot[] = [];
  public oozePuddles: OozePuddle[] = [];
  public cheeseStrands: CheeseStrand[] = [];
  /** ⚡ 厨神一闪全屏斩击动画进度 0..1（0 表示未激活） */
  public megaSlashLife = 0;
  public wipe: ClothWipe = {
    active: false,
    progress: 0,
    duration: 0.76,
    lastClearedX: 0,
    wetSheenLife: 0,
  };

  /** 离屏污渍层（仅覆盖砧板区域） */
  public stainCanvas: HTMLCanvasElement;
  private stainCtx: CanvasRenderingContext2D;
  private stainScale = 2;

  constructor() {
    this.stainCanvas = document.createElement('canvas');
    this.stainCanvas.width = Math.round(WORLD.board.w * this.stainScale);
    this.stainCanvas.height = Math.round(WORLD.board.h * this.stainScale);
    const ctx = this.stainCanvas.getContext('2d');
    if (!ctx) throw new Error('无法初始化污渍层 Canvas');
    this.stainCtx = ctx;
    this.stainCtx.scale(this.stainScale, this.stainScale);
  }

  public clearAll(): void {
    this.trails.clear();
    this.particles.length = 0;
    this.flashes.length = 0;
    this.texts.length = 0;
    this.inkBlots.length = 0;
    this.oozePuddles.length = 0;
    this.cheeseStrands.length = 0;
    this.megaSlashLife = 0;
    this.wipe.active = false;
    this.wipe.wetSheenLife = 0;
    this.clearStains();
  }

  public clearStains(): void {
    this.stainCtx.save();
    this.stainCtx.setTransform(1, 0, 0, 1, 0, 0);
    this.stainCtx.clearRect(0, 0, this.stainCanvas.width, this.stainCanvas.height);
    this.stainCtx.restore();
  }

  public addTrailPoint(pointerId: number, x: number, y: number, speed: number, skin: KnifeSkin): void {
    let list = this.trails.get(pointerId);
    if (!list) {
      list = [];
      this.trails.set(pointerId, list);
    }
    const width = clamp(7.5 + speed * 0.015, 8, 27);
    list.push({ x, y, life: 0.22, maxLife: 0.22, width });
    if (list.length > 32) list.shift();

    if (skin.petalEffect && speed > 420 && Math.random() < 0.42 && this.particles.length < 260) {
      const kind =
        skin.petalEffect === 'sakura'
          ? 'petal'
          : skin.petalEffect === 'water'
            ? 'bubble'
            : 'spark';
      this.particles.push({
        x: x + randRange(-8, 8),
        y: y + randRange(-8, 8),
        vx: randRange(-48, 48),
        vy: randRange(-40, 55),
        z: 6,
        vz: randRange(15, 65),
        size: kind === 'petal' ? randRange(5, 8.5) : randRange(2.5, 5),
        color: skin.sparkColor,
        alpha: 0.9,
        life: randRange(0.32, 0.58),
        maxLife: 0.58,
        kind,
        angle: randRange(0, TAU),
        angVel: randRange(-6, 6),
      });
    }
  }

  /**
   * 在桧木砧板上留下细腻刀痕与水彩感汁水/微屑渍
   */
  public stampBoardCut(
    wx: number,
    wy: number,
    angle: number,
    length: number,
    juiceColor: string,
    options?: { isHeavy?: boolean; burst?: boolean; powder?: string; crumbColor?: string }
  ): void {
    const lx = wx - WORLD.board.x;
    const ly = wy - WORLD.board.y;
    const ctx = this.stainCtx;
    const isHeavy = options?.isHeavy ?? false;

    ctx.save();
    ctx.translate(lx, ly);
    ctx.rotate(angle);
    const half = Math.min(length * 0.54, 64);
    ctx.strokeStyle = isHeavy ? 'rgba(124, 84, 42, 0.28)' : 'rgba(136, 96, 54, 0.19)';
    ctx.lineWidth = isHeavy ? 2.1 : 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-half, 0);
    ctx.lineTo(half, 0);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(255, 248, 232, 0.24)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-half * 0.85, 1.1);
    ctx.lineTo(half * 0.85, 1.1);
    ctx.stroke();
    ctx.restore();

    // 放射状汁水点或糯米粉印
    ctx.save();
    if (options?.powder) {
      for (let i = 0; i < 6; i++) {
        const bx = lx + randRange(-half * 0.8, half * 0.8);
        const by = ly + randRange(-18, 18);
        const br = randRange(5, 14);
        ctx.fillStyle = 'rgba(255, 252, 246, 0.26)';
        ctx.beginPath();
        ctx.arc(bx, by, br, 0, TAU);
        ctx.fill();
      }
    } else {
      const blotCount = options?.burst ? 8 : isHeavy ? 5 : 3;
      for (let i = 0; i < blotCount; i++) {
        const dist = randRange(-half * 0.9, half * 0.9);
        const off = randRange(options?.burst ? -30 : -14, options?.burst ? 30 : 14);
        const bx = lx + Math.cos(angle) * dist - Math.sin(angle) * off;
        const by = ly + Math.sin(angle) * dist + Math.cos(angle) * off;
        const br = randRange(options?.burst ? 3.5 : 4, options?.burst ? 16 : 12);
        const color = juiceColor.startsWith('#')
          ? hexToRgba(juiceColor, randRange(0.11, options?.burst ? 0.24 : 0.18))
          : juiceColor;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.ellipse(bx, by, br, br * randRange(0.55, 1.0), randRange(0, TAU), 0, TAU);
        ctx.fill();
      }
    }

    // 落在砧板上的极细烤皮/蛋屑点
    if (options?.crumbColor) {
      for (let i = 0; i < 6; i++) {
        const cx = lx + randRange(-38, 38);
        const cy = ly + randRange(-26, 26);
        ctx.fillStyle = options.crumbColor;
        ctx.globalAlpha = 0.65;
        ctx.beginPath();
        ctx.ellipse(cx, cy, randRange(1.2, 2.5), randRange(0.9, 1.9), randRange(0, TAU), 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /**
   * 食材专属差异化切割爆裂效果（爆汁 / 流心 / 碎屑 / 手粉雾 / 晶块 / 花瓣 / 黑籽）
   */
  public spawnSliceBurst(
    x: number,
    y: number,
    angle: number,
    length: number,
    juice: string,
    juiceLight: string,
    options?: {
      craftBonus?: boolean;
      profile?: CutEffectProfile;
      intensity?: number;
      sparkColor?: string;
    }
  ): void {
    const intensity = options?.intensity ?? 1;
    const bonus = options?.craftBonus ?? false;
    const profile = options?.profile;

    // 1. 斩击星芒闪光
    this.flashes.push({
      x,
      y,
      angle,
      length: Math.max(length * 1.65, bonus ? 168 : 112),
      color: bonus ? '#ffe066' : options?.sparkColor ?? '#ffffff',
      life: bonus ? 0.28 : 0.2,
      maxLife: bonus ? 0.28 : 0.2,
      perfect: bonus,
    });

    // 2. 扩散水光环
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      z: 2,
      vz: 0,
      size: bonus ? 19 : 12,
      color: bonus ? '#ffd43b' : juiceLight,
      alpha: bonus ? 0.85 : 0.58,
      life: bonus ? 0.34 : 0.24,
      maxLife: bonus ? 0.34 : 0.24,
      kind: 'ring',
      angle: 0,
      angVel: 0,
    });

    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const normX = -dirY;
    const normY = dirX;

    // 3. 基础果汁水珠（干性手粉/烤年糕减少水珠、强化粉雾与碎屑，反差更强！）
    const isDry = Boolean(profile?.powderPuff || profile?.cheeseStretch);
    const dropCount = isDry
      ? Math.round(5 * intensity)
      : Math.round((profile?.burstJuice ? 22 : bonus ? 18 : 12) * intensity);

    for (let i = 0; i < dropCount; i++) {
      if (this.particles.length > 300) break;
      const along = randRange(-1, 1);
      const side = (i % 2 === 0 ? 1 : -1) * randRange(0.45, profile?.burstJuice ? 1.55 : 1.2);
      const speed = randRange(120, profile?.burstJuice ? 390 : 300) * intensity;
      const vx = (dirX * along * 0.55 + normX * side) * speed;
      const vy = (dirY * along * 0.55 + normY * side) * speed;
      const life = randRange(0.28, 0.58);
      this.particles.push({
        x: x + dirX * randRange(-16, 16),
        y: y + dirY * randRange(-16, 16),
        vx,
        vy,
        z: randRange(4, 15),
        vz: randRange(130, profile?.burstJuice ? 340 : 280),
        size: randRange(3.2, profile?.burstJuice ? 9.2 : 7.6),
        color: i % 3 === 0 ? juiceLight : juice,
        alpha: 0.96,
        life,
        maxLife: life,
        kind: 'droplet',
        angle: Math.atan2(vy, vx),
        angVel: 0,
      });
    }

    // 4. 高压爆汁细长水柱（西瓜、草莓果冻、水信玄饼、章鱼）
    if (profile?.burstJuice) {
      for (let i = 0; i < 8; i++) {
        if (this.particles.length > 320) break;
        const side = i % 2 === 0 ? 1 : -1;
        const spreadAngle = angle + side * (Math.PI * 0.5 + randRange(-0.55, 0.55));
        const sp = randRange(260, 440);
        this.particles.push({
          x: x + dirX * randRange(-18, 18),
          y: y + dirY * randRange(-18, 18),
          vx: Math.cos(spreadAngle) * sp,
          vy: Math.sin(spreadAngle) * sp,
          z: 8,
          vz: randRange(90, 210),
          size: randRange(11, 20),
          color: i % 2 === 0 ? juiceLight : juice,
          alpha: 0.88,
          life: 0.22,
          maxLife: 0.22,
          kind: 'spray',
          angle: spreadAngle,
          angVel: 0,
        });
      }
    }

    // 5. 细腻手粉烟雾（草莓雪媚娘专属）
    if (profile?.powderPuff) {
      for (let i = 0; i < 12; i++) {
        const a = randRange(0, TAU);
        const sp = randRange(42, 138);
        const life = randRange(0.45, 0.82);
        this.particles.push({
          x: x + dirX * randRange(-20, 20),
          y: y + dirY * randRange(-20, 20),
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          z: 6,
          vz: randRange(25, 80),
          size: randRange(8, 18),
          color: profile.powderPuff,
          alpha: 0.55,
          life,
          maxLife: life,
          kind: 'powder',
          angle: a,
          angVel: randRange(-1, 1),
        });
      }
    }

    // 6. 碎屑 / 葱花柴鱼 / 晶莹果冻碎晶
    if (profile?.crumbs) {
      const c = profile.crumbs;
      for (let i = 0; i < c.count; i++) {
        if (this.particles.length > 340) break;
        const a = randRange(0, TAU);
        const sp = randRange(75, 245);
        const life = randRange(0.46, 0.88);
        this.particles.push({
          x: x + dirX * randRange(-22, 22),
          y: y + dirY * randRange(-22, 22),
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          z: randRange(6, 14),
          vz: randRange(125, 285),
          size: randRange(c.sizeMin, c.sizeMax),
          color: c.altColor && i % 2 === 1 ? c.altColor : c.color,
          alpha: 0.96,
          life,
          maxLife: life,
          kind: c.kind,
          angle: randRange(0, TAU),
          angVel: randRange(-12, 12),
        });
      }
    }

    // 7. 飘落盐渍樱花瓣（樱花水信玄饼专属）
    if (profile?.petals) {
      for (let i = 0; i < 8; i++) {
        const a = randRange(0, TAU);
        const sp = randRange(55, 175);
        const life = randRange(0.65, 1.15);
        this.particles.push({
          x: x + randRange(-14, 14),
          y: y + randRange(-14, 14),
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          z: 12,
          vz: randRange(95, 200),
          size: randRange(6, 9.5),
          color: i % 3 === 0 ? '#ffd9e6' : profile.petals,
          alpha: 0.95,
          life,
          maxLife: life,
          kind: 'petal',
          angle: randRange(0, TAU),
          angVel: randRange(-6, 6),
        });
      }
    }

    // 8. 特色刀工暴击金色星火
    if (bonus) {
      for (let i = 0; i < 10; i++) {
        const a = randRange(0, TAU);
        const sp = randRange(110, 270);
        this.particles.push({
          x,
          y,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          z: 10,
          vz: randRange(80, 180),
          size: randRange(4.2, 7.8),
          color: i % 2 === 0 ? '#fff3a1' : '#ffb703',
          alpha: 1,
          life: 0.44,
          maxLife: 0.44,
          kind: 'spark',
          angle: a,
          angVel: randRange(-8, 8),
        });
      }
    }

    // 9. 西瓜黑籽四溅
    if (profile?.seeds) {
      for (let i = 0; i < 7; i++) {
        const a = angle + randRange(-Math.PI, Math.PI);
        const sp = randRange(115, 275);
        this.particles.push({
          x: x + randRange(-10, 10),
          y: y + randRange(-10, 10),
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          z: 8,
          vz: randRange(175, 310),
          size: randRange(4.4, 5.8),
          color: '#2c1c17',
          alpha: 1,
          life: 0.72,
          maxLife: 0.72,
          kind: 'seed',
          angle: a,
          angVel: randRange(-13, 13),
        });
      }
    }
  }

  /**
   * 生成在砧板上缓缓流淌扩散的浓稠液洼（溏心蛋黄 / 琥珀焦糖 / 西瓜红汁）
   */
  public spawnOozePuddle(
    x: number,
    y: number,
    config: NonNullable<CutEffectProfile['ooze']>,
    scale = 1
  ): void {
    const rng = seededRandom(Math.floor(Math.random() * 100000));
    const lobeCount = 8;
    const lobes: OozePuddle['lobes'] = [];
    for (let i = 0; i < lobeCount; i++) {
      lobes.push({
        angle: (i / lobeCount) * TAU + (rng() - 0.5) * 0.35,
        reach: 0.78 + rng() * 0.44,
        spread: 0.3 + rng() * 0.25,
      });
    }
    this.oozePuddles.push({
      id: nextOozeId++,
      x: clamp(x, WORLD.board.x + 36, WORLD.board.x + WORLD.board.w - 36),
      y: clamp(y, WORLD.board.y + 36, WORLD.board.y + WORLD.board.h - 36),
      radius: 9,
      targetRadius: config.maxRadius * scale * randRange(0.9, 1.12),
      viscosity: config.viscosity,
      color: config.color,
      highlight: config.highlight,
      edgeColor: config.edgeColor,
      alpha: 0.96,
      life: 14,
      maxLife: 14,
      lobes,
      ripple: 0.6,
    });
    if (this.oozePuddles.length > 8) this.oozePuddles.shift();
  }

  /**
   * 刀刃划过流心液洼时荡起涟漪
   */
  public disturbOozeAt(x: number, y: number): void {
    for (const p of this.oozePuddles) {
      if (Math.hypot(x - p.x, y - p.y) < p.radius * 1.15) {
        p.ripple = Math.max(p.ripple, 1);
      }
    }
  }

  /**
   * 生成连接在芝士烤年糕两半切口之间的弹性拉丝！
   */
  public spawnCheeseStrands(
    pieceA: SlicePiece,
    pieceB: SlicePiece,
    anchors: Array<{ aLocal: Vec2; bLocal: Vec2 }>,
    config: NonNullable<CutEffectProfile['cheeseStretch']>
  ): void {
    for (let i = 0; i < anchors.length; i++) {
      const anc = anchors[i];
      const wa = pieceLocalToWorld(pieceA, anc.aLocal.x, anc.aLocal.y);
      const wb = pieceLocalToWorld(pieceB, anc.bLocal.x, anc.bLocal.y);
      // 强弱错落：中间 2 根饱满主拉丝，两侧纤细游丝，自然下垂不再像木梯子！
      const isMain = i === 1 || i === 2 || (anchors.length <= 2 && i === 0);
      this.cheeseStrands.push({
        id: nextStrandId++,
        pieceAId: pieceA.id,
        pieceBId: pieceB.id,
        localAx: anc.aLocal.x,
        localAy: anc.aLocal.y,
        localBx: anc.bLocal.x,
        localBy: anc.bLocal.y,
        color: isMain ? '#fff5c4' : '#fffbe6',
        baseWidth: isMain ? randRange(6.2, 9.2) : randRange(2.4, 4.4),
        maxLen: config.maxLen * (isMain ? randRange(1.02, 1.24) : randRange(0.76, 1.02)),
        sag: isMain ? randRange(8, 19) : randRange(-6, 22),
        snapped: false,
        snapT: 0,
        lastAx: wa.x,
        lastAy: wa.y,
        lastBx: wb.x,
        lastBy: wb.y,
      });
    }
    if (this.cheeseStrands.length > 26) {
      this.cheeseStrands.splice(0, this.cheeseStrands.length - 26);
    }
  }

  /**
   * 🧊 敲击/击碎冰冻硬壳特效（shattered=true 时 16 块冰晶炸裂四溅！）
   */
  public spawnIceHit(x: number, y: number, shattered: boolean): void {
    const count = shattered ? 18 : 7;
    for (let i = 0; i < count; i++) {
      if (this.particles.length > 340) break;
      const a = randRange(0, TAU);
      const sp = randRange(shattered ? 110 : 70, shattered ? 340 : 190);
      const life = randRange(0.32, shattered ? 0.68 : 0.45);
      this.particles.push({
        x: x + randRange(-14, 14),
        y: y + randRange(-14, 14),
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        z: randRange(8, 22),
        vz: randRange(130, shattered ? 310 : 200),
        size: randRange(shattered ? 4.5 : 3.0, shattered ? 9.2 : 5.6),
        color: i % 3 === 0 ? '#ffffff' : i % 2 === 0 ? '#a8e6ff' : '#64d2ff',
        alpha: 0.96,
        life,
        maxLife: life,
        kind: 'crystal',
        angle: randRange(0, TAU),
        angVel: randRange(-14, 14),
      });
    }
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      z: 8,
      vz: 0,
      size: shattered ? 24 : 11,
      color: '#bfefff',
      alpha: shattered ? 0.9 : 0.65,
      life: shattered ? 0.32 : 0.2,
      maxLife: shattered ? 0.32 : 0.2,
      kind: 'ring',
      angle: 0,
      angVel: 0,
    });
  }

  /**
   * 👑 VIP 过切作废的灰烟碎渣反馈
   */
  public spawnOvercutFail(x: number, y: number): void {
    for (let i = 0; i < 14; i++) {
      const a = randRange(0, TAU);
      const sp = randRange(50, 175);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        z: 8,
        vz: randRange(60, 150),
        size: randRange(8, 16),
        color: i % 2 === 0 ? '#6e5a52' : '#9c8578',
        alpha: 0.85,
        life: randRange(0.4, 0.72),
        maxLife: 0.72,
        kind: 'steam',
        angle: a,
        angVel: randRange(-3, 3),
      });
    }
  }

  /**
   * ⚡ 触发厨神一闪全屏斩击光带
   */
  public triggerMegaSlash(): void {
    this.megaSlashLife = 0.52;
    this.spawnConfetti(WORLD.width * 0.5, WORLD.board.y + WORLD.board.h * 0.45, 32);
  }

  /**
   * ❄️ 急冻状态期间飘落轻盈冰晶微雪
   */
  public spawnSnowflake(): void {
    if (this.particles.length > 260) return;
    this.particles.push({
      x: randRange(WORLD.board.x + 12, WORLD.board.x + WORLD.board.w - 12),
      y: randRange(WORLD.board.y + 12, WORLD.board.y + WORLD.board.h - 12),
      vx: randRange(-14, 14),
      vy: randRange(12, 34),
      z: 22,
      vz: 0,
      size: randRange(2.4, 4.4),
      color: '#e8f9ff',
      alpha: 0.82,
      life: 0.9,
      maxLife: 0.9,
      kind: 'spark',
      angle: randRange(0, TAU),
      angVel: 2.6,
    });
  }

  public spawnPokeRipple(x: number, y: number, color: string): void {
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      z: 4,
      vz: 0,
      size: 10,
      color,
      alpha: 0.78,
      life: 0.28,
      maxLife: 0.28,
      kind: 'ring',
      angle: 0,
      angVel: 0,
    });
  }

  public spawnConfetti(x: number, y: number, count = 26): void {
    const colors = ['#ff6b6b', '#ffd166', '#52b788', '#4ea8de', '#ff99c8', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const a = randRange(0, TAU);
      const sp = randRange(95, 340);
      const life = randRange(0.65, 1.15);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 60,
        z: 18,
        vz: randRange(160, 360),
        size: randRange(5, 9),
        color: colors[i % colors.length],
        alpha: 1,
        life,
        maxLife: life,
        kind: 'confetti',
        angle: randRange(0, TAU),
        angVel: randRange(-11, 11),
      });
    }
  }

  public spawnBombBurst(x: number, y: number, golden = false): void {
    for (let i = 0; i < 24; i++) {
      const a = randRange(0, TAU);
      const sp = randRange(80, 320);
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp,
        z: 10,
        vz: randRange(100, 240),
        size: randRange(7, 16),
        color: golden
          ? i % 2 === 0
            ? '#ffe066'
            : '#ff9f1c'
          : i % 3 === 0
            ? '#ff595e'
            : i % 3 === 1
              ? '#ffca3a'
              : '#4a3a35',
        alpha: 0.95,
        life: randRange(0.35, 0.72),
        maxLife: 0.72,
        kind: i % 2 === 0 ? 'droplet' : 'steam',
        angle: a,
        angVel: randRange(-4, 4),
      });
    }
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      z: 6,
      vz: 0,
      size: 26,
      color: golden ? '#ffd43b' : '#ff595e',
      alpha: 0.9,
      life: 0.36,
      maxLife: 0.36,
      kind: 'ring',
      angle: 0,
      angVel: 0,
    });
  }

  public spawnInkBlot(x: number, y: number): void {
    if (this.inkBlots.length >= 2) this.inkBlots.shift();
    const seed = Math.floor(Math.random() * 100000);
    const rng = seededRandom(seed);
    const radius = randRange(35, 46);
    const blobs: Array<{ dx: number; dy: number; r: number }> = [];
    for (let i = 0; i < 9; i++) {
      const a = (i / 9) * TAU + rng() * 0.4;
      const dist = radius * (0.45 + rng() * 0.65);
      blobs.push({
        dx: Math.cos(a) * dist,
        dy: Math.sin(a) * dist,
        r: radius * (0.18 + rng() * 0.28),
      });
    }
    this.inkBlots.push({
      id: nextInkId++,
      x: clamp(x, WORLD.board.x + 65, WORLD.board.x + WORLD.board.w - 65),
      y: clamp(y, WORLD.board.y + 70, WORLD.board.y + WORLD.board.h - 70),
      radius,
      alpha: 0.76,
      maxLife: 5.2,
      life: 5.2,
      seed,
      blobs,
    });
  }

  public rubInkAt(x: number, y: number): boolean {
    let rubbed = false;
    for (let i = this.inkBlots.length - 1; i >= 0; i--) {
      const b = this.inkBlots[i];
      if (Math.hypot(x - b.x, y - b.y) < b.radius * 1.15) {
        b.life -= 1.65;
        b.radius *= 0.94;
        rubbed = true;
        if (b.life <= 0) {
          this.inkBlots.splice(i, 1);
          this.spawnText(b.x, b.y, '擦净 +15', '#52b788', 15);
        }
      }
    }
    return rubbed;
  }

  public triggerClothWipe(): void {
    if (this.wipe.active) return;
    this.wipe.active = true;
    this.wipe.progress = 0;
    this.wipe.lastClearedX = 0;
  }

  public spawnText(
    x: number,
    y: number,
    text: string,
    color = '#fff8eb',
    size = 22,
    subText?: string
  ): void {
    const clampedX = clamp(x, 68, WORLD.width - 68);
    let clampedY = clamp(y, 138, WORLD.height - 96);

    for (let attempt = 0; attempt < 4; attempt++) {
      const conflict = this.texts.find(
        (t) =>
          t.life > t.maxLife * 0.45 &&
          Math.abs(t.x - clampedX) < 76 &&
          Math.abs(t.y - clampedY) < 28
      );
      if (!conflict) break;
      clampedY = Math.max(138, clampedY - 28);
    }

    this.texts.push({
      x: clampedX,
      y: clampedY,
      vy: -62,
      text,
      subText,
      color,
      stroke: '#3a2214',
      size,
      life: 0.85,
      maxLife: 0.85,
      scale: 0.4,
    });
    if (this.texts.length > 16) this.texts.shift();
  }

  /**
   * 更新全部特效，并返回本帧是否有芝士拉丝刚刚“啪”地绷断（用于触发音效）
   */
  public update(dt: number, pieces?: readonly SlicePiece[]): boolean {
    let snappedAnyStrand = false;

    for (const [id, list] of this.trails.entries()) {
      for (let i = list.length - 1; i >= 0; i--) {
        list[i].life -= dt;
        if (list[i].life <= 0) list.splice(i, 1);
      }
      if (list.length === 0) this.trails.delete(id);
    }

    // 浓稠流心液洼缓慢扩散
    for (let i = this.oozePuddles.length - 1; i >= 0; i--) {
      const p = this.oozePuddles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.oozePuddles.splice(i, 1);
        continue;
      }
      const growRate = 2.6 / Math.max(0.4, p.viscosity);
      p.radius += (p.targetRadius - p.radius) * Math.min(1, dt * growRate);
      p.ripple = Math.max(0, p.ripple - dt * 2.4);
      p.alpha = p.life < 2.2 ? (p.life / 2.2) * 0.96 : 0.96;
    }

    // 弹性芝士拉丝追踪两半切口并判断绷断
    if (pieces && this.cheeseStrands.length > 0) {
      const byId = new Map<number, SlicePiece>();
      for (const pc of pieces) byId.set(pc.id, pc);

      for (let i = this.cheeseStrands.length - 1; i >= 0; i--) {
        const s = this.cheeseStrands[i];
        const pa = byId.get(s.pieceAId);
        const pb = byId.get(s.pieceBId);

        if (!s.snapped) {
          if (!pa || !pb || pa.serving || pb.serving || pa.removing || pb.removing) {
            s.snapped = true;
          } else {
            const wa = pieceLocalToWorld(pa, s.localAx, s.localAy);
            const wb = pieceLocalToWorld(pb, s.localBx, s.localBy);
            s.lastAx = wa.x + pa.topLagX * 0.5;
            s.lastAy = wa.y - pa.z * 0.72 + pa.topLagY * 0.5 + pa.thickness * 0.4;
            s.lastBx = wb.x + pb.topLagX * 0.5;
            s.lastBy = wb.y - pb.z * 0.72 + pb.topLagY * 0.5 + pb.thickness * 0.4;
            if (Math.hypot(s.lastBx - s.lastAx, s.lastBy - s.lastAy) > s.maxLen) {
              s.snapped = true;
              snappedAnyStrand = true;
            }
          }
        } else {
          s.snapT += dt * 4.8;
          if (pa && !pa.serving) {
            const wa = pieceLocalToWorld(pa, s.localAx, s.localAy);
            s.lastAx = wa.x;
            s.lastAy = wa.y - pa.z * 0.72 + pa.thickness * 0.4;
          }
          if (pb && !pb.serving) {
            const wb = pieceLocalToWorld(pb, s.localBx, s.localBy);
            s.lastBx = wb.x;
            s.lastBy = wb.y - pb.z * 0.72 + pb.thickness * 0.4;
          }
          if (s.snapT >= 1) this.cheeseStrands.splice(i, 1);
        }
      }
    }

    // 粒子物理
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      const ratio = p.life / p.maxLife;
      if (p.kind === 'ring') {
        p.size += dt * 195;
        p.alpha = ratio * 0.75;
        continue;
      }
      if (p.kind === 'steam' || p.kind === 'powder') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.exp(-3.8 * dt);
        p.vy *= Math.exp(-3.8 * dt);
        p.size += dt * (p.kind === 'powder' ? 18 : 24);
        p.alpha = ratio * (p.kind === 'powder' ? 0.52 : 0.58);
        continue;
      }
      if (p.kind === 'spray') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.exp(-5.0 * dt);
        p.vy *= Math.exp(-5.0 * dt);
        p.alpha = ratio * 0.9;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      const airDrag = p.kind === 'petal' || p.kind === 'flake' ? 4.2 : 3.0;
      p.vx *= Math.exp(-airDrag * dt);
      p.vy *= Math.exp(-airDrag * dt);
      const grav = p.kind === 'petal' ? 360 : p.kind === 'flake' ? 560 : 980;
      p.vz -= grav * dt;
      p.z += p.vz * dt;
      if (p.z < 0) {
        p.z = 0;
        const bounce = p.kind === 'seed' || p.kind === 'crystal' ? 0.36 : p.kind === 'crumb' ? 0.25 : 0.14;
        p.vz = Math.abs(p.vz) * bounce;
        p.vx *= 0.6;
        p.vy *= 0.6;
        p.angVel *= 0.55;
      }
      p.angle += p.angVel * dt;
      p.alpha = Math.min(1, ratio * 1.45);
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      this.flashes[i].life -= dt;
      if (this.flashes[i].life <= 0) this.flashes.splice(i, 1);
    }

    for (let i = this.texts.length - 1; i >= 0; i--) {
      const t = this.texts[i];
      t.life -= dt;
      if (t.life <= 0) {
        this.texts.splice(i, 1);
        continue;
      }
      t.y += t.vy * dt;
      t.vy *= Math.exp(-2.6 * dt);
      const elapsed = 1 - t.life / t.maxLife;
      t.scale =
        elapsed < 0.18
          ? 0.55 + (elapsed / 0.18) * 0.62
          : Math.max(1, 1.17 - (elapsed - 0.18) * 0.45);
    }

    for (let i = this.inkBlots.length - 1; i >= 0; i--) {
      const b = this.inkBlots[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.inkBlots.splice(i, 1);
      } else {
        b.alpha = Math.min(0.76, (b.life / b.maxLife) * 1.15);
      }
    }

    if (this.megaSlashLife > 0) {
      this.megaSlashLife = Math.max(0, this.megaSlashLife - dt);
    }

    if (this.wipe.wetSheenLife > 0) {
      this.wipe.wetSheenLife = Math.max(0, this.wipe.wetSheenLife - dt);
    }

    // 格子抹布擦砧板（同步把流淌的蛋黄/焦糖液洼和墨汁一起擦得一干二净！）
    if (this.wipe.active) {
      this.wipe.progress += dt / this.wipe.duration;
      const e = easeInOutCubic(Math.min(1, this.wipe.progress));
      const sweepX = e * (WORLD.board.w + 130) - 45;
      const clearTo = clamp(sweepX + 26, 0, WORLD.board.w);
      if (clearTo > this.wipe.lastClearedX) {
        this.stainCtx.clearRect(
          this.wipe.lastClearedX,
          0,
          clearTo - this.wipe.lastClearedX + 2,
          WORLD.board.h
        );
        this.wipe.lastClearedX = clearTo;
      }
      for (let i = this.inkBlots.length - 1; i >= 0; i--) {
        if (this.inkBlots[i].x <= WORLD.board.x + clearTo + 18) {
          this.inkBlots.splice(i, 1);
        }
      }
      for (let i = this.oozePuddles.length - 1; i >= 0; i--) {
        if (this.oozePuddles[i].x <= WORLD.board.x + clearTo + 22) {
          this.oozePuddles.splice(i, 1);
        }
      }
      if (Math.random() < 0.58 && clearTo > 10 && clearTo < WORLD.board.w - 10) {
        this.particles.push({
          x: WORLD.board.x + clearTo - 14,
          y: WORLD.board.y + randRange(34, WORLD.board.h - 34),
          vx: randRange(-26, 15),
          vy: randRange(-25, 25),
          z: 4,
          vz: 30,
          size: randRange(3.5, 6.8),
          color: '#ffffff',
          alpha: 0.92,
          life: 0.36,
          maxLife: 0.36,
          kind: 'spark',
          angle: randRange(0, TAU),
          angVel: 4,
        });
      }
      if (this.wipe.progress >= 1) {
        this.clearStains();
        this.oozePuddles.length = 0;
        this.wipe.active = false;
        this.wipe.wetSheenLife = 1.45;
      }
    }

    return snappedAnyStrand;
  }
}
