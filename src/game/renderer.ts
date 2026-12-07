import {
  WORLD,
  type DeliveryHand,
  type DishGroup,
  type FoodId,
  type InkBlot,
  type KnifeSkin,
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
  };
  knifeSkin: KnifeSkin;
  showBlade: boolean;
  isTitle: boolean;
  damageFlash: number;
  effects: EffectsManager;
  textures: ProceduralTextures;
}

/**
 * 辅助：获取施加软体形变与呼吸后的局部渲染顶点坐标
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
    // 沿 squashAngle 旋转 → 体积守恒缩放 → 旋回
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
 * 构建兼顾「外皮圆润光滑」与「切口利落清晰」的闭合路径
 */
function traceSoftPolygonPath(
  ctx: CanvasRenderingContext2D,
  pts: readonly Vec2[],
  verts: readonly PolyVertex[],
  offsetX = 0,
  offsetY = 0
): void {
  const n = pts.length;
  if (n < 3) return;

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const prevCut = verts[(i - 1 + n) % n].isCut;
    const curCut = verts[i].isCut;

    if (prevCut || curCut) {
      // 切口拐角保持干净利落
      if (i === 0) ctx.moveTo(cur.x + offsetX, cur.y + offsetY);
      else ctx.lineTo(cur.x + offsetX, cur.y + offsetY);
    } else {
      // 原始外皮边采用中点二次贝塞尔平滑包裹
      const mPrevX = (prev.x + cur.x) * 0.5 + offsetX;
      const mPrevY = (prev.y + cur.y) * 0.5 + offsetY;
      const mNextX = (cur.x + next.x) * 0.5 + offsetX;
      const mNextY = (cur.y + next.y) * 0.5 + offsetY;
      if (i === 0) ctx.moveTo(mPrevX, mPrevY);
      else ctx.lineTo(mPrevX, mPrevY);
      ctx.quadraticCurveTo(cur.x + offsetX, cur.y + offsetY, mNextX, mNextY);
    }
  }
  ctx.closePath();
}

/**
 * 完整俯视日式料理台渲染器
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
    // 1. 铺满整个视口的深暖胡桃木料理台（无任何黑边）
    this.drawCountertopBackground(ctx, viewW, viewH, scale, offsetX, offsetY, state);

    // 2. 映射到逻辑世界坐标（含 trauma 平滑微震）
    ctx.translate(offsetX + state.shakeX * scale, offsetY + state.shakeY * scale);
    ctx.scale(scale, scale);
    if (Math.abs(state.shakeRoll) > 0.0001) {
      ctx.translate(WORLD.width * 0.5, WORLD.height * 0.5);
      ctx.rotate(state.shakeRoll);
      ctx.translate(-WORLD.width * 0.5, -WORLD.height * 0.5);
    }

    // 3. 桌面氛围手作小物（宽屏时左右延展也有精致道具）
    const visLeft = -offsetX / scale;
    const visRight = (viewW - offsetX) / scale;
    this.drawAmbientProps(ctx, visLeft, visRight, state);

    // 4. 左上「下道菜」预览木盘 & 右上「出餐白瓷长盘」（标题页隐藏，构图极致干净！）
    if (state.showPreview) {
      this.drawPreviewTray(ctx, state.nextFoodId, state.time);
      this.drawServePlate(ctx, state.garnishes, state.servePlatePop, state.feverActive, state.time);
    }

    // 5. 桧木大砧板（离屏高清缓存）
    const pad = 28;
    ctx.drawImage(
      state.textures.boardCanvas,
      WORLD.board.x - pad,
      WORLD.board.y - pad,
      WORLD.board.w + pad * 2,
      WORLD.board.h + WORLD.board.thickness + pad * 2
    );

    // FEVER 狂热模式砧板暖金微光边框
    if (state.feverActive) {
      this.drawFeverBoardGlow(ctx, state.time);
    }

    // 6. 持久化砧板刀痕与水彩汁水污渍层（裁剪在砧板顶面内）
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
    ctx.restore();

    // 6.5 格子抹布擦砧板动画（紧贴砧板表面滑过，位于食材下方更自然清爽！）
    if (state.effects.wipe.active) {
      this.drawClothWipe(ctx, state.effects.wipe.progress);
    }

    // 6.8 标题页砧板柔和木刻小提示（不遮挡章鱼）
    if (state.isTitle) {
      const tipAlpha = 0.46 + Math.sin(state.time * 2.8) * 0.14;
      ctx.save();
      ctx.fillStyle = `rgba(118, 78, 38, ${tipAlpha.toFixed(3)})`;
      ctx.font = '700 13px "PingFang SC", "Hiragino Sans GB", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(
        '轻戳可 Q 弹晃动  ·  一刀滑过即刻开切',
        WORLD.board.x + WORLD.board.w * 0.5,
        WORLD.board.y + WORLD.board.h * 0.79
      );
      ctx.restore();
    }

    // 7. 助手递菜时的底托盘与推菜提示
    for (const hand of state.hands) {
      this.drawDeliveryTray(ctx, hand);
    }

    // 8. 食材下方柔和耐心进度环 & 切刀进度点
    this.drawDishIndicators(ctx, state);

    // 9. 先画章鱼附着/离体触手（让主头盖住触手根部，立体感满分）
    for (const t of state.tentacles) {
      if (!t.detached) this.drawTentacle(ctx, t);
    }
    for (const t of state.tentacles) {
      if (t.detached) this.drawTentacle(ctx, t);
    }

    // 10. 按高度 z 与 y 排序绘制全部 Q 弹食材与切块
    const sortedPieces = [...state.pieces].sort((a, b) => {
      if (a.serving !== b.serving) return a.serving ? 1 : -1;
      if (Math.abs(a.z - b.z) > 6) return a.z - b.z;
      return a.y - b.y;
    });
    for (const piece of sortedPieces) {
      const group = state.groups.get(piece.groupId);
      this.drawSlicePiece(ctx, piece, group, state);
    }

    // 11. 推荐切线虚线（含标题页引导滑切光点）
    for (const piece of sortedPieces) {
      if (piece.serving || piece.removing) continue;
      this.drawGuideLines(ctx, piece, state);
    }

    // 12. 助手递菜小手（略微覆在托盘边缘）
    for (const hand of state.hands) {
      this.drawDeliveryHandFingers(ctx, hand);
    }

    // 13. 可擦除章鱼墨汁团
    for (const blot of state.effects.inkBlots) {
      this.drawInkBlot(ctx, blot, state.time);
    }

    // 15. 果汁水珠、飞籽、樱花瓣、彩纸、斩击星芒
    this.drawParticles(ctx, state.effects);
    this.drawSlashFlashes(ctx, state.effects);

    // 16. 平滑锥形刀光丝带
    this.drawBladeTrails(ctx, state.effects, state.knifeSkin, state.feverActive);

    // 17. 跟手精致小菜刀
    if (state.showBlade && state.activeBlade.visible) {
      this.drawChefKnife(ctx, state.activeBlade, state.knifeSkin, state.feverActive);
    }

    // 18. 飘字反馈（完美！/ 一刀三断！/ 上菜！）
    this.drawFloatingTexts(ctx, state.effects);

    ctx.restore();

    // 19. 误切河豚/漏菜时的短暂柔和红晕（不刺眼）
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

    // 温暖厨房吊灯中心光 + 柔和边缘压暗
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

    // 砧板下方铺一块温润的亚麻抹茶餐垫（增加色彩层次与高级感！）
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

  /**
   * 低饱和度日式料理台氛围小物（紫苏叶、竹筷、青瓷酱油碟、宽屏茶杯）
   */
  private drawAmbientProps(
    ctx: CanvasRenderingContext2D,
    visLeft: number,
    visRight: number,
    state: RenderState
  ): void {
    // 顶部传菜轨道饰条（仅游玩时显示）
    if (state.showPreview) {
      ctx.save();
      ctx.fillStyle = 'rgba(30, 16, 8, 0.26)';
      ctx.fillRect(visLeft - 20, 106, visRight - visLeft + 40, 62);
      ctx.fillStyle = 'rgba(244, 212, 164, 0.1)';
      ctx.fillRect(visLeft - 20, 106, visRight - visLeft + 40, 1.5);
      ctx.fillRect(visLeft - 20, 166.5, visRight - visLeft + 40, 1.5);
      ctx.restore();
    }

    // 底部右侧：温润竹筷 + 青瓷筷架（非标题遮挡区时露出）
    if (!state.isTitle) {
      ctx.save();
      ctx.translate(310, 718);
      ctx.rotate(-0.04);
      // 投影
      ctx.fillStyle = 'rgba(18, 8, 4, 0.32)';
      ctx.beginPath();
      ctx.roundRect(-62, 3, 148, 5, 2.5);
      ctx.roundRect(-62, 14, 148, 5, 2.5);
      ctx.fill();
      // 筷子
      const chopGrad = ctx.createLinearGradient(-62, 0, 86, 0);
      chopGrad.addColorStop(0, '#c8a16b');
      chopGrad.addColorStop(0.7, '#d8b47f');
      chopGrad.addColorStop(1, '#7a4a2c');
      ctx.fillStyle = chopGrad;
      ctx.beginPath();
      ctx.roundRect(-62, 0, 148, 4.5, 2.2);
      ctx.roundRect(-62, 11, 148, 4.5, 2.2);
      ctx.fill();
      // 青瓷小筷架
      ctx.fillStyle = '#8db1a4';
      ctx.strokeStyle = '#d8ece4';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(-42, -5, 16, 26, 6);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }

    // 宽屏桌面两侧自然露出日式茶杯、酱油碟与紫苏叶
    if (visLeft < -48) {
      // 左侧青瓷绿茶杯
      const cx = Math.max(visLeft + 88, -108);
      const cy = 535;
      ctx.save();
      ctx.fillStyle = 'rgba(16, 8, 4, 0.38)';
      ctx.beginPath();
      ctx.arc(cx + 6, cy + 10, 44, 0, TAU);
      ctx.fill();
      // 杯身外缘
      ctx.fillStyle = '#dde5dc';
      ctx.beginPath();
      ctx.arc(cx, cy, 42, 0, TAU);
      ctx.fill();
      // 釉面内圈
      ctx.fillStyle = '#9bb8a8';
      ctx.beginPath();
      ctx.arc(cx, cy, 36, 0, TAU);
      ctx.fill();
      // 温热抹茶色茶汤
      const tea = ctx.createRadialGradient(cx - 8, cy - 8, 4, cx, cy, 31);
      tea.addColorStop(0, '#a3be68');
      tea.addColorStop(0.7, '#6f8f42');
      tea.addColorStop(1, '#4d662d');
      ctx.fillStyle = tea;
      ctx.beginPath();
      ctx.arc(cx, cy, 31, 0, TAU);
      ctx.fill();
      // 茶面反光
      ctx.strokeStyle = 'rgba(255, 255, 240, 0.35)';
      ctx.lineWidth = 3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, 22, -2.5, -1.5);
      ctx.stroke();
      ctx.restore();

      // 左侧小酱油碟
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
      // 右侧竹制小葱花碟 + 调味罐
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
      // 迷你翠绿葱花圈
      const scallionPos = [
        [-9, -7],
        [7, -9],
        [-2, 4],
        [10, 6],
        [-11, 8],
        [2, -2],
        [-5, -13],
      ];
      for (const [dx, dy] of scallionPos) {
        ctx.strokeStyle = '#79c462';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.arc(rx + dx, ry + dy, 4.5, 0, TAU);
        ctx.stroke();
      }
      ctx.restore();

      // 右侧白色磨砂盐罐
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

  /**
   * 左上角「下一道菜」预览小圆木托盘
   */
  private drawPreviewTray(ctx: CanvasRenderingContext2D, foodId: FoodId, time: number): void {
    const { x, y, r } = WORLD.previewTray;
    const recipe = FOOD_RECIPES[foodId];
    const pulse = 1 + Math.sin(time * 3.5) * 0.04;

    ctx.save();
    // 左侧标签
    ctx.fillStyle = 'rgba(255, 241, 218, 0.72)';
    ctx.font = '700 11px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText('下道', x - r - 6, y - 6);
    ctx.fillStyle = 'rgba(255, 224, 178, 0.5)';
    ctx.font = '600 10px "PingFang SC", sans-serif';
    ctx.fillText('待切', x - r - 6, y + 7);

    // 托盘阴影
    ctx.fillStyle = 'rgba(18, 8, 4, 0.38)';
    ctx.beginPath();
    ctx.arc(x + 2, y + 4, r, 0, TAU);
    ctx.fill();

    // 圆木托盘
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

    // 迷你 Q 弹食材缩略图标
    ctx.translate(x, y);
    ctx.scale(pulse, pulse);
    ctx.fillStyle = recipe.palette.outer;
    if (recipe.isOctopus) {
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
    } else if (recipe.id === 'salmon' || recipe.id === 'tamago' || recipe.id === 'shrimp') {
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
      ctx.beginPath();
      ctx.arc(0, 0, 12, 0, TAU);
      ctx.fill();
      if (recipe.id === 'matcha_pudding') {
        ctx.fillStyle = '#6b3b1e';
        ctx.beginPath();
        ctx.arc(0, -2, 7, 0, TAU);
        ctx.fill();
      }
    }
    // 迷你高光
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.ellipse(-4, -5, 4, 2, -0.5, 0, TAU);
    ctx.fill();

    // 食材名字小提示
    ctx.scale(1 / pulse, 1 / pulse);
    ctx.fillStyle = 'rgba(255, 245, 226, 0.85)';
    ctx.font = '600 11px "PingFang SC", "Hiragino Sans GB", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(recipe.name, r + 9, 0);
    ctx.restore();
  }

  /**
   * 右上角日式白瓷出餐长盘（承接飞入的切块战利品）
   */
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

    // 投影
    ctx.fillStyle = 'rgba(18, 8, 4, 0.38)';
    ctx.beginPath();
    ctx.roundRect(-w * 0.5 + 3, -h * 0.5 + 6, w, h, h * 0.45);
    ctx.fill();

    // 白瓷外盘
    const pGrad = ctx.createLinearGradient(0, -h * 0.5, 0, h * 0.5);
    pGrad.addColorStop(0, '#ffffff');
    pGrad.addColorStop(0.65, '#f2ede4');
    pGrad.addColorStop(1, '#ddd4c4');
    ctx.fillStyle = pGrad;
    ctx.beginPath();
    ctx.roundRect(-w * 0.5, -h * 0.5, w, h, h * 0.45);
    ctx.fill();

    // 青瓷/金色细边
    ctx.strokeStyle = feverActive
      ? `rgba(255, 196, 48, ${(0.7 + Math.sin(time * 10) * 0.25).toFixed(2)})`
      : '#9eb8ad';
    ctx.lineWidth = feverActive ? 2.4 : 1.6;
    ctx.beginPath();
    ctx.roundRect(-w * 0.5 + 4, -h * 0.5 + 4, w - 8, h - 8, (h - 8) * 0.44);
    ctx.stroke();

    // 内凹浅影
    ctx.fillStyle = 'rgba(196, 186, 170, 0.28)';
    ctx.beginPath();
    ctx.roundRect(-w * 0.5 + 10, -h * 0.5 + 9, w - 20, h - 18, (h - 18) * 0.44);
    ctx.fill();

    // 底部一小片紫苏叶装饰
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

  /**
   * 助手推菜进入的圆木托盘底
   */
  private drawDeliveryTray(ctx: CanvasRenderingContext2D, hand: DeliveryHand): void {
    const p = hand.progress;
    // 前半程伸入，后半程轻快缩回
    const reach = p < 0.48 ? easeOutCubic(p / 0.48) : 1 - easeInOutCubic((p - 0.48) / 0.52);
    if (reach <= 0.01) return;

    const startX =
      hand.fromSide === 'left'
        ? -78
        : hand.fromSide === 'right'
          ? WORLD.width + 78
          : hand.targetX;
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
    ctx.fillStyle = 'rgba(28, 15, 7, 0.28)';
    ctx.beginPath();
    ctx.ellipse(3, 6, 44, 34, 0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#c7965c';
    ctx.strokeStyle = '#8c6030';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.ellipse(0, 0, 43, 33, 0, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 助手白袖口圆润小手（增强“一直有人递来菜”的生动代入感）
   */
  private drawDeliveryHandFingers(ctx: CanvasRenderingContext2D, hand: DeliveryHand): void {
    const p = hand.progress;
    const reach = p < 0.48 ? easeOutCubic(p / 0.48) : 1 - easeInOutCubic((p - 0.48) / 0.52);
    if (reach <= 0.01) return;

    const startX =
      hand.fromSide === 'left'
        ? -78
        : hand.fromSide === 'right'
          ? WORLD.width + 78
          : hand.targetX;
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

    // 厨师白袖口与前臂
    ctx.fillStyle = 'rgba(20, 10, 4, 0.25)';
    ctx.beginPath();
    ctx.roundRect(-140, -16, 98, 42, 16);
    ctx.fill();

    ctx.fillStyle = '#faf5eb';
    ctx.strokeStyle = '#d6cab6';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-142, -20, 96, 40, 16);
    ctx.fill();
    ctx.stroke();

    // 袖口蓝灰滚边
    ctx.fillStyle = '#5c7c89';
    ctx.fillRect(-56, -19, 8, 38);

    // 温暖圆润小手与大拇指
    ctx.fillStyle = '#ffd5b8';
    ctx.strokeStyle = '#d99e79';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-48, -14, 24, 28, 12);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(-28, -9, 10, 6.5, 0.2, 0, TAU);
    ctx.ellipse(-28, 9, 10, 6.5, -0.2, 0, TAU);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 食材下方极简耐心弧线 + 切刀进度点
   */
  private drawDishIndicators(ctx: CanvasRenderingContext2D, state: RenderState): void {
    for (const piece of state.pieces) {
      if (!piece.isMainBody || piece.serving || piece.removing || piece.isTitleDemo) continue;
      const group = state.groups.get(piece.groupId);
      if (!group || group.state === 'served') continue;

      const recipe = FOOD_RECIPES[piece.recipeId];

      // 炸弹河豚警示虚线圈
      if (recipe.isHazard) {
        const pulse = 1 + Math.sin(state.time * 11) * 0.08;
        const r = (recipe.rx + 18) * pulse;
        ctx.save();
        ctx.translate(piece.x, piece.y + 4);
        ctx.rotate(state.time * (state.feverActive ? 2.4 : 0.9));
        ctx.strokeStyle = state.feverActive
          ? 'rgba(255, 196, 36, 0.9)'
          : 'rgba(229, 57, 53, 0.78)';
        ctx.lineWidth = 3;
        ctx.setLineDash([8, 6]);
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();

        // 极简文字提示（带暖白描边 + 水平防裁切）
        const labelX = clamp(piece.x, WORLD.board.x + 48, WORLD.board.x + WORLD.board.w - 48);
        const labelY = Math.max(WORLD.board.y + 18, piece.y - recipe.ry - 20);
        ctx.save();
        ctx.font = '900 12.5px "PingFang SC", "Hiragino Sans GB", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3.5;
        ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(255, 249, 236, 0.92)';
        const label = state.feverActive ? '★ 切爆加分!' : '✕ 别切!';
        ctx.strokeText(label, labelX, labelY);
        ctx.fillStyle = state.feverActive ? '#b86800' : '#c62828';
        ctx.fillText(label, labelX, labelY);
        ctx.restore();
        continue;
      }

      if (group.isBoss) continue;

      // 经典模式耐心进度圈（随当前切块实际尺寸动态缩放，并柔和裁剪在砧板内不探出板边）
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
        ctx.translate(piece.x, piece.y + 4);
        ctx.strokeStyle = 'rgba(130, 92, 48, 0.14)';
        ctx.lineWidth = 3.8;
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, TAU);
        ctx.stroke();

        ctx.strokeStyle =
          ratio > 0.55
            ? 'rgba(89, 165, 102, 0.58)'
            : ratio > 0.32
              ? 'rgba(236, 159, 44, 0.8)'
              : `rgba(229, 68, 56, ${(0.75 + Math.sin(state.time * 16) * 0.25).toFixed(2)})`;
        ctx.lineWidth = urgent ? 5 : 3.8;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, r, -Math.PI * 0.5, -Math.PI * 0.5 + TAU * ratio);
        ctx.stroke();
        ctx.restore();
      }

      // 切刀完成进度小圆点（放在食材下方，干净直觉）
      const totalDots = Math.min(group.requiredCuts, 6);
      const doneDots = Math.min(group.cutsDone, totalDots);
      const dotY = piece.y + Math.max(recipe.ry, 38) + (recipe.isOctopus ? 36 : 24);
      if (dotY < WORLD.board.y + WORLD.board.h - 14) {
        const gap = 11;
        const startX = piece.x - ((totalDots - 1) * gap) * 0.5;
        ctx.save();
        for (let i = 0; i < totalDots; i++) {
          const dx = startX + i * gap;
          const filled = i < doneDots;
          ctx.fillStyle = filled ? '#52b788' : 'rgba(124, 88, 48, 0.25)';
          ctx.beginPath();
          ctx.arc(dx, dotY, filled ? 4.2 : 3.2, 0, TAU);
          ctx.fill();
          if (filled) {
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.2;
            ctx.stroke();
          }
        }
        ctx.restore();
      }
    }
  }

  /**
   * 绘制章鱼多节 Q 弹带吸盘触手（含投影、2.5D 厚度、吸盘、湿润高光与雪白圆切面）
   */
  private drawTentacle(ctx: CanvasRenderingContext2D, t: Tentacle): void {
    const nodes = t.nodes;
    if (nodes.length < 2 || t.alpha <= 0.01) return;

    const liftY = -t.z * 0.72;
    const shadowOffX = 4 + t.z * 0.22;
    const shadowOffY = 8 + t.z * 0.34;
    const thick = 6;

    ctx.save();
    ctx.globalAlpha = t.alpha;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const strokeTapered = (
      ox: number,
      oy: number,
      color: string,
      radiusScale = 1
    ) => {
      ctx.strokeStyle = color;
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        ctx.lineWidth = (a.radius + b.radius) * radiusScale;
        ctx.beginPath();
        ctx.moveTo(a.x + ox, a.y + oy);
        ctx.lineTo(b.x + ox, b.y + oy);
        ctx.stroke();
      }
    };

    // 1. 落地柔和阴影
    strokeTapered(
      shadowOffX,
      shadowOffY,
      `rgba(62, 36, 16, ${(0.22 * clamp(1 - t.z / 260, 0.3, 1)).toFixed(3)})`,
      1.02
    );

    // 2. 2.5D 底部厚度侧壁
    strokeTapered(0, liftY + thick, t.colorDark, 1.0);

    // 3. 主体 Q 弹粉珊瑚肉管
    strokeTapered(0, liftY, t.color, 0.98);

    // 4. 淡粉可爱小吸盘圆点（沿触手外沿排列）
    for (let i = 1; i < nodes.length - 1; i++) {
      const prev = nodes[i - 1];
      const cur = nodes[i];
      const dx = cur.x - prev.x;
      const dy = cur.y - prev.y;
      const len = Math.hypot(dx, dy) || 1;
      const side = t.id % 2 === 0 ? 1 : -1;
      const nx = (-dy / len) * side;
      const ny = (dx / len) * side;
      const sr = Math.max(2.1, cur.radius * 0.36);

      ctx.fillStyle = '#ffd9d6';
      ctx.beginPath();
      ctx.arc(cur.x + nx * cur.radius * 0.62, cur.y + liftY + ny * cur.radius * 0.62 + 1.2, sr, 0, TAU);
      ctx.fill();
      ctx.fillStyle = '#f29b99';
      ctx.beginPath();
      ctx.arc(cur.x + nx * cur.radius * 0.62, cur.y + liftY + ny * cur.radius * 0.62 + 1.2, sr * 0.45, 0, TAU);
      ctx.fill();
    }

    // 5. 顶部水润弯月高光丝
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.42)';
    for (let i = 0; i < nodes.length - 1; i++) {
      const a = nodes[i];
      const b = nodes[i + 1];
      ctx.lineWidth = Math.max(1.4, (a.radius + b.radius) * 0.22);
      ctx.beginPath();
      ctx.moveTo(a.x - a.radius * 0.22, a.y + liftY - a.radius * 0.3);
      ctx.lineTo(b.x - b.radius * 0.22, b.y + liftY - b.radius * 0.3);
      ctx.stroke();
    }

    // 6. 切断口雪白 Q 弹圆切面！
    const drawCutCap = (node: { x: number; y: number; radius: number }) => {
      ctx.fillStyle = t.colorDark;
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY + 1, node.radius * 0.96, 0, TAU);
      ctx.fill();
      ctx.fillStyle = t.innerColor;
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY, node.radius * 0.78, 0, TAU);
      ctx.fill();
      ctx.fillStyle = 'rgba(255, 196, 196, 0.65)';
      ctx.beginPath();
      ctx.arc(node.x, node.y + liftY, node.radius * 0.32, 0, TAU);
      ctx.fill();
    };
    if (t.cutStart) drawCutCap(nodes[0]);
    if (t.cutEnd) drawCutCap(nodes[nodes.length - 1]);

    ctx.restore();
  }

  /**
   * 5 层立体软体食材渲染：
   * ① 动态高度接触阴影 → ② 2.5D 外皮侧壁与真实切口剖面 → ③ 顶面渐变与锁定 UV 程序纹理
   * → ④ 表情/皇冠/河豚尖刺 → ⑤ 果冻镜面高光与切击闪白
   */
  private drawSlicePiece(
    ctx: CanvasRenderingContext2D,
    piece: SlicePiece,
    _group: DishGroup | undefined,
    state: RenderState
  ): void {
    if (piece.alpha <= 0.01) return;
    const recipe = FOOD_RECIPES[piece.recipeId];
    const pal = recipe.palette;
    const pts = getDeformedPoints(piece, this.scratchPts);
    const verts = piece.vertices;
    const n = pts.length;

    const liftY = -piece.z * 0.78;
    const scaleBoost = piece.serving
      ? 1 - piece.serveT * 0.56
      : 1 + piece.z * 0.0014;
    const shadowBlurScale = clamp(1 - piece.z / 300, 0.28, 1);
    const shadowOffX = 4 + piece.z * 0.22;
    const shadowOffY = piece.thickness + 6 + piece.z * 0.36;
    const thick = piece.thickness;

    ctx.save();
    ctx.globalAlpha = piece.alpha * (pal.translucent ?? 1);

    // ① 柔和接触投影（世界坐标系方向固定，不随旋转乱歪）
    ctx.save();
    ctx.translate(piece.x + shadowOffX, piece.y + shadowOffY);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost * (1 + piece.z * 0.0008), scaleBoost * (1 + piece.z * 0.0008));
    traceSoftPolygonPath(ctx, pts, verts);
    ctx.fillStyle = `rgba(54, 30, 12, ${(0.25 * shadowBlurScale).toFixed(3)})`;
    ctx.fill();
    ctx.restore();

    // 河豚外圈尖刺（画在主体后方）
    if (recipe.id === 'puffer_bomb' && !piece.hasBeenCut) {
      this.drawPufferSpikes(ctx, piece, liftY, scaleBoost, state.time, state.feverActive);
    }

    // 鲜甜大虎虾尾部扇形虾尾（完整或靠近尾部的切块显示）
    if (recipe.id === 'shrimp') {
      this.drawShrimpTailIfVisible(ctx, piece, liftY, scaleBoost);
    }

    // ② 2.5D 立体底部侧壁（世界向下偏移 thick）
    ctx.save();
    ctx.translate(piece.x, piece.y + liftY);
    ctx.scale(scaleBoost, scaleBoost);

    // 把局部顶点转到已旋转坐标系，以便侧壁始终朝“正下方”垂直挤出（俯视最真实的 2.5D！）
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

    // 外皮底厚层
    traceSoftPolygonPath(ctx, rotPts, verts, 0, thick);
    ctx.fillStyle = pal.side;
    ctx.fill();

    // 填补左右极端轮廓的垂直连接带
    for (let i = 0; i < n; i++) {
      const a = rotPts[i];
      const b = rotPts[(i + 1) % n];
      // 仅对朝向屏幕下方的边绘制立体侧壁（正面积逆时针多边形中 b.x < a.x 为底边）
      if (b.x - a.x > 0.2 && !verts[i].isCut) continue;
      if (verts[i].isCut) continue;
      ctx.fillStyle = pal.side;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.lineTo(b.x, b.y + thick);
      ctx.lineTo(a.x, a.y + thick);
      ctx.closePath();
      ctx.fill();
    }

    // 合并连续共线的 isCut 边段，避免细分切口边重复绘制草莓大福夹心或产生竖接缝！
    const cutRuns = this.collectCutEdgeRuns(rotPts, verts);
    const rotTexX = piece.texOriginX * cosA - piece.texOriginY * sinA;
    const rotTexY = piece.texOriginX * sinA + piece.texOriginY * cosA;
    for (const run of cutRuns) {
      const first = run[0];
      const last = run[run.length - 1];
      const dx = last.x - first.x;
      const dy = last.y - first.y;
      if (dx <= 0.8) {
        this.drawCutWallFace(ctx, run, thick, recipe.id, recipe.rx, rotTexX, rotTexY, pal);
      } else if (Math.abs(dy) > 1) {
        ctx.strokeStyle = pal.inner;
        ctx.lineWidth = 3.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(run[0].x, run[0].y);
        for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x, run[k].y);
        ctx.stroke();
      }
    }

    // ③ 顶面主体填充 + 专属程序化材质（严格锁定 texOriginX/Y！）
    ctx.save();
    ctx.rotate(piece.angle);
    traceSoftPolygonPath(ctx, pts, verts);
    ctx.save();
    ctx.clip();

    // 顶面基础水润径向渐变（跟随原始食材中心偏移）
    const tx = piece.texOriginX;
    const ty = piece.texOriginY;
    const gradR = Math.max(recipe.rx, recipe.ry) * 1.25;
    const bodyGrad = ctx.createRadialGradient(
      tx - recipe.rx * 0.28,
      ty - recipe.ry * 0.3,
      gradR * 0.08,
      tx,
      ty,
      gradR
    );
    bodyGrad.addColorStop(0, state.feverActive && recipe.isHazard ? '#fff3a1' : pal.outerLight);
    bodyGrad.addColorStop(0.58, state.feverActive && recipe.isHazard ? '#ffbe2e' : pal.outer);
    bodyGrad.addColorStop(1, state.feverActive && recipe.isHazard ? '#cc7700' : pal.outerDark);
    ctx.fillStyle = bodyGrad;
    ctx.fillRect(tx - gradR * 1.4, ty - gradR * 1.4, gradR * 2.8, gradR * 2.8);

    // 专属食材表面纹理（三文鱼脂肪纹、西瓜瓜瓤、抹茶焦糖、大福草莓晕、豆腐葱花等）
    this.drawRecipeSurfaceTexture(ctx, recipe.id, tx, ty, recipe.rx, recipe.ry, piece.hasBeenCut);

    // 切口边缘内侧湿润高光 & 夹心溢色（按合并后的完整切口段绘制，严丝合缝！）
    const localCutRuns = this.collectCutEdgeRuns(pts, verts);
    for (const run of localCutRuns) {
      const a = run[0];
      const b = run[run.length - 1];
      ctx.strokeStyle = pal.inner;
      ctx.lineWidth = recipe.id === 'daifuku' ? 7.5 : 5;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      ctx.moveTo(run[0].x, run[0].y);
      for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x, run[k].y);
      ctx.stroke();

      if (recipe.id === 'daifuku') {
        // 仅在靠近原始大福中心的单一位置露出鲜红草莓心（不再重复出现多个）
        const segDx = b.x - a.x;
        const segDy = b.y - a.y;
        const segLen = Math.hypot(segDx, segDy) || 1;
        const tProj = clamp(((tx - a.x) * segDx + (ty - a.y) * segDy) / (segLen * segLen), 0.15, 0.85);
        const cx = a.x + segDx * tProj;
        const cy = a.y + segDy * tProj;
        const perpDist = Math.hypot(tx - cx, ty - cy);
        if (perpDist < recipe.rx * 0.55) {
          const span = Math.sqrt(Math.max(0, (recipe.rx * 0.42) ** 2 - perpDist ** 2));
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
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(run[0].x, run[0].y);
      for (let k = 1; k < run.length; k++) ctx.lineTo(run[k].x, run[k].y);
      ctx.stroke();
    }

    // ⑤ 果冻级湿润镜面高光（跟随原始高光区 + 半透明内发光）
    if (pal.translucent) {
      // 半透明果冻/布丁内部底部折射焦散亮弧
      ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
      ctx.beginPath();
      ctx.ellipse(tx + recipe.rx * 0.16, ty + recipe.ry * 0.34, recipe.rx * 0.45, recipe.ry * 0.18, -0.2, 0, TAU);
      ctx.fill();
    }
    ctx.fillStyle = hexToRgba(pal.specular, pal.translucent ? 0.64 : 0.44);
    ctx.beginPath();
    ctx.ellipse(
      tx - recipe.rx * 0.28,
      ty - recipe.ry * 0.34,
      recipe.rx * 0.26,
      recipe.ry * 0.13,
      -0.48,
      0,
      TAU
    );
    ctx.fill();
    ctx.fillStyle = hexToRgba(pal.specular, pal.translucent ? 0.52 : 0.34);
    ctx.beginPath();
    ctx.arc(tx - recipe.rx * 0.04, ty - recipe.ry * 0.46, Math.max(2.6, recipe.rx * 0.065), 0, TAU);
    ctx.fill();

    // ④ 章鱼 / 河豚可爱动态表情（严格位于原始头部坐标，切开后大块保留萌眼！）
    if ((recipe.isOctopus || recipe.isHazard) && piece.generation <= 1) {
      this.drawCuteFace(ctx, piece, recipe.isBoss ?? false, recipe.isHazard ?? false, state);
    }

    // 刚被切开瞬间的清脆白闪
    if (piece.flash > 0.02) {
      ctx.fillStyle = `rgba(255, 255, 255, ${(piece.flash * 0.58).toFixed(3)})`;
      ctx.fillRect(tx - gradR * 1.5, ty - gradR * 1.5, gradR * 3, gradR * 3);
    }

    ctx.restore(); // end clip

    // 精致外轮廓柔光描边 + 暖色边缘线（让每个食材都像手绘软胶一样清晰立体！）
    traceSoftPolygonPath(ctx, pts, verts);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    traceSoftPolygonPath(ctx, pts, verts);
    ctx.strokeStyle = hexToRgba(pal.outerDark, 0.48);
    ctx.lineWidth = 1.4;
    ctx.stroke();

    // BOSS 章鱼王头顶小金冠！
    if (recipe.isBoss && piece.isMainBody && !piece.hasBeenCut) {
      this.drawBossCrown(ctx, tx, ty - recipe.ry * 0.72, state.time);
    }

    ctx.restore(); // end rotate
    ctx.restore(); // end piece translate
    ctx.restore(); // end globalAlpha
  }

  /**
   * 合并多边形中连续且方向接近的 isCut 细分边为一条完整切口折线
   */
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
      // 夹角小于 ~28° 视为同一刀的细分边
      return d1.dx * d2.dx + d1.dy * d2.dy > 0.88;
    };

    const visited = new Array<boolean>(n).fill(false);
    const runs: Vec2[][] = [];

    for (let i = 0; i < n; i++) {
      if (!verts[i].isCut || visited[i]) continue;
      // 回溯到这一刀连续边的起点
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
   * 绘制合并后的完整 2.5D 真实切口剖面立面（草莓大福真实单颗草莓夹心、抹茶布丁焦糖层、玉子烧蛋卷纹、西瓜红瓤）
   */
  private drawCutWallFace(
    ctx: CanvasRenderingContext2D,
    run: readonly Vec2[],
    thick: number,
    recipeId: FoodId,
    origRx: number,
    rotTexX: number,
    rotTexY: number,
    pal: { inner: string; innerEdge: string; innerAccent: string; outerDark: string }
  ): void {
    const a = run[0];
    const b = run[run.length - 1];
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of run) {
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }

    const traceWall = () => {
      ctx.beginPath();
      ctx.moveTo(run[0].x, run[0].y);
      for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].y);
      for (let i = run.length - 1; i >= 0; i--) ctx.lineTo(run[i].x, run[i].y + thick);
      ctx.closePath();
    };

    ctx.save();
    traceWall();
    ctx.fillStyle = pal.inner;
    ctx.fill();
    ctx.clip();

    // 底部柔和环境遮蔽阴影，突出厚度
    const shade = ctx.createLinearGradient(0, minY, 0, maxY + thick);
    shade.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    shade.addColorStop(0.68, 'rgba(0, 0, 0, 0.04)');
    shade.addColorStop(1, 'rgba(40, 18, 8, 0.25)');
    ctx.fillStyle = shade;
    ctx.fill();

    // 食材专属真实剖面分层
    if (recipeId === 'daifuku') {
      // 白糯米外皮包裹 → 按原始中心真实投影的单颗红豆沙 + 鲜红草莓心！
      ctx.fillStyle = '#fff5f2';
      traceWall();
      ctx.fill();

      const segDx = b.x - a.x;
      const segDy = b.y - a.y;
      const segLen = Math.hypot(segDx, segDy) || 1;
      const tProj = clamp(((rotTexX - a.x) * segDx + (rotTexY - a.y) * segDy) / (segLen * segLen), 0, 1);
      const cx = a.x + segDx * tProj;
      const cy = a.y + segDy * tProj + thick * 0.52;
      const perpDist = Math.hypot(rotTexX - cx, rotTexY - (cy - thick * 0.52));

      const beanR = origRx * 0.72;
      if (perpDist < beanR) {
        const bw = Math.sqrt(beanR * beanR - perpDist * perpDist);
        ctx.fillStyle = '#6c343f';
        ctx.beginPath();
        ctx.ellipse(cx, cy, bw, thick * 0.44, 0, 0, TAU);
        ctx.fill();
      }
      const berryR = origRx * 0.48;
      if (perpDist < berryR) {
        const sw = Math.sqrt(berryR * berryR - perpDist * perpDist);
        ctx.fillStyle = '#ff3858';
        ctx.beginPath();
        ctx.ellipse(cx, cy, sw, thick * 0.34, 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#ffd1d9';
        ctx.beginPath();
        ctx.ellipse(cx, cy, sw * 0.38, thick * 0.13, 0, 0, TAU);
        ctx.fill();
      }
    } else if (recipeId === 'matcha_pudding') {
      // 顶部琥珀焦糖层 + 底部宇治抹茶层
      ctx.fillStyle = '#633316';
      ctx.beginPath();
      ctx.moveTo(run[0].x, run[0].y);
      for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].y);
      for (let i = run.length - 1; i >= 0; i--) ctx.lineTo(run[i].x, run[i].y + thick * 0.36);
      ctx.closePath();
      ctx.fill();
    } else if (recipeId === 'tamago') {
      // 日式厚蛋烧层叠蛋卷横纹
      ctx.strokeStyle = 'rgba(186, 114, 22, 0.46)';
      ctx.lineWidth = 1.6;
      for (const ratio of [0.32, 0.64]) {
        ctx.beginPath();
        ctx.moveTo(run[0].x, run[0].y + thick * ratio);
        for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].y + thick * ratio);
        ctx.stroke();
      }
    } else if (recipeId === 'salmon') {
      // 三文鱼切面白色脂肪细纹
      ctx.strokeStyle = 'rgba(255, 244, 236, 0.72)';
      ctx.lineWidth = 1.8;
      const steps = Math.max(2, Math.floor(Math.hypot(b.x - a.x, b.y - a.y) / 18));
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const px = a.x + (b.x - a.x) * t;
        const py = a.y + (b.y - a.y) * t;
        ctx.beginPath();
        ctx.moveTo(px - 3, py);
        ctx.lineTo(px + 3, py + thick);
        ctx.stroke();
      }
    } else if (recipeId === 'watermelon') {
      // 底部翠绿瓜皮 + 清爽白边 + 鲜红瓜瓤
      ctx.fillStyle = '#2d7538';
      ctx.beginPath();
      ctx.moveTo(run[0].x, run[0].y + thick * 0.72);
      for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].y + thick * 0.72);
      for (let i = run.length - 1; i >= 0; i--) ctx.lineTo(run[i].x, run[i].y + thick + 1);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = '#e8f5c8';
      ctx.beginPath();
      ctx.moveTo(run[0].x, run[0].y + thick * 0.56);
      for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].y + thick * 0.56);
      for (let i = run.length - 1; i >= 0; i--) ctx.lineTo(run[i].x, run[i].y + thick * 0.73);
      ctx.closePath();
      ctx.fill();
    } else if (recipeId === 'octopus' || recipeId === 'boss_octopus') {
      // 章鱼粉红薄皮包雪白 Q 弹肉芯
      ctx.strokeStyle = pal.innerEdge;
      ctx.lineWidth = 3.4;
      ctx.beginPath();
      ctx.moveTo(run[0].x, run[0].y + thick - 1);
      for (let i = 1; i < run.length; i++) ctx.lineTo(run[i].x, run[i].y + thick - 1);
      ctx.stroke();
    }

    // 剖面边框柔线（无中间细分竖线！）
    ctx.strokeStyle = hexToRgba(pal.innerEdge, 0.52);
    ctx.lineWidth = 1.2;
    traceWall();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 各种食材专属俯视表面纹理（全部以 (tx, ty) 为原始中心绘制）
   */
  private drawRecipeSurfaceTexture(
    ctx: CanvasRenderingContext2D,
    id: FoodId,
    tx: number,
    ty: number,
    rx: number,
    ry: number,
    hasBeenCut: boolean
  ): void {
    switch (id) {
      case 'octopus':
      case 'boss_octopus': {
        // 额头可爱亮色斑点，增强章鱼软胶质感
        ctx.fillStyle = id === 'boss_octopus' ? 'rgba(255, 200, 224, 0.34)' : 'rgba(255, 198, 192, 0.36)';
        ctx.beginPath();
        ctx.ellipse(tx + rx * 0.34, ty - ry * 0.22, rx * 0.14, ry * 0.11, 0.4, 0, TAU);
        ctx.ellipse(tx + rx * 0.16, ty - ry * 0.44, rx * 0.08, ry * 0.07, 0.2, 0, TAU);
        ctx.ellipse(tx - rx * 0.44, ty - ry * 0.08, rx * 0.09, ry * 0.08, -0.3, 0, TAU);
        ctx.fill();
        break;
      }

      case 'strawberry_jelly': {
        // 经典日式果冻花瓣棱纹 + 中心嫩草莓薄片 + 薄荷小叶
        ctx.strokeStyle = 'rgba(255, 232, 240, 0.32)';
        ctx.lineWidth = 2.4;
        for (let i = 0; i < 8; i++) {
          const a = (i / 8) * TAU;
          ctx.beginPath();
          ctx.moveTo(tx + Math.cos(a) * rx * 0.36, ty + Math.sin(a) * ry * 0.36);
          ctx.lineTo(tx + Math.cos(a) * rx * 0.88, ty + Math.sin(a) * ry * 0.88);
          ctx.stroke();
        }
        // 顶面淡奶白奶油小顶圆
        const cap = ctx.createRadialGradient(tx - 4, ty - 6, 2, tx, ty - 2, rx * 0.46);
        cap.addColorStop(0, 'rgba(255, 242, 246, 0.72)');
        cap.addColorStop(0.75, 'rgba(255, 182, 202, 0.42)');
        cap.addColorStop(1, 'rgba(255, 107, 139, 0)');
        ctx.fillStyle = cap;
        ctx.beginPath();
        ctx.arc(tx, ty - 2, rx * 0.48, 0, TAU);
        ctx.fill();

        // 镶在果冻顶的小草莓果肉与绿叶
        ctx.fillStyle = '#4ea854';
        ctx.beginPath();
        ctx.ellipse(tx + 8, ty - 11, 7.5, 4, -0.5, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#e62e53';
        ctx.beginPath();
        ctx.ellipse(tx - 1, ty - 2, 10, 8.5, -0.2, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#ffd6e0';
        for (const [dx, dy] of [
          [-4, -1],
          [2, -3],
          [0, 3],
          [5, 1],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + dx, ty + dy - 2, 1.1, 0, TAU);
          ctx.fill();
        }
        break;
      }

      case 'salmon': {
        // 顶部一窄条银灰鱼皮边
        ctx.fillStyle = '#5e6b73';
        ctx.fillRect(tx - rx - 4, ty - ry - 2, rx * 2 + 8, 8);
        ctx.fillStyle = '#c4d0d6';
        ctx.fillRect(tx - rx - 4, ty - ry + 4.5, rx * 2 + 8, 3);

        // 优雅弧形白色大理石脂肪斜纹
        ctx.strokeStyle = 'rgba(255, 244, 236, 0.78)';
        ctx.lineCap = 'round';
        for (let i = -3; i <= 3; i++) {
          const sx = tx + i * 21;
          ctx.lineWidth = i % 2 === 0 ? 4.4 : 3.2;
          ctx.beginPath();
          ctx.moveTo(sx - 10, ty - ry + 7);
          ctx.quadraticCurveTo(sx + 2, ty, sx + 16, ty + ry + 2);
          ctx.stroke();
        }
        break;
      }

      case 'tofu': {
        // 柔和丝滑豆腐内角边 + 翠绿小葱花 + 一点淡黄姜蓉
        ctx.strokeStyle = 'rgba(220, 206, 180, 0.45)';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.roundRect(tx - rx + 8, ty - ry + 8, rx * 2 - 16, ry * 2 - 16, 6);
        ctx.stroke();

        // 一撮鲜绿葱花圈
        const rings = [
          [-10, -6, 5.2],
          [8, -8, 4.6],
          [2, 5, 5.4],
          [-8, 9, 4.2],
          [12, 4, 4.0],
          [-1, -11, 3.8],
        ];
        for (const [dx, dy, r] of rings) {
          ctx.fillStyle = 'rgba(130, 196, 106, 0.25)';
          ctx.beginPath();
          ctx.arc(tx + dx, ty + dy, r, 0, TAU);
          ctx.fill();
          ctx.strokeStyle = '#58a34b';
          ctx.lineWidth = 2.6;
          ctx.stroke();
        }
        // 微小酱油点缀光泽
        ctx.fillStyle = 'rgba(136, 78, 34, 0.14)';
        ctx.beginPath();
        ctx.ellipse(tx + 1, ty, 19, 13, 0.3, 0, TAU);
        ctx.fill();
        break;
      }

      case 'daifuku': {
        // 顶部柔和粉晕（隐约透出内部草莓）
        const blush = ctx.createRadialGradient(tx, ty, 3, tx, ty, rx * 0.65);
        blush.addColorStop(0, hasBeenCut ? 'rgba(255, 132, 152, 0.42)' : 'rgba(255, 178, 192, 0.36)');
        blush.addColorStop(1, 'rgba(255, 240, 238, 0)');
        ctx.fillStyle = blush;
        ctx.beginPath();
        ctx.arc(tx, ty, rx * 0.68, 0, TAU);
        ctx.fill();

        // 顶部可爱的小草莓尖点缀
        ctx.fillStyle = '#ff4d6a';
        ctx.beginPath();
        ctx.arc(tx, ty - 2, 7.5, 0, TAU);
        ctx.fill();
        ctx.fillStyle = '#4ea854';
        ctx.beginPath();
        ctx.ellipse(tx + 5, ty - 8, 5, 2.5, -0.5, 0, TAU);
        ctx.ellipse(tx - 4, ty - 8, 4.5, 2.2, 0.6, 0, TAU);
        ctx.fill();

        // 细腻糯米粉柔光点
        ctx.fillStyle = 'rgba(255, 255, 255, 0.72)';
        for (const [dx, dy, r] of [
          [-18, 12, 2.2],
          [16, 14, 1.8],
          [-20, -10, 1.6],
          [22, -6, 2.0],
          [8, 22, 1.5],
        ]) {
          ctx.beginPath();
          ctx.arc(tx + dx, ty + dy, r, 0, TAU);
          ctx.fill();
        }
        break;
      }

      case 'tamago': {
        // 玉子烧金黄微烤焦糖横带 + 竹帘压痕
        ctx.fillStyle = 'rgba(196, 118, 22, 0.24)';
        for (let x = -rx + 12; x <= rx - 12; x += 22) {
          ctx.beginPath();
          ctx.roundRect(tx + x - 5, ty - ry + 6, 10, ry * 2 - 12, 4);
          ctx.fill();
        }
        ctx.strokeStyle = 'rgba(166, 92, 12, 0.36)';
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(tx - rx + 6, ty - ry * 0.42);
        ctx.lineTo(tx + rx - 6, ty - ry * 0.42);
        ctx.moveTo(tx - rx + 6, ty + ry * 0.42);
        ctx.lineTo(tx + rx - 6, ty + ry * 0.42);
        ctx.stroke();
        break;
      }

      case 'watermelon': {
        // 俯视厚切圆瓜：深绿虎纹外皮 → 清爽嫩白瓜边 → 鲜红爆汁瓜瓤 → 整齐黑籽！
        ctx.strokeStyle = '#1f5428';
        ctx.lineWidth = 6;
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU;
          ctx.beginPath();
          ctx.moveTo(tx + Math.cos(a) * rx * 0.76, ty + Math.sin(a) * ry * 0.76);
          ctx.lineTo(tx + Math.cos(a) * rx * 1.06, ty + Math.sin(a) * ry * 1.06);
          ctx.stroke();
        }
        // 嫩白瓜皮内圈
        ctx.fillStyle = '#ebf6cf';
        ctx.beginPath();
        ctx.ellipse(tx, ty, rx * 0.84, ry * 0.84, 0, 0, TAU);
        ctx.fill();
        // 水润鲜红瓜瓤
        const flesh = ctx.createRadialGradient(tx - 10, ty - 10, 4, tx, ty, rx * 0.78);
        flesh.addColorStop(0, '#ff707c');
        flesh.addColorStop(0.65, '#ff4757');
        flesh.addColorStop(1, '#d92b3d');
        ctx.fillStyle = flesh;
        ctx.beginPath();
        ctx.ellipse(tx, ty, rx * 0.76, ry * 0.76, 0, 0, TAU);
        ctx.fill();
        // 晶莹瓜籽（放射状排列）
        ctx.fillStyle = '#2c1915';
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * TAU + 0.15;
          const dist = rx * (i % 2 === 0 ? 0.46 : 0.34);
          ctx.save();
          ctx.translate(tx + Math.cos(a) * dist, ty + Math.sin(a) * dist);
          ctx.rotate(a);
          ctx.beginPath();
          ctx.ellipse(0, 0, 4.2, 2.2, 0, 0, TAU);
          ctx.fill();
          ctx.restore();
        }
        break;
      }

      case 'matcha_pudding': {
        // 顶部圆润垂流琥珀焦糖酱（饱满水滴感，不再尖锐像星星！）
        ctx.save();
        ctx.translate(tx, ty - 2);
        const cg = ctx.createRadialGradient(-8, -8, 3, 0, 0, rx * 0.72);
        cg.addColorStop(0, '#9e5826');
        cg.addColorStop(0.6, '#693414');
        cg.addColorStop(1, '#47210b');
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.ellipse(0, 0, rx * 0.58, ry * 0.54, 0, 0, TAU);
        // 几颗圆润融化的垂流焦糖滴
        const drips = [
          [0.3, 0.56, 8.5],
          [1.45, 0.58, 7.5],
          [2.45, 0.55, 9.0],
          [3.6, 0.56, 7.0],
          [4.75, 0.57, 8.0],
          [5.6, 0.55, 6.8],
        ];
        for (const [ang, distK, dr] of drips) {
          const dx = Math.cos(ang) * rx * distK;
          const dy = Math.sin(ang) * ry * distK;
          ctx.moveTo(dx + dr, dy);
          ctx.arc(dx, dy, dr, 0, TAU);
        }
        ctx.fill();
        // 焦糖水润镜面反光
        ctx.fillStyle = 'rgba(255, 232, 198, 0.44)';
        ctx.beginPath();
        ctx.ellipse(-10, -10, 11, 5, -0.45, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255, 240, 214, 0.35)';
        ctx.beginPath();
        ctx.arc(5, -14, 3, 0, TAU);
        ctx.fill();
        ctx.restore();
        break;
      }

      case 'shrimp': {
        // 红白相间鲜甜虎虾环纹
        ctx.fillStyle = '#fff5eb';
        for (let i = -2; i <= 2; i++) {
          const sx = tx + i * 24;
          ctx.beginPath();
          ctx.ellipse(sx, ty, 7.5, ry * 1.12, 0.16, 0, TAU);
          ctx.fill();
        }
        ctx.strokeStyle = 'rgba(184, 52, 22, 0.32)';
        ctx.lineWidth = 2;
        for (let i = -2; i <= 2; i++) {
          const sx = tx + i * 24 + 10;
          ctx.beginPath();
          ctx.moveTo(sx - 5, ty - ry);
          ctx.quadraticCurveTo(sx + 4, ty, sx - 2, ty + ry);
          ctx.stroke();
        }
        break;
      }

      case 'puffer_bomb': {
        // 河豚暖棕斑点肚纹
        ctx.fillStyle = 'rgba(128, 68, 18, 0.25)';
        ctx.beginPath();
        ctx.ellipse(tx - 16, ty - 16, 8, 5, -0.4, 0, TAU);
        ctx.ellipse(tx + 17, ty - 14, 7, 5, 0.3, 0, TAU);
        ctx.ellipse(tx, ty - 23, 6, 4, 0, 0, TAU);
        ctx.fill();
        break;
      }
    }
  }

  /**
   * 章鱼 & 河豚动态萌表情（眼睛会偷看玩家手指！）
   */
  private drawCuteFace(
    ctx: CanvasRenderingContext2D,
    piece: SlicePiece,
    isBoss: boolean,
    isHazard: boolean,
    state: RenderState
  ): void {
    const tx = piece.texOriginX;
    const ty = piece.texOriginY + (isHazard ? 2 : piece.isTitleDemo ? 2 : 4);
    const s = isBoss ? 1.38 : piece.isTitleDemo ? 1.2 : 1;
    const eyeGap = (isHazard ? 13 : 14) * s;
    const eyeR = (isHazard ? 5.2 : 6.0) * s;

    // 计算眼球看向玩家手指的轻微偏移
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
      const amt = Math.min(2.3 * s, len * 0.025);
      lookX = (lx / len) * amt;
      lookY = (ly / len) * amt;
    }

    ctx.save();
    // 腮红
    if (!isHazard) {
      ctx.fillStyle = isBoss ? 'rgba(255, 224, 130, 0.45)' : 'rgba(255, 214, 214, 0.55)';
      ctx.beginPath();
      ctx.ellipse(tx - eyeGap - 6 * s, ty + 8 * s, 6.2 * s, 3.6 * s, 0, 0, TAU);
      ctx.ellipse(tx + eyeGap + 6 * s, ty + 8 * s, 6.2 * s, 3.6 * s, 0, 0, TAU);
      ctx.fill();
    }

    const isBlinking = piece.blinkTimer < 0 && piece.mood === 'happy';

    for (const side of [-1, 1]) {
      const ex = tx + side * eyeGap;
      const ey = ty;
      if (piece.mood === 'ouch') {
        // 被切瞬间可爱的 > < 紧闭眼！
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
        // 晕乎乎小叉眼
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
        // 眼白
        ctx.fillStyle = '#fffaf6';
        ctx.beginPath();
        ctx.arc(ex, ey, eyeR * (piece.mood === 'nervous' ? 1.15 : 1), 0, TAU);
        ctx.fill();
        // 黑瞳孔
        ctx.fillStyle = '#261410';
        ctx.beginPath();
        ctx.arc(ex + lookX, ey + lookY, eyeR * (piece.mood === 'nervous' ? 0.56 : 0.7), 0, TAU);
        ctx.fill();
        // 眼神高光
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(ex + lookX - 1.6 * s, ey + lookY - 1.8 * s, eyeR * 0.28, 0, TAU);
        ctx.fill();
      }

      // 愤怒粗眉（河豚 & BOSS）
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

    // 小嘴巴
    ctx.strokeStyle = '#3b1914';
    ctx.fillStyle = '#8c2828';
    ctx.lineWidth = 2.2 * s;
    ctx.lineCap = 'round';
    if (piece.mood === 'ouch' || piece.mood === 'nervous') {
      ctx.beginPath();
      ctx.ellipse(tx, ty + 10.5 * s, 4.2 * s, 5 * s, 0, 0, TAU);
      ctx.fill();
      ctx.stroke();
    } else if (isHazard) {
      ctx.beginPath();
      ctx.arc(tx, ty + 14 * s, 5.5 * s, Math.PI + 0.4, -0.4);
      ctx.stroke();
    } else {
      // 章鱼可爱嘟嘟小嘴 `o` / `w`
      ctx.beginPath();
      ctx.arc(tx, ty + 9.5 * s, 3.6 * s, 0, TAU);
      ctx.fillStyle = '#c43b42';
      ctx.fill();
    }
    ctx.restore();
  }

  private drawBossCrown(ctx: CanvasRenderingContext2D, x: number, y: number, time: number): void {
    const bob = Math.sin(time * 5) * 2.5;
    ctx.save();
    ctx.translate(x, y + bob);
    ctx.rotate(Math.sin(time * 3) * 0.08);
    ctx.fillStyle = 'rgba(40, 14, 10, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, 12, 18, 5, 0, 0, TAU);
    ctx.fill();

    const grad = ctx.createLinearGradient(0, -14, 0, 10);
    grad.addColorStop(0, '#fff3a1');
    grad.addColorStop(0.5, '#ffd147');
    grad.addColorStop(1, '#d98b12');
    ctx.fillStyle = grad;
    ctx.strokeStyle = '#8f5505';
    ctx.lineWidth = 2;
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
    ctx.stroke();

    // 皇冠宝石
    ctx.fillStyle = '#ff4d6d';
    ctx.beginPath();
    ctx.arc(0, 2, 3.6, 0, TAU);
    ctx.fill();
    ctx.restore();
  }

  private drawPufferSpikes(
    ctx: CanvasRenderingContext2D,
    piece: SlicePiece,
    liftY: number,
    scaleBoost: number,
    time: number,
    feverActive: boolean
  ): void {
    const spikes = 12;
    const baseR = piece.boundRadius * 0.88;
    const tipR = piece.boundRadius + 10 + Math.sin(time * 12) * 2;
    ctx.save();
    ctx.translate(piece.x, piece.y + liftY);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost, scaleBoost);
    ctx.fillStyle = feverActive ? '#ffd95a' : '#b86f24';
    ctx.strokeStyle = feverActive ? '#a66900' : '#6e3c0c';
    ctx.lineWidth = 1.4;
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * TAU;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a - 0.14) * baseR, Math.sin(a - 0.14) * baseR);
      ctx.lineTo(Math.cos(a) * tipR, Math.sin(a) * tipR);
      ctx.lineTo(Math.cos(a + 0.14) * baseR, Math.sin(a + 0.14) * baseR);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
  }

  private drawShrimpTailIfVisible(
    ctx: CanvasRenderingContext2D,
    piece: SlicePiece,
    liftY: number,
    scaleBoost: number
  ): void {
    // 只有包含原始右端尾部的切块才画扇形虾尾
    const tailAnchorX = piece.texOriginX + 64;
    let hasRightEnd = false;
    for (const v of piece.vertices) {
      if (v.x > tailAnchorX - 18) {
        hasRightEnd = true;
        break;
      }
    }
    if (!hasRightEnd) return;

    ctx.save();
    ctx.translate(piece.x, piece.y + liftY);
    ctx.rotate(piece.angle);
    ctx.scale(scaleBoost, scaleBoost);
    ctx.translate(tailAnchorX - 4, piece.texOriginY);

    ctx.fillStyle = '#e84a27';
    ctx.strokeStyle = '#a82d14';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(0, -5);
    ctx.quadraticCurveTo(18, -22, 26, -12);
    ctx.quadraticCurveTo(18, -2, 6, 0);
    ctx.quadraticCurveTo(18, 2, 26, 12);
    ctx.quadraticCurveTo(18, 22, 0, 5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  /**
   * 柔和发光的厨师推荐虚线（精准切过可触发「完美刀工！」；标题页附带滑动引导光点）
   */
  private drawGuideLines(ctx: CanvasRenderingContext2D, piece: SlicePiece, state: RenderState): void {
    const recipe = FOOD_RECIPES[piece.recipeId];
    if (recipe.guides.length === 0 || piece.generation > 1) return;
    if (!piece.isMainBody) return;

    const liftY = -piece.z * 0.78;

    ctx.save();
    ctx.translate(piece.x, piece.y + liftY);
    ctx.rotate(piece.angle);

    // 标题页：柔和发光的斜切虚线（巧妙避开小章鱼水汪汪的大眼睛！）+ 往复滑动引导光点
    if (piece.isTitleDemo) {
      const ax = -94;
      const ay = 52;
      const bx = 94;
      const by = -4;
      const alpha = 0.62 + Math.sin(state.time * 4) * 0.24;

      ctx.strokeStyle = 'rgba(58, 30, 12, 0.24)';
      ctx.lineWidth = 5.5;
      ctx.lineCap = 'round';
      ctx.setLineDash([9, 9]);
      ctx.lineDashOffset = -state.time * 28;
      ctx.beginPath();
      ctx.moveTo(ax, ay + 1.5);
      ctx.lineTo(bx, by + 1.5);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 250, 226, ${alpha.toFixed(3)})`;
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);

      // 滑动光点 + 璀璨尾迹
      const cycle = (state.time * 0.78) % 1;
      const t = easeInOutCubic(clamp(cycle / 0.72, 0, 1));
      const fade = cycle < 0.72 ? Math.sin((cycle / 0.72) * Math.PI) : 0;
      if (fade > 0.02) {
        const px = ax + (bx - ax) * t;
        const py = ay + (by - ay) * t;
        const tx = ax + (bx - ax) * Math.max(0, t - 0.28);
        const ty = ay + (by - ay) * Math.max(0, t - 0.28);

        const tg = ctx.createLinearGradient(tx, ty, px, py);
        tg.addColorStop(0, 'rgba(255, 255, 255, 0)');
        tg.addColorStop(1, `rgba(255, 248, 210, ${(fade * 0.95).toFixed(3)})`);
        ctx.strokeStyle = tg;
        ctx.lineWidth = 9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(px, py);
        ctx.stroke();

        ctx.fillStyle = `rgba(255, 255, 255, ${fade.toFixed(3)})`;
        ctx.shadowColor = 'rgba(255, 214, 102, 0.95)';
        ctx.shadowBlur = 14;
        ctx.beginPath();
        ctx.arc(px, py, 8, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
      return;
    }

    // 正常游玩：仅展示落在当前切块内部的柔和推荐虚线（绝不悬空画到空气里！）
    const pulse = 0.42 + Math.sin(state.time * 4.5 + piece.id) * 0.2;
    const guidesToShow = recipe.id === 'salmon' || recipe.id === 'tamago' ? recipe.guides.length : 1;
    let shown = 0;

    // 切开后的切块把虚线柔和裁剪在当前切块多边形轮廓内
    if (piece.hasBeenCut) {
      const pts = getDeformedPoints(piece, this.scratchPts);
      traceSoftPolygonPath(ctx, pts, piece.vertices);
      ctx.clip();
    }

    for (let i = 0; i < recipe.guides.length && shown < guidesToShow; i++) {
      if (piece.guideHitFlags[i]) continue;
      const g = recipe.guides[i];
      const ax = piece.texOriginX + g.ax * recipe.rx * 1.12;
      const ay = piece.texOriginY + g.ay * recipe.ry * 1.12;
      const bx = piece.texOriginX + g.bx * recipe.rx * 1.12;
      const by = piece.texOriginY + g.by * recipe.ry * 1.12;

      // 若已切过且虚线中点距离当前切块质心过远，直接跳过
      if (piece.hasBeenCut) {
        const mx = (ax + bx) * 0.5;
        const my = (ay + by) * 0.5;
        if (Math.hypot(mx, my) > piece.boundRadius * 0.72) continue;
      }

      ctx.strokeStyle = `rgba(48, 28, 14, ${(pulse * 0.35).toFixed(3)})`;
      ctx.lineWidth = 4.2;
      ctx.lineCap = 'round';
      ctx.setLineDash([6, 6]);
      ctx.lineDashOffset = -state.time * 16;
      ctx.beginPath();
      ctx.moveTo(ax, ay + 1);
      ctx.lineTo(bx, by + 1);
      ctx.stroke();

      ctx.strokeStyle = `rgba(255, 250, 232, ${(pulse + 0.16).toFixed(3)})`;
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(bx, by);
      ctx.stroke();
      ctx.setLineDash([]);
      shown++;
    }

    ctx.restore();
  }

  /**
   * 半透明可擦除章鱼墨汁团
   */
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

    // 湿润反光点
    ctx.fillStyle = 'rgba(200, 190, 235, 0.28)';
    ctx.beginPath();
    ctx.ellipse(-blot.radius * 0.28, -blot.radius * 0.28, blot.radius * 0.24, blot.radius * 0.12, -0.5, 0, TAU);
    ctx.fill();

    // 极简提示「擦掉」
    ctx.fillStyle = `rgba(255, 245, 226, ${(0.55 + Math.sin(time * 7) * 0.25).toFixed(2)})`;
    ctx.font = '700 11px "PingFang SC", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('划擦', 0, 1);
    ctx.restore();
  }

  /**
   * 极度解压的日式折叠纯棉格子抹布 + 清爽水光擦拭带（紧贴砧板表面滑过）
   */
  private drawClothWipe(ctx: CanvasRenderingContext2D, progress: number): void {
    const e = easeInOutCubic(clamp(progress, 0, 1));
    const sweepX = WORLD.board.x - 40 + e * (WORLD.board.w + 120);
    const fade = progress < 0.1 ? progress / 0.1 : progress > 0.88 ? (1 - progress) / 0.12 : 1;

    ctx.save();
    ctx.globalAlpha = clamp(fade, 0, 1);

    // 1. 裁剪在砧板内的清爽水光洁净扫光带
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
    const sheen = ctx.createLinearGradient(sweepX - 58, 0, sweepX + 18, 0);
    sheen.addColorStop(0, 'rgba(255, 255, 255, 0)');
    sheen.addColorStop(0.6, 'rgba(255, 252, 240, 0.36)');
    sheen.addColorStop(1, 'rgba(220, 248, 255, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(sweepX - 58, WORLD.board.y, 76, WORLD.board.h);
    ctx.restore();

    // 2. 上下轻轻“Z 字”擦拭摆动的折叠方形日式格子布巾（自然柔和！）
    const clothY = WORLD.board.y + WORLD.board.h * 0.5 + Math.sin(progress * Math.PI * 3.5) * 95;
    const cw = 92;
    const ch = 122;
    ctx.translate(sweepX, clothY);
    ctx.rotate(-0.12 + Math.sin(progress * Math.PI * 4) * 0.08);

    // 柔和落地影
    ctx.fillStyle = 'rgba(42, 26, 12, 0.2)';
    ctx.beginPath();
    ctx.roundRect(-cw * 0.5 + 5, -ch * 0.5 + 8, cw, ch, 20);
    ctx.fill();

    // 折叠底层布角
    ctx.fillStyle = '#ebe3d5';
    ctx.strokeStyle = 'rgba(148, 134, 114, 0.4)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.roundRect(-cw * 0.5 - 5, -ch * 0.5 + 4, cw, ch - 4, 18);
    ctx.fill();
    ctx.stroke();

    // 顶层暖白纯棉格子布巾
    ctx.beginPath();
    ctx.roundRect(-cw * 0.5, -ch * 0.5, cw, ch, 20);
    ctx.fillStyle = '#fcf9f2';
    ctx.fill();

    ctx.save();
    ctx.clip();
    ctx.fillStyle = 'rgba(104, 154, 174, 0.28)';
    for (let gx = -cw * 0.5; gx < cw * 0.5; gx += 16) {
      ctx.fillRect(gx, -ch * 0.5, 7, ch);
    }
    for (let gy = -ch * 0.5; gy < ch * 0.5; gy += 16) {
      ctx.fillRect(-cw * 0.5, gy, cw, 7);
    }
    // 柔软布料斜向褶皱阴影
    const fold = ctx.createLinearGradient(-cw * 0.5, -ch * 0.5, cw * 0.5, ch * 0.5);
    fold.addColorStop(0, 'rgba(255,255,255,0.5)');
    fold.addColorStop(0.42, 'rgba(95,84,70,0.08)');
    fold.addColorStop(0.62, 'rgba(255,255,255,0.42)');
    fold.addColorStop(1, 'rgba(95,84,70,0.12)');
    ctx.fillStyle = fold;
    ctx.fillRect(-cw * 0.5, -ch * 0.5, cw, ch);
    ctx.restore();

    ctx.strokeStyle = 'rgba(136, 126, 112, 0.45)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.roundRect(-cw * 0.5, -ch * 0.5, cw, ch, 20);
    ctx.stroke();

    // 3. 按在布巾上的精致圆润厨师小手 + 微微露出的白袖口
    ctx.fillStyle = 'rgba(40, 22, 10, 0.14)';
    ctx.beginPath();
    ctx.roundRect(-16, -12, 42, 34, 14);
    ctx.fill();

    ctx.fillStyle = '#ffd5b8';
    ctx.strokeStyle = '#d49872';
    ctx.lineWidth = 1.4;
    // 四根并拢小手指
    for (let f = -1.5; f <= 1.5; f++) {
      ctx.beginPath();
      ctx.roundRect(10, f * 7.5 - 3.6, 16, 7.2, 3.6);
      ctx.fill();
      ctx.stroke();
    }
    // 手背
    ctx.beginPath();
    ctx.roundRect(-18, -14, 34, 28, 12);
    ctx.fill();
    ctx.stroke();
    // 厨师袖口
    ctx.fillStyle = '#5c7c89';
    ctx.fillRect(-26, -15, 7, 30);
    ctx.fillStyle = '#faf5eb';
    ctx.strokeStyle = '#d6cab6';
    ctx.beginPath();
    ctx.roundRect(-58, -17, 34, 34, 10);
    ctx.fill();
    ctx.stroke();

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
      } else if (p.kind === 'droplet') {
        ctx.translate(p.x, py);
        const speed = Math.hypot(p.vx, p.vy);
        ctx.rotate(Math.atan2(p.vy, p.vx));
        const stretch = 1 + clamp(speed / 420, 0, 0.9);
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.ellipse(0, 0, p.size * stretch, p.size / Math.sqrt(stretch), 0, 0, TAU);
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,0.55)';
        ctx.beginPath();
        ctx.arc(-p.size * 0.2, -p.size * 0.25, p.size * 0.26, 0, TAU);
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
        ctx.ellipse(0, 0, p.size, p.size * 0.56, 0, 0, TAU);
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

      // 中心十字星芒
      if (f.perfect) {
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.ellipse(0, 0, thick * 3.4, thick * 0.7, Math.PI * 0.5, 0, TAU);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  /**
   * 锥形丝滑刀光丝带（外晕 → 主光 → 锐白核心）
   */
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
   * 跟手俯视日式主厨小菜刀（微透明绝不挡食材，代入感拉满）
   */
  private drawChefKnife(
    ctx: CanvasRenderingContext2D,
    blade: RenderState['activeBlade'],
    skin: KnifeSkin,
    feverActive: boolean
  ): void {
    ctx.save();
    ctx.translate(blade.x, blade.y);
    ctx.rotate(blade.angle - 0.35 + blade.chopDip * 0.25);
    const scale = 0.86 - blade.chopDip * 0.08;
    ctx.scale(scale, scale);
    ctx.globalAlpha = 0.88;

    // 柔和投影
    ctx.fillStyle = 'rgba(20, 10, 4, 0.24)';
    ctx.beginPath();
    ctx.moveTo(2, 6);
    ctx.lineTo(-46, 18);
    ctx.lineTo(-42, 3);
    ctx.closePath();
    ctx.fill();

    // 刀身（日式三德/柳刃造型）
    ctx.fillStyle = feverActive ? '#ffe066' : skin.bladeMetal;
    ctx.strokeStyle = 'rgba(65, 75, 84, 0.5)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(6, 0);
    ctx.quadraticCurveTo(-18, -8, -50, -6);
    ctx.lineTo(-48, 12);
    ctx.quadraticCurveTo(-18, 14, 6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 闪亮刃口
    ctx.strokeStyle = feverActive ? '#ffffff' : skin.bladeEdge;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(-47, 10.5);
    ctx.quadraticCurveTo(-18, 12, 4, 0);
    ctx.stroke();

    // 刀柄卡箍
    ctx.fillStyle = skin.handleAccent;
    ctx.fillRect(-57, -5, 8, 11);

    // 木质圆润刀柄
    ctx.fillStyle = skin.handleColor;
    ctx.beginPath();
    ctx.roundRect(-84, -6, 29, 13, 5);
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
