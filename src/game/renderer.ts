import {
  WORLD,
  type CheeseStrand,
  type DeliveryHand,
  type DishGroup,
  type FoodId,
  type InkBlot,
  type KnifeSkin,
  type OozePuddle,
  type PlatedGarnish,
  type PolyVertex,
  type PrepStrip,
  type SlicePiece,
  type Tentacle,
  type Vec2,
} from './types';
import { clamp, easeInOutCubic, easeOutCubic, hexToRgba, TAU } from './math';
import { FOOD_RECIPES } from './recipes';
import { drawPrepStrip, drawPrepStripLabel } from './stripRenderer';
import type { EffectsManager } from './effects';
import type { ProceduralTextures } from './textures';

export interface RenderState {
  time: number;
  feverActive: boolean;
  feverRatio: number;
  /** ❄️ 冰镇急冻剩余秒数 */
  freezeTimer: number;
  /** 🔥 是否处于爆单高峰 */
  isRushHour: boolean;
  shakeX: number;
  shakeY: number;
  shakeRoll: number;
  pieces: SlicePiece[];
  tentacles: Tentacle[];
  strips: PrepStrip[];
  groups: Map<number, DishGroup>;
  hands: DeliveryHand[];
  garnishes: PlatedGarnish[];
  servePlatePop: number;
  nextFoodId: FoodId;
  showPreview: boolean;
  pointerWorld: Vec2 | null;
  activeBlade: {
    x: number;
    y: number;
    angle: number;
    speed: number;
    visible: boolean;
    chopDip: number;
    /** 刀面最近沾染的食材汁液颜色与残留度 0..1 */
    stainColor: string;
    stainAlpha: number;
  };
  knifeSkin: KnifeSkin;
  showBlade: boolean;
  isTitle: boolean;
  damageFlash: number;
  effects: EffectsManager;
  textures: ProceduralTextures;
}

/**
 * 计算施加体积守恒挤压拉伸与呼吸后的局部顶点坐标
 */
function getDeformedPoints(piece: SlicePiece, out: Vec2[]): Vec2[] {
  const verts = piece.vertices;
  const n = verts.length;
  out.length = n;

  const breath = piece.hasBeenCut ? 0 : Math.sin(piece.breathPhase) * 0.024;
  const sq = piece.squash;
  const sa = Math.exp(sq + breath);
  const sp = Math.exp(-sq - breath * 0.6);
  const ca = Math.cos(piece.squashAngle);
  const saSin = Math.sin(piece.squashAngle);

  for (let i = 0; i < n; i++) {
    const v = verts[i];
    const rx = v.x + v.ox;
    const ry = v.y + v.oy;
    const ux = rx * ca + ry * saSin;
    const uy = -rx * saSin + ry * ca;
    const sx = ux * sa;
    const sy = uy * sp;
    out[i] = {
      x: sx * ca - sy * saSin,
      y: sx * saSin + sy * ca,
    };
  }
  return out;
}

/**
 * 构建兼顾「外皮圆润」与「切口利落」的闭合路径（支持围绕中心缩放以形成圆台/穹顶！）
 */
function traceSoftPolygonPath(
  ctx: CanvasRenderingContext2D,
  pts: readonly Vec2[],
  verts: readonly PolyVertex[],
  offsetX = 0,
  offsetY = 0,
  scale = 1,
  flutedLobes = 0
): void {
  const n = pts.length;
  if (n < 3) return;

  const getPt = (idx: number): Vec2 => {
    const p = pts[idx];
    let s = scale;
    if (flutedLobes > 0 && !verts[idx].isCut && !verts[(idx - 1 + n) % n].isCut) {
      const ang = Math.atan2(p.y, p.x);
      s *= 1 + 0.055 * Math.cos(ang * flutedLobes);
    }
    return { x: p.x * s + offsetX, y: p.y * s + offsetY };
  };

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const prev = getPt((i - 1 + n) % n);
    const cur = getPt(i);
    const next = getPt((i + 1) % n);
    const prevCut = verts[(i - 1 + n) % n].isCut;
    const curCut = verts[i].isCut;

    if (prevCut || curCut) {
      if (i === 0) ctx.moveTo(cur.x, cur.y);
      else ctx.lineTo(cur.x, cur.y);
    } else {
      const mPrevX = (prev.x + cur.x) * 0.5;
      const mPrevY = (prev.y + cur.y) * 0.5;
      const mNextX = (cur.x + next.x) * 0.5;
      const mNextY = (cur.y + next.y) * 0.5;
      if (i === 0) ctx.moveTo(mPrevX, mPrevY);
      else ctx.lineTo(mPrevX, mPrevY);
      ctx.quadraticCurveTo(cur.x, cur.y, mNextX, mNextY);
    }
  }
  ctx.closePath();
}

/**
 * 十六进制颜色平滑线性插值（用于 10 层无阶梯一体化球面穹顶着色）
 */
function lerpHex(hexA: string, hexB: string, t: number): string {
  const parse = (h: string) => {
    const clean = h.replace('#', '');
    const full =
      clean.length === 3
        ? clean
            .split('')
            .map((ch) => ch + ch)
            .join('')
        : clean;
    const n = parseInt(full, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  };
  const a = parse(hexA);
  const b = parse(hexB);
  const u = clamp(t, 0, 1);
  const r = Math.round(a[0] + (b[0] - a[0]) * u);
  const g = Math.round(a[1] + (b[1] - a[1]) * u);
  const bl = Math.round(a[2] + (b[2] - a[2]) * u);
  return `rgb(${r}, ${g}, ${bl})`;
}

/**
 * 辅助：绘制优雅的 C 字弯曲熟虎虾裁剪路径（相对原始食材中心 tx, ty）
 */
function traceShrimpBodyPath(ctx: CanvasRenderingContext2D, tx: number, ty: number): void {
  ctx.beginPath();
  ctx.moveTo(tx - 54, ty + 16);
  // 饱满圆拱虾背
  ctx.bezierCurveTo(tx - 62, ty - 28, tx - 6, ty - 42, tx + 34, ty - 22);
  ctx.bezierCurveTo(tx + 56, ty - 11, tx + 60, ty + 6, tx + 48, ty + 17);
  // 虾尾连接缩口
  ctx.quadraticCurveTo(tx + 38, ty + 20, tx + 29, ty + 12);
  // 优雅内弯虾腹（C 字弧线！）
  ctx.bezierCurveTo(tx + 24, ty - 4, tx - 14, ty - 6, tx - 24, ty + 14);
  // 圆润虾头端
  ctx.bezierCurveTo(tx - 32, ty + 26, tx - 48, ty + 27, tx - 54, ty + 16);
  ctx.closePath();
}

/**
 * 次世代 2.5D 穹顶软胶渲染器
 * - 食材表面 100% 纯净无虚线
 * - 支持「底稳顶晃」双层剪切、球面穹顶无硬折线、波浪模具圆台、焦糖侧壁流挂、
 *   真实透明焦散水信玄饼、C 字弯弧大虎虾、微侧翻四层雪媚娘大剖面、
 *   浓稠流心液洼（溏心蛋黄/焦糖）、弹性绷断芝士拉丝与沾汁拉丝主厨刀。
 */
export class GameRenderer {
  private scratchPts: Vec2[] = [];

  public render(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    scale: number,
    offsetX: number,
    offsetY: number,
    state: RenderState
  ): void {
    ctx.save();
    this.drawCountertopBackground(ctx, viewW, viewH, scale, offsetX, offsetY, state);

    ctx.translate(offsetX + state.shakeX * scale, offsetY + state.shakeY * scale);
    ctx.scale(scale, scale);
    if (Math.abs(state.shakeRoll) > 0.0001) {
      ctx.translate(WORLD.width * 0.5, WORLD.height * 0.5);
      ctx.rotate(state.shakeRoll);
      ctx.translate(-WORLD.width * 0.5, -WORLD.height * 0.5);
    }

    const visLeft = -offsetX / scale;
    const visRight = (viewW - offsetX) / scale;
    const hasBottomPropClearance = offsetY + 718 * scale < viewH - 96;
    this.drawAmbientProps(ctx, visLeft, visRight, state, hasBottomPropClearance);

    if (state.showPreview) {
      this.drawPreviewTray(ctx, state.nextFoodId, state.time);
      this.drawServePlate(ctx, state.garnishes, state.servePlatePop, state.feverActive, state.time);
    }

    // 桧木大砧板
    const pad = 28;
    ctx.drawImage(
      state.textures.boardCanvas,
      WORLD.board.x - pad,
      WORLD.board.y - pad,
      WORLD.board.w + pad * 2,
      WORLD.board.h + WORLD.board.thickness + pad * 2
    );

    if (state.feverActive) {
      this.drawFeverBoardGlow(ctx, state.time);
    } else if (state.freezeTimer > 0) {
      this.drawFreezeBoardGlow(ctx, state.time, state.freezeTimer);
    } else if (state.isRushHour) {
      this.drawRushBoardGlow(ctx, state.time);
    }

    // 砧板内部裁剪层：持久化刀痕汁水渍 + 动态流淌液洼 + 擦拭湿润挥发水光
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(
      WORLD.board.x + 2,
      WORLD.board.y + 2,
      WORLD.board.w - 4,
      WORLD.board.h - 4,
      WORLD.board.radius - 2
    );
    ctx.clip();
    ctx.drawImage(
      state.effects.stainCanvas,
      WORLD.board.x,
      WORLD.board.y,
      WORLD.board.w,
      WORLD.board.h
    );

    // 动态流淌的浓稠液洼（溏心蛋黄、焦糖酱、西瓜汁！）
    for (const puddle of state.effects.oozePuddles) {
      this.drawOozePuddle(ctx, puddle, state.time);
    }

    // 抹布刚擦完后的清爽湿润水光（1.45 秒缓缓挥发变干）
    if (state.effects.wipe.wetSheenLife > 0.01) {
      const a = clamp(state.effects.wipe.wetSheenLife / 1.45, 0, 1) * 0.16;
      const wg = ctx.createLinearGradient(
        WORLD.board.x,
        WORLD.board.y,
        WORLD.board.x + WORLD.board.w,
        WORLD.board.y + WORLD.board.h * 0.7
      );
      wg.addColorStop(0, `rgba(255, 254, 248, ${(a * 1.3).toFixed(3)})`);
      wg.addColorStop(0.5, `rgba(224, 248, 255, ${a.toFixed(3)})`);
      wg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = wg;
      ctx.fillRect(WORLD.board.x, WORLD.board.y, WORLD.board.w, WORLD.board.h);
    }
    ctx.restore();

    // 格子抹布擦砧板动画（紧贴砧板表面滑过）
    if (state.effects.wipe.active) {
      this.drawClothWipe(ctx, state.effects.wipe.progress);
    }

    // 标题页砧板木刻小提示（无虚线遮挡章鱼！）
    if (state.isTitle) {
      const tipAlpha = 0.48 + Math.sin(state.time * 2.8) * 0.14;
      ctx.save();
      ctx.fillStyle = `rgba(118, 78, 38, ${tipAlpha.toFixed(3)})`;
      ctx.font = '700 13px "PingFang SC", "Hiragino Sans GB", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        '轻戳可 Q 弹晃动  ·  任意滑过即刻开切',
        WORLD.board.x + WORLD.board.w * 0.5,
        WORLD.board.y + WORLD.board.h * 0.8
      );
      ctx.restore();
    }

    // 助手递菜底托盘
    for (const hand of state.hands) {
      this.drawDeliveryTray(ctx, hand);
    }

    // 食材下方柔和耐心环 + VIP 流光金环 + 河豚警戒圈
    this.drawDishRings(ctx, state);

    // 章鱼附着触手 & 软肉裙边衔接
    const activeHosts = new Map<number, SlicePiece>();
    for (const p of state.pieces) {
      if (p.isMainBody && !p.serving && !p.removing && !p.hasBeenCut) {
        activeHosts.set(p.groupId, p);
      }
    }
    for (const t of state.tentacles) {
      if (!t.detached) this.drawTentacle(ctx, t, activeHosts.get(t.groupId));
    }
    for (const t of state.tentacles) {
      if (t.detached) this.drawTentacle(ctx, t, undefined);
    }

    // 按高度 z 与 y 排序绘制全部 Q 弹食材与切块
    const sortedPieces = [...state.pieces].sort((a, b) => {
      if (a.serving !== b.serving) return a.serving ? 1 : -1;
      if (Math.abs(a.z - b.z) > 6) return a.z - b.z;
      return a.y - b.y;
    });

    // 切块前绘制部分半透明底部焦散/豆腐水晕
    for (const piece of sortedPieces) {
      if (!piece.serving && !piece.removing) {
        this.drawUnderSurfaceAura(ctx, piece);
      }
    }

    // 贴板连切型食材（手打乌冬面团 / 日式太卷寿司 / 冰脆小黄瓜）
    for (const strip of state.strips) {
      drawPrepStrip(ctx, strip, state.groups.get(strip.groupId), state.time, state.textures);
    }

    for (const piece of sortedPieces) {
      this.drawSlicePiece(ctx, piece, state);
    }

    // 弹性芝士拉丝（画在切块剖面上方，清晰诱人！）
    for (const strand of state.effects.cheeseStrands) {
      this.drawCheeseStrand(ctx, strand);
    }

    // 无虚线纯净目标胶囊与河豚/急冻警示标签（绘制在所有食材主体上方，爆单同屏绝不被遮挡！）
    this.drawDishLabels(ctx, state);
    for (const strip of state.strips) {
      drawPrepStripLabel(ctx, strip, state.groups.get(strip.groupId), state.time);
    }

    // 标题页：仅在下方/侧边划过一道轻盈的柔光手势引导弧（彻底去掉硬虚线！）
    if (state.isTitle) {
      const demo = sortedPieces.find((p) => p.isTitleDemo);
      if (demo) this.drawTitleSwipeGlow(ctx, demo, state.time);
    }

    // 助手递菜小手（厚涂软阴影风）
    for (const hand of state.hands) {
      this.drawDeliveryHandFingers(ctx, hand);
    }

    // 可擦除章鱼墨汁团
    for (const blot of state.effects.inkBlots) {
      this.drawInkBlot(ctx, blot, state.time);
    }

    // 差异化粒子（爆汁水柱、水珠、手粉雾、烤皮/蛋屑、柴鱼葱花、晶莹碎晶、樱花瓣、黑籽）
    this.drawParticles(ctx, state.effects);
    this.drawSlashFlashes(ctx, state.effects);
    this.drawBladeTrails(ctx, state.effects, state.knifeSkin, state.feverActive);

    // ⚡ 厨神一闪全屏斩击光带！
    if (state.effects.megaSlashLife > 0.01) {
      this.drawMegaSlashOverlay(ctx, state.effects.megaSlashLife);
    }

    // 立体拉丝沾汁主厨刀
    if (state.showBlade && state.activeBlade.visible) {
      this.drawChefKnife(ctx, state.activeBlade, state.knifeSkin, state.feverActive);
    }

    // 飘字反馈
    this.drawFloatingTexts(ctx, state.effects);

    ctx.restore();

    if (state.damageFlash > 0.01) {
      ctx.save();
      const grad = ctx.createRadialGradient(
        viewW * 0.5,
        viewH * 0.5,
        Math.min(viewW, viewH) * 0.25,
        viewW * 0.5,
        viewH * 0.5,
        Math.max(viewW, viewH) * 0.72
      );
      grad.addColorStop(0, 'rgba(255, 80, 70, 0)');
      grad.addColorStop(1, `rgba(220, 52, 46, ${(state.damageFlash * 0.42).toFixed(3)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.restore();
    }
  }

  /**
   * 食材底部专属光学垫层（透明果冻/水信玄饼的聚光焦散 Caustics、嫩豆腐的淡出汁水晕）
   */
  private drawUnderSurfaceAura(ctx: CanvasRenderingContext2D, piece: SlicePiece): void {
    const recipe = FOOD_RECIPES[piece.recipeId];
    if (piece.z > 24) return;
    const fade = clamp(1 - piece.z / 24, 0, 1) * piece.alpha;

    if (recipe.id === 'tofu') {
      // 绢豆腐底部清透淡琥珀出汁/水晕
      ctx.save();
      ctx.translate(piece.x + 2, piece.y + piece.thickness + 2);
      ctx.globalAlpha = fade * 0.34;
      const g = ctx.createRadialGradient(0, 0, piece.boundRadius * 0.45, 0, 0, piece.boundRadius * 1.18);
      g.addColorStop(0, 'rgba(182, 148, 96, 0.35)');
      g.addColorStop(0.7, 'rgba(255, 252, 240, 0.48)');
      g.addColorStop(1, 'rgba(255, 252, 240, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, piece.boundRadius * 1.18, piece.boundRadius * 1.05, piece.angle, 0, TAU);
      ctx.fill();
      ctx.restore();
    } else if (recipe.id === 'sakura_raindrop') {
      // 透明水信玄饼底部透镜聚光焦散（让它看起来像真的一滴巨型山泉水！）
      ctx.save();
      ctx.translate(piece.x + 9, piece.y + piece.thickness + 6);
      ctx.globalAlpha = fade * 0.62;
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, piece.boundRadius * 0.85);
      g.addColorStop(0, 'rgba(255, 254, 244, 0.92)');
      g.addColorStop(0.5, 'rgba(220, 248, 255, 0.45)');
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, piece.boundRadius * 0.86, piece.boundRadius * 0.66, 0.25, 0, TAU);
      ctx.fill();
      ctx.restore();
    } else if (recipe.id === 'strawberry_jelly') {
      // 草莓水晶果冻透射暖粉焦散
      ctx.save();
      ctx.translate(piece.x + 8, piece.y + piece.thickness + 6);
      ctx.globalAlpha = fade * 0.46;
      const g = ctx.createRadialGradient(0, 0, 2, 0, 0, piece.boundRadius * 0.88);
      g.addColorStop(0, 'rgba(255, 168, 196, 0.85)');
      g.addColorStop(0.6, 'rgba(255, 108, 148, 0.35)');
      g.addColorStop(1, 'rgba(255, 108, 148, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, piece.boundRadius * 0.88, piece.boundRadius * 0.68, 0.2, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  /**
   * 缓慢流淌的浓稠液洼（溏心蛋黄、焦糖酱、西瓜汁 —— 带油润镜面高光与柔和边厚！）
   */
  private drawOozePuddle(ctx: CanvasRenderingContext2D, p: OozePuddle, time: number): void {
    const rippleBoost = p.ripple > 0 ? Math.sin(time * 28) * p.ripple * 2.6 : 0;
    const r = p.radius + rippleBoost;
    if (r < 2) return;

    const traceBlob = (scale: number, ox = 0, oy = 0) => {
      const n = p.lobes.length;
      const pts: Vec2[] = [];
      for (let i = 0; i < n; i++) {
        const l = p.lobes[i];
        const creep = 1 + Math.sin(time * 1.4 + i * 1.7 + p.id) * 0.025;
        const rad = r * l.reach * scale * creep;
        pts.push({
          x: p.x + ox + Math.cos(l.angle) * rad,
          y: p.y + oy + Math.sin(l.angle) * rad * 0.86,
        });
      }
      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        const prev = pts[(i - 1 + n) % n];
        const cur = pts[i];
        const next = pts[(i + 1) % n];
        const m1x = (prev.x + cur.x) * 0.5;
        const m1y = (prev.y + cur.y) * 0.5;
        const m2x = (cur.x + next.x) * 0.5;
        const m2y = (cur.y + next.y) * 0.5;
        if (i === 0) ctx.moveTo(m1x, m1y);
        else ctx.lineTo(m1x, m1y);
        ctx.quadraticCurveTo(cur.x, cur.y, m2x, m2y);
      }
      ctx.closePath();
    };

    ctx.save();
    ctx.globalAlpha = p.alpha;

    // 极轻柔湿润渗出外晕（让蛋液/焦糖/西瓜汁像真的流淌在桧木板上，而不是硬边贴纸！）
    traceBlob(1.07, 0.8, 1.8);
    ctx.fillStyle = p.edgeColor;
    ctx.globalAlpha = p.alpha * 0.34;
    ctx.fill();

    // 浓稠液洼立体边缘厚度暗影
    ctx.globalAlpha = p.alpha * 0.78;
    traceBlob(1.02, 1.0, 2.0);
    ctx.fillStyle = p.edgeColor;
    ctx.fill();

    // 液洼主体（柔润体积感）
    ctx.globalAlpha = p.alpha * 0.94;
    traceBlob(1.0);
    ctx.fillStyle = p.color;
    ctx.fill();

    // 内层浓稠亮芯
    traceBlob(0.76, -r * 0.08, -r * 0.08);
    ctx.fillStyle = p.highlight;
    ctx.globalAlpha = p.alpha * 0.42;
    ctx.fill();

    // 二次浅金柔心
    traceBlob(0.46, -r * 0.14, -r * 0.14);
    ctx.fillStyle = '#fff9df';
    ctx.globalAlpha = p.alpha * 0.22;
    ctx.fill();

    // 油润镜面反光弧（双高光豆，一眼看出是流动的溏心蛋黄/焦糖！）
    ctx.globalAlpha = p.alpha * 0.78;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(p.x - r * 0.28, p.y - r * 0.24, Math.max(3, r * 0.23), Math.max(1.5, r * 0.085), -0.46, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(p.x - r * 0.04, p.y - r * 0.34, Math.max(1.4, r * 0.052), 0, TAU);
    ctx.fill();
    ctx.globalAlpha = p.alpha * 0.36;
    ctx.beginPath();
    ctx.ellipse(p.x + r * 0.24, p.y + r * 0.26, Math.max(2, r * 0.14), Math.max(1.1, r * 0.05), -0.35, 0, TAU);
    ctx.fill();

    ctx.restore();
  }

  /**
   * 切开芝士烤年糕时，在两半切口之间实时拉长、两端喇叭黏连、中间拉细如丝并“啪”地绷断的弹性芝士丝！
   */
  private drawCheeseStrand(ctx: CanvasRenderingContext2D, s: CheeseStrand): void {
    const ax = s.lastAx;
    const ay = s.lastAy;
    const bx = s.lastBx;
    const by = s.lastBy;
    const dx = bx - ax;
    const dy = by - ay;
    const d = Math.hypot(dx, dy);
    if (d < 2) return;

    const nx = -dy / d;
    const ny = dx / d;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (!s.snapped) {
      const stretch = clamp(d / s.maxLen, 0, 1);
      // 端头饱满融化喇叭宽 + 中段优雅收细如发丝！
      const endHalf = Math.max(1.6, s.baseWidth * (0.72 - stretch * 0.24));
      const midHalf = Math.max(0.42, s.baseWidth * 0.32 * Math.pow(1 - stretch * 0.84, 1.3));
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5 + s.sag * (0.35 + stretch * 0.92);

      // 构造闭合的“两端粗喇叭 → 中间极细丝”粘弹带轮廓
      const traceMeniscus = (ox = 0, oy = 0, pad = 0) => {
        const eh = endHalf + pad;
        const mh = midHalf + pad * 0.55;
        ctx.beginPath();
        ctx.moveTo(ax + nx * eh + ox, ay + ny * eh + oy);
        ctx.bezierCurveTo(
          ax + (mx - ax) * 0.34 + nx * mh + ox,
          ay + (my - ay) * 0.34 + ny * mh + oy,
          bx + (mx - bx) * 0.34 + nx * mh + ox,
          by + (my - by) * 0.34 + ny * mh + oy,
          bx + nx * eh + ox,
          by + ny * eh + oy
        );
        ctx.lineTo(bx - nx * eh + ox, by - ny * eh + oy);
        ctx.bezierCurveTo(
          bx + (mx - bx) * 0.34 - nx * mh + ox,
          by + (my - by) * 0.34 - ny * mh + oy,
          ax + (mx - ax) * 0.34 - nx * mh + ox,
          ay + (my - ay) * 0.34 - ny * mh + oy,
          ax - nx * eh + ox,
          ay - ny * eh + oy
        );
        ctx.closePath();
      };

      // 柔和贴板投影
      traceMeniscus(0.8, 3.6 + stretch * 1.4, 0.35);
      ctx.fillStyle = `rgba(92, 56, 18, ${(0.15 * (1 - stretch * 0.4)).toFixed(3)})`;
      ctx.fill();

      // 暖金奶酪微厚暗边
      traceMeniscus(0, 0.4, 0.55);
      ctx.fillStyle = '#e5be63';
      ctx.fill();

      // 丝滑奶黄芝士主体（两端偏金、中段拉薄透亮乳白！）
      const cg = ctx.createLinearGradient(ax, ay, bx, by);
      cg.addColorStop(0, '#ffe38c');
      cg.addColorStop(0.28, s.color);
      cg.addColorStop(0.5, '#fffdf0');
      cg.addColorStop(0.72, s.color);
      cg.addColorStop(1, '#ffe38c');
      traceMeniscus(0, 0, 0);
      ctx.fillStyle = cg;
      ctx.fill();

      // 端头微小融化圆珠丝根
      ctx.fillStyle = '#ffe9a6';
      ctx.beginPath();
      ctx.arc(ax, ay, endHalf * 0.92, 0, TAU);
      ctx.arc(bx, by, endHalf * 0.92, 0, TAU);
      ctx.fill();

      // 油润珍珠白高光细丝
      ctx.strokeStyle = `rgba(255, 255, 255, ${(0.76 - stretch * 0.2).toFixed(2)})`;
      ctx.lineWidth = Math.max(0.55, midHalf * 0.72);
      ctx.beginPath();
      ctx.moveTo(ax, ay - 0.7);
      ctx.quadraticCurveTo(mx, my - 0.7, bx, by - 0.7);
      ctx.stroke();
    } else {
      // 绷断瞬间两头迅速回弹并凝成可爱奶酪小滴珠！
      const remain = Math.max(0, 1 - s.snapT);
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5 + s.sag * 0.85;
      const tipAx = ax + (mx - ax) * remain * 0.52;
      const tipAy = ay + (my - ay) * remain * 0.52;
      const tipBx = bx + (mx - bx) * remain * 0.52;
      const tipBy = by + (my - by) * remain * 0.52;
      ctx.globalAlpha = remain;
      ctx.strokeStyle = '#e5be63';
      ctx.lineWidth = Math.max(1.2, s.baseWidth * 0.52 * remain + 0.8);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(tipAx, tipAy);
      ctx.moveTo(bx, by);
      ctx.lineTo(tipBx, tipBy);
      ctx.stroke();

      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(0.9, s.baseWidth * 0.44 * remain);
      ctx.stroke();

      ctx.fillStyle = '#fff9df';
      const dropR = Math.max(1.1, s.baseWidth * 0.28 * remain);
      ctx.beginPath();
      ctx.arc(tipAx, tipAy, dropR, 0, TAU);
      ctx.arc(tipBx, tipBy, dropR, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawCountertopBackground(
    ctx: CanvasRenderingContext2D,
    viewW: number,
    viewH: number,
    scale: number,
    offsetX: number,
    offsetY: number,
    state: RenderState
  ): void {
    ctx.save();
    if (state.textures.walnutPattern) {
      ctx.fillStyle = state.textures.walnutPattern;
      ctx.translate(offsetX % (320 * scale), offsetY % (320 * scale));
      ctx.scale(scale, scale);
      ctx.fillRect(-320, -320, viewW / scale + 640, viewH / scale + 640);
    } else {
      ctx.fillStyle = '#533726';
      ctx.fillRect(0, 0, viewW, viewH);
    }
    ctx.restore();

    const cx = offsetX + WORLD.width * 0.5 * scale;
    const cy = offsetY + WORLD.height * 0.48 * scale;
    const maxR = Math.hypot(viewW, viewH) * 0.68;
    const vig = ctx.createRadialGradient(cx, cy, 80 * scale, cx, cy, maxR);
    if (state.feverActive) {
      vig.addColorStop(0, 'rgba(255, 224, 140, 0.16)');
      vig.addColorStop(0.55, 'rgba(255, 178, 70, 0.05)');
      vig.addColorStop(1, 'rgba(32, 16, 8, 0.52)');
    } else {
      vig.addColorStop(0, 'rgba(255, 232, 196, 0.12)');
      vig.addColorStop(0.58, 'rgba(40, 22, 12, 0.04)');
      vig.addColorStop(1, 'rgba(24, 12, 6, 0.54)');
    }
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, viewW, viewH);

    // 抹茶亚麻餐垫
    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);
    const mx = WORLD.board.x - 10;
    const my = WORLD.board.y - 8;
    const mw = WORLD.board.w + 20;
    const mh = WORLD.board.h + WORLD.board.thickness + 18;
    ctx.fillStyle = 'rgba(116, 134, 102, 0.24)';
    ctx.beginPath();
    ctx.roundRect(mx, my, mw, mh, 40);
    ctx.fill();
    ctx.strokeStyle = 'rgba(220, 214, 192, 0.18)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.roundRect(mx + 4, my + 4, mw - 8, mh - 8, 36);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.restore();
  }

  private drawAmbientProps(
    ctx: CanvasRenderingContext2D,
    visLeft: number,
    visRight: number,
    state: RenderState,
    showBottomChopsticks: boolean
  ): void {
    if (state.showPreview) {
      ctx.save();
      ctx.fillStyle = 'rgba(30, 16, 8, 0.26)';
      ctx.fillRect(visLeft - 20, 106, visRight - visLeft + 40, 62);
      ctx.fillStyle = 'rgba(244, 212, 164, 0.1)';
      ctx.fillRect(visLeft - 20, 106, visRight - visLeft + 40, 1.5);
      ctx.fillRect(visLeft - 20, 166.5, visRight - visLeft + 40, 1.5);
      ctx.restore();
    }

    if (!state.isTitle && showBottomChopsticks) {
      ctx.save();
      ctx.translate(310, 718);
      ctx.rotate(-0.04);
      ctx.fillStyle = 'rgba(18, 8, 4, 0.32)';
      ctx.beginPath();
      ctx.roundRect(-62, 3, 148, 5, 2.5);
      ctx.roundRect(-62, 14, 148, 5, 2.5);
      ctx.fill();
      const chopGrad = ctx.createLinearGradient(-62, 0, 86, 0);
      chopGrad.addColorStop(0, '#c8a16b');
      chopGrad.addColorStop(0.7, '#d8b47f');
      chopGrad.addColorStop(1, '#7a4a2c');
      ctx.fillStyle = chopGrad;
      ctx.beginPath();
      ctx.roundRect(-62, 0, 148, 4.5, 2.2);
      ctx.roundRect(-62, 11, 148, 4.5, 2.2);
      ctx.fill();
      ctx.fillStyle = '#8db1a4';
      ctx.beginPath();
      ctx.roundRect(-42, -5, 16, 26, 6);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.35)';
      ctx.beginPath();
      ctx.roundRect(-40, -3, 5, 20, 2.5);
      ctx.fill();
      ctx.restore();
    }

    // 宽屏桌面氛围道具
    if (visLeft < -48) {
      const cx = Math.max(visLeft + 88, -108);
      const cy = 535;
      ctx.save();
      ctx.fillStyle = 'rgba(16, 8, 4, 0.38)';
      ctx.beginPath();
      ctx.arc(cx + 6, cy + 10, 44, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#dde5dc';
      ctx.beginPath();
      ctx.arc(cx, cy, 42, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#9bb8a8';
      ctx.beginPath();
      ctx.arc(cx, cy, 36, 0, TAU);
      ctx.fill();
      const tea = ctx.createRadialGradient(cx - 8, cy - 8, 4, cx, cy, 31);
      tea.addColorStop(0, '#a3be68');
      tea.addColorStop(0.7, '#6f8f42');
      tea.addColorStop(1, '#4d662d');
      ctx.fillStyle = tea;
      ctx.beginPath();
      ctx.arc(cx, cy, 31, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 240, 0.35)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, 22, -2.5, -1.5);
      ctx.stroke();
      ctx.restore();

      const sx = Math.max(visLeft + 92, -96);
      const sy = 340;
      ctx.save();
      ctx.fillStyle = 'rgba(16, 8, 4, 0.34)';
      ctx.beginPath();
      ctx.arc(sx + 4, sy + 7, 34, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#f2ede2';
      ctx.beginPath();
      ctx.arc(sx, sy, 32, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = '#4e6f8c';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.arc(sx, sy, 27, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = '#2d140a';
      ctx.beginPath();
      ctx.arc(sx, sy, 20, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 225, 190, 0.25)';
      ctx.beginPath();
      ctx.ellipse(sx - 6, sy - 6, 7, 3.5, -0.6, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    if (visRight > WORLD.width + 48) {
      const rx = Math.min(visRight - 88, WORLD.width + 106);
      const ry = 430;
      ctx.save();
      ctx.fillStyle = 'rgba(16, 8, 4, 0.35)';
      ctx.beginPath();
      ctx.arc(rx + 5, ry + 8, 38, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#d4aa75';
      ctx.beginPath();
      ctx.arc(rx, ry, 36, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#a87d4b';
      ctx.beginPath();
      ctx.arc(rx, ry, 28, 0, TAU);
      ctx.fill();
      for (const [dx, dy] of [
        [-9, -7],
        [7, -9],
        [-2, 4],
        [10, 6],
        [-11, 8],
        [2, -2],
        [-5, -13],
      ]) {
        ctx.strokeStyle = '#79c462';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(rx + dx, ry + dy, 4.5, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();

      const px = Math.min(visRight - 86, WORLD.width + 96);
      const py = 278;
      ctx.save();
      ctx.fillStyle = 'rgba(16, 8, 4, 0.34)';
      ctx.beginPath();
      ctx.arc(px + 4, py + 8, 25, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#f5eee2';
      ctx.beginPath();
      ctx.arc(px, py, 24, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#c49660';
      ctx.beginPath();
      ctx.arc(px, py, 16, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#6e4926';
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        ctx.beginPath();
        ctx.arc(px + Math.cos(a) * 6, py + Math.sin(a) * 6, 1.5, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawPreviewTray(ctx: CanvasRenderingContext2D, foodId: FoodId, time: number): void {
    const { x, y, r } = WORLD.previewTray;
    const recipe = FOOD_RECIPES[foodId];
    const pulse = 1 + Math.sin(time * 3.5) * 0.04;

    ctx.save();
    ctx.fillStyle = 'rgba(255, 241, 218, 0.72)';
    ctx.font = '700 11px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('下道', x - r - 6, y - 6);
    ctx.fillStyle = 'rgba(255, 224, 178, 0.5)';
    ctx.font = '600 10px "PingFang SC", sans-serif';
    ctx.fillText('待切', x - r - 6, y + 7);

    ctx.fillStyle = 'rgba(18, 8, 4, 0.38)';
    ctx.beginPath();
    ctx.arc(x + 2, y + 4, r, 0, TAU);
    ctx.fill();

    const grad = ctx.createRadialGradient(x - 6, y - 6, 4, x, y, r);
    grad.addColorStop(0, '#d8ae78');
    grad.addColorStop(0.8, '#b58650');
    grad.addColorStop(1, '#8c6134');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(x, y, r, 0, TAU);
    ctx.fill();

    ctx.fillStyle = '#c89b64';
    ctx.beginPath();
    ctx.arc(x, y, r - 4, 0, TAU);
    ctx.fill();

    ctx.translate(x, y);
    ctx.scale(pulse, pulse);
    if (recipe.isOctopus) {
      ctx.fillStyle = recipe.palette.outer;
      ctx.beginPath();
      ctx.arc(0, -2, 11, 0, TAU);
      ctx.fill();
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.arc(i * 4.2, 8.5, 3.1, 0, TAU);
        ctx.fill();
      }
      ctx.fillStyle = '#2c1814';
      ctx.beginPath();
      ctx.arc(-4, -2, 1.8, 0, TAU);
      ctx.arc(4, -2, 1.8, 0, TAU);
      ctx.fill();
    } else if (recipe.id === 'onsen_egg') {
      ctx.fillStyle = '#fffdf7';
      ctx.beginPath();
      ctx.ellipse(0, 0, 12.5, 10.5, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffa21a';
      ctx.beginPath();
      ctx.arc(0, 0, 5.5, 0, TAU);
      ctx.fill();
    } else if (recipe.id === 'sakura_raindrop') {
      ctx.fillStyle = 'rgba(232, 249, 255, 0.78)';
      ctx.beginPath();
      ctx.arc(0, 0, 12.5, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,0.8)';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.fillStyle = '#ff98b8';
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * TAU;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 3.8, Math.sin(a) * 3.8, 2.4, 0, TAU);
        ctx.fill();
      }
    } else if (recipe.id === 'cheese_mochi') {
      ctx.fillStyle = '#fff3dc';
      ctx.beginPath();
      ctx.roundRect(-13, -9, 26, 18, 7);
      ctx.fill();
      ctx.fillStyle = '#c27428';
      ctx.beginPath();
      ctx.ellipse(-2, -1, 7, 4, -0.2, 0, TAU);
      ctx.fill();
    } else if (recipe.id === 'shrimp') {
      ctx.strokeStyle = '#ff6f3c';
      ctx.lineWidth = 6.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(0, 4, 10, Math.PI * 1.15, Math.PI * 1.9);
      ctx.stroke();
    } else if (recipe.id === 'salmon' || recipe.id === 'tamago') {
      ctx.fillStyle = recipe.palette.outer;
      ctx.beginPath();
      ctx.roundRect(-14, -8, 28, 16, 6);
      ctx.fill();
      ctx.strokeStyle = recipe.palette.innerAccent;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(-6, -6);
      ctx.lineTo(-2, 6);
      ctx.moveTo(4, -6);
      ctx.lineTo(8, 6);
      ctx.stroke();
    } else if (recipe.id === 'tofu') {
      ctx.fillStyle = recipe.palette.outer;
      ctx.beginPath();
      ctx.roundRect(-11, -10, 22, 20, 4);
      ctx.fill();
      ctx.fillStyle = '#65a858';
      ctx.beginPath();
      ctx.arc(0, 0, 3, 0, TAU);
      ctx.fill();
    } else if (recipe.id === 'udon_dough') {
      ctx.fillStyle = '#fffaf0';
      ctx.beginPath();
      ctx.roundRect(-13, -9, 26, 18, 8);
      ctx.fill();
      ctx.strokeStyle = '#dfd0b4';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.strokeStyle = 'rgba(196, 172, 136, 0.55)';
      ctx.lineWidth = 1.4;
      for (const lx of [-6, 0, 6]) {
        ctx.beginPath();
        ctx.moveTo(lx, -7);
        ctx.lineTo(lx, 7);
        ctx.stroke();
      }
    } else if (recipe.id === 'sushi_roll') {
      ctx.fillStyle = '#1f3628';
      ctx.beginPath();
      ctx.roundRect(-13, -8, 26, 16, 6);
      ctx.fill();
      ctx.fillStyle = '#fffdf7';
      ctx.beginPath();
      ctx.ellipse(-8, 0, 5, 6.2, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ff6e42';
      ctx.beginPath();
      ctx.arc(-9, -1.5, 2, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffd048';
      ctx.beginPath();
      ctx.arc(-6.6, 1.2, 1.8, 0, TAU);
      ctx.fill();
    } else if (recipe.id === 'cucumber') {
      ctx.fillStyle = '#42a846';
      ctx.beginPath();
      ctx.roundRect(-14, -6, 28, 12, 6);
      ctx.fill();
      ctx.fillStyle = '#e0f6cf';
      ctx.beginPath();
      ctx.ellipse(-10, 0, 3.6, 4.8, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffe052';
      ctx.beginPath();
      ctx.arc(13.5, 0, 2.2, 0, TAU);
      ctx.fill();
    } else if (recipe.id === 'watermelon') {
      ctx.fillStyle = '#3f9147';
      ctx.beginPath();
      ctx.arc(0, 0, 12.5, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ff4f5e';
      ctx.beginPath();
      ctx.arc(0, 0, 9.5, 0, TAU);
      ctx.fill();
    } else {
      ctx.fillStyle = recipe.palette.outer;
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, TAU);
      ctx.fill();
      if (recipe.id === 'matcha_pudding') {
        ctx.fillStyle = '#6b3b1e';
        ctx.beginPath();
        ctx.arc(0, -2, 7, 0, TAU);
        ctx.fill();
      } else if (recipe.id === 'daifuku') {
        ctx.fillStyle = '#ff4a68';
        ctx.beginPath();
        ctx.arc(0, 0, 4.2, 0, TAU);
        ctx.fill();
      }
    }
    if (recipe.finish !== 'matte_powder') {
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(-4, -5, 4, 2, -0.5, 0, TAU);
      ctx.fill();
    }

    ctx.scale(1 / pulse, 1 / pulse);
    ctx.fillStyle = 'rgba(255, 245, 226, 0.88)';
    ctx.font = '700 11px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(recipe.name, r + 9, -5);
    ctx.fillStyle = 'rgba(255, 224, 178, 0.62)';
    ctx.font = '600 9.5px "PingFang SC", sans-serif';
    ctx.fillText(recipe.goalLabel, r + 9, 8);
    ctx.restore();
  }

  private drawServePlate(
    ctx: CanvasRenderingContext2D,
    garnishes: readonly PlatedGarnish[],
    pop: number,
    feverActive: boolean,
    time: number
  ): void {
    const { x, y, w, h } = WORLD.servePlate;
    const s = 1 + pop * 0.12;

    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s, s);

    ctx.fillStyle = 'rgba(18, 8, 4, 0.38)';
    ctx.beginPath();
    ctx.roundRect(-w * 0.5 + 3, -h * 0.5 + 6, w, h, h * 0.45);
    ctx.fill();

    const pGrad = ctx.createLinearGradient(0, -h * 0.5, 0, h * 0.5);
    pGrad.addColorStop(0, '#ffffff');
    pGrad.addColorStop(0.65, '#f2ede4');
    pGrad.addColorStop(1, '#ddd4c4');
    ctx.fillStyle = pGrad;
    ctx.beginPath();
    ctx.roundRect(-w * 0.5, -h * 0.5, w, h, h * 0.45);
    ctx.fill();

    ctx.strokeStyle = feverActive
      ? `rgba(255, 196, 48, ${(0.7 + Math.sin(time * 10) * 0.25).toFixed(2)})`
      : '#9eb8ad';
    ctx.lineWidth = feverActive ? 2.4 : 1.6;
    ctx.beginPath();
    ctx.roundRect(-w * 0.5 + 4, -h * 0.5 + 4, w - 8, h - 8, (h - 8) * 0.44);
    ctx.stroke();

    ctx.fillStyle = 'rgba(196, 186, 170, 0.28)';
    ctx.beginPath();
    ctx.roundRect(-w * 0.5 + 10, -h * 0.5 + 9, w - 20, h - 18, (h - 18) * 0.44);
    ctx.fill();

    ctx.fillStyle = 'rgba(104, 159, 92, 0.35)';
    ctx.beginPath();
    ctx.ellipse(-w * 0.26, 1, 18, 10, -0.25, 0, TAU);
    ctx.fill();

    if (garnishes.length === 0) {
      ctx.fillStyle = 'rgba(130, 118, 102, 0.55)';
      ctx.font = '600 11px "PingFang SC", "Hiragino Sans GB", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('出餐盘', 0, 0.5);
    } else {
      for (const g of garnishes) {
        ctx.save();
        ctx.translate(g.x, g.y);
        ctx.rotate(g.angle);
        ctx.scale(g.scale, g.scale);
        ctx.fillStyle = 'rgba(60, 40, 20, 0.16)';
        ctx.beginPath();
        ctx.ellipse(1, 2, g.r, g.r * 0.72, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = g.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, g.r, g.r * 0.72, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = g.accent;
        ctx.beginPath();
        ctx.ellipse(-g.r * 0.18, -g.r * 0.12, g.r * 0.36, g.r * 0.24, 0, 0, TAU);
        ctx.fill();
        ctx.restore();
      }
    }

    ctx.restore();
  }

  private drawFeverBoardGlow(ctx: CanvasRenderingContext2D, time: number): void {
    const pulse = 0.55 + Math.sin(time * 9) * 0.28;
    ctx.save();
    ctx.strokeStyle = `rgba(255, 209, 82, ${pulse.toFixed(3)})`;
    ctx.lineWidth = 6;
    ctx.shadowColor = 'rgba(255, 180, 40, 0.85)';
    ctx.shadowBlur = 22;
    ctx.beginPath();
    ctx.roundRect(
      WORLD.board.x - 1,
      WORLD.board.y - 1,
      WORLD.board.w + 2,
      WORLD.board.h + 2,
      WORLD.board.radius + 1
    );
    ctx.stroke();
    ctx.restore();
  }

  private drawFreezeBoardGlow(ctx: CanvasRenderingContext2D, time: number, remain: number): void {
    const fade = remain < 1.5 ? remain / 1.5 : 1;
    const pulse = (0.55 + Math.sin(time * 5) * 0.2) * fade;
    ctx.save();
    ctx.fillStyle = `rgba(182, 236, 255, ${(0.11 * fade).toFixed(3)})`;
    ctx.beginPath();
    ctx.roundRect(WORLD.board.x, WORLD.board.y, WORLD.board.w, WORLD.board.h, WORLD.board.radius);
    ctx.fill();

    ctx.strokeStyle = `rgba(108, 214, 255, ${pulse.toFixed(3)})`;
    ctx.lineWidth = 5.5;
    ctx.shadowColor = 'rgba(76, 201, 240, 0.85)';
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.roundRect(
      WORLD.board.x - 1,
      WORLD.board.y - 1,
      WORLD.board.w + 2,
      WORLD.board.h + 2,
      WORLD.board.radius + 1
    );
    ctx.stroke();
    ctx.restore();
  }

  private drawRushBoardGlow(ctx: CanvasRenderingContext2D, time: number): void {
    const pulse = 0.34 + Math.sin(time * 8) * 0.2;
    ctx.save();
    ctx.strokeStyle = `rgba(255, 118, 72, ${pulse.toFixed(3)})`;
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.roundRect(
      WORLD.board.x - 1,
      WORLD.board.y - 1,
      WORLD.board.w + 2,
      WORLD.board.h + 2,
      WORLD.board.radius + 1
    );
    ctx.stroke();
    ctx.restore();
  }

  /**
   * ⚡ 厨神一闪全屏交叉耀眼光刃特效
   */
  private drawMegaSlashOverlay(ctx: CanvasRenderingContext2D, life: number): void {
    const t = clamp(life / 0.52, 0, 1);
    ctx.save();
    // 柔和瞬闪
    ctx.fillStyle = `rgba(255, 250, 224, ${(t * t * 0.42).toFixed(3)})`;
    ctx.beginPath();
    ctx.roundRect(WORLD.board.x, WORLD.board.y, WORLD.board.w, WORLD.board.h, WORLD.board.radius);
    ctx.fill();

    const slashes = [
      { ax: -10, ay: 540, bx: 440, by: 230, w: 32 },
      { ax: 440, ay: 575, bx: -10, by: 295, w: 22 },
      { ax: 30, ay: 680, bx: 410, by: 165, w: 16 },
    ];
    for (const s of slashes) {
      const ang = Math.atan2(s.by - s.ay, s.bx - s.ax);
      const len = Math.hypot(s.bx - s.ax, s.by - s.ay);
      const mx = (s.ax + s.bx) * 0.5;
      const my = (s.ay + s.by) * 0.5;
      ctx.save();
      ctx.translate(mx, my);
      ctx.rotate(ang);
      ctx.globalAlpha = t;
      ctx.shadowColor = '#ffd43b';
      ctx.shadowBlur = 22;
      ctx.fillStyle = '#ffe066';
      ctx.beginPath();
      ctx.ellipse(0, 0, len * 0.54, s.w * t * 0.55, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.ellipse(0, 0, len * 0.5, s.w * t * 0.25, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
    ctx.restore();
  }

  private drawDeliveryTray(ctx: CanvasRenderingContext2D, hand: DeliveryHand): void {
    const p = hand.progress;
    const reach = p < 0.48 ? easeOutCubic(p / 0.48) : 1 - easeInOutCubic((p - 0.48) / 0.52);
    if (reach <= 0.01) return;

    const startX =
      hand.fromSide === 'left' ? -78 : hand.fromSide === 'right' ? WORLD.width + 78 : hand.targetX;
    const startY = hand.fromSide === 'top' ? 62 : hand.targetY;
    const stopX =
      hand.fromSide === 'left'
        ? WORLD.board.x + 42
        : hand.fromSide === 'right'
          ? WORLD.board.x + WORLD.board.w - 42
          : hand.targetX;
    const stopY = hand.fromSide === 'top' ? WORLD.board.y + 42 : hand.targetY;

    const hx = startX + (stopX - startX) * reach;
    const hy = startY + (stopY - startY) * reach;

    ctx.save();
    ctx.translate(hx, hy);
    ctx.fillStyle = 'rgba(28, 15, 7, 0.26)';
    ctx.beginPath();
    ctx.ellipse(4, 8, 45, 35, 0, 0, TAU);
    ctx.fill();
    const tg = ctx.createRadialGradient(-8, -8, 4, 0, 0, 44);
    tg.addColorStop(0, '#dcaf78');
    tg.addColorStop(0.82, '#b8854c');
    tg.addColorStop(1, '#8c5d2c');
    ctx.fillStyle = tg;
    ctx.beginPath();
    ctx.ellipse(0, 0, 43, 33, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 240, 212, 0.2)';
    ctx.beginPath();
    ctx.ellipse(-2, -2, 36, 26, 0, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /**
   * 助手厚涂软阴影白袖小手（告别简笔画细线描边）
   */
  private drawDeliveryHandFingers(ctx: CanvasRenderingContext2D, hand: DeliveryHand): void {
    const p = hand.progress;
    const reach = p < 0.48 ? easeOutCubic(p / 0.48) : 1 - easeInOutCubic((p - 0.48) / 0.52);
    if (reach <= 0.01) return;

    const startX =
      hand.fromSide === 'left' ? -78 : hand.fromSide === 'right' ? WORLD.width + 78 : hand.targetX;
    const startY = hand.fromSide === 'top' ? 62 : hand.targetY;
    const stopX =
      hand.fromSide === 'left'
        ? WORLD.board.x + 42
        : hand.fromSide === 'right'
          ? WORLD.board.x + WORLD.board.w - 42
          : hand.targetX;
    const stopY = hand.fromSide === 'top' ? WORLD.board.y + 42 : hand.targetY;

    const hx = startX + (stopX - startX) * reach;
    const hy = startY + (stopY - startY) * reach;

    ctx.save();
    ctx.translate(hx, hy);
    if (hand.fromSide === 'right') ctx.rotate(Math.PI);
    else if (hand.fromSide === 'top') ctx.rotate(Math.PI * 0.5);

    // 柔和落地影
    ctx.fillStyle = 'rgba(22, 10, 4, 0.24)';
    ctx.beginPath();
    ctx.roundRect(-140, -14, 104, 42, 18);
    ctx.fill();

    // 体积渐变白袖口
    const sleeveGrad = ctx.createLinearGradient(0, -20, 0, 20);
    sleeveGrad.addColorStop(0, '#ffffff');
    sleeveGrad.addColorStop(0.65, '#f5eee2');
    sleeveGrad.addColorStop(1, '#dfd2be');
    ctx.fillStyle = sleeveGrad;
    ctx.beginPath();
    ctx.roundRect(-142, -20, 96, 40, 16);
    ctx.fill();

    // 靛蓝织带滚边
    ctx.fillStyle = '#537382';
    ctx.fillRect(-56, -19, 8, 38);

    // 厚涂圆润暖肤色小手
    const skinGrad = ctx.createLinearGradient(-48, -14, -22, 14);
    skinGrad.addColorStop(0, '#ffe3cc');
    skinGrad.addColorStop(0.65, '#f7c5a1');
    skinGrad.addColorStop(1, '#df9e75');
    ctx.fillStyle = skinGrad;
    ctx.beginPath();
    ctx.roundRect(-48, -14, 24, 28, 12);
    ctx.fill();
    ctx.beginPath();
    ctx.ellipse(-28, -9, 10.5, 6.5, 0.2, 0, TAU);
    ctx.ellipse(-28, 9, 10.5, 6.5, -0.2, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  /**
   * 底层贴板指示环：柔和耐心弧 + VIP 流光金环 + 河豚警戒圈（位于食材主体之下）
   */
  private drawDishRings(ctx: CanvasRenderingContext2D, state: RenderState): void {
    for (const piece of state.pieces) {
      if (!piece.isMainBody || piece.serving || piece.removing || piece.isTitleDemo) continue;
      const group = state.groups.get(piece.groupId);
      if (!group || group.state === 'served') continue;

      const recipe = FOOD_RECIPES[piece.recipeId];

      if (recipe.isHazard) {
        const isFrozen = state.freezeTimer > 0;
        const pulse = isFrozen ? 1 : 1 + Math.sin(state.time * 11) * 0.08;
        const r = (recipe.rx + 18) * pulse;
        ctx.save();
        ctx.translate(piece.x, piece.y + 6);
        ctx.rotate(isFrozen ? 0 : state.time * (state.feverActive ? 2.4 : 1.1));
        ctx.strokeStyle = state.feverActive
          ? 'rgba(255, 196, 36, 0.92)'
          : isFrozen
            ? 'rgba(76, 201, 240, 0.86)'
            : 'rgba(229, 57, 53, 0.78)';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        continue;
      }

      if (group.isBoss) continue;

      // 👑 金边 VIP 精准单专属流光金环（食材表面依然 100% 干净无虚线！）
      if (group.isVip) {
        const vipDone = group.state === 'finishing';
        const vipR = Math.min((piece.hasBeenCut ? piece.boundRadius : Math.max(recipe.rx, recipe.ry)) + 16, 76);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(
          WORLD.board.x + 4,
          WORLD.board.y + 4,
          WORLD.board.w - 8,
          WORLD.board.h - 8,
          WORLD.board.radius - 2
        );
        ctx.clip();
        ctx.translate(piece.x, piece.y + 8);
        const haloG = ctx.createRadialGradient(0, 0, vipR * 0.5, 0, 0, vipR + 8);
        haloG.addColorStop(0, vipDone ? 'rgba(255, 98, 92, 0.04)' : 'rgba(255, 208, 58, 0.08)');
        haloG.addColorStop(0.82, vipDone ? 'rgba(255, 98, 92, 0.28)' : 'rgba(255, 198, 36, 0.34)');
        haloG.addColorStop(1, 'rgba(255, 198, 36, 0)');
        ctx.fillStyle = haloG;
        ctx.beginPath();
        ctx.arc(0, 0, vipR + 8, 0, TAU);
        ctx.fill();

        ctx.rotate(state.time * (vipDone ? 2.2 : 0.7));
        ctx.strokeStyle = vipDone
          ? `rgba(230, 74, 58, ${(0.72 + Math.sin(state.time * 18) * 0.25).toFixed(2)})`
          : 'rgba(232, 162, 16, 0.85)';
        ctx.lineWidth = vipDone ? 3.4 : 2.6;
        ctx.setLineDash(vipDone ? [6, 4] : [14, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, vipR, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
      }

      // 经典模式耐心进度弧（柔和贴板，裁剪在砧板内）
      if (group.maxPatience < 900 && group.state === 'active') {
        const ratio = clamp(group.patience / group.maxPatience, 0, 1);
        const urgent = ratio < 0.32;
        const baseR = piece.hasBeenCut ? piece.boundRadius : Math.max(recipe.rx, recipe.ry);
        const r = Math.min(baseR + (recipe.isOctopus && !piece.hasBeenCut ? 22 : 12), 72);
        ctx.save();
        ctx.beginPath();
        ctx.roundRect(
          WORLD.board.x + 6,
          WORLD.board.y + 6,
          WORLD.board.w - 12,
          WORLD.board.h - 12,
          WORLD.board.radius - 4
        );
        ctx.clip();
        ctx.translate(piece.x, piece.y + 8);
        ctx.strokeStyle = 'rgba(130, 92, 48, 0.13)';
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.stroke();

        ctx.strokeStyle =
          ratio > 0.55
            ? 'rgba(86, 166, 102, 0.55)'
            : ratio > 0.32
              ? 'rgba(236, 159, 44, 0.8)'
              : `rgba(229, 68, 56, ${(0.75 + Math.sin(state.time * 16) * 0.25).toFixed(2)})`;
        ctx.lineWidth = urgent ? 4.8 : 3.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, r, -Math.PI * 0.5, -Math.PI * 0.5 + TAU * ratio);
        ctx.stroke();
        ctx.restore();
      }
    }
  }

  /**
   * 顶层无虚线目标胶囊与河豚警示标签（绘制在所有食材主体之后，爆单同屏绝不被相邻食材挡住！）
   */
  private drawDishLabels(ctx: CanvasRenderingContext2D, state: RenderState): void {
    for (const piece of state.pieces) {
      if (!piece.isMainBody || piece.serving || piece.removing || piece.isTitleDemo) continue;
      const group = state.groups.get(piece.groupId);
      if (!group || group.state === 'served') continue;

      const recipe = FOOD_RECIPES[piece.recipeId];

      if (recipe.isHazard) {
        const isFrozen = state.freezeTimer > 0;
        const labelX = clamp(piece.x, WORLD.board.x + 52, WORLD.board.x + WORLD.board.w - 52);
        const labelY = Math.max(WORLD.board.y + 18, piece.y - recipe.ry - 20);
        ctx.save();
        ctx.font = '900 12.5px "PingFang SC", "Hiragino Sans GB", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3.5;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255, 249, 236, 0.96)';
        const label = state.feverActive ? '★ 切爆加分!' : isFrozen ? '❄ 冻住了' : '✕ 别切!';
        ctx.strokeText(label, labelX, labelY);
        ctx.fillStyle = state.feverActive ? '#b86800' : isFrozen ? '#0c7fa8' : '#c62828';
        ctx.fillText(label, labelX, labelY);
        ctx.restore();
        continue;
      }

      if (group.isBoss) continue;

      // 下方无虚线软萌目标胶囊（计入 2.5D 厚度，绝不被厚果冻压住半个字！）
      const isDone = group.cutsDone >= group.requiredCuts;
      // 标题页刚劈开待飞走的演示章鱼不显示胶囊
      if (isDone && group.maxPatience > 9000 && group.state === 'finishing' && recipe.id === 'octopus') {
        continue;
      }
      const totalDots = Math.min(group.requiredCuts, 5);
      const doneDots = Math.min(group.cutsDone, totalDots);
      const bodyDrop = piece.hasBeenCut
        ? piece.boundRadius * 0.78 + piece.thickness + 18
        : recipe.ry + piece.thickness + (recipe.isOctopus ? 30 : 20);
      const pillY = clamp(
        piece.y + bodyDrop,
        WORLD.board.y + 26,
        WORLD.board.y + WORLD.board.h - 15
      );
      const isIced = piece.iceHp > 0;
      const isVip = group.isVip;
      const cutsLeft = Math.max(0, group.requiredCuts - group.cutsDone);
      const shortTag = isIced
        ? `❄ 点敲 ×${piece.iceHp}`
        : isDone
          ? isVip
            ? '✋ 停刀! 勿过切'
            : '✓ 已切好'
          : isVip
            ? `VIP 刚好${cutsLeft}刀`
            : recipe.goalLabel.includes('·')
              ? recipe.goalLabel.split('·')[1].trim()
              : recipe.goalLabel;

      ctx.save();
      ctx.font = `${isVip || isIced ? 800 : 700} 10px "PingFang SC", "Hiragino Sans GB", sans-serif`;
      const textW = ctx.measureText(shortTag).width;
      const showDots = !isDone && !isIced;
      const dotsW = showDots ? totalDots * 9.5 + 4 : 0;
      const pillW = dotsW + textW + 16;
      const pillH = isVip || isIced ? 20 : 19;
      const pillX = clamp(
        piece.x,
        WORLD.board.x + 12 + pillW * 0.5,
        WORLD.board.x + WORLD.board.w - 12 - pillW * 0.5
      );

      if (isIced) {
        ctx.fillStyle = 'rgba(20, 128, 178, 0.94)';
      } else if (isDone && isVip) {
        ctx.fillStyle = 'rgba(224, 62, 48, 0.96)';
      } else if (isDone) {
        ctx.fillStyle = 'rgba(56, 152, 96, 0.92)';
      } else if (isVip) {
        ctx.fillStyle = 'rgba(245, 184, 34, 0.96)';
      } else {
        ctx.fillStyle = 'rgba(245, 231, 204, 0.86)';
      }
      ctx.shadowColor = 'rgba(38, 22, 8, 0.18)';
      ctx.shadowBlur = 4;
      ctx.shadowOffsetY = 1.5;
      ctx.beginPath();
      ctx.roundRect(pillX - pillW * 0.5, pillY - pillH * 0.5, pillW, pillH, 10);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.shadowBlur = 0;
      ctx.shadowOffsetY = 0;

      if (isVip && !isDone && !isIced) {
        ctx.strokeStyle = '#fff5c2';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      } else if (isDone && isVip) {
        ctx.strokeStyle = 'rgba(255, 240, 232, 0.88)';
        ctx.lineWidth = 1.25;
        ctx.stroke();
      } else if (isIced) {
        ctx.strokeStyle = 'rgba(218, 246, 255, 0.72)';
        ctx.lineWidth = 1;
        ctx.stroke();
      } else if (!isDone) {
        ctx.strokeStyle = 'rgba(128, 92, 48, 0.24)';
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      if (showDots) {
        let dx = pillX - pillW * 0.5 + 10;
        for (let i = 0; i < totalDots; i++) {
          const filled = i < doneDots;
          ctx.fillStyle = filled
            ? isVip
              ? '#5c3100'
              : '#3c9e66'
            : isVip
              ? 'rgba(255, 252, 232, 0.88)'
              : 'rgba(136, 98, 56, 0.36)';
          ctx.beginPath();
          ctx.arc(dx, pillY, filled ? 3.5 : 2.7, 0, TAU);
          ctx.fill();
          dx += 9.5;
        }
        ctx.fillStyle = isVip ? '#3d1e00' : 'rgba(72, 44, 18, 0.88)';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortTag, dx + 1, pillY + 0.5);
      } else {
        ctx.fillStyle = '#fffdf8';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(shortTag, pillX, pillY + 0.5);
      }
      ctx.restore();
    }
  }

  /**
   * 升级版章鱼多节触手：
   * - 根部软肉裙边融合（消除“棍子插在圆饼下”的割裂感）
   * - 双排立体小吸盘 + 抓板微弱吸附光圈
   * - 断口雪白 Q 弹圆切面
   */
  private drawTentacle(ctx: CanvasRenderingContext2D, t: Tentacle, host: SlicePiece | undefined): void {
    const nodes = t.nodes;
    if (nodes.length < 2 || t.alpha <= 0.01) return;

    const liftY = -t.z * 0.72;
    const shadowOffX = 3 + t.z * 0.2;
    const shadowOffY = 5.5 + t.z * 0.32;
    const thick = 3.4;

    ctx.save();
    ctx.globalAlpha = t.alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 吸盘抓板时尖端极淡吸附水环
    if (t.gripActive && !t.detached) {
      const tip = nodes[nodes.length - 1];
      ctx.strokeStyle = 'rgba(255, 130, 128, 0.34)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(tip.x, tip.y + 3, tip.radius + 4.5, 0, TAU);
      ctx.stroke();
    }

    // 用二次贝塞尔中点插值构造丝滑连续渐变肉管，长触角零折角！
    const strokeTapered = (ox: number, oy: number, color: string, radiusScale = 1) => {
      ctx.strokeStyle = color;
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const rootFlare = !t.detached && i === 0 ? 1.28 : !t.detached && i === 1 ? 1.1 : 1;
        ctx.lineWidth = Math.max(1.2, (a.radius + b.radius) * radiusScale * rootFlare);
        const startX = i === 0 ? a.x : (nodes[i - 1].x + a.x) * 0.5;
        const startY = i === 0 ? a.y : (nodes[i - 1].y + a.y) * 0.5;
        const endX = i === nodes.length - 2 ? b.x : (a.x + b.x) * 0.5;
        const endY = i === nodes.length - 2 ? b.y : (a.y + b.y) * 0.5;
        ctx.beginPath();
        ctx.moveTo(startX + ox, startY + oy);
        ctx.quadraticCurveTo(a.x + ox, a.y + oy, endX + ox, endY + oy);
        ctx.stroke();
      }
    };

    // 1. 柔和落地影
    strokeTapered(
      shadowOffX,
      shadowOffY,
      `rgba(56, 32, 12, ${(0.22 * clamp(1 - t.z / 260, 0.3, 1)).toFixed(3)})`,
      1.04
    );

    // 2. 2.5D 底部厚度暗部
    strokeTapered(0, liftY + thick, t.colorDark, 1.0);

    // 3. 软肉根部过渡圆丘（与章鱼穹顶自然融合）
    if (!t.detached && host) {
      const n0 = nodes[0];
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(n0.x, n0.y + liftY + 2, n0.radius * 1.48, 0, TAU);
      ctx.fill();
    }

    // 4. 主体饱满肉管
    strokeTapered(0, liftY, t.color, 0.98);

    // 5. 柔和顶面浅色体积光带
    strokeTapered(-1.2, liftY - 1.6, t.colorLight, 0.56);

    // 6. 精致双排立体小吸盘（主排外凸小圆杯 + 辅排错位微吸盘，越靠近卷须尖端越小巧！）
    for (let i = 1; i < nodes.length - 1; i++) {
      const prev = nodes[i - 1];
      const cur = nodes[i];
      const next = nodes[i + 1];
      const dx = next.x - prev.x;
      const dy = next.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const side = t.id % 2 === 0 ? 1 : -1;
      const nx = (-dy / len) * side;
      const ny = (dx / len) * side;
      const sr = Math.max(1.55, cur.radius * 0.39);

      // 主排吸盘（带淡暗底座 + 奶白外环 + 柔粉凹窝）
      const sx1 = cur.x + nx * cur.radius * 0.72;
      const sy1 = cur.y + liftY + ny * cur.radius * 0.72 + 1.1;
      ctx.fillStyle = 'rgba(182, 58, 66, 0.28)';
      ctx.beginPath();
      ctx.arc(sx1 + 0.4, sy1 + 0.7, sr * 1.06, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#fff0ee';
      ctx.beginPath();
      ctx.arc(sx1, sy1, sr, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#eb8d91';
      ctx.beginPath();
      ctx.arc(sx1, sy1, sr * 0.46, 0, TAU);
      ctx.fill();

      // 辅排微吸盘（错位点缀，增强 Q 萌粘土感）
      if (i % 2 === 1 && sr > 2.0) {
        const sx2 = cur.x - nx * cur.radius * 0.58;
        const sy2 = cur.y + liftY - ny * cur.radius * 0.58 + 1.5;
        ctx.fillStyle = 'rgba(255, 236, 234, 0.88)';
        ctx.beginPath();
        ctx.arc(sx2, sy2, sr * 0.64, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(232, 134, 138, 0.7)';
        ctx.beginPath();
        ctx.arc(sx2, sy2, sr * 0.28, 0, TAU);
        ctx.fill();
      }
    }

    // 7. 顶部湿润丝滑高光丝
    strokeTapered(-1.6, liftY - 2.3, 'rgba(255, 255, 255, 0.46)', 0.17);

    // 8. 切断口雪白 Q 弹圆切面（珊瑚粉皮 + 奶白肉芯 + 柔粉中心 + 湿润小反光）
    const drawCutCap = (node: { x: number; y: number; radius: number }) => {
      const r = Math.max(2.6, node.radius);
      ctx.fillStyle = t.colorDark;
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY + 0.8, r * 1.02, 0, TAU);
      ctx.fill();
      ctx.fillStyle = t.color;
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY, r * 0.96, 0, TAU);
      ctx.fill();
      ctx.fillStyle = t.innerColor;
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY, r * 0.76, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 186, 188, 0.55)';
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY, r * 0.3, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.beginPath();
      ctx.arc(node.x - r * 0.28, node.y + liftY - r * 0.26, Math.max(0.8, r * 0.16), 0, TAU);
      ctx.fill();
    };
    if (t.cutStart) drawCutCap(nodes[0]);
    if (t.cutEnd) drawCutCap(nodes[nodes.length - 1]);

    ctx.restore();
  }

  /**
   * 次世代 2.5D 穹顶/圆台/侧翻软体食材绘制
   */
  private drawSlicePiece(ctx: CanvasRenderingContext2D, piece: SlicePiece, state: RenderState): void {
    if (piece.alpha <= 0.01) return;
    const recipe = FOOD_RECIPES[piece.recipeId];
    const pal = recipe.palette;
    const pts = getDeformedPoints(piece, this.scratchPts);
    const verts = piece.vertices;
    const n = pts.length;

    const liftY = -piece.z * 0.78;
    const scaleBoost = piece.serving ? 1 - piece.serveT * 0.56 : 1 + piece.z * 0.0014;
    const shadowAlphaScale = clamp(1 - piece.z / 300, 0.26, 1);

    // 轻盈真实 75° 俯视厚度：外皮侧壁永远保持纤薄，球体切开后再微收薄消除左右露角！
    const isSeamlessSphere = !piece.hasBeenCut && Boolean(recipe.isDomeCap);
    const outerThick =
      piece.hasBeenCut && recipe.isDomeCap ? piece.thickness * 0.62 : piece.thickness;
    const cutArchBoost = piece.hasBeenCut
      ? piece.tipReveal *
        (recipe.id === 'daifuku'
          ? 16.5
          : recipe.id === 'onsen_egg'
            ? 14.5
            : recipe.id === 'cheese_mochi' || recipe.id === 'tamago'
              ? 8.5
              : recipe.id === 'salmon' || recipe.id === 'matcha_pudding'
                ? 6.5
                : 5.0)
      : 0;
    const topTaper = piece.hasBeenCut ? 1 : isSeamlessSphere ? 1 : recipe.topTaper;
    const fluted = !piece.hasBeenCut && recipe.shape === 'fluted' ? 8 : 0;

    // 「底稳顶晃」剪切偏移（顶面随惯性甩动，底面稳贴砧板！）
    const lagX = piece.topLagX;
    const lagY = piece.topLagY;

    // 鲜甜大虎虾专用 C 字弯弧高精路径绘制！
    if (recipe.id === 'shrimp') {
      this.drawCurvedShrimpPiece(ctx, piece, pts, verts, liftY, scaleBoost, outerThick, lagX, lagY);
      if (piece.iceHp > 0) {
        this.drawIceShellOverlay(ctx, piece, liftY, scaleBoost, lagX, lagY, recipe.rx * 0.94, recipe.ry * 0.84);
      }
      return;
    }

    ctx.save();
    ctx.globalAlpha = piece.alpha * (pal.translucent ?? 1);

    // ① 轻柔双层接触投影（贴合轻薄厚度，不显漂浮笨重）
    const shOffX = 3.2 + piece.z * 0.2;
    const shOffY = (isSeamlessSphere ? outerThick * 0.72 : outerThick) + 4.5 + piece.z * 0.34;
    ctx.save();
    ctx.translate(piece.x + shOffX, piece.y + shOffY);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost * (1 + piece.z * 0.0008), scaleBoost * (1 + piece.z * 0.0008));
    traceSoftPolygonPath(ctx, pts, verts, 0, 0, fluted ? 1.04 : 1.01, fluted);
    ctx.fillStyle = `rgba(52, 28, 12, ${(recipe.finish === 'crystal' ? 0.12 : 0.21) * shadowAlphaScale})`;
    ctx.fill();
    if (piece.z < 12) {
      traceSoftPolygonPath(ctx, pts, verts, -1.6, -2.4, 0.97, fluted);
      ctx.fillStyle = `rgba(38, 18, 6, ${(recipe.finish === 'crystal' ? 0.07 : 0.14) * shadowAlphaScale})`;
      ctx.fill();
    }
    ctx.restore();

    // 河豚外圈立体尖刺
    if (recipe.id === 'puffer_bomb' && !piece.hasBeenCut) {
      this.drawPufferSpikes(ctx, piece, liftY, scaleBoost, state.time, state.feverActive, lagX, lagY);
    }

    ctx.save();
    ctx.translate(piece.x, piece.y + liftY);
    ctx.scale(scaleBoost, scaleBoost);

    const cosA = Math.cos(piece.angle);
    const sinA = Math.sin(piece.angle);
    const rotPts: Vec2[] = new Array(n);
    for (let i = 0; i < n; i++) {
      const p = pts[i];
      rotPts[i] = {
        x: p.x * cosA - p.y * sinA,
        y: p.x * sinA + p.y * cosA,
      };
    }

    // 预收集正向切口信息（用于切开后的柔美圆拱穹顶剖面）
    const cutRuns = piece.hasBeenCut ? this.collectCutEdgeRuns(rotPts, verts) : [];
    const rotTexX = piece.texOriginX * cosA - piece.texOriginY * sinA;
    const rotTexY = piece.texOriginX * sinA + piece.texOriginY * cosA;

    // ② 立体侧壁：球体/团子无缝一体化 + 波浪布丁轻盈裙边 + 切块纤薄渐变外皮
    if (isSeamlessSphere) {
      // 仅画一层极薄柔和的贴板底座压扁微边（彻底消灭“厚底座 + 平顶盖子”两截硬接缝！）
      const baseDrop = recipe.id === 'daifuku' ? 3.2 : recipe.id === 'boss_octopus' ? 3.4 : 2.6;
      const baseScale = recipe.id === 'daifuku' ? 1.032 : 1.008;
      if (recipe.finish === 'crystal') {
        traceSoftPolygonPath(ctx, rotPts, verts, 0, baseDrop, 1.015, 0);
        ctx.fillStyle = 'rgba(138, 198, 228, 0.34)';
        ctx.fill();
      } else {
        traceSoftPolygonPath(ctx, rotPts, verts, 0, baseDrop, baseScale, 0);
        ctx.fillStyle = state.feverActive && recipe.isHazard ? '#b86b00' : pal.side;
        ctx.fill();
      }
    } else if (!piece.hasBeenCut && fluted > 0) {
      // 精致娇嫩的低矮 8 瓣波浪布丁/果冻裙边（厚度减半，保留立体褶皱光影！）
      const layers = 8;
      const midCol = pal.sideLight ?? pal.outerDark;
      for (let l = 0; l < layers; l++) {
        const t = l / layers;
        const ly = outerThick * (1 - t) + lagY * t;
        const lx = lagX * t;
        const s = 1.05 - (1.05 - topTaper) * t;
        traceSoftPolygonPath(ctx, rotPts, verts, lx, ly, s, fluted);
        ctx.fillStyle =
          t < 0.5 ? lerpHex(pal.side, midCol, t * 2) : lerpHex(midCol, pal.outer, (t - 0.5) * 2);
        ctx.fill();
      }
      // 波浪模具侧壁柔和竖向高光棱线
      ctx.save();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
      ctx.lineWidth = 2.1;
      ctx.lineCap = 'round';
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        if (Math.sin(a) < -0.1) continue;
        ctx.beginPath();
        ctx.moveTo(Math.cos(a) * recipe.rx * topTaper + lagX, Math.sin(a) * recipe.ry * topTaper + lagY);
        ctx.lineTo(Math.cos(a) * recipe.rx * 1.04, Math.sin(a) * recipe.ry * 1.04 + outerThick);
        ctx.stroke();
      }
      ctx.restore();
      // 抹茶布丁：顺着波浪圆台侧壁自然流挂的圆润焦糖泪滴
      if (recipe.id === 'matcha_pudding') {
        this.drawPuddingSideCaramelDrips(ctx, recipe.rx, recipe.ry, outerThick, lagX, lagY);
      }
    } else {
      // 已切开或平顶轻薄外皮侧壁（永远用纤薄的 outerThick，告别厚橡皮砖！）
      const basePts: Vec2[] = rotPts.map((p) => ({ x: p.x, y: p.y + outerThick }));
      const topPts: Vec2[] = rotPts.map((p) => ({
        x: p.x * topTaper + lagX,
        y: p.y * topTaper + lagY,
      }));

      let minX = Infinity;
      let maxX = -Infinity;
      for (const p of rotPts) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
      }
      const wallGrad = ctx.createLinearGradient(minX, 0, maxX, outerThick * 0.7);
      if (recipe.finish === 'crystal') {
        wallGrad.addColorStop(0, 'rgba(226, 246, 255, 0.62)');
        wallGrad.addColorStop(0.5, 'rgba(176, 220, 242, 0.44)');
        wallGrad.addColorStop(1, 'rgba(136, 192, 222, 0.58)');
      } else {
        wallGrad.addColorStop(0, pal.sideLight ?? pal.outer);
        wallGrad.addColorStop(0.4, lerpHex(pal.sideLight ?? pal.outerDark, pal.side, 0.3));
        wallGrad.addColorStop(0.8, pal.side);
        wallGrad.addColorStop(1, lerpHex(pal.side, '#2b160c', 0.14));
      }

      traceSoftPolygonPath(ctx, basePts, verts);
      ctx.fillStyle = wallGrad;
      ctx.fill();

      ctx.beginPath();
      for (let i = 0; i < n; i++) {
        if (verts[i].isCut) continue;
        const aTop = topPts[i];
        const bTop = topPts[(i + 1) % n];
        if (bTop.x - aTop.x > 0.4) continue;
        const aBot = basePts[i];
        const bBot = basePts[(i + 1) % n];
        ctx.moveTo(aTop.x, aTop.y);
        ctx.lineTo(bTop.x, bTop.y);
        ctx.lineTo(bBot.x, bBot.y);
        ctx.lineTo(aBot.x, aBot.y);
        ctx.closePath();
      }
      ctx.fillStyle = wallGrad;
      ctx.fill();
      ctx.strokeStyle = wallGrad;
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // 波浪模具果冻/布丁切开后也保留淡淡波浪竖棱，不显死板直墙！
      if (recipe.shape === 'fluted') {
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
        ctx.lineWidth = 1.6;
        for (let i = 0; i < n; i += 3) {
          if (verts[i].isCut) continue;
          const aTop = topPts[i];
          const bTop = topPts[(i + 1) % n];
          if (bTop.x - aTop.x > 0.4) continue;
          ctx.beginPath();
          ctx.moveTo(aTop.x, aTop.y);
          ctx.lineTo(basePts[i].x, basePts[i].y);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 楔形三文鱼专属：柔和油花斜纹连贯折弯延续到前侧壁
      if (recipe.id === 'salmon') {
        this.drawSalmonSideMarbling(ctx, topPts, basePts, verts, piece, cosA, sinA, lagX, lagY);
      }
      // 西瓜专属：外皮深绿虎纹延续到侧壁
      if (recipe.id === 'watermelon') {
        this.drawWatermelonSideStripes(ctx, topPts, basePts, verts);
      }
    }

    // ③ 顶面主体填充 + 专属材质纹理（球体使用无缝 3D 体积球面渐变！）
    ctx.save();
    ctx.translate(isSeamlessSphere ? lagX * 0.72 : lagX, isSeamlessSphere ? lagY * 0.72 : lagY);
    ctx.rotate(piece.angle);
    traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
    ctx.save();
    ctx.clip();

    // 球体表面细节跟随 topLag 产生更强烈的 3D 球面滚转视差！
    const parallaxX = isSeamlessSphere ? lagX * 0.55 : 0;
    const parallaxY = isSeamlessSphere ? lagY * 0.55 : 0;
    const tx = piece.texOriginX * topTaper + parallaxX * cosA + parallaxY * sinA;
    const ty = piece.texOriginY * topTaper - parallaxX * sinA + parallaxY * cosA;
    const effRx = recipe.rx * topTaper;
    const effRy = recipe.ry * topTaper;
    const gradR = Math.max(effRx, effRy) * 1.24;

    if (recipe.id === 'sakura_raindrop') {
      // 极清透山泉水滴球：内透薄荷冰蓝 + 柔和折射亮环
      const cg = ctx.createRadialGradient(
        tx - effRx * 0.28,
        ty - effRy * 0.3,
        2,
        tx,
        ty + effRy * 0.04,
        gradR * 0.96
      );
      cg.addColorStop(0, 'rgba(255, 255, 255, 0.76)');
      cg.addColorStop(0.38, 'rgba(228, 249, 255, 0.22)');
      cg.addColorStop(0.74, 'rgba(182, 228, 248, 0.44)');
      cg.addColorStop(0.92, 'rgba(136, 198, 232, 0.74)');
      cg.addColorStop(1, 'rgba(225, 249, 255, 0.86)');
      ctx.fillStyle = cg;
    } else if (recipe.id === 'tofu') {
      // 嫩豆腐：温润微青白玉质柔光
      const tg = ctx.createRadialGradient(
        tx - effRx * 0.26,
        ty - effRy * 0.26,
        4,
        tx,
        ty,
        gradR * 1.15
      );
      tg.addColorStop(0, '#ffffff');
      tg.addColorStop(0.62, '#f8f8f2');
      tg.addColorStop(1, '#dfe3d8');
      ctx.fillStyle = tg;
    } else if (isSeamlessSphere) {
      // 无缝 3D 球面体积光照：饱满亮顶 → 柔润本色 → 圆润暗腹（零“盖子分界线”！）
      const bodyGrad = ctx.createRadialGradient(
        tx - effRx * 0.3,
        ty - effRy * 0.36,
        gradR * 0.05,
        tx + effRx * 0.04,
        ty + effRy * 0.06,
        gradR * 1.02
      );
      const cLight = state.feverActive && recipe.isHazard ? '#fff7bd' : pal.outerLight;
      const cMid = state.feverActive && recipe.isHazard ? '#ffc133' : pal.outer;
      const cDark = state.feverActive && recipe.isHazard ? '#d17b04' : pal.outerDark;
      const cRim = state.feverActive && recipe.isHazard ? '#a65c00' : pal.side;
      bodyGrad.addColorStop(0, cLight);
      bodyGrad.addColorStop(0.46, cMid);
      bodyGrad.addColorStop(0.84, cDark);
      bodyGrad.addColorStop(1, cRim);
      ctx.fillStyle = bodyGrad;
    } else {
      const bodyGrad = ctx.createRadialGradient(
        tx - effRx * 0.28,
        ty - effRy * 0.32,
        gradR * 0.06,
        tx,
        ty,
        gradR
      );
      bodyGrad.addColorStop(0, state.feverActive && recipe.isHazard ? '#fff6b8' : pal.outerLight);
      bodyGrad.addColorStop(0.58, state.feverActive && recipe.isHazard ? '#ffbe2e' : pal.outer);
      bodyGrad.addColorStop(1, state.feverActive && recipe.isHazard ? '#c77400' : pal.outerDark);
      ctx.fillStyle = bodyGrad;
    }
    ctx.fillRect(tx - gradR * 1.6, ty - gradR * 1.6, gradR * 3.2, gradR * 3.2);

    // 底部桧木板暖光漫反射回光（让圆滚滚的球体章鱼/蛋/团子像 3D 手办一样通透！）
    if ((pal.bounceLight || isSeamlessSphere) && !piece.hasBeenCut && recipe.finish !== 'crystal') {
      const bx = tx;
      const by = ty + effRy * 0.92;
      const bg = ctx.createRadialGradient(bx, by, 2, bx, by, effRx * 0.78);
      bg.addColorStop(0, 'rgba(255, 236, 198, 0.36)');
      bg.addColorStop(0.5, 'rgba(255, 226, 178, 0.12)');
      bg.addColorStop(1, 'rgba(255, 224, 174, 0)');
      ctx.fillStyle = bg;
      ctx.fillRect(tx - gradR, ty - gradR, gradR * 2, gradR * 2);
    }

    // 食材专属表面精细纹理
    this.drawRecipeSurfaceTexture(
      ctx,
      recipe.id,
      tx,
      ty,
      effRx,
      effRy,
      piece.hasBeenCut,
      state.time,
      lagX,
      lagY,
      state.textures
    );

    // 切口顶沿柔润薄 bevel 与细腻夹心溢色（彻底告别生硬暗紫/粗橙直棍！）
    const localCutRuns = this.collectCutEdgeRuns(pts, verts);
    for (const run of localCutRuns) {
      const a = run[0];
      const b = run[run.length - 1];
      const segDx = b.x - a.x;
      const segDy = b.y - a.y;
      const segLen = Math.hypot(segDx, segDy) || 1;
      const ux = segDx / segLen;
      const uy = segDy / segLen;

      ctx.strokeStyle =
        recipe.id === 'daifuku'
          ? 'rgba(255, 246, 242, 0.92)'
          : recipe.id === 'onsen_egg'
            ? 'rgba(255, 248, 232, 0.92)'
            : recipe.id === 'sakura_raindrop'
              ? 'rgba(240, 252, 255, 0.75)'
              : hexToRgba(pal.inner, 0.86);
      ctx.lineWidth = recipe.id === 'daifuku' || recipe.id === 'onsen_egg' ? 4.4 : 3.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(run[0].x * topTaper, run[0].y * topTaper);
      for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x * topTaper, run[k].y * topTaper);
      ctx.stroke();

      const tProj = clamp(((tx - a.x) * segDx + (ty - a.y) * segDy) / (segLen * segLen), 0.18, 0.82);
      const cx = a.x + segDx * tProj;
      const cy = a.y + segDy * tProj;
      const perpDist = Math.hypot(tx - cx, ty - cy);

      if (recipe.id === 'daifuku' && perpDist < effRx * 0.54) {
        const beanSpan = Math.sqrt(Math.max(0, (effRx * 0.56) ** 2 - perpDist ** 2));
        ctx.strokeStyle = 'rgba(112, 46, 62, 0.72)';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.moveTo(cx - ux * beanSpan, cy - uy * beanSpan);
        ctx.lineTo(cx + ux * beanSpan, cy + uy * beanSpan);
        ctx.stroke();

        const berrySpan = Math.sqrt(Math.max(0, (effRx * 0.4) ** 2 - perpDist ** 2));
        if (berrySpan > 3) {
          ctx.strokeStyle = '#ff4464';
          ctx.lineWidth = 3.6;
          ctx.beginPath();
          ctx.moveTo(cx - ux * berrySpan, cy - uy * berrySpan);
          ctx.lineTo(cx + ux * berrySpan, cy + uy * berrySpan);
          ctx.stroke();
        }
      } else if (recipe.id === 'onsen_egg' && perpDist < effRx * 0.48) {
        const yolkSpan = Math.sqrt(Math.max(0, (effRx * 0.48) ** 2 - perpDist ** 2));
        ctx.strokeStyle = 'rgba(255, 166, 26, 0.88)';
        ctx.lineWidth = 4.0;
        ctx.beginPath();
        ctx.moveTo(cx - ux * yolkSpan, cy - uy * yolkSpan);
        ctx.lineTo(cx + ux * yolkSpan, cy + uy * yolkSpan);
        ctx.stroke();
      } else if (recipe.id === 'tamago') {
        // 玉子烧无论横切竖切，切沿都透出柔和金棕卷层边！
        ctx.strokeStyle = 'rgba(186, 108, 16, 0.42)';
        ctx.lineWidth = 2.4;
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(run[0].x, run[0].y);
        for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x, run[k].y);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(run[0].x * topTaper, run[0].y * topTaper);
      for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x * topTaper, run[k].y * topTaper);
      ctx.stroke();
    }

    // ⑤ 差异化表面高光（彻底告别全员统一塑料反光！）
    this.drawSurfaceFinishHighlight(ctx, recipe.finish, tx, ty, effRx, effRy, pal.specular);

    // ④ 章鱼 / 河豚萌表情（跟随穹顶一起晃动！）
    if ((recipe.isOctopus || recipe.isHazard) && piece.generation <= 1) {
      this.drawCuteFace(ctx, piece, tx, ty, recipe.isBoss ?? false, recipe.isHazard ?? false, state);
    }

    // 切击瞬间清脆白闪
    if (piece.flash > 0.02) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(piece.flash * 0.56).toFixed(3)})`;
      ctx.fillRect(tx - gradR * 1.5, ty - gradR * 1.5, gradR * 3, gradR * 3);
    }

    ctx.restore(); // end clip

    // 柔和外缘轮廓光（无缝球体极柔菲涅尔亮边 + 极淡温润描边，像日系厚涂手绘！）
    if (recipe.finish === 'crystal') {
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.lineWidth = 2.1;
      ctx.stroke();
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper * 0.94, fluted);
      ctx.strokeStyle = 'rgba(182, 232, 252, 0.45)';
      ctx.lineWidth = 1.2;
      ctx.stroke();
    } else if (isSeamlessSphere) {
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.strokeStyle = hexToRgba(pal.side, 0.22);
      ctx.lineWidth = 0.9;
      ctx.stroke();
    } else {
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.3)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.strokeStyle = hexToRgba(pal.outerDark, 0.28);
      ctx.lineWidth = 0.9;
      ctx.stroke();
    }

    // BOSS 章鱼王头顶闪亮立体宝石小金冠！
    if (recipe.isBoss && piece.isMainBody && !piece.hasBeenCut) {
      this.drawBossCrown(ctx, tx, ty - effRy * 0.74, state.time);
    }

    // 河豚被 ❄️ 冰镇急冻时的淡冰霜罩
    if (recipe.isHazard && state.freezeTimer > 0 && !piece.hasBeenCut) {
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper * 1.04, 0);
      ctx.fillStyle = 'rgba(148, 226, 255, 0.36)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(235, 251, 255, 0.85)';
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    ctx.restore(); // end top rotate/lag

    // ⑥ 全角度可见切口「柔美圆拱穹顶剖面」：
    //    - 横切/斜切（正向朝下）：向下展开丝滑半月拱形剖面，两端自然收薄绝无纸盒直角；
    //    - 竖切/大斜切：沿切口外法线微微外翻展开斜面并自动旋转对齐图案（竖切玉子烧也能清晰露出漩涡蛋卷纹！）
    if (piece.hasBeenCut && cutRuns.length > 0) {
      for (const run of cutRuns) {
        const first = run[0];
        const last = run[run.length - 1];
        const dx = last.x - first.x;
        const dy = last.y - first.y;
        const segLen = Math.hypot(dx, dy);
        if (segLen < 10) continue;

        const isDomeFood = Boolean(recipe.isDomeCap) || recipe.shape === 'fluted' || recipe.shape === 'pillow';
        const isVerticalCut = Math.abs(dx) < Math.abs(dy) * 0.58;

        if (!isVerticalCut && dx <= 1.2) {
          const runTop = run.map((p) => ({ x: p.x + lagX, y: p.y + lagY - 0.6 }));
          const horizRatio = clamp(Math.abs(dx) / segLen, 0.35, 1);
          const centerExtra = cutArchBoost * horizRatio;
          const endDrop = isDomeFood ? Math.max(2.0, outerThick * 0.45) : outerThick;
          const midDrop = outerThick + centerExtra;
          const runBot = run.map((p) => {
            const u = clamp(((p.x - first.x) * dx + (p.y - first.y) * dy) / (segLen * segLen), 0, 1);
            const arch = isDomeFood ? Math.sin(u * Math.PI) : Math.pow(Math.sin(u * Math.PI), 0.38);
            const drop = endDrop + (midDrop - endDrop) * arch;
            return { x: p.x + lagX * 0.14, y: p.y + drop };
          });
          this.drawCutWallFace(
            ctx,
            runTop,
            runBot,
            midDrop,
            isDomeFood,
            recipe.id,
            recipe.rx,
            rotTexX + lagX * 0.5,
            rotTexY + lagY * 0.5,
            pal
          );
        } else if (isVerticalCut && piece.tipReveal > 0.12) {
          // 竖切时两半微微朝裂开空隙外翻展面（克制轻盈 9~15px，绝不显得厚重！）
          const midX = (first.x + last.x) * 0.5 + lagX;
          const midY = (first.y + last.y) * 0.5 + lagY;
          const outX = dy / segLen;
          const outY = -dx / segLen;
          const exX = -dx / segLen;
          const exY = -dy / segLen;
          const sideDepth =
            (recipe.id === 'daifuku'
              ? 15
              : recipe.id === 'onsen_egg'
                ? 14
                : recipe.id === 'tamago' || recipe.id === 'cheese_mochi'
                  ? 12.5
                  : recipe.id === 'salmon' || recipe.id === 'watermelon'
                    ? 10.5
                    : 8.5) * clamp(piece.tipReveal + 0.35, 0.45, 1.0);
          const endD = isDomeFood ? 1.8 : 4.2;
          const steps = Math.max(4, run.length - 1);
          const localTop: Vec2[] = [];
          const localBot: Vec2[] = [];
          for (let s = 0; s <= steps; s++) {
            const u = s / steps;
            const lx = (0.5 - u) * segLen; // first 在 +segLen/2，last 在 -segLen/2，与水平朝下边一致
            const arch = isDomeFood ? Math.sin(u * Math.PI) : Math.pow(Math.sin(u * Math.PI), 0.35);
            localTop.push({ x: lx, y: -0.6 });
            localBot.push({ x: lx, y: endD + (sideDepth - endD) * arch });
          }
          const relTexX = rotTexX + lagX * 0.5 - midX;
          const relTexY = rotTexY + lagY * 0.5 - midY;
          const localTexX = relTexX * exX + relTexY * exY;
          const localTexY = relTexX * outX + relTexY * outY;

          ctx.save();
          ctx.translate(midX, midY);
          ctx.transform(exX, exY, outX, outY, 0, 0);
          this.drawCutWallFace(
            ctx,
            localTop,
            localBot,
            sideDepth,
            isDomeFood,
            recipe.id,
            recipe.rx,
            localTexX,
            localTexY,
            pal
          );
          ctx.restore();
        }
      }
    }

    ctx.restore(); // end piece translate

    // 🧊 冰冻硬壳立体冰块罩（带渐进冰裂纹 + 玻璃高光 + 敲击白闪！）
    if (piece.iceHp > 0) {
      this.drawIceShellOverlay(ctx, piece, liftY, scaleBoost, lagX, lagY, recipe.rx, recipe.ry);
    }

    // 👑 VIP 金边单右上角精致小皇冠标记（仅未切过且非冰冻时挂在边角，不挡脸！）
    if (piece.isVip && piece.isMainBody && !piece.hasBeenCut) {
      this.drawMiniVipBadge(ctx, piece.x + recipe.rx * 0.68, piece.y + liftY - recipe.ry * 0.68, state.time);
    }

    ctx.restore(); // end globalAlpha
  }

  /**
   * 🧊 晶莹半透明立体冰冻硬壳（随敲击进度出现 1 级/2 级冰裂纹！）
   */
  private drawIceShellOverlay(
    ctx: CanvasRenderingContext2D,
    piece: SlicePiece,
    liftY: number,
    scaleBoost: number,
    lagX: number,
    lagY: number,
    rx: number,
    ry: number
  ): void {
    const damage = Math.max(0, piece.iceMaxHp - piece.iceHp);
    const ix = rx * 1.08;
    const iy = ry * 1.06;

    ctx.save();
    ctx.translate(piece.x + lagX * 0.6, piece.y + liftY + lagY * 0.6 + piece.thickness * 0.25);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost, scaleBoost);

    // 柔和八边形切面冰块轮廓
    const traceCrystal = (sx: number, sy: number, oy = 0) => {
      ctx.beginPath();
      ctx.moveTo(-sx * 0.62, -sy + oy);
      ctx.lineTo(sx * 0.56, -sy * 0.96 + oy);
      ctx.lineTo(sx * 1.02, -sy * 0.36 + oy);
      ctx.lineTo(sx * 0.96, sy * 0.44 + oy);
      ctx.lineTo(sx * 0.46, sy * 1.02 + oy);
      ctx.lineTo(-sx * 0.54, sy * 0.98 + oy);
      ctx.lineTo(-sx * 1.02, sy * 0.38 + oy);
      ctx.lineTo(-sx * 0.94, -sy * 0.42 + oy);
      ctx.closePath();
    };

    // 冰块轻盈底侧（贴合轻薄俯视食材）
    traceCrystal(ix, iy, 4);
    ctx.fillStyle = 'rgba(72, 178, 224, 0.34)';
    ctx.fill();

    // 冰块半透明顶体
    traceCrystal(ix, iy, 0);
    const ig = ctx.createLinearGradient(-ix, -iy, ix, iy);
    ig.addColorStop(0, 'rgba(232, 250, 255, 0.64)');
    ig.addColorStop(0.45, 'rgba(148, 222, 252, 0.36)');
    ig.addColorStop(1, 'rgba(66, 174, 222, 0.52)');
    ctx.fillStyle = ig;
    ctx.fill();

    ctx.save();
    ctx.clip();
    // 玻璃斜向双高光带
    ctx.fillStyle = 'rgba(255, 255, 255, 0.44)';
    ctx.beginPath();
    ctx.moveTo(-ix * 0.95, -iy * 0.15);
    ctx.lineTo(-ix * 0.1, -iy * 1.15);
    ctx.lineTo(ix * 0.22, -iy * 1.15);
    ctx.lineTo(-ix * 0.65, -iy * 0.15);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.beginPath();
    ctx.moveTo(ix * 0.1, iy * 1.1);
    ctx.lineTo(ix * 0.85, -iy * 0.2);
    ctx.lineTo(ix * 1.05, -iy * 0.2);
    ctx.lineTo(ix * 0.3, iy * 1.1);
    ctx.closePath();
    ctx.fill();

    // 渐进冰裂纹（敲 1 下裂主纹，敲 2 下裂蛛网！）
    if (damage >= 1) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.lineWidth = 2.4;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(-ix * 0.58, -iy * 0.36);
      ctx.lineTo(-ix * 0.12, -iy * 0.04);
      ctx.lineTo(ix * 0.18, -iy * 0.22);
      ctx.lineTo(ix * 0.56, iy * 0.14);
      ctx.moveTo(-ix * 0.12, -iy * 0.04);
      ctx.lineTo(-ix * 0.26, iy * 0.42);
      ctx.stroke();
    }
    if (damage >= 2) {
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.96)';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(ix * 0.42, -iy * 0.62);
      ctx.lineTo(ix * 0.1, -iy * 0.08);
      ctx.lineTo(ix * 0.34, iy * 0.58);
      ctx.moveTo(-ix * 0.72, iy * 0.28);
      ctx.lineTo(-ix * 0.18, iy * 0.12);
      ctx.lineTo(ix * 0.1, -iy * 0.08);
      ctx.moveTo(-ix * 0.1, -iy * 0.74);
      ctx.lineTo(-ix * 0.12, -iy * 0.04);
      ctx.stroke();
    }

    // 敲冰/弹刀瞬间的清脆白闪
    if (piece.iceFlash > 0.02) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(piece.iceFlash * 0.65).toFixed(3)})`;
      ctx.fillRect(-ix * 1.2, -iy * 1.2, ix * 2.4, iy * 2.4);
    }
    ctx.restore();

    // 冰棱亮白边缘线
    traceCrystal(ix, iy, 0);
    ctx.strokeStyle = 'rgba(240, 252, 255, 0.92)';
    ctx.lineWidth = 2.4;
    ctx.stroke();
    ctx.restore();
  }

  private drawMiniVipBadge(ctx: CanvasRenderingContext2D, x: number, y: number, time: number): void {
    const bob = Math.sin(time * 4.6) * 2;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.fillStyle = 'rgba(66, 36, 6, 0.24)';
    ctx.beginPath();
    ctx.arc(1, 2.5, 11.5, 0, TAU);
    ctx.fill();

    const g = ctx.createRadialGradient(-3, -3, 1, 0, 0, 12);
    g.addColorStop(0, '#fff4a8');
    g.addColorStop(0.6, '#ffc82e');
    g.addColorStop(1, '#d68306');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 11, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#fff9d6';
    ctx.lineWidth = 1.6;
    ctx.stroke();

    // 迷你小皇冠
    ctx.fillStyle = '#5c2c00';
    ctx.beginPath();
    ctx.moveTo(-6, 4);
    ctx.lineTo(-6.5, -3);
    ctx.lineTo(-2.5, 0.5);
    ctx.lineTo(0, -4.8);
    ctx.lineTo(2.5, 0.5);
    ctx.lineTo(6.5, -3);
    ctx.lineTo(6, 4);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  /**
   * 鲜甜大虎虾专用 C 字弯弧高精渲染器（严格保持凸多边形切割交集，彻底告别直香肠！）
   */
  private drawCurvedShrimpPiece(
    ctx: CanvasRenderingContext2D,
    piece: SlicePiece,
    pts: readonly Vec2[],
    verts: readonly PolyVertex[],
    liftY: number,
    scaleBoost: number,
    thick: number,
    lagX: number,
    lagY: number
  ): void {
    const pal = FOOD_RECIPES.shrimp.palette;
    const tx = piece.texOriginX;
    const ty = piece.texOriginY;
    const shAlpha = clamp(1 - piece.z / 300, 0.28, 1);

    // 辅助：先裁剪在当前切块多边形内（若已切开），再绘制 C 字弯曲虾身
    const withPieceClip = (fn: () => void) => {
      ctx.save();
      if (piece.hasBeenCut) {
        traceSoftPolygonPath(ctx, pts, verts);
        ctx.clip();
      }
      fn();
      ctx.restore();
    };

    const drawTail = (isShadow: boolean) => {
      ctx.save();
      ctx.translate(tx + 46, ty + 14);
      ctx.rotate(0.68);
      if (isShadow) {
        ctx.fillStyle = `rgba(48, 24, 10, ${(0.22 * shAlpha).toFixed(3)})`;
      } else {
        const tg = ctx.createLinearGradient(0, 0, 26, 0);
        tg.addColorStop(0, '#ff6130');
        tg.addColorStop(0.65, '#d93214');
        tg.addColorStop(1, '#ff9c7a');
        ctx.fillStyle = tg;
      }
      // 双叶透亮扇形虾尾
      ctx.beginPath();
      ctx.moveTo(-2, -3);
      ctx.bezierCurveTo(14, -22, 28, -16, 26, -4);
      ctx.quadraticCurveTo(16, -1, 4, 0);
      ctx.quadraticCurveTo(16, 1, 26, 4);
      ctx.bezierCurveTo(28, 16, 14, 22, -2, 3);
      ctx.closePath();
      ctx.fill();
      if (!isShadow) {
        ctx.strokeStyle = 'rgba(255, 225, 208, 0.5)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(4, -2);
        ctx.lineTo(20, -9);
        ctx.moveTo(4, 2);
        ctx.lineTo(20, 9);
        ctx.stroke();
      }
      ctx.restore();
    };

    const hasTail = !piece.hasBeenCut || piece.vertices.some((v) => v.x > tx + 34);

    ctx.save();
    ctx.globalAlpha = piece.alpha;

    // ① 轻盈弯曲接触投影
    ctx.save();
    ctx.translate(piece.x + 3.5 + piece.z * 0.2, piece.y + piece.thickness + 4 + piece.z * 0.32);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost, scaleBoost);
    if (hasTail) drawTail(true);
    withPieceClip(() => {
      traceShrimpBodyPath(ctx, tx, ty);
      ctx.fillStyle = `rgba(48, 24, 10, ${(0.2 * shAlpha).toFixed(3)})`;
      ctx.fill();
    });
    ctx.restore();

    // ② 纤薄圆管虾身底缘（6.5px 真实熟虎虾厚薄，彻底告别红厚橡皮！）
    ctx.save();
    ctx.translate(piece.x, piece.y + liftY);
    ctx.scale(scaleBoost, scaleBoost);

    const layers = 4;
    for (let l = 0; l < layers; l++) {
      const t = l / layers;
      ctx.save();
      ctx.translate(lagX * t, thick * (1 - t) + lagY * t);
      ctx.rotate(piece.angle);
      if (l === 1 && hasTail) drawTail(false);
      withPieceClip(() => {
        traceShrimpBodyPath(ctx, tx, ty);
        ctx.fillStyle = lerpHex(pal.side, '#ef6034', t);
        ctx.fill();
      });
      ctx.restore();
    }

    // ③ 顶面鲜嫩圆管凤尾熟虎虾 + 6 节柔和羽化红白叠压虾甲
    ctx.save();
    ctx.translate(lagX, lagY);
    ctx.rotate(piece.angle);
    if (hasTail) drawTail(false);

    withPieceClip(() => {
      traceShrimpBodyPath(ctx, tx, ty);
      ctx.save();
      ctx.clip();

      // 乳白鲜嫩虾肉底色 + 虾背红橘渐变（更像真剥壳熟虎虾！）
      const bg = ctx.createRadialGradient(tx - 6, ty + 18, 12, tx - 2, ty + 8, 66);
      bg.addColorStop(0, '#fff7f0');
      bg.addColorStop(0.54, '#ffd2bc');
      bg.addColorStop(0.76, '#ff7340');
      bg.addColorStop(1, '#cf3816');
      ctx.fillStyle = bg;
      ctx.fillRect(tx - 75, ty - 55, 150, 100);

      // 沿 C 字中心圆弧排布 6 节柔和红白虎纹虾环 + 细腻叠压节线
      const arcCx = tx;
      const arcCy = ty + 28;
      const shellAngles = [-2.68, -2.28, -1.86, -1.44, -1.04, -0.66];
      for (let si = 0; si < shellAngles.length; si++) {
        const a = shellAngles[si];
        const px = arcCx + Math.cos(a) * 43;
        const py = arcCy + Math.sin(a) * 43;
        const scaleW = 1 - si * 0.07;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(a + Math.PI * 0.5);
        const bandG = ctx.createLinearGradient(-10, -20, 8, 16);
        bandG.addColorStop(0, '#ff4d1f');
        bandG.addColorStop(0.55, '#ff7747');
        bandG.addColorStop(1, 'rgba(255, 168, 128, 0.2)');
        ctx.fillStyle = bandG;
        ctx.beginPath();
        ctx.ellipse(-3 * scaleW, -4, 6.2 * scaleW, 19, -0.1, 0, TAU);
        ctx.fill();

        ctx.fillStyle = 'rgba(255, 248, 242, 0.72)';
        ctx.beginPath();
        ctx.ellipse(3.6 * scaleW, 3, 4.0 * scaleW, 14, 0, 0, TAU);
        ctx.fill();

        ctx.strokeStyle = 'rgba(156, 36, 12, 0.34)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(7.5 * scaleW, -20);
        ctx.quadraticCurveTo(10.5 * scaleW, 0, 5.5 * scaleW, 18);
        ctx.stroke();
        ctx.restore();
      }

      // 虾背饱满圆润红橘背脊线
      ctx.strokeStyle = 'rgba(214, 48, 14, 0.42)';
      ctx.lineWidth = 6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(tx - 1, ty + 27, 57, -2.72, -0.46);
      ctx.stroke();

      // 虾背丝滑水润高光弧 + 小高光豆
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.68)';
      ctx.lineWidth = 3.6;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(tx - 2, ty + 24, 47, -2.42, -1.16);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.76)';
      ctx.beginPath();
      ctx.arc(tx + 25, ty - 14, 2.2, 0, TAU);
      ctx.fill();

      // 切口露出鲜嫩雪白弹牙虾肉横切沿（带珊瑚红薄边与微粉肌理！）
      if (piece.hasBeenCut) {
        const runs = this.collectCutEdgeRuns(pts, verts);
        for (const run of runs) {
          ctx.strokeStyle = '#ff6a3c';
          ctx.lineWidth = 10.5;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(run[0].x, run[0].y);
          for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x, run[k].y);
          ctx.stroke();

          ctx.strokeStyle = '#fff8f2';
          ctx.lineWidth = 7.2;
          ctx.stroke();

          ctx.strokeStyle = 'rgba(255, 198, 174, 0.68)';
          ctx.lineWidth = 2.4;
          ctx.stroke();
        }
      }

      if (piece.flash > 0.02) {
        ctx.fillStyle = `rgba(255, 255, 255, ${(piece.flash * 0.55).toFixed(3)})`;
        ctx.fillRect(tx - 80, ty - 60, 160, 120);
      }

      ctx.restore();
      traceShrimpBodyPath(ctx, tx, ty);
      ctx.strokeStyle = 'rgba(168, 42, 16, 0.24)';
      ctx.lineWidth = 1.0;
      ctx.stroke();
    });

    ctx.restore();
    ctx.restore();
    ctx.restore();
  }

  /**
   * 抹茶布丁圆台侧壁垂流焦糖泪滴（圆润水滴状，与顶面焦糖自然连贯！）
   */
  private drawPuddingSideCaramelDrips(
    ctx: CanvasRenderingContext2D,
    rx: number,
    ry: number,
    thick: number,
    lagX: number,
    lagY: number
  ): void {
    const drips = [
      { a: 0.42, len: 0.52, r: 4.4 },
      { a: 0.96, len: 0.38, r: 3.8 },
      { a: 1.52, len: 0.62, r: 4.8 },
      { a: 2.12, len: 0.42, r: 4.0 },
      { a: 2.66, len: 0.5, r: 4.2 },
    ];
    ctx.save();
    // 顶缘一圈紧贴布丁帽的柔和焦糖挂边
    ctx.strokeStyle = '#5e2c11';
    ctx.lineWidth = 5.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(lagX, lagY + 1.5, rx * 0.72, ry * 0.7, 0, 0.16, Math.PI - 0.16);
    ctx.stroke();

    for (const d of drips) {
      const topX = Math.cos(d.a) * rx * 0.74 + lagX;
      const topY = Math.sin(d.a) * ry * 0.72 + lagY + 1;
      const dropY = topY + thick * d.len;
      const dropX = Math.cos(d.a) * rx * (0.76 + d.len * 0.12) + lagX * (1 - d.len * 0.45);

      ctx.strokeStyle = '#5c2a0f';
      ctx.lineWidth = d.r * 1.45;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(topX, topY);
      ctx.lineTo(dropX, dropY);
      ctx.stroke();

      ctx.fillStyle = '#5c2a0f';
      ctx.beginPath();
      ctx.arc(dropX, dropY, d.r * 0.92, 0, TAU);
      ctx.fill();

      ctx.fillStyle = 'rgba(255, 224, 182, 0.42)';
      ctx.beginPath();
      ctx.arc(dropX - d.r * 0.25, dropY - d.r * 0.18, d.r * 0.28, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * 三文鱼白色大理石脂肪斜纹从顶面连贯折弯延续到侧壁！
   */
  private drawSalmonSideMarbling(
    ctx: CanvasRenderingContext2D,
    topPts: readonly Vec2[],
    basePts: readonly Vec2[],
    verts: readonly PolyVertex[],
    piece: SlicePiece,
    cosA: number,
    sinA: number,
    lagX: number,
    lagY: number
  ): void {
    ctx.save();
    ctx.beginPath();
    for (let i = 0; i < topPts.length; i++) {
      if (verts[i].isCut) continue;
      const aT = topPts[i];
      const bT = topPts[(i + 1) % topPts.length];
      if (bT.x - aT.x > 0.4) continue;
      const aB = basePts[i];
      const bB = basePts[(i + 1) % topPts.length];
      ctx.moveTo(aT.x, aT.y);
      ctx.lineTo(bT.x, bT.y);
      ctx.lineTo(bB.x, bB.y);
      ctx.lineTo(aB.x, aB.y);
      ctx.closePath();
    }
    ctx.clip();

    ctx.strokeStyle = 'rgba(255, 238, 224, 0.65)';
    ctx.lineWidth = 3.2;
    for (let i = -3; i <= 3; i++) {
      const lx = piece.texOriginX + i * 21 + 15;
      const ly = piece.texOriginY + 34;
      const wx = lx * cosA - ly * sinA + lagX;
      const wy = lx * sinA + ly * cosA + lagY;
      ctx.beginPath();
      ctx.moveTo(wx, wy - 6);
      ctx.lineTo(wx + 5, wy + piece.thickness + 14);
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawWatermelonSideStripes(
    ctx: CanvasRenderingContext2D,
    topPts: readonly Vec2[],
    basePts: readonly Vec2[],
    verts: readonly PolyVertex[]
  ): void {
    ctx.save();
    for (let i = 0; i < topPts.length; i += 2) {
      if (verts[i].isCut) continue;
      const aT = topPts[i];
      const bT = topPts[(i + 1) % topPts.length];
      if (bT.x - aT.x > 0.4) continue;
      const aB = basePts[i];
      const bB = basePts[(i + 1) % topPts.length];
      ctx.fillStyle = 'rgba(18, 56, 24, 0.48)';
      ctx.beginPath();
      ctx.moveTo(aT.x, aT.y);
      ctx.lineTo((aT.x + bT.x) * 0.5, (aT.y + bT.y) * 0.5);
      ctx.lineTo((aB.x + bB.x) * 0.5, (aB.y + bB.y) * 0.5);
      ctx.lineTo(aB.x, aB.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  /**
   * 差异化表面材质高光（打破统一塑料感！）
   */
  private drawSurfaceFinishHighlight(
    ctx: CanvasRenderingContext2D,
    finish: string,
    tx: number,
    ty: number,
    rx: number,
    ry: number,
    specular: string
  ): void {
    if (finish === 'matte_powder') {
      // 草莓雪媚娘：哑光柔焦，没有刺眼塑料反光！仅一团极温柔的散射柔光
      const mg = ctx.createRadialGradient(tx - rx * 0.28, ty - ry * 0.28, 2, tx - rx * 0.2, ty - ry * 0.2, rx * 0.65);
      mg.addColorStop(0, 'rgba(255, 255, 255, 0.28)');
      mg.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = mg;
      ctx.beginPath();
      ctx.arc(tx - rx * 0.2, ty - ry * 0.2, rx * 0.65, 0, TAU);
      ctx.fill();
      return;
    }

    if (finish === 'toasted') {
      // 烤年糕 / 玉子烧：极淡暖油润光泽，不抢焦糖烤色
      ctx.fillStyle = 'rgba(255, 250, 224, 0.24)';
      ctx.beginPath();
      ctx.ellipse(tx - rx * 0.28, ty - ry * 0.34, rx * 0.26, ry * 0.1, -0.32, 0, TAU);
      ctx.fill();
      return;
    }

    if (finish === 'crystal') {
      // 樱花水信玄饼：通透细月牙折射亮弧（不遮挡悬浮樱花！）+ 锐利玻璃水光豆
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.44)';
      ctx.lineWidth = 3.2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(tx, ty, rx * 0.76, 0.48, 1.85);
      ctx.stroke();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
      ctx.beginPath();
      ctx.ellipse(tx - rx * 0.34, ty - ry * 0.42, rx * 0.24, ry * 0.095, -0.58, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(tx - rx * 0.06, ty - ry * 0.58, 3.0, 0, TAU);
      ctx.fill();
      return;
    }

    if (finish === 'translucent') {
      // 水晶果冻 / 焦糖布丁：底部内焦散 + 强水润镜面
      ctx.fillStyle = 'rgba(255, 255, 255, 0.26)';
      ctx.beginPath();
      ctx.ellipse(tx + rx * 0.16, ty + ry * 0.38, rx * 0.44, ry * 0.16, -0.2, 0, TAU);
      ctx.fill();
      ctx.fillStyle = hexToRgba(specular, 0.68);
      ctx.beginPath();
      ctx.ellipse(tx - rx * 0.28, ty - ry * 0.36, rx * 0.27, ry * 0.13, -0.48, 0, TAU);
      ctx.fill();
      ctx.fillStyle = hexToRgba(specular, 0.56);
      ctx.beginPath();
      ctx.arc(tx - rx * 0.03, ty - ry * 0.48, Math.max(2.6, rx * 0.068), 0, TAU);
      ctx.fill();
      return;
    }

    if (finish === 'jade') {
      // 绢豆腐：细腻玉质柔光边缘 + 微小水珠点
      ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
      ctx.beginPath();
      ctx.ellipse(tx - rx * 0.36, ty - ry * 0.38, rx * 0.24, ry * 0.09, -0.4, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(tx + rx * 0.32, ty - ry * 0.3, 2.2, 0, TAU);
      ctx.arc(tx - rx * 0.34, ty + ry * 0.28, 1.8, 0, TAU);
      ctx.fill();
      return;
    }

    // glossy（章鱼 / 溏心蛋 / 三文鱼 / 西瓜）
    ctx.fillStyle = hexToRgba(specular, 0.48);
    ctx.beginPath();
    ctx.ellipse(tx - rx * 0.28, ty - ry * 0.36, rx * 0.26, ry * 0.13, -0.48, 0, TAU);
    ctx.fill();
    ctx.fillStyle = hexToRgba(specular, 0.38);
    ctx.beginPath();
    ctx.arc(tx - rx * 0.03, ty - ry * 0.48, Math.max(2.5, rx * 0.065), 0, TAU);
    ctx.fill();
  }

  private collectCutEdgeRuns(pts: readonly Vec2[], verts: readonly PolyVertex[]): Vec2[][] {
    const n = pts.length;
    const edgeDirs: Array<{ dx: number; dy: number }> = new Array(n);
    for (let i = 0; i < n; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % n];
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
      edgeDirs[i] = { dx: (b.x - a.x) / len, dy: (b.y - a.y) / len };
    }

    const isSameCut = (iPrev: number, iCur: number) => {
      if (!verts[iPrev].isCut || !verts[iCur].isCut) return false;
      const d1 = edgeDirs[iPrev];
      const d2 = edgeDirs[iCur];
      return d1.dx * d2.dx + d1.dy * d2.dy > 0.88;
    };

    const visited = new Array<boolean>(n).fill(false);
    const runs: Vec2[][] = [];

    for (let i = 0; i < n; i++) {
      if (!verts[i].isCut || visited[i]) continue;
      let start = i;
      let guard = 0;
      while (guard < n && isSameCut((start - 1 + n) % n, start)) {
        start = (start - 1 + n) % n;
        guard++;
      }
      if (visited[start]) continue;

      const run: Vec2[] = [pts[start]];
      let cur = start;
      let steps = 0;
      while (steps < n && verts[cur].isCut && !visited[cur]) {
        visited[cur] = true;
        const next = (cur + 1) % n;
        run.push(pts[next]);
        if (!isSameCut(cur, next)) break;
        cur = next;
        steps++;
      }
      if (run.length >= 2) runs.push(run);
    }

    return runs;
  }

  /**
   * 合并后的柔美圆拱 2.5D 大剖面（雪媚娘水滴草莓+云朵奶油、溏心蛋立体双层流心、芝士奶芯、玉子烧漩涡纹！）
   */
  private drawCutWallFace(
    ctx: CanvasRenderingContext2D,
    runTop: readonly Vec2[],
    runBot: readonly Vec2[],
    thick: number,
    isDomeFood: boolean,
    recipeId: FoodId,
    origRx: number,
    rotTexX: number,
    rotTexY: number,
    pal: { inner: string; innerEdge: string; innerAccent: string; outerDark: string }
  ): void {
    const a = runTop[0];
    const b = runTop[runTop.length - 1];
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of runTop) if (p.y < minY) minY = p.y;
    for (const p of runBot) if (p.y > maxY) maxY = p.y;

    const traceWall = () => {
      ctx.beginPath();
      ctx.moveTo(runTop[0].x, runTop[0].y);
      for (let i = 1; i < runTop.length; i++) ctx.lineTo(runTop[i].x, runTop[i].y);
      const lastB = runBot[runBot.length - 1];
      ctx.lineTo(lastB.x, lastB.y);
      if (isDomeFood && runBot.length >= 3) {
        // 用平滑二次贝塞尔连接底弧，呈现圆润软萌的半月拱形剖面，告别硬折角！
        for (let i = runBot.length - 2; i >= 1; i--) {
          const cur = runBot[i];
          const next = runBot[i - 1];
          ctx.quadraticCurveTo(cur.x, cur.y, (cur.x + next.x) * 0.5, (cur.y + next.y) * 0.5);
        }
        ctx.lineTo(runBot[0].x, runBot[0].y);
      } else {
        for (let i = runBot.length - 2; i >= 0; i--) ctx.lineTo(runBot[i].x, runBot[i].y);
      }
      ctx.closePath();
    };

    ctx.save();
    traceWall();
    ctx.fillStyle = recipeId === 'daifuku' ? '#fff7f4' : pal.inner;
    ctx.fill();
    ctx.clip();

    const shade = ctx.createLinearGradient(0, minY, 0, maxY);
    shade.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
    shade.addColorStop(0.7, 'rgba(0, 0, 0, 0.02)');
    shade.addColorStop(1, 'rgba(48, 22, 10, 0.16)');
    ctx.fillStyle = shade;
    ctx.fill();

    const projectCenter = () => {
      const segDx = b.x - a.x;
      const segDy = b.y - a.y;
      const segLen = Math.hypot(segDx, segDy) || 1;
      const tProj = clamp(((rotTexX - a.x) * segDx + (rotTexY - a.y) * segDy) / (segLen * segLen), 0.1, 0.9);
      const cx = a.x + segDx * tProj;
      const cyTop = a.y + segDy * tProj;
      const perpDist = Math.hypot(rotTexX - cx, rotTexY - cyTop);
      const midIdx = Math.min(runBot.length - 1, Math.max(0, Math.round(tProj * (runBot.length - 1))));
      const localThick = Math.max(6, runBot[midIdx].y - cyTop);
      return { cx, cyTop, perpDist, segLen, localThick };
    };

    if (recipeId === 'sakura_raindrop') {
      // 水信玄饼切口：极清透冰蓝水晶体折射面 + 淡青/樱粉虹彩斜高光！
      const ig = ctx.createLinearGradient(a.x, minY, b.x, maxY);
      ig.addColorStop(0, 'rgba(248, 253, 255, 0.82)');
      ig.addColorStop(0.45, 'rgba(202, 239, 255, 0.46)');
      ig.addColorStop(0.75, 'rgba(255, 224, 238, 0.42)');
      ig.addColorStop(1, 'rgba(164, 216, 240, 0.68)');
      ctx.fillStyle = ig;
      traceWall();
      ctx.fill();

      // 玻璃切面斜向折光条
      ctx.fillStyle = 'rgba(255, 255, 255, 0.46)';
      const mx = (a.x + b.x) * 0.5;
      ctx.beginPath();
      ctx.moveTo(mx - 12, minY);
      ctx.lineTo(mx - 2, minY);
      ctx.lineTo(mx + 10, maxY);
      ctx.lineTo(mx, maxY);
      ctx.closePath();
      ctx.fill();

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.88)';
      ctx.lineWidth = 1.4;
      traceWall();
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (recipeId === 'daifuku') {
      // 超可爱圆拱四层大剖面：薄糯米冰皮 → 细腻红豆沙 → 蓬松云朵淡奶油 → 水滴心形大草莓！
      const { cx, cyTop, perpDist, localThick } = projectCenter();
      const cy = cyTop + localThick * 0.46;

      // 1. 细腻红豆沙层
      const beanR = origRx * 0.78;
      if (perpDist < beanR) {
        const bw = Math.sqrt(beanR * beanR - perpDist * perpDist);
        const bg = ctx.createRadialGradient(cx, cy - localThick * 0.1, 2, cx, cy, bw);
        bg.addColorStop(0, '#7d3848');
        bg.addColorStop(1, '#592330');
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.ellipse(cx, cy, bw, localThick * 0.45, 0, 0, TAU);
        ctx.fill();
      }
      // 2. 蓬松云朵状波浪淡奶油层
      const creamR = origRx * 0.63;
      if (perpDist < creamR) {
        const cw = Math.sqrt(creamR * creamR - perpDist * perpDist);
        const ch = localThick * 0.4;
        ctx.fillStyle = '#fff9ee';
        ctx.beginPath();
        ctx.ellipse(cx, cy, cw, ch, 0, 0, TAU);
        for (let k = -2; k <= 2; k++) {
          ctx.moveTo(cx + k * cw * 0.34 + ch * 0.45, cy + ch * 0.12);
          ctx.arc(cx + k * cw * 0.34, cy + ch * 0.12, ch * 0.46, 0, TAU);
        }
        ctx.fill();
      }
      // 3. 鲜红水润心形/水滴大草莓（带浅粉星芯 + 细微白丝 + 湿润高光！）
      const berryR = origRx * 0.44;
      if (perpDist < berryR) {
        const sw = Math.max(5, Math.sqrt(berryR * berryR - perpDist * perpDist));
        const sh = localThick * 0.38;
        const sg = ctx.createRadialGradient(cx - sw * 0.18, cy - sh * 0.25, 1, cx, cy, sw * 1.15);
        sg.addColorStop(0, '#ff6680');
        sg.addColorStop(0.55, '#f2294d');
        sg.addColorStop(1, '#b81432');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(cx, cy + sh * 1.05);
        ctx.bezierCurveTo(cx - sw * 1.25, cy + sh * 0.45, cx - sw * 1.15, cy - sh * 0.95, cx, cy - sh * 0.78);
        ctx.bezierCurveTo(cx + sw * 1.15, cy - sh * 0.95, cx + sw * 1.25, cy + sh * 0.45, cx, cy + sh * 1.05);
        ctx.closePath();
        ctx.fill();

        // 浅粉草莓芯 + 淡白星形维管束
        ctx.fillStyle = '#ffdfe6';
        ctx.beginPath();
        ctx.ellipse(cx, cy - sh * 0.04, sw * 0.36, sh * 0.38, 0, 0, TAU);
        ctx.fill();
        ctx.strokeStyle = 'rgba(255, 232, 238, 0.75)';
        ctx.lineWidth = 1.0;
        for (const ang of [-2.4, -0.7, 0.6, 2.5]) {
          ctx.beginPath();
          ctx.moveTo(cx, cy);
          ctx.lineTo(cx + Math.cos(ang) * sw * 0.66, cy + Math.sin(ang) * sh * 0.56);
          ctx.stroke();
        }
        // 水润反光点
        ctx.fillStyle = 'rgba(255, 255, 255, 0.8)';
        ctx.beginPath();
        ctx.ellipse(cx - sw * 0.36, cy - sh * 0.26, Math.max(1.4, sw * 0.16), Math.max(1, sh * 0.12), -0.4, 0, TAU);
        ctx.fill();
      }
      // 柔和淡粉糯米皮外晕
      ctx.strokeStyle = 'rgba(232, 206, 200, 0.65)';
      ctx.lineWidth = 1.8;
      traceWall();
      ctx.stroke();
      ctx.restore();
      return;
    } else if (recipeId === 'onsen_egg') {
      // 爆浆溏心蛋圆拱剖面：嫩白蛋白 + 双层凝脂琥珀流心蛋黄 + 软萌垂流蛋液舌！
      ctx.fillStyle = '#fffdf8';
      traceWall();
      ctx.fill();
      const { cx, cyTop, perpDist, localThick } = projectCenter();
      const cy = cyTop + localThick * 0.44;
      const yolkR = origRx * 0.56;
      if (perpDist < yolkR) {
        const yw = Math.sqrt(yolkR * yolkR - perpDist * perpDist);
        const yh = localThick * 0.42;
        // 外圈半凝固暖橘蛋黄边
        ctx.fillStyle = '#f28b0c';
        ctx.beginPath();
        ctx.ellipse(cx, cy, yw * 1.04, yh * 1.04, 0, 0, TAU);
        ctx.fill();
        // 内芯流亮琥珀溏心
        const yg = ctx.createRadialGradient(cx - yw * 0.2, cy - yh * 0.25, 1.5, cx, cy, yw * 1.05);
        yg.addColorStop(0, '#ffea80');
        yg.addColorStop(0.5, '#ffad1f');
        yg.addColorStop(1, '#de6f00');
        ctx.fillStyle = yg;
        ctx.beginPath();
        ctx.ellipse(cx, cy, yw * 0.94, yh * 0.92, 0, 0, TAU);
        ctx.fill();
        // 向下滑落连接流心池的圆润蛋液舌
        ctx.fillStyle = '#ffa61a';
        ctx.beginPath();
        ctx.moveTo(cx - yw * 0.44, cy + yh * 0.2);
        ctx.bezierCurveTo(
          cx - yw * 0.48,
          cy + localThick * 0.72,
          cx + yw * 0.54,
          cy + localThick * 0.72,
          cx + yw * 0.46,
          cy + yh * 0.2
        );
        ctx.closePath();
        ctx.fill();
        // 油润双高光
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.ellipse(cx - yw * 0.26, cy - yh * 0.24, Math.max(2, yw * 0.26), Math.max(1.2, yh * 0.18), -0.25, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(cx + yw * 0.08, cy + yh * 0.42, Math.max(1.2, yh * 0.14), 0, TAU);
        ctx.fill();
      }
      ctx.strokeStyle = 'rgba(218, 206, 186, 0.65)';
      ctx.lineWidth = 1.2;
      traceWall();
      ctx.stroke();
      ctx.restore();
      return;
    } else if (recipeId === 'cheese_mochi') {
      // 芝士烤年糕：微焦薄脆皮 + 鼓鼓融化奶黄拉丝芝士芯！
      ctx.fillStyle = '#fff8df';
      traceWall();
      ctx.fill();
      const { cx, cyTop, segLen, localThick } = projectCenter();
      const cg = ctx.createRadialGradient(cx, cyTop + localThick * 0.48, 2, cx, cyTop + localThick * 0.52, segLen * 0.42);
      cg.addColorStop(0, '#fff4b8');
      cg.addColorStop(0.55, '#ffe078');
      cg.addColorStop(1, 'rgba(255, 224, 120, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cyTop + localThick * 0.52, segLen * 0.4, localThick * 0.42, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.beginPath();
      ctx.ellipse(cx - segLen * 0.08, cyTop + localThick * 0.36, segLen * 0.16, localThick * 0.12, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = 'rgba(184, 114, 42, 0.72)';
      ctx.lineWidth = 2.6;
      traceWall();
      ctx.stroke();
      ctx.restore();
      return;
    } else if (recipeId === 'strawberry_jelly') {
      // 草莓水晶果冻：宝石粉半透明折射切面 + 淡粉草莓果肉微晕 + 折光斜条
      const jg = ctx.createLinearGradient(0, minY, 0, maxY);
      jg.addColorStop(0, '#ffb0c4');
      jg.addColorStop(0.55, '#ff7396');
      jg.addColorStop(1, '#d93662');
      ctx.fillStyle = jg;
      traceWall();
      ctx.fill();
      const { cx, cyTop, localThick } = projectCenter();
      ctx.fillStyle = 'rgba(255, 232, 238, 0.42)';
      ctx.beginPath();
      ctx.ellipse(cx - 6, cyTop + localThick * 0.42, 12, localThick * 0.24, -0.15, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.36)';
      ctx.beginPath();
      ctx.moveTo(cx + 4, minY);
      ctx.lineTo(cx + 12, minY);
      ctx.lineTo(cx + 20, maxY);
      ctx.lineTo(cx + 12, maxY);
      ctx.closePath();
      ctx.fill();
    } else if (recipeId === 'matcha_pudding') {
      // 抹茶布丁：嫩绿抹茶芯 + 顶部油亮琥珀焦糖帽（带微垂焦糖小舌！）
      ctx.fillStyle = '#5e2c11';
      ctx.beginPath();
      ctx.moveTo(runTop[0].x, runTop[0].y);
      for (let i = 1; i < runTop.length; i++) ctx.lineTo(runTop[i].x, runTop[i].y);
      for (let i = runTop.length - 1; i >= 0; i--) {
        const drip = i % 2 === 1 ? 0.14 : 0;
        const r = 0.28 + drip;
        ctx.lineTo(
          runTop[i].x + (runBot[i].x - runTop[i].x) * r,
          runTop[i].y + (runBot[i].y - runTop[i].y) * r
        );
      }
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 232, 196, 0.35)';
      ctx.fillRect(Math.min(a.x, b.x), minY + 1, Math.abs(b.x - a.x), 2.2);
    } else if (recipeId === 'tamago') {
      // 日式厚蛋烧：清晰诱人的多层焦糖螺旋蛋卷年轮 + 细腻软绵气孔！
      const { cx, cyTop, segLen, localThick } = projectCenter();
      ctx.strokeStyle = 'rgba(176, 96, 12, 0.62)';
      ctx.lineWidth = 1.8;
      for (const ratio of [0.24, 0.5, 0.76]) {
        ctx.beginPath();
        for (let i = 0; i < runTop.length; i++) {
          const px = runTop[i].x + (runBot[i].x - runTop[i].x) * ratio;
          const py = runTop[i].y + (runBot[i].y - runTop[i].y) * ratio;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      // 双圈精致漩涡蛋卷芯
      ctx.strokeStyle = 'rgba(164, 84, 8, 0.68)';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      const swRx = Math.min(18, segLen * 0.28);
      ctx.ellipse(cx, cyTop + localThick * 0.5, swRx, localThick * 0.32, 0, 0.2, TAU * 0.9);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(cx, cyTop + localThick * 0.5, swRx * 0.52, localThick * 0.16, 0, 0.6, TAU * 0.85);
      ctx.stroke();
      // 软绵蛋孔点缀
      ctx.fillStyle = 'rgba(202, 128, 22, 0.26)';
      for (const [ox, oy, r] of [
        [-14, 0.38, 1.3],
        [15, 0.64, 1.1],
        [-6, 0.72, 1.0],
        [9, 0.32, 1.2],
      ]) {
        ctx.beginPath();
        ctx.arc(cx + ox, cyTop + localThick * oy, r, 0, TAU);
        ctx.fill();
      }
    } else if (recipeId === 'salmon') {
      // 三文鱼剖面：柔和微弯奶油大理石油花纹
      const steps = Math.max(2, Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 14));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        ctx.strokeStyle = 'rgba(255, 245, 236, 0.38)';
        ctx.lineWidth = 4.0;
        ctx.beginPath();
        ctx.moveTo(px - 2, py);
        ctx.quadraticCurveTo(px + 2, py + thick * 0.5, px + 5, py + thick);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255, 249, 244, 0.85)';
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }
    } else if (recipeId === 'watermelon') {
      // 清脆西瓜四层剖面：红沙瓤 → 柔粉 → 嫩绿白瓤 → 深绿外皮 + 小黑籽！
      const drawBand = (r0: number, r1: number, color: string) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        for (let i = 0; i < runTop.length; i++) {
          const x = runTop[i].x + (runBot[i].x - runTop[i].x) * r0;
          const y = runTop[i].y + (runBot[i].y - runTop[i].y) * r0;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        for (let i = runTop.length - 1; i >= 0; i--) {
          const x = runTop[i].x + (runBot[i].x - runTop[i].x) * r1;
          const y = runTop[i].y + (runBot[i].y - runTop[i].y) * r1;
          ctx.lineTo(x, y);
        }
        ctx.closePath();
        ctx.fill();
      };
      drawBand(0.48, 0.62, '#ff9aa4');
      drawBand(0.58, 0.77, '#ecf7d0');
      drawBand(0.75, 1.04, '#256932');
      // 切面点缀 2 颗小黑籽
      const { cx, cyTop, segLen, localThick } = projectCenter();
      ctx.fillStyle = '#2b1612';
      for (const s of [-0.22, 0.2]) {
        ctx.beginPath();
        ctx.ellipse(cx + segLen * s, cyTop + localThick * 0.28, 2.2, 1.3, s, 0, TAU);
        ctx.fill();
      }
    } else if (recipeId === 'tofu') {
      // 嫩豆腐：丝滑玉石冷白水光切面
      const tg = ctx.createLinearGradient(a.x, minY, b.x, maxY);
      tg.addColorStop(0, '#ffffff');
      tg.addColorStop(0.5, '#f4f6ef');
      tg.addColorStop(1, '#e1e5da');
      ctx.fillStyle = tg;
      traceWall();
      ctx.fill();
    } else if (recipeId === 'octopus' || recipeId === 'boss_octopus') {
      // 章鱼雪白 Q 弹肉芯 + 柔粉微晕 + 珊瑚粉薄皮边
      const { cx, cyTop, segLen, localThick } = projectCenter();
      ctx.fillStyle = 'rgba(255, 206, 208, 0.42)';
      ctx.beginPath();
      ctx.ellipse(cx, cyTop + localThick * 0.45, segLen * 0.3, localThick * 0.26, 0, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = pal.innerEdge;
      ctx.lineWidth = 3.0;
      ctx.beginPath();
      ctx.moveTo(runBot[0].x, runBot[0].y - 1);
      for (let i = 1; i < runBot.length; i++) ctx.lineTo(runBot[i].x, runBot[i].y - 1);
      ctx.stroke();
    }

    ctx.strokeStyle = hexToRgba(pal.innerEdge, 0.42);
    ctx.lineWidth = 1.0;
    traceWall();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 食材专属高精表面纹理（沙瓤噪点、哑光手粉、悬浮盐渍樱花、焦糖烤斑、飘逸柴鱼片）
   */
  private drawRecipeSurfaceTexture(
    ctx: CanvasRenderingContext2D,
    id: FoodId,
    tx: number,
    ty: number,
    rx: number,
    ry: number,
    hasBeenCut: boolean,
    time: number,
    lagX: number,
    lagY: number,
    textures: ProceduralTextures
  ): void {
    switch (id) {
      case 'octopus':
      case 'boss_octopus': {
        ctx.fillStyle =
          id === 'boss_octopus' ? 'rgba(255, 206, 228, 0.36)' : 'rgba(255, 204, 198, 0.38)';
        ctx.beginPath();
        ctx.ellipse(tx + rx * 0.34, ty - ry * 0.24, rx * 0.14, ry * 0.1, 0.4, 0, TAU);
        ctx.ellipse(tx + rx * 0.16, ty - ry * 0.44, rx * 0.08, ry * 0.065, 0.2, 0, TAU);
        ctx.ellipse(tx - rx * 0.44, ty - ry * 0.08, rx * 0.09, ry * 0.075, -0.3, 0, TAU);
        ctx.fill();
        break;
      }

      case 'onsen_egg': {
        // 内部隐约透出的温暖橘黄溏心蛋黄柔晕（随 topLag 产生微弱 3D 视差！）
        const yx = tx - lagX * 0.35;
        const yy = ty - lagY * 0.35 + 2;
        const glow = ctx.createRadialGradient(yx, yy, 2, yx, yy, rx * 0.62);
        glow.addColorStop(0, hasBeenCut ? 'rgba(255, 162, 26, 0.72)' : 'rgba(255, 174, 42, 0.56)');
        glow.addColorStop(0.55, 'rgba(255, 204, 102, 0.25)');
        glow.addColorStop(1, 'rgba(255, 250, 236, 0)');
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(yx, yy, rx * 0.64, 0, TAU);
        ctx.fill();
        break;
      }

      case 'sakura_raindrop': {
        // 内部悬浮的立体盐渍樱花（反向 lag 视差，晃起来像真的泡在水球里！）
        const fx = tx - lagX * 0.52;
        const fy = ty - lagY * 0.52 + 2;
        ctx.save();
        ctx.translate(fx, fy);
        ctx.rotate(Math.sin(time * 1.5) * 0.08);

        // 细嫩花茎
        ctx.strokeStyle = 'rgba(134, 168, 120, 0.72)';
        ctx.lineWidth = 2.2;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(0, 2);
        ctx.quadraticCurveTo(8, 12, 14, 18);
        ctx.stroke();

        // 5 瓣带樱花小缺口的粉嫩花瓣
        for (let i = 0; i < 5; i++) {
          ctx.save();
          ctx.rotate((i / 5) * TAU - 0.3);
          const pg = ctx.createRadialGradient(0, -6, 1, 0, -10, 14);
          pg.addColorStop(0, '#ff6e9c');
          pg.addColorStop(0.55, '#ffa6c4');
          pg.addColorStop(1, '#ffe0eb');
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.moveTo(0, 0);
          ctx.bezierCurveTo(-10, -6, -11, -18, -3, -20);
          ctx.lineTo(0, -16); // 经典樱花缺口！
          ctx.lineTo(3, -20);
          ctx.bezierCurveTo(11, -18, 10, -6, 0, 0);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        }
        // 金色细花蕊
        ctx.fillStyle = '#e84a76';
        ctx.beginPath();
        ctx.arc(0, 0, 3.6, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#ffe082';
        for (let i = 0; i < 6; i++) {
          const a = (i / 6) * TAU;
          ctx.beginPath();
          ctx.arc(Math.cos(a) * 5.2, Math.sin(a) * 5.2, 1.2, 0, TAU);
          ctx.fill();
        }
        ctx.restore();

        // 悬浮微小气泡
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.78)';
        ctx.lineWidth = 1.1;
        for (const [bx, by, br] of [
          [-18, 10, 2.8],
          [19, -8, 2.2],
          [11, 16, 1.8],
          [-12, -16, 1.6],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + bx - lagX * 0.3, ty + by - lagY * 0.3, br, 0, TAU);
          ctx.stroke();
        }
        break;
      }

      case 'cheese_mochi': {
        // 细腻烘烤哑光噪点
        if (textures.grainWarmPattern) {
          ctx.save();
          ctx.globalAlpha = 0.5;
          ctx.fillStyle = textures.grainWarmPattern;
          ctx.fillRect(tx - rx * 1.4, ty - ry * 1.4, rx * 2.8, ry * 2.8);
          ctx.restore();
        }
        // 诱人琥珀微焦烤斑（像刚从炭火烤网拿下来的日式烤年糕！）
        const toast = ctx.createRadialGradient(tx - 4, ty - 2, 4, tx, ty, rx * 0.72);
        toast.addColorStop(0, 'rgba(186, 102, 26, 0.74)');
        toast.addColorStop(0.48, 'rgba(218, 140, 48, 0.44)');
        toast.addColorStop(0.82, 'rgba(235, 178, 92, 0.14)');
        toast.addColorStop(1, 'rgba(255, 244, 220, 0)');
        ctx.fillStyle = toast;
        ctx.beginPath();
        ctx.ellipse(tx - 2, ty - 1, rx * 0.7, ry * 0.62, -0.1, 0, TAU);
        ctx.fill();

        // 烤网细微焦痕 + 圆润烤鼓小泡 + 微微裂开吐出的奶黄拉丝芝士！
        ctx.strokeStyle = 'rgba(138, 66, 14, 0.2)';
        ctx.lineWidth = 2.8;
        ctx.lineCap = 'round';
        for (const dx of [-22, 0, 22]) {
          ctx.beginPath();
          ctx.moveTo(tx + dx - 7, ty - ry * 0.54);
          ctx.lineTo(tx + dx + 7, ty + ry * 0.54);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(146, 68, 16, 0.42)';
        ctx.beginPath();
        ctx.ellipse(tx - 13, ty - 6, 7.2, 4.2, -0.28, 0, TAU);
        ctx.ellipse(tx + 14, ty + 5, 5.8, 3.6, 0.36, 0, TAU);
        ctx.ellipse(tx + 3, ty - 11, 4.2, 2.8, 0.1, 0, TAU);
        ctx.fill();
        // 鼓泡上的浅金烘烤亮边
        ctx.fillStyle = 'rgba(255, 240, 198, 0.48)';
        ctx.beginPath();
        ctx.ellipse(tx - 14, ty - 7, 3.2, 1.6, -0.3, 0, TAU);
        ctx.ellipse(tx + 13, ty + 4, 2.6, 1.4, 0.3, 0, TAU);
        ctx.fill();
        // 烤裂口吐出一点软糯奶黄芝士！
        ctx.strokeStyle = '#ffe58f';
        ctx.lineWidth = 4.2;
        ctx.beginPath();
        ctx.moveTo(tx - 15, ty + 3);
        ctx.quadraticCurveTo(tx - 1, ty - 2, tx + 11, ty + 2);
        ctx.stroke();
        ctx.strokeStyle = '#fffdf0';
        ctx.lineWidth = 1.8;
        ctx.stroke();
        break;
      }

      case 'strawberry_jelly': {
        // 8 瓣波浪棱纹柔光
        ctx.strokeStyle = 'rgba(255, 232, 240, 0.36)';
        ctx.lineWidth = 2.6;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU;
          ctx.beginPath();
          ctx.moveTo(tx + Math.cos(a) * rx * 0.32, ty + Math.sin(a) * ry * 0.32);
          ctx.lineTo(tx + Math.cos(a) * rx * 0.96, ty + Math.sin(a) * ry * 0.96);
          ctx.stroke();
        }
        // 内部悬浮晶莹小气泡
        ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
        for (const [bx, by, br] of [
          [-16, 12, 2.3],
          [18, 6, 1.8],
          [12, -16, 2.0],
          [-19, -8, 1.5],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + bx - lagX * 0.25, ty + by - lagY * 0.25, br, 0, TAU);
          ctx.fill();
        }
        // 顶面淡奶白柔晕 + 迷你云朵奶油座 + 水灵水滴小草莓 + 嫩绿双薄荷叶！
        const cap = ctx.createRadialGradient(tx - 3, ty - 4, 2, tx, ty - 1, rx * 0.48);
        cap.addColorStop(0, 'rgba(255, 245, 248, 0.72)');
        cap.addColorStop(0.7, 'rgba(255, 182, 202, 0.34)');
        cap.addColorStop(1, 'rgba(255, 107, 139, 0)');
        ctx.fillStyle = cap;
        ctx.beginPath();
        ctx.arc(tx, ty - 1, rx * 0.5, 0, TAU);
        ctx.fill();

        // 迷你奶油花座
        ctx.fillStyle = 'rgba(255, 250, 244, 0.92)';
        for (let k = 0; k < 6; k++) {
          const ka = (k / 6) * TAU;
          ctx.beginPath();
          ctx.arc(tx + Math.cos(ka) * 6.8, ty + Math.sin(ka) * 6.2, 4.4, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = '#479e4f';
        ctx.beginPath();
        ctx.ellipse(tx + 9.5, ty - 8.5, 6.8, 3.2, -0.5, 0, TAU);
        ctx.ellipse(tx - 7.5, ty - 9.2, 5.4, 2.6, 0.55, 0, TAU);
        ctx.fill();
        const jsg = ctx.createRadialGradient(tx - 2.5, ty - 3.5, 1, tx, ty - 1, 9.5);
        jsg.addColorStop(0, '#ff738f');
        jsg.addColorStop(0.55, '#eb264e');
        jsg.addColorStop(1, '#b51232');
        ctx.fillStyle = jsg;
        ctx.beginPath();
        ctx.moveTo(tx, ty + 7.2);
        ctx.bezierCurveTo(tx - 10, ty + 3, tx - 9.2, ty - 8, tx, ty - 6.8);
        ctx.bezierCurveTo(tx + 9.2, ty - 8, tx + 10, ty + 3, tx, ty + 7.2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#ffebb8';
        for (const [dx, dy] of [
          [-3.4, -1.2],
          [2.6, -2.5],
          [0, 2.8],
          [4.2, 0.8],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + dx, ty + dy - 0.5, 0.95, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = 'rgba(255,255,255,0.75)';
        ctx.beginPath();
        ctx.arc(tx - 3.2, ty - 3.4, 1.4, 0, TAU);
        ctx.fill();
        break;
      }

      case 'salmon': {
        // 顶部银蓝微闪细鳞鱼皮薄边
        const skinG = ctx.createLinearGradient(0, ty - ry, 0, ty - ry + 9);
        skinG.addColorStop(0, '#3e5260');
        skinG.addColorStop(0.58, '#89a3b3');
        skinG.addColorStop(0.88, '#dce6ec');
        skinG.addColorStop(1, 'rgba(255, 180, 148, 0)');
        ctx.fillStyle = skinG;
        ctx.fillRect(tx - rx - 6, ty - ry - 4, rx * 2 + 12, 11);
        // 细腻鱼肉顺纹微丝
        ctx.strokeStyle = 'rgba(255, 208, 180, 0.24)';
        ctx.lineWidth = 1;
        for (let i = -6; i <= 6; i++) {
          const sx = tx + i * 12;
          ctx.beginPath();
          ctx.moveTo(sx - 9, ty - ry + 8);
          ctx.quadraticCurveTo(sx + 1, ty, sx + 12, ty + ry + 2);
          ctx.stroke();
        }
        // 自然柔弯羽化奶油大理石脂肪纹（双层晕染，彻底告别硬白胶带！）
        ctx.lineCap = 'round';
        for (let i = -3; i <= 3; i++) {
          const sx = tx + i * 20;
          const wobble = (i % 2 === 0 ? 1 : -1) * 3.2;
          // 外层柔羽化粉白晕
          ctx.strokeStyle = 'rgba(255, 224, 204, 0.36)';
          ctx.lineWidth = i % 2 === 0 ? 7.2 : 5.4;
          ctx.beginPath();
          ctx.moveTo(sx - 11, ty - ry + 6);
          ctx.bezierCurveTo(sx - 2 + wobble, ty - ry * 0.25, sx + 6 - wobble, ty + ry * 0.32, sx + 17, ty + ry + 3);
          ctx.stroke();
          // 内层丝滑奶白油花芯
          ctx.strokeStyle = 'rgba(255, 248, 242, 0.8)';
          ctx.lineWidth = i % 2 === 0 ? 3.1 : 2.1;
          ctx.stroke();
        }
        break;
      }

      case 'tofu': {
        // 丝滑玉质内框倒角
        ctx.strokeStyle = 'rgba(205, 212, 198, 0.45)';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.roundRect(tx - rx + 7, ty - ry + 7, rx * 2 - 14, ry * 2 - 14, 6);
        ctx.stroke();

        // 淡淡酱油出汁晕
        ctx.fillStyle = 'rgba(136, 82, 36, 0.16)';
        ctx.beginPath();
        ctx.ellipse(tx, ty + 1, 20, 15, 0.25, 0, TAU);
        ctx.fill();

        // 微微随热气/微风轻颤的淡粉棕柴鱼片（木鱼花！）
        ctx.save();
        for (let i = 0; i < 3; i++) {
          const sway = Math.sin(time * 3.8 + i * 2.1) * 1.6;
          ctx.fillStyle = i % 2 === 0 ? 'rgba(218, 166, 134, 0.78)' : 'rgba(235, 192, 162, 0.72)';
          ctx.beginPath();
          ctx.ellipse(tx - 8 + i * 7, ty - 6 + (i % 2) * 5 + sway, 9.5, 4.0, -0.5 + i * 0.45, 0, TAU);
          ctx.fill();
        }
        ctx.restore();

        // 翠绿葱花圈（带嫩白内芯 + 淡淡投阴影）
        for (const [dx, dy, r] of [
          [-10, -5, 4.8],
          [8, -7, 4.3],
          [2, 6, 5.1],
          [-7, 9, 3.9],
          [12, 4, 3.7],
        ]) {
          ctx.fillStyle = 'rgba(60, 92, 46, 0.16)';
          ctx.beginPath();
          ctx.arc(tx + dx + 0.6, ty + dy + 1.0, r + 0.8, 0, TAU);
          ctx.fill();
          ctx.fillStyle = 'rgba(232, 248, 216, 0.82)';
          ctx.beginPath();
          ctx.arc(tx + dx, ty + dy, r, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = '#4f9e42';
          ctx.lineWidth = 2.2;
          ctx.stroke();
        }
        // 一小坨立体现磨鲜绿山葵泥 + 高光
        ctx.fillStyle = 'rgba(82, 118, 42, 0.2)';
        ctx.beginPath();
        ctx.arc(tx + 14.8, ty - 11, 4.4, 0, TAU);
        ctx.fill();
        const wg = ctx.createRadialGradient(tx + 13, ty - 13.5, 0.6, tx + 14, ty - 12, 4.6);
        wg.addColorStop(0, '#c8eb78');
        wg.addColorStop(1, '#76b036');
        ctx.fillStyle = wg;
        ctx.beginPath();
        ctx.arc(tx + 14, ty - 12, 4.2, 0, TAU);
        ctx.fill();
        break;
      }

      case 'daifuku': {
        // 细腻哑光糯米手粉微粒平铺
        if (textures.grainLightPattern) {
          ctx.save();
          ctx.globalAlpha = 0.82;
          ctx.fillStyle = textures.grainLightPattern;
          ctx.fillRect(tx - rx * 1.4, ty - ry * 1.4, rx * 2.8, ry * 2.8);
          ctx.restore();
        }
        // 内部隐隐透出的柔粉草莓红晕（软萌诱人！）
        const blush = ctx.createRadialGradient(tx, ty + 1, 3, tx, ty, rx * 0.68);
        blush.addColorStop(0, hasBeenCut ? 'rgba(255, 118, 142, 0.42)' : 'rgba(255, 168, 186, 0.38)');
        blush.addColorStop(0.6, 'rgba(255, 212, 220, 0.14)');
        blush.addColorStop(1, 'rgba(255, 240, 238, 0)');
        ctx.fillStyle = blush;
        ctx.beginPath();
        ctx.arc(tx, ty, rx * 0.72, 0, TAU);
        ctx.fill();

        // 顶部撒落的几粒极细雪白糖粉小点
        ctx.fillStyle = 'rgba(255, 255, 255, 0.78)';
        for (const [px, py, pr] of [
          [-18, -10, 1.3],
          [16, -13, 1.1],
          [-14, 14, 1.2],
          [19, 10, 1.0],
          [5, 19, 1.2],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + px, ty + py, pr, 0, TAU);
          ctx.fill();
        }

        // 精致立体小水滴草莓徽章 + 三片嫩绿小叶
        ctx.fillStyle = 'rgba(180, 96, 108, 0.18)';
        ctx.beginPath();
        ctx.ellipse(tx + 0.8, ty + 3.2, 8.2, 6.2, 0, 0, TAU);
        ctx.fill();
        const sg = ctx.createRadialGradient(tx - 2.5, ty - 2, 1, tx, ty + 1, 9);
        sg.addColorStop(0, '#ff7a92');
        sg.addColorStop(0.55, '#ff3b5c');
        sg.addColorStop(1, '#c91838');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.moveTo(tx, ty + 8.4);
        ctx.bezierCurveTo(tx - 9.5, ty + 4, tx - 9, ty - 6.5, tx, ty - 5.2);
        ctx.bezierCurveTo(tx + 9, ty - 6.5, tx + 9.5, ty + 4, tx, ty + 8.4);
        ctx.closePath();
        ctx.fill();
        // 小金籽
        ctx.fillStyle = '#ffe9a8';
        for (const [dx, dy] of [
          [-3, 0.5],
          [2.8, 0.2],
          [0, 3.8],
          [-1.5, -2],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + dx, ty + dy, 0.8, 0, TAU);
          ctx.fill();
        }
        // 嫩绿草莓蒂双叶
        ctx.fillStyle = '#48a852';
        ctx.beginPath();
        ctx.ellipse(tx + 4.8, ty - 6.2, 5.2, 2.3, -0.45, 0, TAU);
        ctx.ellipse(tx - 4.6, ty - 6.2, 4.8, 2.2, 0.5, 0, TAU);
        ctx.ellipse(tx, ty - 7.8, 2.2, 3.2, 0, 0, TAU);
        ctx.fill();
        break;
      }

      case 'tamago': {
        if (textures.grainWarmPattern) {
          ctx.save();
          ctx.globalAlpha = 0.38;
          ctx.fillStyle = textures.grainWarmPattern;
          ctx.fillRect(tx - rx * 1.4, ty - ry * 1.4, rx * 2.8, ry * 2.8);
          ctx.restore();
        }
        // 柔和焦糖卷边烤色（比死板直条更像刚出锅的蓬松厚蛋烧！）
        ctx.fillStyle = 'rgba(198, 114, 18, 0.22)';
        for (let x = -rx + 14; x <= rx - 14; x += 21) {
          ctx.beginPath();
          ctx.ellipse(tx + x, ty, 5.8, ry * 0.72, 0.04, 0, TAU);
          ctx.fill();
        }
        // 顶部柔和铁板焦边与蛋卷折痕
        const edgeToast = ctx.createLinearGradient(0, ty - ry, 0, ty + ry);
        edgeToast.addColorStop(0, 'rgba(176, 94, 12, 0.28)');
        edgeToast.addColorStop(0.22, 'rgba(255, 224, 102, 0)');
        edgeToast.addColorStop(0.78, 'rgba(255, 224, 102, 0)');
        edgeToast.addColorStop(1, 'rgba(176, 94, 12, 0.28)');
        ctx.fillStyle = edgeToast;
        ctx.fillRect(tx - rx, ty - ry, rx * 2, ry * 2);
        ctx.strokeStyle = 'rgba(166, 92, 12, 0.26)';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(tx - rx + 8, ty - ry * 0.44);
        ctx.lineTo(tx + rx - 8, ty - ry * 0.44);
        ctx.moveTo(tx - rx + 8, ty + ry * 0.44);
        ctx.lineTo(tx + rx - 8, ty + ry * 0.44);
        ctx.stroke();
        // 细腻蛋香微气孔
        ctx.fillStyle = 'rgba(178, 100, 14, 0.2)';
        for (const [px, py, pr] of [
          [-26, -8, 1.5],
          [-6, 10, 1.3],
          [18, -9, 1.4],
          [32, 6, 1.2],
          [-38, 9, 1.1],
          [5, -4, 1.0],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + px, ty + py, pr, 0, TAU);
          ctx.fill();
        }
        break;
      }

      case 'watermelon': {
        ctx.strokeStyle = '#1b4f24';
        ctx.lineWidth = 6.2;
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU;
          ctx.beginPath();
          ctx.moveTo(tx + Math.cos(a) * rx * 0.76, ty + Math.sin(a) * ry * 0.76);
          ctx.lineTo(tx + Math.cos(a) * rx * 1.06, ty + Math.sin(a) * ry * 1.06);
          ctx.stroke();
        }
        ctx.fillStyle = '#ebf6cf';
        ctx.beginPath();
        ctx.ellipse(tx, ty, rx * 0.84, ry * 0.84, 0, 0, TAU);
        ctx.fill();

        const flesh = ctx.createRadialGradient(tx - 10, ty - 10, 4, tx, ty, rx * 0.78);
        flesh.addColorStop(0, '#ff737f');
        flesh.addColorStop(0.62, '#ff4252');
        flesh.addColorStop(1, '#d42638');
        ctx.fillStyle = flesh;
        ctx.beginPath();
        ctx.ellipse(tx, ty, rx * 0.76, ry * 0.76, 0, 0, TAU);
        ctx.fill();

        // 沙瓤细腻晶粒感！
        if (textures.grainLightPattern) {
          ctx.save();
          ctx.beginPath();
          ctx.ellipse(tx, ty, rx * 0.74, ry * 0.74, 0, 0, TAU);
          ctx.clip();
          ctx.globalAlpha = 0.28;
          ctx.fillStyle = textures.grainLightPattern;
          ctx.fillRect(tx - rx, ty - ry, rx * 2, ry * 2);
          ctx.restore();
        }

        // 放射状精致水滴形乌亮黑籽（尖头朝向瓜心 + 柔红籽窝 + 晶莹小白反光点！）
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * TAU + 0.14;
          const dist = rx * (i % 2 === 0 ? 0.5 : 0.34);
          ctx.save();
          ctx.translate(tx + Math.cos(a) * dist, ty + Math.sin(a) * dist);
          ctx.rotate(a);
          // 浅暗红小籽窝
          ctx.fillStyle = 'rgba(154, 18, 34, 0.24)';
          ctx.beginPath();
          ctx.ellipse(0.4, 0.5, 4.6, 2.5, 0, 0, TAU);
          ctx.fill();
          // 水滴形黑籽（左端尖朝向圆心）
          ctx.fillStyle = '#261410';
          ctx.beginPath();
          ctx.moveTo(-4.4, 0);
          ctx.bezierCurveTo(-1.2, -2.6, 3.8, -2.5, 4.0, 0);
          ctx.bezierCurveTo(3.8, 2.5, -1.2, 2.6, -4.4, 0);
          ctx.closePath();
          ctx.fill();
          // 晶莹高光小点
          ctx.fillStyle = 'rgba(255, 255, 255, 0.58)';
          ctx.beginPath();
          ctx.ellipse(0.8, -0.75, 1.3, 0.55, -0.15, 0, TAU);
          ctx.fill();
          ctx.restore();
        }
        break;
      }

      case 'matcha_pudding': {
        ctx.save();
        ctx.translate(tx, ty - 1);
        const cg = ctx.createRadialGradient(-8, -8, 3, 0, 0, rx * 0.78);
        cg.addColorStop(0, '#b3662c');
        cg.addColorStop(0.56, '#693212');
        cg.addColorStop(1, '#401b07');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 0.74, ry * 0.7, 0, 0, TAU);
        const drips = [
          [0.3, 0.72, 9.2],
          [1.35, 0.74, 8.2],
          [2.35, 0.72, 9.5],
          [3.5, 0.7, 7.8],
          [4.65, 0.72, 8.4],
          [5.55, 0.7, 7.4],
        ];
        for (const [ang, distK, dr] of drips) {
          const dx = Math.cos(ang) * rx * distK;
          const dy = Math.sin(ang) * ry * distK;
          ctx.moveTo(dx + dr, dy);
          ctx.arc(dx, dy, dr, 0, TAU);
        }
        ctx.fill();
        // 焦糖帽油亮弯月高光
        ctx.fillStyle = 'rgba(255, 232, 198, 0.5)';
        ctx.beginPath();
        ctx.ellipse(-11, -11, 11, 4.6, -0.45, 0, TAU);
        ctx.fill();

        // 正中超可爱的迷你奶油小花 + 嫩绿小薄荷叶 + 糖渍小红樱桃！
        ctx.fillStyle = 'rgba(42, 16, 4, 0.25)';
        ctx.beginPath();
        ctx.arc(0.8, 1.8, 10.2, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#fff9ee';
        for (let k = 0; k < 6; k++) {
          const ka = (k / 6) * TAU;
          ctx.beginPath();
          ctx.arc(Math.cos(ka) * 4.8, Math.sin(ka) * 4.5, 4.4, 0, TAU);
          ctx.fill();
        }
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(0, 0, 5.2, 0, TAU);
        ctx.fill();
        // 小薄荷叶
        ctx.fillStyle = '#5ab850';
        ctx.beginPath();
        ctx.ellipse(6.5, -5.2, 5.4, 2.5, -0.6, 0, TAU);
        ctx.fill();
        // 迷你红樱桃
        const chG = ctx.createRadialGradient(-1.8, -2.2, 0.6, 0, -0.5, 4.8);
        chG.addColorStop(0, '#ff8aa0');
        chG.addColorStop(0.55, '#e8294c');
        chG.addColorStop(1, '#9e102c');
        ctx.fillStyle = chG;
        ctx.beginPath();
        ctx.arc(-0.5, -0.6, 4.4, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
        ctx.beginPath();
        ctx.arc(-2, -2.1, 1.25, 0, TAU);
        ctx.fill();
        ctx.restore();
        break;
      }

      case 'puffer_bomb': {
        // 柔焦奶白圆肚皮渐变 + 可爱浅棕虎斑圆点
        const bellyG = ctx.createRadialGradient(tx, ty + ry * 0.46, 2, tx, ty + ry * 0.42, rx * 0.64);
        bellyG.addColorStop(0, 'rgba(255, 250, 232, 0.56)');
        bellyG.addColorStop(0.65, 'rgba(255, 246, 218, 0.22)');
        bellyG.addColorStop(1, 'rgba(255, 246, 218, 0)');
        ctx.fillStyle = bellyG;
        ctx.beginPath();
        ctx.ellipse(tx, ty + ry * 0.36, rx * 0.66, ry * 0.42, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(128, 68, 18, 0.22)';
        ctx.beginPath();
        ctx.ellipse(tx - 14, ty - 16, 6.8, 4.2, -0.4, 0, TAU);
        ctx.ellipse(tx + 15, ty - 14, 6.2, 4.0, 0.3, 0, TAU);
        ctx.ellipse(tx, ty - 22, 5.2, 3.4, 0, 0, TAU);
        ctx.fill();
        break;
      }
    }
  }

  private drawCuteFace(
    ctx: CanvasRenderingContext2D,
    piece: SlicePiece,
    tx: number,
    tyBase: number,
    isBoss: boolean,
    isHazard: boolean,
    state: RenderState
  ): void {
    const ty = tyBase + (isHazard ? 2 : 3);
    const s = isBoss ? 1.38 : piece.isTitleDemo ? 1.22 : 1;
    const eyeGap = (isHazard ? 12.5 : 13.5) * s;
    const eyeR = (isHazard ? 5.2 : 6.1) * s;

    let lookX = 0;
    let lookY = 0;
    if (state.pointerWorld) {
      const dx = state.pointerWorld.x - piece.x;
      const dy = state.pointerWorld.y - piece.y;
      const len = Math.hypot(dx, dy) || 1;
      const cosA = Math.cos(-piece.angle);
      const sinA = Math.sin(-piece.angle);
      const lx = dx * cosA - dy * sinA;
      const ly = dx * sinA + dy * cosA;
      const amt = Math.min(2.4 * s, len * 0.025);
      lookX = (lx / len) * amt;
      lookY = (ly / len) * amt;
    }

    ctx.save();
    // 柔焦桃粉腮红（章鱼/章鱼王萌粉、河豚气鼓鼓暖橘红！）
    const cheekColor = isHazard
      ? 'rgba(255, 114, 72, 0.42)'
      : isBoss
        ? 'rgba(255, 224, 148, 0.5)'
        : 'rgba(255, 210, 212, 0.62)';
    for (const side of [-1, 1]) {
      const cx = tx + side * (eyeGap + 5.8 * s);
      const cy = ty + 7.6 * s;
      const cg = ctx.createRadialGradient(cx, cy, 0.5, cx, cy, 7.2 * s);
      cg.addColorStop(0, cheekColor);
      cg.addColorStop(1, 'rgba(255, 200, 200, 0)');
      ctx.fillStyle = cg;
      ctx.beginPath();
      ctx.ellipse(cx, cy, 7.2 * s, 4.4 * s, 0, 0, TAU);
      ctx.fill();
    }

    const isBlinking = piece.blinkTimer < 0 && piece.mood === 'happy';

    for (const side of [-1, 1]) {
      const ex = tx + side * eyeGap;
      const ey = ty;
      if (piece.mood === 'ouch') {
        ctx.strokeStyle = '#2d1612';
        ctx.lineWidth = 2.7 * s;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(ex - side * 4.8 * s, ey - 4.2 * s);
        ctx.lineTo(ex + side * 2.8 * s, ey);
        ctx.lineTo(ex - side * 4.8 * s, ey + 4.2 * s);
        ctx.stroke();
      } else if (piece.mood === 'dizzy') {
        ctx.strokeStyle = '#2d1612';
        ctx.lineWidth = 2.4 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ex - 3.8 * s, ey - 3.8 * s);
        ctx.lineTo(ex + 3.8 * s, ey + 3.8 * s);
        ctx.moveTo(ex + 3.8 * s, ey - 3.8 * s);
        ctx.lineTo(ex - 3.8 * s, ey + 3.8 * s);
        ctx.stroke();
      } else if (isBlinking) {
        ctx.strokeStyle = '#2d1612';
        ctx.lineWidth = 2.5 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(ex, ey + 1.2 * s, 4.6 * s, Math.PI + 0.35, -0.35);
        ctx.stroke();
      } else {
        // 水灵玻璃珠大眼：柔白眼白 + 深可可瞳孔 + 瞳底暖光月牙 + 双星高光点！
        const er = eyeR * (piece.mood === 'nervous' ? 1.16 : 1.04);
        ctx.fillStyle = '#fffbf8';
        ctx.beginPath();
        ctx.arc(ex, ey, er, 0, TAU);
        ctx.fill();
        const pr = er * (piece.mood === 'nervous' ? 0.56 : 0.76);
        const px = ex + lookX;
        const py = ey + lookY;
        ctx.fillStyle = '#26120e';
        ctx.beginPath();
        ctx.arc(px, py, pr, 0, TAU);
        ctx.fill();
        // 瞳底柔和反射光
        ctx.fillStyle = isHazard ? 'rgba(232, 152, 66, 0.36)' : 'rgba(255, 138, 166, 0.38)';
        ctx.beginPath();
        ctx.arc(px + 0.4 * s, py + pr * 0.38, pr * 0.44, 0, TAU);
        ctx.fill();
        // 双星高光点
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(px - 1.6 * s, py - 1.7 * s, er * 0.3, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px + 1.5 * s, py + 1.3 * s, er * 0.14, 0, TAU);
        ctx.fill();
      }

      if (isHazard || isBoss) {
        ctx.strokeStyle = isHazard ? '#4a1d0c' : '#521028';
        ctx.lineWidth = 2.8 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ex - side * 5.6 * s, ey - eyeR - 0.8 * s);
        ctx.lineTo(ex + side * 5.6 * s, ey - eyeR - 4.8 * s);
        ctx.stroke();
      }
    }

    // 靠近刀刃惊慌时额角冒出一滴可爱小冷汗 💧
    if (!isHazard && piece.mood === 'nervous') {
      const sx = tx + eyeGap + 8 * s;
      const sy = ty - 9 * s;
      ctx.fillStyle = 'rgba(176, 232, 255, 0.92)';
      ctx.beginPath();
      ctx.moveTo(sx, sy - 5.2 * s);
      ctx.bezierCurveTo(sx + 4.2 * s, sy + 0.5 * s, sx + 3.4 * s, sy + 4.6 * s, sx, sy + 4.6 * s);
      ctx.bezierCurveTo(sx - 3.4 * s, sy + 4.6 * s, sx - 4.2 * s, sy + 0.5 * s, sx, sy - 5.2 * s);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(sx - 0.9 * s, sy + 1.1 * s, 1.0 * s, 0, TAU);
      ctx.fill();
    }

    ctx.strokeStyle = '#3b1914';
    ctx.lineWidth = 2.1 * s;
    ctx.lineCap = 'round';
    if (piece.mood === 'ouch' || piece.mood === 'nervous') {
      ctx.fillStyle = '#8c2828';
      ctx.beginPath();
      ctx.ellipse(tx, ty + 10.2 * s, 4.0 * s, 4.6 * s, 0, 0, TAU);
      ctx.fill();
      ctx.stroke();
    } else if (isHazard) {
      ctx.beginPath();
      ctx.arc(tx, ty + 13.5 * s, 5.2 * s, Math.PI + 0.42, -0.42);
      ctx.stroke();
    } else if (isBoss) {
      ctx.fillStyle = '#a82242';
      ctx.beginPath();
      ctx.ellipse(tx, ty + 9.2 * s, 4.0 * s, 3.2 * s, 0, 0, TAU);
      ctx.fill();
    } else {
      // 小章鱼软萌嘟嘟“o”小嘴 + 淡淡小粉舌高光
      ctx.fillStyle = '#b82f3a';
      ctx.beginPath();
      ctx.ellipse(tx, ty + 8.8 * s, 3.8 * s, 3.2 * s, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 168, 174, 0.72)';
      ctx.beginPath();
      ctx.arc(tx, ty + 9.9 * s, 1.7 * s, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawBossCrown(ctx: CanvasRenderingContext2D, x: number, y: number, time: number): void {
    const bob = Math.sin(time * 5) * 2.2;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.rotate(Math.sin(time * 3) * 0.07);
    ctx.fillStyle = 'rgba(40, 14, 10, 0.22)';
    ctx.beginPath();
    ctx.ellipse(0, 11.5, 17, 4.5, 0, 0, TAU);
    ctx.fill();

    const grad = ctx.createLinearGradient(0, -14, 0, 10);
    grad.addColorStop(0, '#fff7bd');
    grad.addColorStop(0.5, '#ffd147');
    grad.addColorStop(1, '#c97c08');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-18, 9);
    ctx.lineTo(-21, -8);
    ctx.lineTo(-9, -0.5);
    ctx.lineTo(0, -14);
    ctx.lineTo(9, -0.5);
    ctx.lineTo(21, -8);
    ctx.lineTo(18, 9);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = 'rgba(255, 250, 214, 0.75)';
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // 三个圆润小金珠尖顶
    ctx.fillStyle = '#fff3ad';
    for (const [px, py, pr] of [
      [-21, -9, 2.5],
      [0, -15, 3.0],
      [21, -9, 2.5],
    ]) {
      ctx.beginPath();
      ctx.arc(px, py, pr, 0, TAU);
      ctx.fill();
    }

    // 主红宝石 + 两侧青绿副钻
    ctx.fillStyle = '#4ad6b8';
    ctx.beginPath();
    ctx.arc(-10, 3.2, 2.1, 0, TAU);
    ctx.arc(10, 3.2, 2.1, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#ff4268';
    ctx.beginPath();
    ctx.arc(0, 2.2, 3.8, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#fff5f7';
    ctx.beginPath();
    ctx.arc(-1.1, 1.0, 1.3, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  private drawPufferSpikes(
    ctx: CanvasRenderingContext2D,
    piece: SlicePiece,
    liftY: number,
    scaleBoost: number,
    time: number,
    feverActive: boolean,
    lagX: number,
    lagY: number
  ): void {
    const spikes = 12;
    const baseR = piece.boundRadius * 0.84;
    const tipR = piece.boundRadius + 12.2 + Math.sin(time * 10) * 1.8;
    ctx.save();
    ctx.translate(piece.x + lagX * 0.48, piece.y + liftY + lagY * 0.48 + 1.5);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost, scaleBoost);

    // 左右一对随呼吸扑扇的可爱半透明小胸鳍！
    const flap = Math.sin(time * 14 + piece.id) * 0.24;
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.translate(side * (piece.boundRadius - 2), 6);
      ctx.rotate(side * (0.28 + flap));
      ctx.fillStyle = feverActive ? 'rgba(255, 240, 168, 0.86)' : 'rgba(255, 232, 180, 0.88)';
      ctx.strokeStyle = feverActive ? '#cc8800' : 'rgba(148, 86, 26, 0.6)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.ellipse(side * 8.5, 0, 9.5, 5.2, 0, 0, TAU);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 精致圆锥立体小刺（在浅色桧木板上高对比深栗尖端 + 暖金过渡 + 柔和投影！）
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * TAU;
      const x1 = Math.cos(a - 0.145) * baseR;
      const y1 = Math.sin(a - 0.145) * baseR;
      const xt = Math.cos(a) * tipR;
      const yt = Math.sin(a) * tipR;
      const x2 = Math.cos(a + 0.145) * baseR;
      const y2 = Math.sin(a + 0.145) * baseR;

      // 贴板轻影
      ctx.fillStyle = 'rgba(56, 30, 10, 0.18)';
      ctx.beginPath();
      ctx.moveTo(x1 + 1.5, y1 + 2.5);
      ctx.lineTo(xt + 1.5, yt + 2.5);
      ctx.lineTo(x2 + 1.5, y2 + 2.5);
      ctx.closePath();
      ctx.fill();

      const sg = ctx.createLinearGradient(x1, y1, xt, yt);
      if (feverActive) {
        sg.addColorStop(0, '#d98200');
        sg.addColorStop(0.65, '#ffd452');
        sg.addColorStop(1, '#fff5b8');
      } else {
        sg.addColorStop(0, i % 2 === 0 ? '#c47b2b' : '#b0691e');
        sg.addColorStop(0.55, '#e8a648');
        sg.addColorStop(1, '#7a3410');
      }
      ctx.fillStyle = sg;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.quadraticCurveTo((x1 + xt) * 0.5, (y1 + yt) * 0.5, xt, yt);
      ctx.quadraticCurveTo((x2 + xt) * 0.5, (y2 + yt) * 0.5, x2, y2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = feverActive ? 'rgba(255, 250, 210, 0.6)' : 'rgba(98, 44, 14, 0.42)';
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
    ctx.restore();
  }

  /**
   * 标题页专属：极轻盈的柔光流光弧（彻底不用硬虚线，不遮章鱼萌脸！）
   */
  private drawTitleSwipeGlow(ctx: CanvasRenderingContext2D, demo: SlicePiece, time: number): void {
    const cycle = (time * 0.65) % 1;
    if (cycle > 0.7) return;
    const t = easeInOutCubic(cycle / 0.7);
    const fade = Math.sin((cycle / 0.7) * Math.PI);

    const ax = demo.x - 108;
    const ay = demo.y + 62;
    const bx = demo.x + 108;
    const by = demo.y - 36;
    const px = ax + (bx - ax) * t;
    const py = ay + (by - ay) * t;
    const tx = ax + (bx - ax) * Math.max(0, t - 0.34);
    const ty = ay + (by - ay) * Math.max(0, t - 0.34);

    ctx.save();
    const g = ctx.createLinearGradient(tx, ty, px, py);
    g.addColorStop(0, 'rgba(255, 255, 255, 0)');
    g.addColorStop(0.65, `rgba(255, 245, 200, ${(fade * 0.55).toFixed(3)})`);
    g.addColorStop(1, `rgba(255, 255, 255, ${(fade * 0.92).toFixed(3)})`);
    ctx.strokeStyle = g;
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(tx, ty);
    ctx.lineTo(px, py);
    ctx.stroke();

    ctx.fillStyle = `rgba(255, 255, 255, ${(fade * 0.95).toFixed(3)})`;
    ctx.shadowColor = 'rgba(255, 214, 102, 0.95)';
    ctx.shadowBlur = 14;
    ctx.beginPath();
    ctx.arc(px, py, 6.5, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  private drawInkBlot(ctx: CanvasRenderingContext2D, blot: InkBlot, time: number): void {
    ctx.save();
    ctx.translate(blot.x, blot.y);
    ctx.globalAlpha = blot.alpha;

    const grad = ctx.createRadialGradient(-8, -8, 4, 0, 0, blot.radius * 1.1);
    grad.addColorStop(0, '#2c2238');
    grad.addColorStop(0.7, '#191321');
    grad.addColorStop(1, 'rgba(20, 14, 28, 0.85)');
    ctx.fillStyle = grad;

    ctx.beginPath();
    ctx.arc(0, 0, blot.radius, 0, TAU);
    for (const b of blot.blobs) {
      ctx.moveTo(b.dx + b.r, b.dy);
      ctx.arc(b.dx, b.dy, b.r, 0, TAU);
    }
    ctx.fill();

    ctx.fillStyle = 'rgba(200, 190, 235, 0.3)';
    ctx.beginPath();
    ctx.ellipse(-blot.radius * 0.28, -blot.radius * 0.28, blot.radius * 0.24, blot.radius * 0.12, -0.5, 0, TAU);
    ctx.fill();

    ctx.fillStyle = `rgba(255, 245, 226, ${(0.55 + Math.sin(time * 7) * 0.25).toFixed(2)})`;
    ctx.font = '700 11px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('划擦', 0, 1);
    ctx.restore();
  }

  /**
   * 厚涂软阴影折叠日式格子布巾 + 厨师小手
   */
  private drawClothWipe(ctx: CanvasRenderingContext2D, progress: number): void {
    const e = easeInOutCubic(clamp(progress, 0, 1));
    const sweepX = WORLD.board.x - 40 + e * (WORLD.board.w + 120);
    const fade = progress < 0.1 ? progress / 0.1 : progress > 0.88 ? (1 - progress) / 0.12 : 1;

    ctx.save();
    ctx.globalAlpha = clamp(fade, 0, 1);

    ctx.save();
    ctx.beginPath();
    ctx.roundRect(
      WORLD.board.x + 2,
      WORLD.board.y + 2,
      WORLD.board.w - 4,
      WORLD.board.h - 4,
      WORLD.board.radius - 2
    );
    ctx.clip();
    const sheen = ctx.createLinearGradient(sweepX - 66, 0, sweepX + 18, 0);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.65, 'rgba(255, 253, 245, 0.38)');
    sheen.addColorStop(1, 'rgba(220, 248, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(sweepX - 66, WORLD.board.y, 84, WORLD.board.h);
    ctx.restore();

    const clothY = WORLD.board.y + WORLD.board.h * 0.5 + Math.sin(progress * Math.PI * 3.5) * 90;
    const cw = 94;
    const ch = 124;
    ctx.translate(sweepX, clothY);
    ctx.rotate(-0.12 + Math.sin(progress * Math.PI * 4) * 0.08);

    ctx.fillStyle = 'rgba(42, 26, 12, 0.2)';
    ctx.beginPath();
    ctx.roundRect(-cw * 0.5 + 6, -ch * 0.5 + 9, cw, ch, 22);
    ctx.fill();

    ctx.fillStyle = '#e7dfd0';
    ctx.beginPath();
    ctx.roundRect(-cw * 0.5 - 5, -ch * 0.5 + 4, cw, ch - 4, 20);
    ctx.fill();

    ctx.beginPath();
    ctx.roundRect(-cw * 0.5, -ch * 0.5, cw, ch, 22);
    ctx.fillStyle = '#fcf9f2';
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(104, 154, 174, 0.28)';
    for (let gx = -cw * 0.5; gx < cw * 0.5; gx += 16) ctx.fillRect(gx, -ch * 0.5, 7, ch);
    for (let gy = -ch * 0.5; gy < ch * 0.5; gy += 16) ctx.fillRect(-cw * 0.5, gy, cw, 7);
    const fold = ctx.createLinearGradient(-cw * 0.5, -ch * 0.5, cw * 0.5, ch * 0.5);
    fold.addColorStop(0, 'rgba(255,255,255,0.52)');
    fold.addColorStop(0.42, 'rgba(95,84,70,0.09)');
    fold.addColorStop(0.62, 'rgba(255,255,255,0.44)');
    fold.addColorStop(1, 'rgba(95,84,70,0.14)');
    ctx.fillStyle = fold;
    ctx.fillRect(-cw * 0.5, -ch * 0.5, cw, ch);
    ctx.restore();

    // 厚涂无硬线厨师小手
    ctx.fillStyle = 'rgba(40, 22, 10, 0.16)';
    ctx.beginPath();
    ctx.roundRect(-14, -10, 44, 34, 14);
    ctx.fill();

    const hg = ctx.createLinearGradient(-18, -14, 24, 14);
    hg.addColorStop(0, '#ffe3cc');
    hg.addColorStop(0.65, '#f6c39e');
    hg.addColorStop(1, '#dd9b72');
    ctx.fillStyle = hg;
    for (let f = -1.5; f <= 1.5; f++) {
      ctx.beginPath();
      ctx.roundRect(10, f * 7.4 - 3.4, 16, 6.8, 3.4);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.roundRect(-18, -14, 34, 28, 12);
    ctx.fill();
    ctx.fillStyle = '#537382';
    ctx.fillRect(-26, -15, 7, 30);
    const sg = ctx.createLinearGradient(0, -17, 0, 17);
    sg.addColorStop(0, '#ffffff');
    sg.addColorStop(1, '#dfd2be');
    ctx.fillStyle = sg;
    ctx.beginPath();
    ctx.roundRect(-58, -17, 34, 34, 10);
    ctx.fill();

    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D, effects: EffectsManager): void {
    for (const p of effects.particles) {
      ctx.save();
      ctx.globalAlpha = clamp(p.alpha, 0, 1);
      const py = p.y - p.z * 0.72;

      if (p.kind === 'ring') {
        ctx.strokeStyle = p.color;
        ctx.lineWidth = Math.max(1.2, (p.life / p.maxLife) * 4.5);
        ctx.beginPath();
        ctx.arc(p.x, py, p.size, 0, TAU);
        ctx.stroke();
      } else if (p.kind === 'spray') {
        // 高压爆汁细长水柱！
        ctx.translate(p.x, py);
        ctx.rotate(p.angle);
        const g = ctx.createLinearGradient(-p.size, 0, p.size * 0.5, 0);
        g.addColorStop(0, 'rgba(255,255,255,0)');
        g.addColorStop(1, p.color);
        ctx.strokeStyle = g;
        ctx.lineWidth = Math.max(1.4, (p.life / p.maxLife) * 3.8);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-p.size, 0);
        ctx.lineTo(p.size * 0.5, 0);
        ctx.stroke();
      } else if (p.kind === 'droplet') {
        ctx.translate(p.x, py);
        const speed = Math.hypot(p.vx, p.vy);
        ctx.rotate(Math.atan2(p.vy, p.vx));
        const stretch = 1 + clamp(speed / 420, 0, 0.9);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * stretch, p.size / Math.sqrt(stretch), 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.58)';
        ctx.beginPath();
        ctx.arc(-p.size * 0.2, -p.size * 0.25, p.size * 0.26, 0, TAU);
        ctx.fill();
      } else if (p.kind === 'powder') {
        // 细腻糯米手粉柔雾
        const pg = ctx.createRadialGradient(p.x, py, 1, p.x, py, p.size);
        pg.addColorStop(0, 'rgba(255, 253, 249, 0.85)');
        pg.addColorStop(1, 'rgba(255, 253, 249, 0)');
        ctx.fillStyle = pg;
        ctx.beginPath();
        ctx.arc(p.x, py, p.size, 0, TAU);
        ctx.fill();
      } else if (p.kind === 'crumb') {
        // 烤年糕脆皮屑 / 玉子蛋屑 / 沙瓤碎粒
        ctx.translate(p.x, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(-p.size, -p.size * 0.3);
        ctx.lineTo(p.size * 0.2, -p.size * 0.85);
        ctx.lineTo(p.size, p.size * 0.2);
        ctx.lineTo(-p.size * 0.3, p.size * 0.8);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'flake') {
        // 豆腐葱花圈 / 柴鱼片 / 虾壳薄片
        ctx.translate(p.x, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * 1.25, p.size * 0.55, 0, 0, TAU);
        ctx.fill();
      } else if (p.kind === 'crystal') {
        // 半透明果冻 / 水信玄饼晶块
        ctx.translate(p.x, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(0, -p.size);
        ctx.lineTo(p.size * 0.85, 0);
        ctx.lineTo(0, p.size * 0.9);
        ctx.lineTo(-p.size * 0.85, 0);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
        ctx.beginPath();
        ctx.moveTo(0, -p.size * 0.8);
        ctx.lineTo(p.size * 0.4, -p.size * 0.1);
        ctx.lineTo(-p.size * 0.3, -p.size * 0.1);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'seed') {
        ctx.translate(p.x, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size, p.size * 0.55, 0, 0, TAU);
        ctx.fill();
      } else if (p.kind === 'petal') {
        ctx.translate(p.x, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(-p.size, 0);
        ctx.quadraticCurveTo(0, -p.size * 0.72, p.size, -p.size * 0.15);
        ctx.lineTo(p.size * 0.65, 0);
        ctx.lineTo(p.size, p.size * 0.15);
        ctx.quadraticCurveTo(0, p.size * 0.72, -p.size, 0);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'bubble') {
        ctx.strokeStyle = p.color;
        ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.arc(p.x, py, p.size, 0, TAU);
        ctx.fill();
        ctx.stroke();
      } else if (p.kind === 'spark') {
        ctx.translate(p.x, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.moveTo(-p.size * 1.4, 0);
        ctx.lineTo(0, -p.size * 0.42);
        ctx.lineTo(p.size * 1.4, 0);
        ctx.lineTo(0, p.size * 0.42);
        ctx.closePath();
        ctx.fill();
      } else if (p.kind === 'confetti') {
        ctx.translate(p.x, py);
        ctx.rotate(p.angle);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size * 0.6, -p.size * 0.35, p.size * 1.2, p.size * 0.7);
      } else if (p.kind === 'steam') {
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x, py, p.size, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawSlashFlashes(ctx: CanvasRenderingContext2D, effects: EffectsManager): void {
    for (const f of effects.flashes) {
      const r = f.life / f.maxLife;
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(f.angle);
      ctx.globalAlpha = r;

      const half = f.length * (0.55 + (1 - r) * 0.32);
      const thick = (f.perfect ? 10 : 6.5) * r;
      const g = ctx.createLinearGradient(-half, 0, half, 0);
      g.addColorStop(0, 'rgba(255,255,255,0)');
      g.addColorStop(0.5, f.color);
      g.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, half, thick, 0, 0, TAU);
      ctx.fill();

      if (f.perfect) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(0, 0, thick * 3.4, thick * 0.7, Math.PI * 0.5, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawBladeTrails(
    ctx: CanvasRenderingContext2D,
    effects: EffectsManager,
    skin: KnifeSkin,
    feverActive: boolean
  ): void {
    const outer = feverActive ? 'rgba(255, 180, 32, 0.56)' : skin.trailOuter;
    const mid = feverActive ? 'rgba(255, 232, 128, 0.92)' : skin.trailMid;
    const core = feverActive ? '#fffef0' : skin.trailCore;

    for (const pts of effects.trails.values()) {
      if (pts.length < 2) continue;

      const drawRibbon = (color: string, widthMul: number) => {
        ctx.fillStyle = color;
        ctx.beginPath();
        const left: Vec2[] = [];
        const right: Vec2[] = [];

        for (let i = 0; i < pts.length; i++) {
          const cur = pts[i];
          const prev = pts[Math.max(0, i - 1)];
          const next = pts[Math.min(pts.length - 1, i + 1)];
          const dx = next.x - prev.x;
          const dy = next.y - prev.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len;
          const ny = dx / len;
          const lifeRatio = clamp(cur.life / cur.maxLife, 0, 1);
          const taper = (i / (pts.length - 1)) * lifeRatio;
          const hw = cur.width * taper * widthMul * 0.5;
          left.push({ x: cur.x + nx * hw, y: cur.y + ny * hw });
          right.push({ x: cur.x - nx * hw, y: cur.y - ny * hw });
        }

        ctx.moveTo(left[0].x, left[0].y);
        for (let i = 1; i < left.length; i++) ctx.lineTo(left[i].x, left[i].y);
        for (let i = right.length - 1; i >= 0; i--) ctx.lineTo(right[i].x, right[i].y);
        ctx.closePath();
        ctx.fill();
      };

      ctx.save();
      ctx.shadowColor = feverActive ? 'rgba(255, 186, 36, 0.85)' : skin.sparkColor;
      ctx.shadowBlur = 14;
      drawRibbon(outer, 2.25);
      ctx.shadowBlur = 6;
      drawRibbon(mid, 1.28);
      ctx.shadowBlur = 0;
      drawRibbon(core, 0.56);
      ctx.restore();
    }
  }

  /**
   * 立体拉丝精钢主厨刀（含刀背倒角厚度、斜向拉丝反光、劈切俯仰角与刀面沾染的果汁水珠！）
   */
  private drawChefKnife(
    ctx: CanvasRenderingContext2D,
    blade: RenderState['activeBlade'],
    skin: KnifeSkin,
    feverActive: boolean
  ): void {
    ctx.save();
    ctx.translate(blade.x, blade.y);
    ctx.rotate(blade.angle - 0.34 + blade.chopDip * 0.28);
    const scale = 0.9 - blade.chopDip * 0.09;
    ctx.scale(scale, scale * (1 - blade.chopDip * 0.12));
    ctx.globalAlpha = 0.92;

    // 立体投影（劈下时贴近砧板）
    const shY = 9 - blade.chopDip * 5;
    ctx.fillStyle = 'rgba(22, 10, 4, 0.26)';
    ctx.beginPath();
    ctx.moveTo(6, shY);
    ctx.quadraticCurveTo(-20, shY + 14, -54, shY + 11);
    ctx.lineTo(-84, shY + 5);
    ctx.lineTo(-84, shY - 2);
    ctx.lineTo(-52, shY - 4);
    ctx.closePath();
    ctx.fill();

    // 刀身双段金属渐变（拉丝精钢感）
    const metalG = ctx.createLinearGradient(-24, -10, -24, 15);
    metalG.addColorStop(0, feverActive ? '#ffd447' : skin.bladeMetalDark);
    metalG.addColorStop(0.28, feverActive ? '#fff2a6' : skin.bladeMetal);
    metalG.addColorStop(0.75, feverActive ? '#ffd95e' : '#d5e0e8');
    metalG.addColorStop(1, '#ffffff');
    ctx.beginPath();
    ctx.moveTo(9, 1);
    ctx.quadraticCurveTo(-18, -10, -54, -8);
    ctx.lineTo(-52, 13);
    ctx.quadraticCurveTo(-18, 16, 9, 1);
    ctx.closePath();
    ctx.fillStyle = metalG;
    ctx.fill();

    // 刀身斜向高光扫光与拉丝纹
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-14, -12);
    ctx.lineTo(-26, 18);
    ctx.stroke();
    ctx.lineWidth = 1;
    ctx.strokeStyle = 'rgba(80, 96, 112, 0.14)';
    for (let x = -48; x < 2; x += 6) {
      ctx.beginPath();
      ctx.moveTo(x, -9);
      ctx.lineTo(x - 3, 14);
      ctx.stroke();
    }
    // 刀面沾染的最近切开食材果汁/蛋液水珠！
    if (blade.stainAlpha > 0.04) {
      ctx.globalAlpha = blade.stainAlpha * 0.85;
      ctx.fillStyle = blade.stainColor;
      ctx.beginPath();
      ctx.ellipse(-18, 6.5, 6.5, 2.8, -0.15, 0, TAU);
      ctx.ellipse(-34, 8.2, 4.2, 2.2, 0.2, 0, TAU);
      ctx.arc(-8, 4.5, 2.2, 0, TAU);
      ctx.fill();
    }
    ctx.restore();

    // 刀背倒角暗线 + 闪亮镜面刃口
    ctx.strokeStyle = 'rgba(55, 68, 78, 0.42)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(-54, -7.5);
    ctx.quadraticCurveTo(-18, -9.5, 8, 1);
    ctx.stroke();

    ctx.strokeStyle = feverActive ? '#ffffff' : skin.bladeEdge;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-51, 11.8);
    ctx.quadraticCurveTo(-18, 14.5, 7, 1);
    ctx.stroke();

    // 金属/角质刀柄卡箍
    ctx.fillStyle = skin.handleAccent;
    ctx.beginPath();
    ctx.roundRect(-62, -6, 10, 12, 2);
    ctx.fill();

    // 立体八角木质刀柄 + 亮边
    const hGrad = ctx.createLinearGradient(0, -7, 0, 8);
    hGrad.addColorStop(0, skin.handleColor);
    hGrad.addColorStop(1, 'rgba(42, 22, 10, 0.72)');
    ctx.fillStyle = skin.handleColor;
    ctx.beginPath();
    ctx.roundRect(-92, -6.5, 31, 13.5, 5);
    ctx.fill();
    ctx.fillStyle = hGrad;
    ctx.globalAlpha = 0.28;
    ctx.fill();
    ctx.globalAlpha = 0.92;
    ctx.fillStyle = 'rgba(255,255,255,0.28)';
    ctx.beginPath();
    ctx.roundRect(-89, -5, 24, 3, 1.5);
    ctx.fill();
    ctx.restore();
  }

  private drawFloatingTexts(ctx: CanvasRenderingContext2D, effects: EffectsManager): void {
    for (const t of effects.texts) {
      const ratio = t.life / t.maxLife;
      const alpha = ratio > 0.35 ? 1 : clamp(ratio / 0.35, 0, 1);
      ctx.save();
      ctx.translate(t.x, t.y);
      ctx.scale(t.scale, t.scale);
      ctx.globalAlpha = alpha;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      ctx.font = `900 ${t.size}px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif`;
      ctx.lineWidth = 5.5;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = t.stroke;
      ctx.strokeText(t.text, 0, 0);
      ctx.fillStyle = t.color;
      ctx.fillText(t.text, 0, 0);

      if (t.subText) {
        ctx.font = `800 ${Math.round(t.size * 0.58)}px "PingFang SC", sans-serif`;
        ctx.lineWidth = 4;
        ctx.strokeText(t.subText, 0, t.size * 0.72);
        ctx.fillStyle = '#ffe8a3';
        ctx.fillText(t.subText, 0, t.size * 0.72);
      }
      ctx.restore();
    }
  }
}
