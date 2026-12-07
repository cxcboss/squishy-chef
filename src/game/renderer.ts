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
  type SlicePiece,
  type Tentacle,
  type Vec2,
} from './types';
import { clamp, easeInOutCubic, easeOutCubic, hexToRgba, TAU } from './math';
import { FOOD_RECIPES } from './recipes';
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

    for (const piece of sortedPieces) {
      this.drawSlicePiece(ctx, piece, state);
    }

    // 弹性芝士拉丝（画在切块剖面上方，清晰诱人！）
    for (const strand of state.effects.cheeseStrands) {
      this.drawCheeseStrand(ctx, strand);
    }

    // 无虚线纯净目标胶囊与河豚/急冻警示标签（绘制在所有食材主体上方，爆单同屏绝不被遮挡！）
    this.drawDishLabels(ctx, state);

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

    // 浓稠液洼微弱立体边缘影
    traceBlob(1.03, 1.2, 2.2);
    ctx.fillStyle = p.edgeColor;
    ctx.fill();

    // 液洼主体
    traceBlob(1.0);
    ctx.fillStyle = p.color;
    ctx.fill();

    // 浓稠中心略亮渐变
    traceBlob(0.76, -r * 0.08, -r * 0.08);
    ctx.fillStyle = p.highlight;
    ctx.globalAlpha = p.alpha * 0.32;
    ctx.fill();

    // 油润镜面反光点（一眼看出是流动的溏心蛋黄/焦糖！）
    ctx.globalAlpha = p.alpha * 0.72;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.ellipse(p.x - r * 0.28, p.y - r * 0.24, Math.max(3, r * 0.22), Math.max(1.6, r * 0.09), -0.48, 0, TAU);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(p.x - r * 0.05, p.y - r * 0.34, Math.max(1.5, r * 0.055), 0, TAU);
    ctx.fill();

    ctx.restore();
  }

  /**
   * 切开芝士烤年糕时，在两半切口之间实时拉长、变细并“啪”地绷断的弹性芝士丝！
   */
  private drawCheeseStrand(ctx: CanvasRenderingContext2D, s: CheeseStrand): void {
    const ax = s.lastAx;
    const ay = s.lastAy;
    const bx = s.lastBx;
    const by = s.lastBy;
    const d = Math.hypot(bx - ax, by - ay);
    if (d < 2) return;

    ctx.save();
    ctx.lineCap = 'round';

    if (!s.snapped) {
      const stretch = clamp(d / s.maxLen, 0, 1);
      const midWidth = Math.max(1.1, s.baseWidth * (1 - stretch * 0.78));
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5 + s.sag * (0.4 + stretch * 0.8);

      // 投影
      ctx.strokeStyle = 'rgba(84, 52, 18, 0.16)';
      ctx.lineWidth = midWidth + 1.2;
      ctx.beginPath();
      ctx.moveTo(ax, ay + 4);
      ctx.quadraticCurveTo(mx, my + 5, bx, by + 4);
      ctx.stroke();

      // 两端粗、中间拉细的真实粘弹芝士丝轮廓
      const drawHalfTaper = (sx: number, sy: number) => {
        ctx.strokeStyle = '#ebd08a';
        ctx.lineWidth = s.baseWidth * 0.72;
        ctx.beginPath();
        ctx.moveTo(sx, sy);
        ctx.lineTo(sx + (mx - sx) * 0.26, sy + (my - sy) * 0.26);
        ctx.stroke();
      };
      drawHalfTaper(ax, ay);
      drawHalfTaper(bx, by);

      ctx.strokeStyle = '#e5c678';
      ctx.lineWidth = midWidth + 1.4;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(mx, my, bx, by);
      ctx.stroke();

      ctx.strokeStyle = s.color;
      ctx.lineWidth = midWidth;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.quadraticCurveTo(mx, my, bx, by);
      ctx.stroke();

      // 亮白油润高光丝
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = Math.max(0.7, midWidth * 0.34);
      ctx.beginPath();
      ctx.moveTo(ax, ay - 0.8);
      ctx.quadraticCurveTo(mx, my - 0.8, bx, by - 0.8);
      ctx.stroke();
    } else {
      // 绷断瞬间两头迅速弹回！
      const remain = Math.max(0, 1 - s.snapT);
      const mx = (ax + bx) * 0.5;
      const my = (ay + by) * 0.5 + s.sag * 0.8;
      ctx.globalAlpha = remain;
      ctx.strokeStyle = s.color;
      ctx.lineWidth = Math.max(1.2, s.baseWidth * 0.55 * remain);
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ax + (mx - ax) * remain * 0.55, ay + (my - ay) * remain * 0.55);
      ctx.moveTo(bx, by);
      ctx.lineTo(bx + (mx - bx) * remain * 0.55, by + (my - by) * remain * 0.55);
      ctx.stroke();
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
    const shadowOffX = 4 + t.z * 0.22;
    const shadowOffY = 9 + t.z * 0.34;
    const thick = 6.5;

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

    const strokeTapered = (ox: number, oy: number, color: string, radiusScale = 1) => {
      ctx.strokeStyle = color;
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        // 附着根部额外加粗形成肉感裙边融合！
        const rootFlare = !t.detached && i === 0 ? 1.32 : 1;
        ctx.lineWidth = (a.radius + b.radius) * radiusScale * rootFlare;
        ctx.beginPath();
        ctx.moveTo(a.x + ox, a.y + oy);
        ctx.lineTo(b.x + ox, b.y + oy);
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

    // 6. 双排立体可爱小吸盘（主侧大排 + 辅侧小排）
    for (let i = 1; i < nodes.length - 1; i++) {
      const prev = nodes[i - 1];
      const cur = nodes[i];
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const side = t.id % 2 === 0 ? 1 : -1;
      const nx = (-dy / len) * side;
      const ny = (dx / len) * side;
      const sr = Math.max(2.0, cur.radius * 0.37);

      // 主排吸盘
      const sx1 = cur.x + nx * cur.radius * 0.66;
      const sy1 = cur.y + liftY + ny * cur.radius * 0.66 + 1.6;
      ctx.fillStyle = '#ffe2df';
      ctx.beginPath();
      ctx.arc(sx1, sy1, sr, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#e88b8b';
      ctx.beginPath();
      ctx.arc(sx1, sy1, sr * 0.45, 0, TAU);
      ctx.fill();

      // 辅排微吸盘（每隔一节错位点缀，立刻像真粘土模型！）
      if (i % 2 === 1 && sr > 2.4) {
        const sx2 = cur.x - nx * cur.radius * 0.55;
        const sy2 = cur.y + liftY - ny * cur.radius * 0.55 + 2.2;
        ctx.fillStyle = 'rgba(255, 224, 220, 0.85)';
        ctx.beginPath();
        ctx.arc(sx2, sy2, sr * 0.68, 0, TAU);
        ctx.fill();
      }
    }

    // 7. 顶部水润细高光丝
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.48)';
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      ctx.lineWidth = Math.max(1.2, (a.radius + b.radius) * 0.19);
      ctx.beginPath();
      ctx.moveTo(a.x - a.radius * 0.24, a.y + liftY - a.radius * 0.34);
      ctx.lineTo(b.x - b.radius * 0.24, b.y + liftY - b.radius * 0.34);
      ctx.stroke();
    }

    // 8. 切断口雪白 Q 弹圆切面
    const drawCutCap = (node: { x: number; y: number; radius: number }) => {
      ctx.fillStyle = t.colorDark;
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY + 1, node.radius * 0.98, 0, TAU);
      ctx.fill();
      ctx.fillStyle = t.innerColor;
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY, node.radius * 0.8, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 192, 192, 0.62)';
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY, node.radius * 0.34, 0, TAU);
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

    // 切后微侧翻展面：大幅拉高切口可见剖面（例如雪媚娘从 18px 优雅翻开到 33px，露出整颗大草莓！）
    const extraRevealThick = piece.hasBeenCut ? piece.tipReveal * (recipe.id === 'daifuku' ? 16 : 11) : 0;
    const thick = piece.thickness + extraRevealThick;
    const topTaper = piece.hasBeenCut ? 1 : recipe.topTaper;
    const fluted = !piece.hasBeenCut && recipe.shape === 'fluted' ? 8 : 0;

    // 「底稳顶晃」剪切偏移（顶面随惯性大幅甩动，底面稳贴砧板！）
    const lagX = piece.topLagX;
    const lagY = piece.topLagY;

    // 鲜甜大虎虾专用 C 字弯弧高精路径绘制！
    if (recipe.id === 'shrimp') {
      this.drawCurvedShrimpPiece(ctx, piece, pts, verts, liftY, scaleBoost, thick, lagX, lagY);
      if (piece.iceHp > 0) {
        this.drawIceShellOverlay(ctx, piece, liftY, scaleBoost, lagX, lagY, recipe.rx * 0.96, recipe.ry * 0.88);
      }
      return;
    }

    ctx.save();
    ctx.globalAlpha = piece.alpha * (pal.translucent ?? 1);

    // ① 柔和双层接触投影（内紧深 AO + 外散柔影）
    const shOffX = 4 + piece.z * 0.22;
    const shOffY = piece.thickness + 6 + piece.z * 0.36;
    ctx.save();
    ctx.translate(piece.x + shOffX, piece.y + shOffY);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost * (1 + piece.z * 0.0008), scaleBoost * (1 + piece.z * 0.0008));
    traceSoftPolygonPath(ctx, pts, verts, 0, 0, fluted ? 1.04 : 1.02, fluted);
    ctx.fillStyle = `rgba(50, 26, 10, ${(recipe.finish === 'crystal' ? 0.14 : 0.24) * shadowAlphaScale})`;
    ctx.fill();
    if (piece.z < 12) {
      traceSoftPolygonPath(ctx, pts, verts, -2, -3, 0.98, fluted);
      ctx.fillStyle = `rgba(38, 18, 6, ${(recipe.finish === 'crystal' ? 0.08 : 0.16) * shadowAlphaScale})`;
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

    // ② 立体侧壁（10 层平滑 RGB 球面穹顶 / 波浪圆台 / 丝滑渐变厚壁 —— 零阶梯零斑马纹！）
    if (!piece.hasBeenCut && recipe.isDomeCap) {
      // 草莓雪媚娘底部重力压扁软糯裙边
      if (recipe.id === 'daifuku') {
        traceSoftPolygonPath(ctx, rotPts, verts, 0, thick + 1.5, 1.04, 0);
        ctx.fillStyle = pal.side;
        ctx.fill();
      }
      // 10 层平滑 RGB 插值一体化球面穹顶（彻底消除阶梯色环！）
      const layers = 10;
      const botCol = state.feverActive && recipe.isHazard ? '#b06500' : pal.side;
      const midCol = state.feverActive && recipe.isHazard ? '#e0910f' : pal.sideLight ?? pal.outerDark;
      const topCol = state.feverActive && recipe.isHazard ? '#ffbe2e' : pal.outer;

      for (let l = 0; l < layers; l++) {
        const t = l / layers;
        const ly = thick * (1 - t) + lagY * t;
        const lx = lagX * t;
        // 真实半球弧度收窄（底部鼓圆，顶部无缝衔接顶面）
        const s = 1 - (1 - topTaper) * Math.pow(t, 1.45);
        traceSoftPolygonPath(ctx, rotPts, verts, lx, ly, s, 0);
        if (recipe.finish === 'crystal') {
          ctx.fillStyle = `rgba(${Math.round(168 + t * 55)}, ${Math.round(212 + t * 34)}, ${Math.round(234 + t * 20)}, ${(0.22 + (1 - t) * 0.16).toFixed(3)})`;
        } else {
          ctx.fillStyle =
            t < 0.5 ? lerpHex(botCol, midCol, t * 2) : lerpHex(midCol, topCol, (t - 0.5) * 2);
        }
        ctx.fill();
      }
    } else if (!piece.hasBeenCut && fluted > 0) {
      // 10 层平滑上窄下宽波浪模具布丁/果冻圆台
      const layers = 10;
      const midCol = pal.sideLight ?? pal.outerDark;
      for (let l = 0; l < layers; l++) {
        const t = l / layers;
        const ly = thick * (1 - t) + lagY * t;
        const lx = lagX * t;
        const s = 1.05 - (1.05 - topTaper) * t;
        traceSoftPolygonPath(ctx, rotPts, verts, lx, ly, s, fluted);
        ctx.fillStyle =
          t < 0.5 ? lerpHex(pal.side, midCol, t * 2) : lerpHex(midCol, pal.outer, (t - 0.5) * 2);
        ctx.fill();
      }
      // 抹茶布丁：顺着波浪圆台侧壁自然流挂的圆润焦糖泪滴
      if (recipe.id === 'matcha_pudding') {
        this.drawPuddingSideCaramelDrips(ctx, recipe.rx, recipe.ry, thick, lagX, lagY);
      }
    } else {
      // 已切开或平顶厚壁：使用连续左上 45° 光源渐变填充整个外皮侧壁（彻底消灭斑马竖条纹！）
      const basePts: Vec2[] = rotPts.map((p) => ({ x: p.x, y: p.y + thick }));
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
      const wallGrad = ctx.createLinearGradient(minX, 0, maxX, thick * 0.6);
      if (recipe.finish === 'crystal') {
        wallGrad.addColorStop(0, 'rgba(230, 248, 255, 0.68)');
        wallGrad.addColorStop(0.5, 'rgba(186, 224, 244, 0.52)');
        wallGrad.addColorStop(1, 'rgba(146, 198, 226, 0.66)');
      } else {
        wallGrad.addColorStop(0, pal.sideLight ?? pal.outer);
        wallGrad.addColorStop(0.38, lerpHex(pal.sideLight ?? pal.outerDark, pal.side, 0.35));
        wallGrad.addColorStop(0.78, pal.side);
        wallGrad.addColorStop(1, lerpHex(pal.side, '#2b160c', 0.16));
      }

      traceSoftPolygonPath(ctx, basePts, verts);
      ctx.fillStyle = wallGrad;
      ctx.fill();

      // 用统一路径合并所有朝下外皮侧壁，平滑无接缝！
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
      // 略微描边 0.8px 同色消除 WebKit/Skia 相邻四边形亚像素细缝
      ctx.strokeStyle = wallGrad;
      ctx.lineWidth = 0.9;
      ctx.stroke();

      // 楔形三文鱼专属：顶面白色脂肪斜纹连贯折弯延续到前侧壁
      if (recipe.id === 'salmon') {
        this.drawSalmonSideMarbling(ctx, topPts, basePts, verts, piece, cosA, sinA, lagX, lagY);
      }
      // 西瓜专属：外皮深绿虎纹延续到侧壁
      if (recipe.id === 'watermelon') {
        this.drawWatermelonSideStripes(ctx, topPts, basePts, verts);
      }

      // 合并连续切口边 → 渲染厚实饱满的 2.5D 大剖面（随 tipReveal 优雅微翻展露！）
      const cutRuns = this.collectCutEdgeRuns(rotPts, verts);
      const rotTexX = piece.texOriginX * cosA - piece.texOriginY * sinA;
      const rotTexY = piece.texOriginX * sinA + piece.texOriginY * cosA;
      for (const run of cutRuns) {
        const first = run[0];
        const last = run[run.length - 1];
        const dx = last.x - first.x;
        const dy = last.y - first.y;
        const runTop = run.map((p) => ({ x: p.x * topTaper + lagX, y: p.y * topTaper + lagY }));
        const runBot = run.map((p) => ({ x: p.x, y: p.y + thick }));
        if (dx <= 1.2) {
          this.drawCutWallFace(
            ctx,
            runTop,
            runBot,
            thick,
            recipe.id,
            recipe.rx,
            rotTexX + lagX * 0.5,
            rotTexY + lagY * 0.5,
            pal
          );
        } else if (Math.abs(dy) > 1) {
          ctx.strokeStyle = pal.inner;
          ctx.lineWidth = 4;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(runTop[0].x, runTop[0].y);
          for (let k = 1; k < runTop.length; k++) ctx.lineTo(runTop[k].x, runTop[k].y);
          ctx.stroke();
        }
      }
    }

    // ③ 顶面主体填充 + 专属材质纹理（随 topLag 摇摆，严格锁定 texOrigin！）
    ctx.save();
    ctx.translate(lagX, lagY);
    ctx.rotate(piece.angle);
    traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
    ctx.save();
    ctx.clip();

    const tx = piece.texOriginX * topTaper;
    const ty = piece.texOriginY * topTaper;
    const effRx = recipe.rx * topTaper;
    const effRy = recipe.ry * topTaper;
    const gradR = Math.max(effRx, effRy) * 1.28;

    // 穹顶球面光照（高光偏左上 45° + 柔和暗部 + 底部木板暖光反射！）
    if (recipe.id === 'sakura_raindrop') {
      const cg = ctx.createRadialGradient(
        tx - effRx * 0.25,
        ty - effRy * 0.28,
        2,
        tx,
        ty,
        gradR
      );
      cg.addColorStop(0, 'rgba(255, 255, 255, 0.72)');
      cg.addColorStop(0.45, 'rgba(225, 247, 255, 0.34)');
      cg.addColorStop(0.82, 'rgba(182, 224, 245, 0.56)');
      cg.addColorStop(1, 'rgba(148, 200, 228, 0.8)');
      ctx.fillStyle = cg;
    } else if (recipe.id === 'tofu') {
      // 嫩豆腐：微青白半透明玉质柔光
      const tg = ctx.createRadialGradient(
        tx - effRx * 0.25,
        ty - effRy * 0.25,
        4,
        tx,
        ty,
        gradR * 1.15
      );
      tg.addColorStop(0, '#ffffff');
      tg.addColorStop(0.65, '#f6f7f1');
      tg.addColorStop(1, '#dce0d5');
      ctx.fillStyle = tg;
    } else {
      const bodyGrad = ctx.createRadialGradient(
        tx - effRx * 0.3,
        ty - effRy * 0.34,
        gradR * 0.06,
        tx,
        ty + (recipe.isDomeCap ? effRy * 0.08 : 0),
        gradR
      );
      bodyGrad.addColorStop(0, state.feverActive && recipe.isHazard ? '#fff6b8' : pal.outerLight);
      bodyGrad.addColorStop(0.55, state.feverActive && recipe.isHazard ? '#ffbe2e' : pal.outer);
      bodyGrad.addColorStop(1, state.feverActive && recipe.isHazard ? '#c77400' : pal.outerDark);
      ctx.fillStyle = bodyGrad;
    }
    ctx.fillRect(tx - gradR * 1.5, ty - gradR * 1.5, gradR * 3, gradR * 3);

    // 底部木板暖光反射（改用极柔径向渐变，彻底告别硬边椭圆补丁！）
    if (pal.bounceLight && !piece.hasBeenCut) {
      const bx = tx;
      const by = ty + effRy * 0.88;
      const bg = ctx.createRadialGradient(bx, by, 2, bx, by, effRx * 0.72);
      bg.addColorStop(0, 'rgba(255, 232, 186, 0.28)');
      bg.addColorStop(0.55, 'rgba(255, 224, 174, 0.08)');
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

    // 切口顶沿湿润高光与夹心溢色
    const localCutRuns = this.collectCutEdgeRuns(pts, verts);
    for (const run of localCutRuns) {
      const a = run[0];
      const b = run[run.length - 1];
      ctx.strokeStyle = recipe.id === 'onsen_egg' ? '#ffa21a' : pal.inner;
      ctx.lineWidth = recipe.id === 'daifuku' ? 7 : recipe.id === 'onsen_egg' ? 5.5 : 4.6;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(run[0].x * topTaper, run[0].y * topTaper);
      for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x * topTaper, run[k].y * topTaper);
      ctx.stroke();

      if (recipe.id === 'daifuku') {
        const segDx = b.x - a.x;
        const segDy = b.y - a.y;
        const segLen = Math.hypot(segDx, segDy) || 1;
        const tProj = clamp(((tx - a.x) * segDx + (ty - a.y) * segDy) / (segLen * segLen), 0.15, 0.85);
        const cx = a.x + segDx * tProj;
        const cy = a.y + segDy * tProj;
        const perpDist = Math.hypot(tx - cx, ty - cy);
        if (perpDist < effRx * 0.56) {
          const span = Math.sqrt(Math.max(0, (effRx * 0.44) ** 2 - perpDist ** 2));
          const ux = segDx / segLen;
          const uy = segDy / segLen;
          ctx.strokeStyle = '#ff3858';
          ctx.lineWidth = 4.8;
          ctx.beginPath();
          ctx.moveTo(cx - ux * span, cy - uy * span);
          ctx.lineTo(cx + ux * span, cy + uy * span);
          ctx.stroke();
        }
      }

      ctx.strokeStyle = 'rgba(255, 255, 255, 0.72)';
      ctx.lineWidth = 1.5;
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

    // 柔和外缘轮廓光（穹顶食材取消硬暗折线！仅保留极柔菲涅尔亮边与微影）
    if (recipe.finish === 'crystal') {
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.lineWidth = 2.4;
      ctx.stroke();
    } else if (!piece.hasBeenCut && recipe.isDomeCap) {
      // 穹顶边缘极柔和，消灭“盖子接缝”！
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.16)';
      ctx.lineWidth = 1.8;
      ctx.stroke();
    } else {
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
      ctx.lineWidth = 2.0;
      ctx.stroke();
      traceSoftPolygonPath(ctx, pts, verts, 0, 0, topTaper, fluted);
      ctx.strokeStyle = hexToRgba(pal.outerDark, 0.34);
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // BOSS 章鱼王头顶闪亮立体小金冠！
    if (recipe.isBoss && piece.isMainBody && !piece.hasBeenCut) {
      this.drawBossCrown(ctx, tx, ty - effRy * 0.72, state.time);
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

    // 冰块厚底侧
    traceCrystal(ix, iy, 6);
    ctx.fillStyle = 'rgba(72, 178, 224, 0.38)';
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

    // ① 弯曲接触投影
    ctx.save();
    ctx.translate(piece.x + 5 + piece.z * 0.22, piece.y + piece.thickness + 6 + piece.z * 0.34);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost, scaleBoost);
    if (hasTail) drawTail(true);
    withPieceClip(() => {
      traceShrimpBodyPath(ctx, tx, ty);
      ctx.fillStyle = `rgba(48, 24, 10, ${(0.24 * shAlpha).toFixed(3)})`;
      ctx.fill();
    });
    ctx.restore();

    // ② 2.5D 厚度侧壁（分层穹顶弯曲过渡）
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
        ctx.fillStyle = l === 0 ? pal.side : l === 1 ? '#c73a18' : '#e6562b';
        ctx.fill();
      });
      ctx.restore();
    }

    // ③ 顶面鲜亮弯曲虎虾 + 5 节叠压红白虾壳
    ctx.save();
    ctx.translate(lagX, lagY);
    ctx.rotate(piece.angle);
    if (hasTail) drawTail(false);

    withPieceClip(() => {
      traceShrimpBodyPath(ctx, tx, ty);
      ctx.save();
      ctx.clip();

      const bg = ctx.createRadialGradient(tx - 16, ty - 22, 6, tx, ty - 4, 72);
      bg.addColorStop(0, '#ffaa82');
      bg.addColorStop(0.5, '#ff6836');
      bg.addColorStop(1, '#c93414');
      ctx.fillStyle = bg;
      ctx.fillRect(tx - 75, ty - 55, 150, 100);

      // 沿 C 字中心圆弧排布 5 节雪白虾肉环纹 + 叠压甲壳阴影线
      const arcCx = tx;
      const arcCy = ty + 28;
      const shellAngles = [-2.5, -2.08, -1.62, -1.16, -0.72];
      for (const a of shellAngles) {
        const px = arcCx + Math.cos(a) * 44;
        const py = arcCy + Math.sin(a) * 44;
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(a + Math.PI * 0.5);
        // 柔和雪白虾肉条
        ctx.fillStyle = '#fff5ec';
        ctx.beginPath();
        ctx.ellipse(0, 2, 7.2, 22, 0, 0, TAU);
        ctx.fill();
        // 虾背亮橘红边
        ctx.fillStyle = '#ff5424';
        ctx.beginPath();
        ctx.ellipse(0, -16, 10, 7, 0, 0, TAU);
        ctx.fill();
        // 节间叠压暗线
        ctx.strokeStyle = 'rgba(154, 34, 10, 0.36)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(9, -22);
        ctx.quadraticCurveTo(12, 0, 7, 22);
        ctx.stroke();
        ctx.restore();
      }

      // 虾背水润高光弧
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.58)';
      ctx.lineWidth = 4.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(tx - 2, ty + 24, 48, -2.42, -1.12);
      ctx.stroke();

      // 切口露出雪白弹牙虾肉横切沿！
      if (piece.hasBeenCut) {
        for (let i = 0; i < verts.length; i++) {
          if (!verts[i].isCut) continue;
          const a = pts[i];
          const b = pts[(i + 1) % verts.length];
          ctx.strokeStyle = '#fff6ef';
          ctx.lineWidth = 10;
          ctx.lineCap = 'round';
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
          ctx.strokeStyle = '#ffd1bd';
          ctx.lineWidth = 3.5;
          ctx.stroke();
        }
      }

      if (piece.flash > 0.02) {
        ctx.fillStyle = `rgba(255, 255, 255, ${(piece.flash * 0.55).toFixed(3)})`;
        ctx.fillRect(tx - 80, ty - 60, 160, 120);
      }

      ctx.restore();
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
      { a: 0.35, len: 0.56, r: 5.5 },
      { a: 0.88, len: 0.42, r: 4.8 },
      { a: 1.48, len: 0.64, r: 6.2 },
      { a: 2.08, len: 0.46, r: 5.0 },
      { a: 2.62, len: 0.58, r: 5.6 },
    ];
    ctx.save();
    // 顶缘一圈连续焦糖挂边
    ctx.strokeStyle = '#5e2c11';
    ctx.lineWidth = 7;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(lagX, lagY + 3, rx * 0.78, ry * 0.76, 0, 0.12, Math.PI - 0.12);
    ctx.stroke();

    for (const d of drips) {
      const topX = Math.cos(d.a) * rx * 0.78 + lagX;
      const topY = Math.sin(d.a) * ry * 0.76 + lagY + 1;
      const dropY = topY + thick * d.len;
      const dropX = Math.cos(d.a) * rx * (0.78 + d.len * 0.16) + lagX * (1 - d.len * 0.5);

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
      // 樱花水信玄饼：双弯月锐利玻璃水光 + 底部二次折射亮弧
      ctx.fillStyle = 'rgba(255, 255, 255, 0.52)';
      ctx.beginPath();
      ctx.ellipse(tx + rx * 0.18, ty + ry * 0.42, rx * 0.44, ry * 0.16, -0.24, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 255, 255, 0.92)';
      ctx.beginPath();
      ctx.ellipse(tx - rx * 0.3, ty - ry * 0.36, rx * 0.3, ry * 0.13, -0.52, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(tx - rx * 0.02, ty - ry * 0.52, 3.8, 0, TAU);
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
   * 合并后的完整 2.5D 大剖面（含雪媚娘 4 层草莓夹心、溏心蛋爆浆垂滴、芝士年糕奶心、玉子烧螺旋纹！）
   */
  private drawCutWallFace(
    ctx: CanvasRenderingContext2D,
    runTop: readonly Vec2[],
    runBot: readonly Vec2[],
    thick: number,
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
      for (let i = runBot.length - 1; i >= 0; i--) ctx.lineTo(runBot[i].x, runBot[i].y);
      ctx.closePath();
    };

    ctx.save();
    traceWall();
    ctx.fillStyle = pal.inner;
    ctx.fill();
    ctx.clip();

    const shade = ctx.createLinearGradient(0, minY, 0, maxY);
    shade.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    shade.addColorStop(0.68, 'rgba(0, 0, 0, 0.03)');
    shade.addColorStop(1, 'rgba(40, 18, 8, 0.22)');
    ctx.fillStyle = shade;
    ctx.fill();

    const projectCenter = () => {
      const segDx = b.x - a.x;
      const segDy = b.y - a.y;
      const segLen = Math.hypot(segDx, segDy) || 1;
      const tProj = clamp(((rotTexX - a.x) * segDx + (rotTexY - a.y) * segDy) / (segLen * segLen), 0, 1);
      const cx = a.x + segDx * tProj;
      const cyTop = a.y + segDy * tProj;
      const perpDist = Math.hypot(rotTexX - cx, rotTexY - cyTop);
      return { cx, cyTop, perpDist, segLen };
    };

    if (recipeId === 'sakura_raindrop') {
      // 水信玄饼切口：晶莹冰蓝半透明折射玻璃面
      const ig = ctx.createLinearGradient(0, minY, 0, maxY);
      ig.addColorStop(0, 'rgba(248, 253, 255, 0.78)');
      ig.addColorStop(0.55, 'rgba(202, 236, 252, 0.56)');
      ig.addColorStop(1, 'rgba(166, 214, 238, 0.7)');
      ctx.fillStyle = ig;
      traceWall();
      ctx.fill();
      ctx.strokeStyle = 'rgba(255, 255, 255, 0.82)';
      ctx.lineWidth = 1.6;
      traceWall();
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (recipeId === 'daifuku') {
      // 四层惊艳大剖面：白糯米皮 → 深紫红豆沙 → 淡奶油环 → 鲜红水润草莓（带星形白芯！）
      ctx.fillStyle = '#fff6f3';
      traceWall();
      ctx.fill();

      const { cx, cyTop, perpDist } = projectCenter();
      const cy = cyTop + thick * 0.54;

      const beanR = origRx * 0.78;
      if (perpDist < beanR) {
        const bw = Math.sqrt(beanR * beanR - perpDist * perpDist);
        ctx.fillStyle = '#692d3b';
        ctx.beginPath();
        ctx.ellipse(cx, cy, bw, thick * 0.44, 0, 0, TAU);
        ctx.fill();
      }
      const creamR = origRx * 0.6;
      if (perpDist < creamR) {
        const cw = Math.sqrt(creamR * creamR - perpDist * perpDist);
        ctx.fillStyle = '#fff6e8';
        ctx.beginPath();
        ctx.ellipse(cx, cy, cw, thick * 0.39, 0, 0, TAU);
        ctx.fill();
      }
      const berryR = origRx * 0.49;
      if (perpDist < berryR) {
        const sw = Math.sqrt(berryR * berryR - perpDist * perpDist);
        const sg = ctx.createRadialGradient(cx - sw * 0.15, cy - thick * 0.08, 1, cx, cy, sw);
        sg.addColorStop(0, '#ff5c77');
        sg.addColorStop(0.65, '#f0294b');
        sg.addColorStop(1, '#ba1634');
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.ellipse(cx, cy, sw, thick * 0.34, 0, 0, TAU);
        ctx.fill();
        // 草莓浅粉白芯纹
        ctx.fillStyle = '#ffd9e0';
        ctx.beginPath();
        ctx.ellipse(cx, cy, sw * 0.4, thick * 0.13, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.65)';
        ctx.beginPath();
        ctx.arc(cx - sw * 0.25, cy - thick * 0.1, 2.2, 0, TAU);
        ctx.fill();
      }
    } else if (recipeId === 'onsen_egg') {
      // 溏心温泉蛋大剖面：雪白蛋白 + 爆浆金黄流心蛋黄 + 向下垂流蛋液！
      const { cx, cyTop, perpDist } = projectCenter();
      const cy = cyTop + thick * 0.54;
      const yolkR = origRx * 0.58;
      if (perpDist < yolkR) {
        const yw = Math.sqrt(yolkR * yolkR - perpDist * perpDist);
        const yg = ctx.createRadialGradient(cx - yw * 0.2, cy - thick * 0.1, 2, cx, cy, yw * 1.1);
        yg.addColorStop(0, '#ffe066');
        yg.addColorStop(0.55, '#ffa61a');
        yg.addColorStop(1, '#de7200');
        ctx.fillStyle = yg;
        ctx.beginPath();
        ctx.ellipse(cx, cy, yw, thick * 0.42, 0, 0, TAU);
        ctx.fill();
        // 向下淌出的流心舌
        ctx.beginPath();
        ctx.ellipse(cx + 2, cy + thick * 0.36, yw * 0.52, thick * 0.32, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        ctx.beginPath();
        ctx.ellipse(cx - yw * 0.25, cy - thick * 0.12, yw * 0.28, thick * 0.09, -0.25, 0, TAU);
        ctx.fill();
      }
    } else if (recipeId === 'cheese_mochi') {
      // 芝士烤年糕：微焦金棕外皮包着浓稠奶黄拉丝芝士心！
      ctx.fillStyle = '#fff5d1';
      traceWall();
      ctx.fill();
      ctx.strokeStyle = '#c47c2b';
      ctx.lineWidth = 4;
      traceWall();
      ctx.stroke();
      const { cx, cyTop, segLen } = projectCenter();
      ctx.fillStyle = '#ffe285';
      ctx.beginPath();
      ctx.ellipse(cx, cyTop + thick * 0.55, segLen * 0.36, thick * 0.32, 0, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)';
      ctx.beginPath();
      ctx.ellipse(cx - segLen * 0.08, cyTop + thick * 0.42, segLen * 0.18, thick * 0.1, 0, 0, TAU);
      ctx.fill();
    } else if (recipeId === 'matcha_pudding') {
      ctx.fillStyle = '#5e2c11';
      ctx.beginPath();
      ctx.moveTo(runTop[0].x, runTop[0].y);
      for (let i = 1; i < runTop.length; i++) ctx.lineTo(runTop[i].x, runTop[i].y);
      for (let i = runTop.length - 1; i >= 0; i--) {
        ctx.lineTo(
          runTop[i].x + (runBot[i].x - runTop[i].x) * 0.34,
          runTop[i].y + (runBot[i].y - runTop[i].y) * 0.34
        );
      }
      ctx.closePath();
      ctx.fill();
    } else if (recipeId === 'tamago') {
      // 日式厚蛋烧层叠螺旋蛋卷纹！
      ctx.strokeStyle = 'rgba(184, 108, 18, 0.48)';
      ctx.lineWidth = 1.9;
      for (const ratio of [0.28, 0.54, 0.78]) {
        ctx.beginPath();
        for (let i = 0; i < runTop.length; i++) {
          const px = runTop[i].x + (runBot[i].x - runTop[i].x) * ratio;
          const py = runTop[i].y + (runBot[i].y - runTop[i].y) * ratio;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.stroke();
      }
      const { cx, cyTop } = projectCenter();
      ctx.strokeStyle = 'rgba(176, 98, 12, 0.5)';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.ellipse(cx, cyTop + thick * 0.54, 14, thick * 0.28, 0, 0, TAU * 0.85);
      ctx.stroke();
    } else if (recipeId === 'salmon') {
      ctx.strokeStyle = 'rgba(255, 245, 238, 0.78)';
      ctx.lineWidth = 2.1;
      const steps = Math.max(2, Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 16));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        ctx.beginPath();
        ctx.moveTo(px - 3, py);
        ctx.lineTo(px + 5, py + thick);
        ctx.stroke();
      }
    } else if (recipeId === 'watermelon') {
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
      drawBand(0.58, 0.74, '#eaf5cc');
      drawBand(0.73, 1.04, '#256630');
    } else if (recipeId === 'octopus' || recipeId === 'boss_octopus') {
      ctx.strokeStyle = pal.innerEdge;
      ctx.lineWidth = 3.6;
      ctx.beginPath();
      ctx.moveTo(runBot[0].x, runBot[0].y - 1);
      for (let i = 1; i < runBot.length; i++) ctx.lineTo(runBot[i].x, runBot[i].y - 1);
      ctx.stroke();
    }

    ctx.strokeStyle = hexToRgba(pal.innerEdge, 0.5);
    ctx.lineWidth = 1.2;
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

        // 烤网细微焦痕 + 鼓泡焦斑
        ctx.strokeStyle = 'rgba(138, 66, 14, 0.25)';
        ctx.lineWidth = 3.2;
        ctx.lineCap = 'round';
        for (const dx of [-22, 0, 22]) {
          ctx.beginPath();
          ctx.moveTo(tx + dx - 8, ty - ry * 0.56);
          ctx.lineTo(tx + dx + 8, ty + ry * 0.56);
          ctx.stroke();
        }
        ctx.fillStyle = 'rgba(132, 60, 12, 0.52)';
        ctx.beginPath();
        ctx.ellipse(tx - 12, ty - 6, 7.5, 4.5, -0.3, 0, TAU);
        ctx.ellipse(tx + 14, ty + 4, 6.2, 4.0, 0.4, 0, TAU);
        ctx.ellipse(tx + 2, ty - 11, 4.5, 3.2, 0.1, 0, TAU);
        ctx.fill();
        // 烤裂开一丝丝隐约露出的奶白芝士！
        ctx.strokeStyle = 'rgba(255, 248, 212, 0.78)';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(tx - 16, ty + 3);
        ctx.quadraticCurveTo(tx - 2, ty - 2, tx + 11, ty + 2);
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
        // 顶面淡奶白柔晕 + 鲜草莓薄片 + 双薄荷叶
        const cap = ctx.createRadialGradient(tx - 3, ty - 4, 2, tx, ty - 1, rx * 0.48);
        cap.addColorStop(0, 'rgba(255, 245, 248, 0.76)');
        cap.addColorStop(0.7, 'rgba(255, 182, 202, 0.38)');
        cap.addColorStop(1, 'rgba(255, 107, 139, 0)');
        ctx.fillStyle = cap;
        ctx.beginPath();
        ctx.arc(tx, ty - 1, rx * 0.5, 0, TAU);
        ctx.fill();

        ctx.fillStyle = '#479e4f';
        ctx.beginPath();
        ctx.ellipse(tx + 9, ty - 10, 7.5, 3.8, -0.5, 0, TAU);
        ctx.ellipse(tx - 7, ty - 11, 5.8, 3.0, 0.55, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#e62950';
        ctx.beginPath();
        ctx.ellipse(tx, ty - 1, 10, 8.6, -0.15, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#ffd9e2';
        for (const [dx, dy] of [
          [-4, -1],
          [2, -3],
          [0, 3],
          [5, 1],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + dx, ty + dy - 1, 1.15, 0, TAU);
          ctx.fill();
        }
        break;
      }

      case 'salmon': {
        // 顶部银蓝细鳞鱼皮窄边
        const skinG = ctx.createLinearGradient(0, ty - ry, 0, ty - ry + 10);
        skinG.addColorStop(0, '#495a66');
        skinG.addColorStop(0.65, '#8ca0ad');
        skinG.addColorStop(1, '#dae4ea');
        ctx.fillStyle = skinG;
        ctx.fillRect(tx - rx - 6, ty - ry - 4, rx * 2 + 12, 12);
        // 细腻肌理微丝
        ctx.strokeStyle = 'rgba(255, 212, 188, 0.25)';
        ctx.lineWidth = 1;
        for (let i = -5; i <= 5; i++) {
          const sx = tx + i * 14;
          ctx.beginPath();
          ctx.moveTo(sx - 8, ty - ry + 8);
          ctx.lineTo(sx + 10, ty + ry + 2);
          ctx.stroke();
        }
        // 优雅弧形白色大理石脂肪斜纹
        ctx.strokeStyle = 'rgba(255, 245, 238, 0.84)';
        ctx.lineCap = 'round';
        for (let i = -3; i <= 3; i++) {
          const sx = tx + i * 21;
          ctx.lineWidth = i % 2 === 0 ? 4.8 : 3.4;
          ctx.beginPath();
          ctx.moveTo(sx - 10, ty - ry + 7);
          ctx.quadraticCurveTo(sx + 2, ty, sx + 16, ty + ry + 4);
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

        // 翠绿葱花圈
        for (const [dx, dy, r] of [
          [-10, -5, 4.9],
          [8, -7, 4.4],
          [2, 6, 5.2],
          [-7, 9, 4.0],
          [12, 4, 3.8],
        ]) {
          ctx.fillStyle = 'rgba(130, 196, 106, 0.26)';
          ctx.beginPath();
          ctx.arc(tx + dx, ty + dy, r, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = '#539e46';
          ctx.lineWidth = 2.4;
          ctx.stroke();
        }
        // 一小撮鲜绿山葵泥点缀
        ctx.fillStyle = '#9fd15c';
        ctx.beginPath();
        ctx.arc(tx + 14, ty - 12, 3.8, 0, TAU);
        ctx.fill();
        break;
      }

      case 'daifuku': {
        // 细腻哑光糯米手粉微粒平铺
        if (textures.grainLightPattern) {
          ctx.save();
          ctx.globalAlpha = 0.85;
          ctx.fillStyle = textures.grainLightPattern;
          ctx.fillRect(tx - rx * 1.4, ty - ry * 1.4, rx * 2.8, ry * 2.8);
          ctx.restore();
        }
        // 顶部柔和草莓粉晕
        const blush = ctx.createRadialGradient(tx, ty, 3, tx, ty, rx * 0.65);
        blush.addColorStop(0, hasBeenCut ? 'rgba(255, 128, 148, 0.46)' : 'rgba(255, 174, 188, 0.42)');
        blush.addColorStop(1, 'rgba(255, 240, 238, 0)');
        ctx.fillStyle = blush;
        ctx.beginPath();
        ctx.arc(tx, ty, rx * 0.68, 0, TAU);
        ctx.fill();

        // 顶面小草莓尖 + 嫩绿双叶
        ctx.fillStyle = '#ff4464';
        ctx.beginPath();
        ctx.arc(tx, ty - 1, 7.2, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#4ea854';
        ctx.beginPath();
        ctx.ellipse(tx + 5, ty - 7, 5, 2.5, -0.5, 0, TAU);
        ctx.ellipse(tx - 4, ty - 7, 4.5, 2.2, 0.6, 0, TAU);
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
        ctx.fillStyle = 'rgba(196, 118, 22, 0.25)';
        for (let x = -rx + 12; x <= rx - 12; x += 22) {
          ctx.beginPath();
          ctx.roundRect(tx + x - 5, ty - ry + 6, 10, ry * 2 - 12, 4);
          ctx.fill();
        }
        ctx.strokeStyle = 'rgba(166, 92, 12, 0.34)';
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(tx - rx + 6, ty - ry * 0.42);
        ctx.lineTo(tx + rx - 6, ty - ry * 0.42);
        ctx.moveTo(tx - rx + 6, ty + ry * 0.42);
        ctx.lineTo(tx + rx - 6, ty + ry * 0.42);
        ctx.stroke();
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

        // 放射状晶莹瓜籽
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU + 0.15;
          const dist = rx * (i % 2 === 0 ? 0.48 : 0.34);
          ctx.save();
          ctx.translate(tx + Math.cos(a) * dist, ty + Math.sin(a) * dist);
          ctx.rotate(a);
          ctx.fillStyle = '#291612';
          ctx.beginPath();
          ctx.ellipse(0, 0, 4.3, 2.3, 0, 0, TAU);
          ctx.fill();
          ctx.fillStyle = 'rgba(255,255,255,0.45)';
          ctx.beginPath();
          ctx.arc(-1.2, -0.6, 0.8, 0, TAU);
          ctx.fill();
          ctx.restore();
        }
        break;
      }

      case 'matcha_pudding': {
        ctx.save();
        ctx.translate(tx, ty - 1);
        const cg = ctx.createRadialGradient(-8, -8, 3, 0, 0, rx * 0.78);
        cg.addColorStop(0, '#a65c26');
        cg.addColorStop(0.58, '#663112');
        cg.addColorStop(1, '#421d08');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 0.74, ry * 0.7, 0, 0, TAU);
        const drips = [
          [0.3, 0.72, 9.5],
          [1.35, 0.74, 8.5],
          [2.35, 0.72, 9.8],
          [3.5, 0.7, 8.0],
          [4.65, 0.72, 8.5],
          [5.55, 0.7, 7.6],
        ];
        for (const [ang, distK, dr] of drips) {
          const dx = Math.cos(ang) * rx * distK;
          const dy = Math.sin(ang) * ry * distK;
          ctx.moveTo(dx + dr, dy);
          ctx.arc(dx, dy, dr, 0, TAU);
        }
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 232, 198, 0.46)';
        ctx.beginPath();
        ctx.ellipse(-10, -10, 12, 5.2, -0.45, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 240, 214, 0.38)';
        ctx.beginPath();
        ctx.arc(6, -14, 3.2, 0, TAU);
        ctx.fill();
        ctx.restore();
        break;
      }

      case 'puffer_bomb': {
        ctx.fillStyle = 'rgba(255, 248, 224, 0.32)';
        ctx.beginPath();
        ctx.ellipse(tx, ty + ry * 0.36, rx * 0.56, ry * 0.32, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(128, 68, 18, 0.25)';
        ctx.beginPath();
        ctx.ellipse(tx - 15, ty - 16, 7.5, 4.8, -0.4, 0, TAU);
        ctx.ellipse(tx + 16, ty - 14, 6.8, 4.6, 0.3, 0, TAU);
        ctx.ellipse(tx, ty - 23, 5.8, 3.8, 0, 0, TAU);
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
    if (!isHazard) {
      ctx.fillStyle = isBoss ? 'rgba(255, 224, 130, 0.48)' : 'rgba(255, 214, 214, 0.58)';
      ctx.beginPath();
      ctx.ellipse(tx - eyeGap - 6 * s, ty + 8 * s, 6.4 * s, 3.6 * s, 0, 0, TAU);
      ctx.ellipse(tx + eyeGap + 6 * s, ty + 8 * s, 6.4 * s, 3.6 * s, 0, 0, TAU);
      ctx.fill();
    }

    const isBlinking = piece.blinkTimer < 0 && piece.mood === 'happy';

    for (const side of [-1, 1]) {
      const ex = tx + side * eyeGap;
      const ey = ty;
      if (piece.mood === 'ouch') {
        ctx.strokeStyle = '#2d1612';
        ctx.lineWidth = 2.8 * s;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(ex - side * 5 * s, ey - 4.5 * s);
        ctx.lineTo(ex + side * 3 * s, ey);
        ctx.lineTo(ex - side * 5 * s, ey + 4.5 * s);
        ctx.stroke();
      } else if (piece.mood === 'dizzy') {
        ctx.strokeStyle = '#2d1612';
        ctx.lineWidth = 2.5 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ex - 4 * s, ey - 4 * s);
        ctx.lineTo(ex + 4 * s, ey + 4 * s);
        ctx.moveTo(ex + 4 * s, ey - 4 * s);
        ctx.lineTo(ex - 4 * s, ey + 4 * s);
        ctx.stroke();
      } else if (isBlinking) {
        ctx.strokeStyle = '#2d1612';
        ctx.lineWidth = 2.6 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(ex, ey + 1 * s, 4.8 * s, Math.PI + 0.3, -0.3);
        ctx.stroke();
      } else {
        ctx.fillStyle = '#fffaf6';
        ctx.beginPath();
        ctx.arc(ex, ey, eyeR * (piece.mood === 'nervous' ? 1.15 : 1), 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#24120e';
        ctx.beginPath();
        ctx.arc(ex + lookX, ey + lookY, eyeR * (piece.mood === 'nervous' ? 0.56 : 0.72), 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ex + lookX - 1.7 * s, ey + lookY - 1.8 * s, eyeR * 0.29, 0, TAU);
        ctx.fill();
        ctx.beginPath();
        ctx.arc(ex + lookX + 1.5 * s, ey + lookY + 1.4 * s, eyeR * 0.13, 0, TAU);
        ctx.fill();
      }

      if (isHazard || isBoss) {
        ctx.strokeStyle = isHazard ? '#4a1d0c' : '#521028';
        ctx.lineWidth = 3.0 * s;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(ex - side * 6 * s, ey - eyeR - 1 * s);
        ctx.lineTo(ex + side * 6 * s, ey - eyeR - 5 * s);
        ctx.stroke();
      }
    }

    ctx.strokeStyle = '#3b1914';
    ctx.lineWidth = 2.2 * s;
    ctx.lineCap = 'round';
    if (piece.mood === 'ouch' || piece.mood === 'nervous') {
      ctx.fillStyle = '#8c2828';
      ctx.beginPath();
      ctx.ellipse(tx, ty + 10.5 * s, 4.2 * s, 5 * s, 0, 0, TAU);
      ctx.fill();
      ctx.stroke();
    } else if (isHazard) {
      ctx.beginPath();
      ctx.arc(tx, ty + 14 * s, 5.5 * s, Math.PI + 0.4, -0.4);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#c43b42';
      ctx.beginPath();
      ctx.arc(tx, ty + 9.5 * s, 3.6 * s, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  private drawBossCrown(ctx: CanvasRenderingContext2D, x: number, y: number, time: number): void {
    const bob = Math.sin(time * 5) * 2.5;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.rotate(Math.sin(time * 3) * 0.08);
    ctx.fillStyle = 'rgba(40, 14, 10, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0, 12, 18, 5, 0, 0, TAU);
    ctx.fill();

    const grad = ctx.createLinearGradient(0, -14, 0, 10);
    grad.addColorStop(0, '#fff6b3');
    grad.addColorStop(0.5, '#ffd147');
    grad.addColorStop(1, '#cc7f0a');
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.moveTo(-19, 9);
    ctx.lineTo(-22, -9);
    ctx.lineTo(-9, -1);
    ctx.lineTo(0, -15);
    ctx.lineTo(9, -1);
    ctx.lineTo(22, -9);
    ctx.lineTo(19, 9);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = '#ff4d6d';
    ctx.beginPath();
    ctx.arc(0, 2, 3.8, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#fff5f7';
    ctx.beginPath();
    ctx.arc(-1, 1, 1.2, 0, TAU);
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
    const baseR = piece.boundRadius * 0.86;
    const tipR = piece.boundRadius + 11 + Math.sin(time * 12) * 2;
    ctx.save();
    ctx.translate(piece.x + lagX * 0.5, piece.y + liftY + lagY * 0.5 + 4);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost, scaleBoost);
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * TAU;
      ctx.fillStyle = feverActive ? '#ffd95a' : i % 2 === 0 ? '#c4792a' : '#a8621c';
      ctx.beginPath();
      ctx.moveTo(Math.cos(a - 0.14) * baseR, Math.sin(a - 0.14) * baseR);
      ctx.lineTo(Math.cos(a) * tipR, Math.sin(a) * tipR);
      ctx.lineTo(Math.cos(a + 0.14) * baseR, Math.sin(a + 0.14) * baseR);
      ctx.closePath();
      ctx.fill();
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
