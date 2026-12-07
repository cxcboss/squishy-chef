import { WORLD, type InkBlot, type KnifeSkin } from './types';
import { clamp, easeInOutCubic, hexToRgba, randRange, seededRandom, TAU } from './math';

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
  kind: 'droplet' | 'spark' | 'seed' | 'petal' | 'ring' | 'confetti' | 'steam' | 'bubble';
  angle: number;
  angVel: number;
  scaleY?: number;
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
}

let nextInkId = 1;

/**
 * 视觉特效与持久化砧板污渍层管理器
 * - 离屏 stainCanvas 缓存刀痕与汁水污渍，零每帧重绘开销
 * - 抹布擦拭时实时 clearRect，带来极度解压的清洁感
 */
export class EffectsManager {
  public trails = new Map<number, TrailPoint[]>();
  public particles: Particle[] = [];
  public flashes: SlashFlash[] = [];
  public texts: FloatingText[] = [];
  public inkBlots: InkBlot[] = [];
  public wipe: ClothWipe = {
    active: false,
    progress: 0,
    duration: 0.72,
    lastClearedX: 0,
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
    this.wipe.active = false;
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

    // 专属刀具拖尾微粒（樱花瓣 / 水光 / 金火花）
    if (skin.petalEffect && speed > 420 && Math.random() < 0.42 && this.particles.length < 220) {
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
   * 在桧木砧板上留下细腻刀痕与水彩感湿润汁水渍
   */
  public stampBoardCut(
    wx: number,
    wy: number,
    angle: number,
    length: number,
    juiceColor: string,
    isHeavy = false
  ): void {
    const lx = wx - WORLD.board.x;
    const ly = wy - WORLD.board.y;
    const ctx = this.stainCtx;

    ctx.save();
    // 1. 淡淡的木质刀痕
    ctx.translate(lx, ly);
    ctx.rotate(angle);
    const half = Math.min(length * 0.52, 62);
    ctx.strokeStyle = isHeavy ? 'rgba(128, 88, 46, 0.28)' : 'rgba(138, 98, 56, 0.19)';
    ctx.lineWidth = isHeavy ? 2.1 : 1.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-half, 0);
    ctx.lineTo(half, 0);
    ctx.stroke();

    // 刀痕微弱亮边（模拟木纤维反光）
    ctx.strokeStyle = 'rgba(255, 248, 232, 0.22)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-half * 0.85, 1.1);
    ctx.lineTo(half * 0.85, 1.1);
    ctx.stroke();
    ctx.restore();

    // 2. 柔和湿润汁水渍（低透明度水彩感，看着干净有食欲）
    ctx.save();
    const blotCount = isHeavy ? 5 : 3;
    for (let i = 0; i < blotCount; i++) {
      const dist = randRange(-half * 0.75, half * 0.75);
      const off = randRange(-14, 14);
      const bx = lx + Math.cos(angle) * dist - Math.sin(angle) * off;
      const by = ly + Math.sin(angle) * dist + Math.cos(angle) * off;
      const br = randRange(isHeavy ? 6 : 4, isHeavy ? 17 : 12);
      ctx.fillStyle = hexToRgba(juiceColor, randRange(0.11, 0.2));
      ctx.beginPath();
      ctx.ellipse(bx, by, br, br * randRange(0.65, 1.0), randRange(0, TAU), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * 切割瞬间综合爆汁/星芒/飞籽特效
   */
  public spawnSliceBurst(
    x: number,
    y: number,
    angle: number,
    length: number,
    juice: string,
    juiceLight: string,
    options?: {
      perfect?: boolean;
      seeds?: boolean;
      intensity?: number;
      sparkColor?: string;
    }
  ): void {
    const intensity = options?.intensity ?? 1;
    const perfect = options?.perfect ?? false;

    // 斩击星芒闪光（飒爽锋利）
    this.flashes.push({
      x,
      y,
      angle,
      length: Math.max(length * 1.65, perfect ? 168 : 112),
      color: perfect ? '#ffe066' : options?.sparkColor ?? '#ffffff',
      life: perfect ? 0.28 : 0.2,
      maxLife: perfect ? 0.28 : 0.2,
      perfect,
    });

    // 扩散水光环
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      z: 2,
      vz: 0,
      size: perfect ? 18 : 12,
      color: perfect ? '#ffd43b' : juiceLight,
      alpha: perfect ? 0.85 : 0.6,
      life: perfect ? 0.34 : 0.24,
      maxLife: perfect ? 0.34 : 0.24,
      kind: 'ring',
      angle: 0,
      angVel: 0,
    });

    // 飞溅果汁水珠（沿切线与法线两侧爆出，饱满水灵）
    const dropCount = Math.round((perfect ? 20 : 14) * intensity);
    const dirX = Math.cos(angle);
    const dirY = Math.sin(angle);
    const normX = -dirY;
    const normY = dirX;

    for (let i = 0; i < dropCount; i++) {
      if (this.particles.length > 260) break;
      const along = randRange(-1, 1);
      const side = (i % 2 === 0 ? 1 : -1) * randRange(0.45, 1.25);
      const speed = randRange(120, 310) * intensity;
      const vx = (dirX * along * 0.55 + normX * side) * speed;
      const vy = (dirY * along * 0.55 + normY * side) * speed;
      const life = randRange(0.28, 0.56);
      this.particles.push({
        x: x + dirX * randRange(-16, 16),
        y: y + dirY * randRange(-16, 16),
        vx,
        vy,
        z: randRange(4, 14),
        vz: randRange(120, 290),
        size: randRange(3.2, 8.2) * (perfect ? 1.15 : 1),
        color: i % 3 === 0 ? juiceLight : juice,
        alpha: 0.96,
        life,
        maxLife: life,
        kind: 'droplet',
        angle: Math.atan2(vy, vx),
        angVel: 0,
      });
    }

    // 完美刀工额外金色星火
    if (perfect) {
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
          size: randRange(4, 7.5),
          color: i % 2 === 0 ? '#fff3a1' : '#ffb703',
          alpha: 1,
          life: 0.42,
          maxLife: 0.42,
          kind: 'spark',
          angle: a,
          angVel: randRange(-8, 8),
        });
      }
    }

    // 西瓜黑籽四溅
    if (options?.seeds) {
      for (let i = 0; i < 6; i++) {
        const a = angle + randRange(-Math.PI, Math.PI);
        const sp = randRange(110, 250);
        this.particles.push({
          x: x + randRange(-10, 10),
          y: y + randRange(-10, 10),
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          z: 8,
          vz: randRange(160, 280),
          size: randRange(4.2, 5.6),
          color: '#2c1c17',
          alpha: 1,
          life: 0.62,
          maxLife: 0.62,
          kind: 'seed',
          angle: a,
          angVel: randRange(-12, 12),
        });
      }
    }
  }

  /**
   * 戳一戳水波纹反馈
   */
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
      alpha: 0.75,
      life: 0.28,
      maxLife: 0.28,
      kind: 'ring',
      angle: 0,
      angVel: 0,
    });
  }

  /**
   * BOSS 过关 / 狂热 / 出餐庆祝彩纸
   */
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

  /**
   * 河豚炸弹爆破烟雾
   */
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

  /**
   * 章鱼喷出可擦除的半透明墨汁团
   */
  public spawnInkBlot(x: number, y: number): void {
    if (this.inkBlots.length >= 2) this.inkBlots.shift();
    const seed = Math.floor(Math.random() * 100000);
    const rng = seededRandom(seed);
    const radius = randRange(36, 48);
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

  /**
   * 玩家手指滑过墨汁团可快速擦淡/擦掉！
   */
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

  /**
   * 启动厨师格子抹布横扫擦砧板动画
   */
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

    // 智能防重叠：若附近已有刚生成的飘字，自动向上/错位排开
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
      vy: -64,
      text,
      subText,
      color,
      stroke: '#3a2214',
      size,
      life: 0.82,
      maxLife: 0.82,
      scale: 0.4,
    });
    if (this.texts.length > 16) this.texts.shift();
  }

  public update(dt: number): void {
    // 刀光拖尾衰减
    for (const [id, list] of this.trails.entries()) {
      for (let i = list.length - 1; i >= 0; i--) {
        list[i].life -= dt;
        if (list[i].life <= 0) list.splice(i, 1);
      }
      if (list.length === 0) this.trails.delete(id);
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
      if (p.kind === 'steam') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= Math.exp(-3.5 * dt);
        p.vy *= Math.exp(-3.5 * dt);
        p.size += dt * 24;
        p.alpha = ratio * 0.58;
        continue;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.vx *= Math.exp(-3.1 * dt);
      p.vy *= Math.exp(-3.1 * dt);
      p.vz -= 980 * dt;
      p.z += p.vz * dt;
      if (p.z < 0) {
        p.z = 0;
        p.vz = Math.abs(p.vz) * (p.kind === 'seed' ? 0.35 : 0.16);
        p.vx *= 0.65;
        p.vy *= 0.65;
      }
      p.angle += p.angVel * dt;
      p.alpha = Math.min(1, ratio * 1.45);
    }

    // 斩击星芒
    for (let i = this.flashes.length - 1; i >= 0; i--) {
      this.flashes[i].life -= dt;
      if (this.flashes[i].life <= 0) this.flashes.splice(i, 1);
    }

    // 飘字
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
      t.scale = elapsed < 0.18 ? 0.55 + (elapsed / 0.18) * 0.62 : Math.max(1, 1.17 - (elapsed - 0.18) * 0.45);
    }

    // 墨汁自然淡出
    for (let i = this.inkBlots.length - 1; i >= 0; i--) {
      const b = this.inkBlots[i];
      b.life -= dt;
      if (b.life <= 0) {
        this.inkBlots.splice(i, 1);
      } else {
        b.alpha = Math.min(0.76, (b.life / b.maxLife) * 1.15);
      }
    }

    // 格子抹布擦砧板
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
      // 顺便擦除被抹布扫过的墨汁
      for (let i = this.inkBlots.length - 1; i >= 0; i--) {
        if (this.inkBlots[i].x <= WORLD.board.x + clearTo + 18) {
          this.inkBlots.splice(i, 1);
        }
      }
      // 抹布清爽水汽闪光粒子
      if (Math.random() < 0.55 && clearTo > 10 && clearTo < WORLD.board.w - 10) {
        this.particles.push({
          x: WORLD.board.x + clearTo - 16,
          y: WORLD.board.y + randRange(36, WORLD.board.h - 36),
          vx: randRange(-30, 15),
          vy: randRange(-25, 25),
          z: 4,
          vz: 30,
          size: randRange(3.5, 6.5),
          color: '#ffffff',
          alpha: 0.9,
          life: 0.34,
          maxLife: 0.34,
          kind: 'spark',
          angle: randRange(0, TAU),
          angVel: 4,
        });
      }
      if (this.wipe.progress >= 1) {
        this.clearStains();
        this.wipe.active = false;
      }
    }
  }
}
