import {
  WORLD,
  type CutDiscPiece,
  type DishGroup,
  type NoodleStrand,
  type PrepStrip,
} from './types';
import { clamp, TAU } from './math';
import { getStripCurrentSize, getStripCutLineWorldX } from './strips';
import type { ProceduralTextures } from './textures';

/**
 * 贴板连切型食材高精渲染器（手打乌冬面团 / 日式太卷寿司 / 冰脆小黄瓜）
 * - 100% 纯净无硬虚线美学
 * - 轻盈 75° 俯视真实厚度
 * - 切出整齐排开的 Q 弹软体粗乌冬面、多米诺骨牌斜叠四色太卷圆段与半透明水润黄瓜片！
 */
export function drawPrepStrip(
  ctx: CanvasRenderingContext2D,
  strip: PrepStrip,
  group: DishGroup | undefined,
  time: number,
  textures: ProceduralTextures
): void {
  if (strip.alpha <= 0.01) return;

  const liftY = -strip.z * 0.72;
  const scaleBoost = strip.serving ? 1 - strip.serveT * 0.56 : 1 + strip.z * 0.0012;
  const shadowScale = clamp(1 - strip.z / 280, 0.28, 1);

  ctx.save();
  ctx.globalAlpha = strip.alpha;

  // ① 贴板底层氛围：乌冬专属散落白手粉云晕 + VIP 流光金框 + 柔和耐心细条
  if (!strip.serving && !strip.removing) {
    if (strip.kind === 'udon') {
      drawFlourDustMat(ctx, strip.x, strip.y + 4, strip.fullWidth * 0.64, strip.fullHeight * 0.72, strip.flatten);
    }
    if (group && group.isVip) {
      drawStripVipAura(ctx, strip, group.state === 'finishing', time);
    }
    if (group && group.maxPatience < 900 && group.state === 'active' && !strip.isSpecialOrder) {
      drawStripPatienceBar(ctx, strip, clamp(group.patience / group.maxPatience, 0, 1), time);
    }
  }

  // ② 尚未切完的右侧主体（拍扁前是圆胖面团，展开/连切时从左向右平滑缩短！）
  const remainRatio = 1 - strip.cutRatioVisual;
  if (remainRatio > 0.045) {
    if (strip.kind === 'udon') {
      drawUdonDoughBody(ctx, strip, liftY, scaleBoost, shadowScale, remainRatio, time, textures);
    } else if (strip.kind === 'sushi') {
      drawSushiRollBody(ctx, strip, liftY, scaleBoost, shadowScale, remainRatio);
    } else {
      drawCucumberBody(ctx, strip, liftY, scaleBoost, shadowScale, remainRatio);
    }
  }

  // ③ 已经切下来的整齐 Q 弹粗乌冬面条（按从左到右绘制）
  if (strip.noodles.length > 0) {
    for (const noodle of strip.noodles) {
      drawUdonNoodleStrand(ctx, noodle, strip.serving ? 1 - strip.serveT * 0.58 : 1);
    }
  }

  // ④ 已经切下来的太卷寿司段 / 冰脆黄瓜圆片（多米诺骨牌般从左向右斜叠！）
  if (strip.slices.length > 0) {
    const discScale = strip.serving ? 1 - strip.serveT * 0.56 : 1;
    for (const disc of strip.slices) {
      if (disc.kind === 'sushi') {
        drawSushiDisc(ctx, disc, discScale);
      } else {
        drawCucumberDisc(ctx, disc, discScale);
      }
    }
  }

  // ⑤ 刚落刀的清爽竖向微光闪痕
  if (strip.cutFlash > 0.03 && !strip.serving) {
    const a = strip.cutFlash;
    const h = strip.fullHeight * 0.62;
    ctx.save();
    const g = ctx.createLinearGradient(0, strip.y - h, 0, strip.y + h);
    g.addColorStop(0, 'rgba(255, 255, 255, 0)');
    g.addColorStop(0.5, `rgba(255, 254, 240, ${(a * 0.88).toFixed(3)})`);
    g.addColorStop(1, 'rgba(255, 255, 255, 0)');
    ctx.strokeStyle = g;
    ctx.lineWidth = 3.2 * a + 1;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(strip.lastCutWorldX, strip.y - h);
    ctx.lineTo(strip.lastCutWorldX, strip.y + h);
    ctx.stroke();
    ctx.restore();
  }

  // ⑥ VIP 右上角迷你小皇冠标记
  if (strip.isVip && !strip.serving && !strip.removing && strip.cutsDone === 0) {
    const { w, h } = getStripCurrentSize(strip);
    drawStripVipCrown(ctx, strip.x + w * 0.5 - 4, strip.y + liftY - h * 0.5 - 6, time);
  }

  ctx.restore();
}

/**
 * 顶层纯净提示胶囊（绘制在所有食材之后，爆单同屏绝不被遮挡！）
 */
export function drawPrepStripLabel(
  ctx: CanvasRenderingContext2D,
  strip: PrepStrip,
  group: DishGroup | undefined,
  time: number
): void {
  if (strip.serving || strip.removing || !group || group.state === 'served') return;
  const { h } = getStripCurrentSize(strip);
  const needPat = strip.patDone < strip.patNeeded;
  const isDone = strip.cutsDone >= strip.totalCuts;
  const isVip = group.isVip;
  const unit = strip.kind === 'udon' ? '条' : strip.kind === 'sushi' ? '段' : '片';
  const icon = strip.kind === 'udon' ? '🍜' : strip.kind === 'sushi' ? '🍣' : '🥒';

  let text = '';
  if (needPat) {
    text = `👐 点拍压扁 (${strip.patDone}/${strip.patNeeded})`;
  } else if (isDone) {
    text = isVip ? '✋ 停刀! 勿过切' : '✓ 完美切好';
  } else if (isVip) {
    const left = Math.max(0, strip.totalCuts - strip.cutsDone);
    text = `VIP 刚好剩 ${left} ${unit}`;
  } else if (strip.cutsDone === 0) {
    text = `${icon} ${strip.cutsDone}/${strip.totalCuts} ${unit} · 连点/滑切`;
  } else {
    text = `${icon} ${strip.cutsDone}/${strip.totalCuts} ${unit}`;
  }

  const pillY = clamp(
    strip.y + h * 0.5 + strip.thickness + (strip.isSpecialOrder ? 26 : 22),
    WORLD.board.y + 28,
    WORLD.board.y + WORLD.board.h - 15
  );

  ctx.save();
  const pulse = needPat ? 1 + Math.sin(time * 7.5) * 0.045 : isDone && isVip ? 1 + Math.sin(time * 16) * 0.04 : 1;
  ctx.translate(strip.x, pillY);
  ctx.scale(pulse, pulse);

  ctx.font = `${needPat || isVip || strip.isSpecialOrder ? 800 : 700} 10.5px "PingFang SC", "Hiragino Sans GB", sans-serif`;
  const textW = ctx.measureText(text).width;
  const pillW = textW + 20;
  const pillH = 21;

  ctx.shadowColor = 'rgba(38, 22, 8, 0.2)';
  ctx.shadowBlur = 4;
  ctx.shadowOffsetY = 1.5;

  if (needPat) {
    ctx.fillStyle = 'rgba(218, 128, 36, 0.95)';
  } else if (isDone && isVip) {
    ctx.fillStyle = 'rgba(224, 62, 48, 0.96)';
  } else if (isDone) {
    ctx.fillStyle = 'rgba(56, 152, 96, 0.94)';
  } else if (isVip) {
    ctx.fillStyle = 'rgba(245, 184, 34, 0.96)';
  } else if (strip.isSpecialOrder) {
    ctx.fillStyle = 'rgba(132, 74, 24, 0.9)';
  } else {
    ctx.fillStyle = 'rgba(248, 236, 212, 0.92)';
  }

  ctx.beginPath();
  ctx.roundRect(-pillW * 0.5, -pillH * 0.5, pillW, pillH, 10.5);
  ctx.fill();

  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.shadowOffsetY = 0;

  ctx.strokeStyle =
    needPat || strip.isSpecialOrder
      ? 'rgba(255, 244, 212, 0.85)'
      : isDone && isVip
        ? 'rgba(255, 240, 232, 0.9)'
        : isVip
          ? '#fff6cc'
          : 'rgba(128, 92, 48, 0.26)';
  ctx.lineWidth = 1.15;
  ctx.stroke();

  ctx.fillStyle = needPat || isDone || strip.isSpecialOrder ? '#fffdf8' : isVip ? '#3d1e00' : '#4a2e14';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 0, 0.5);
  ctx.restore();
}

/** 案板底面散落的柔和白手粉云晕（立刻营造手打面点师傅氛围！） */
function drawFlourDustMat(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  flatten: number
): void {
  const spread = 0.72 + clamp(flatten, 0, 1) * 0.36;
  ctx.save();
  const g = ctx.createRadialGradient(cx, cy, rx * 0.12, cx, cy, rx * spread);
  g.addColorStop(0, 'rgba(255, 253, 246, 0.42)');
  g.addColorStop(0.62, 'rgba(255, 250, 240, 0.18)');
  g.addColorStop(1, 'rgba(255, 250, 240, 0)');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.ellipse(cx, cy, rx * spread, ry * spread, 0, 0, TAU);
  ctx.fill();

  // 散落细小面粉微点
  ctx.fillStyle = 'rgba(255, 253, 248, 0.56)';
  const dots: Array<[number, number, number]> = [
    [-0.78, -0.52, 2.2],
    [-0.64, 0.62, 1.8],
    [0.74, -0.46, 2.0],
    [0.82, 0.44, 1.7],
    [-0.25, -0.78, 1.6],
    [0.32, 0.74, 2.1],
    [-0.9, 0.08, 1.4],
    [0.92, -0.06, 1.5],
  ];
  for (const [dx, dy, r] of dots) {
    ctx.beginPath();
    ctx.arc(cx + dx * rx * spread, cy + dy * ry * spread, r, 0, TAU);
    ctx.fill();
  }
  ctx.restore();
}

function drawStripVipAura(
  ctx: CanvasRenderingContext2D,
  strip: PrepStrip,
  vipDone: boolean,
  time: number
): void {
  const { w, h } = getStripCurrentSize(strip);
  const padX = 16;
  const padY = 14;
  ctx.save();
  ctx.translate(strip.x, strip.y + 4);
  ctx.fillStyle = vipDone ? 'rgba(255, 96, 88, 0.14)' : 'rgba(255, 204, 48, 0.16)';
  ctx.beginPath();
  ctx.roundRect(-(w * 0.5 + padX), -(h * 0.5 + padY), w + padX * 2, h + padY * 2, 24);
  ctx.fill();

  ctx.strokeStyle = vipDone
    ? `rgba(230, 68, 52, ${(0.72 + Math.sin(time * 18) * 0.25).toFixed(2)})`
    : 'rgba(232, 162, 16, 0.85)';
  ctx.lineWidth = vipDone ? 3.2 : 2.4;
  ctx.setLineDash(vipDone ? [7, 4] : [13, 6]);
  ctx.lineDashOffset = -time * (vipDone ? 34 : 18);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.restore();
}

function drawStripPatienceBar(
  ctx: CanvasRenderingContext2D,
  strip: PrepStrip,
  ratio: number,
  time: number
): void {
  const { w, h } = getStripCurrentSize(strip);
  const barW = Math.min(200, Math.max(96, w * 0.72));
  const barH = ratio < 0.32 ? 5.2 : 4.2;
  const by = strip.y + h * 0.5 + strip.thickness + 8;
  ctx.save();
  ctx.fillStyle = 'rgba(110, 74, 34, 0.16)';
  ctx.beginPath();
  ctx.roundRect(strip.x - barW * 0.5, by, barW, barH, 2.2);
  ctx.fill();

  ctx.fillStyle =
    ratio > 0.55
      ? 'rgba(84, 168, 102, 0.78)'
      : ratio > 0.32
        ? 'rgba(236, 159, 44, 0.88)'
        : `rgba(229, 68, 56, ${(0.78 + Math.sin(time * 16) * 0.22).toFixed(2)})`;
  ctx.beginPath();
  ctx.roundRect(strip.x - barW * 0.5, by, Math.max(4, barW * ratio), barH, 2.2);
  ctx.fill();
  ctx.restore();
}

/** 🍜 绘制手打乌冬面团（拍扁前是白胖无缝圆团，拍扁 2 下展开为宽阔柔软手打面皮！） */
function drawUdonDoughBody(
  ctx: CanvasRenderingContext2D,
  strip: PrepStrip,
  liftY: number,
  scaleBoost: number,
  shadowScale: number,
  remainRatio: number,
  time: number,
  textures: ProceduralTextures
): void {
  const f = clamp(strip.flatten, 0, 1.12);
  const breath = Math.sin(strip.breathPhase) * 0.02;
  const sx = Math.exp(strip.squash * 0.5 + breath) * scaleBoost;
  const sy = Math.exp(-strip.squash * 0.45 - breath * 0.5) * scaleBoost;

  const { w: curW, h: curH } = getStripCurrentSize(strip);
  const isFlattened = strip.patDone >= strip.patNeeded;

  // 拍扁前居中，展开切面后右侧固定略偏右，左侧随 cutRatioVisual 推进让位给整齐面条！
  const fullRight = strip.x + strip.fullWidth * 0.5 + 10;
  const bodyW = isFlattened ? Math.max(12, strip.fullWidth * remainRatio) : curW;
  const bodyH = curH;
  const bodyCx = isFlattened ? fullRight - bodyW * 0.5 : strip.x;
  const bodyCy = strip.y + liftY;
  const thick = strip.thickness * (1.28 - clamp(f, 0, 1) * 0.42);
  const cornerR = isFlattened ? clamp(22 - clamp(f, 0, 1) * 10, 11, 18) : Math.min(bodyW, bodyH) * 0.495;

  ctx.save();
  ctx.translate(bodyCx + strip.wobbleX, bodyCy + strip.wobbleY);
  ctx.rotate(strip.angle * (1 - clamp(f, 0, 1) * 0.5));
  ctx.scale(sx, sy);

  const traceBody = (ox = 0, oy = 0, padX = 0, padY = 0) => {
    const hw = bodyW * 0.5 + padX;
    const hh = bodyH * 0.5 + padY;
    ctx.beginPath();
    if (!isFlattened && f < 0.25) {
      ctx.ellipse(ox, oy, hw, hh, 0, 0, TAU);
    } else {
      const leftR = isFlattened && strip.cutsDone > 0 ? 3.5 : cornerR;
      const rightR = cornerR;
      ctx.roundRect(-hw + ox, -hh + oy, hw * 2, hh * 2, [leftR, rightR, rightR, leftR]);
    }
  };

  // 未拍扁时在面团外围加一圈极柔和的暖琥珀贴板呼吸光晕，保持面团顶面纯净可爱
  if (!isFlattened && !strip.serving) {
    const glow = 0.16 + Math.sin(time * 6.2) * 0.08;
    const gr = Math.max(bodyW, bodyH) * 0.68;
    const aura = ctx.createRadialGradient(0, thick * 0.5, gr * 0.55, 0, thick * 0.5, gr);
    aura.addColorStop(0, `rgba(244, 178, 72, ${glow.toFixed(3)})`);
    aura.addColorStop(1, 'rgba(244, 178, 72, 0)');
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.ellipse(0, thick * 0.4, bodyW * 0.66, bodyH * 0.66, 0, 0, TAU);
    ctx.fill();
  }

  // 柔和贴板投影
  traceBody(3, thick + 4.5, 1.5, 1);
  ctx.fillStyle = `rgba(60, 34, 14, ${(0.19 * shadowScale).toFixed(3)})`;
  ctx.fill();

  // 轻薄暖麦色底缘厚度
  traceBody(0.5, thick, 0.4, 0.3);
  const sideG = ctx.createLinearGradient(-bodyW * 0.5, 0, bodyW * 0.5, thick);
  sideG.addColorStop(0, '#f2e5ce');
  sideG.addColorStop(0.65, '#dbc8a8');
  sideG.addColorStop(1, '#cbb590');
  ctx.fillStyle = sideG;
  ctx.fill();

  // 左侧新切开的柔滑奶白面皮切口微边
  if (isFlattened && strip.cutsDone > 0) {
    ctx.fillStyle = '#fff9eb';
    ctx.fillRect(-bodyW * 0.5 - 1.5, -bodyH * 0.5 + 2, 4.5, bodyH + thick - 4);
  }

  // 顶面主体（哑光软糯奶白渐变）
  traceBody(0, 0);
  ctx.save();
  ctx.clip();

  const tg = ctx.createRadialGradient(
    -bodyW * 0.24,
    -bodyH * 0.3,
    4,
    bodyW * 0.05,
    bodyH * 0.08,
    Math.max(bodyW, bodyH) * 0.85
  );
  tg.addColorStop(0, '#ffffff');
  tg.addColorStop(0.56, '#fffaf0');
  tg.addColorStop(0.88, '#efe2ca');
  tg.addColorStop(1, '#e0cfb2');
  ctx.fillStyle = tg;
  ctx.fillRect(-bodyW, -bodyH, bodyW * 2, bodyH * 2);

  // 细腻哑光手粉微粒
  if (textures.grainLightPattern) {
    ctx.save();
    ctx.globalAlpha = 0.72;
    ctx.fillStyle = textures.grainLightPattern;
    ctx.fillRect(-bodyW, -bodyH, bodyW * 2, bodyH * 2);
    ctx.restore();
  }

  if (f < 0.75) {
    // 拍扁前：白胖软萌面团顶心淡淡十字微压柔影 + 一小撮蓬松雪白手粉 + 拍 1 下掌心凹痕
    const foldAlpha = clamp(1 - f * 1.45, 0, 1);
    ctx.strokeStyle = `rgba(202, 176, 138, ${(0.22 * foldAlpha).toFixed(3)})`;
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-13, -3);
    ctx.quadraticCurveTo(0, 1.5, 13, -3);
    ctx.moveTo(-2, -13);
    ctx.quadraticCurveTo(2, 0, -2, 11);
    ctx.stroke();

    // 顶心蓬松雪白手粉云
    const topDust = ctx.createRadialGradient(-8, -10, 2, -4, -6, 30);
    topDust.addColorStop(0, `rgba(255, 255, 255, ${(0.72 * foldAlpha).toFixed(3)})`);
    topDust.addColorStop(0.6, `rgba(255, 253, 248, ${(0.28 * foldAlpha).toFixed(3)})`);
    topDust.addColorStop(1, 'rgba(255, 253, 248, 0)');
    ctx.fillStyle = topDust;
    ctx.beginPath();
    ctx.ellipse(-5, -6, 32, 24, -0.2, 0, TAU);
    ctx.fill();

    if (strip.patDone === 1) {
      const dentG = ctx.createRadialGradient(0, 0, 2, 0, 0, 38);
      dentG.addColorStop(0, 'rgba(206, 182, 144, 0.25)');
      dentG.addColorStop(0.7, 'rgba(222, 200, 166, 0.08)');
      dentG.addColorStop(1, 'rgba(255, 250, 240, 0)');
      ctx.fillStyle = dentG;
      ctx.beginPath();
      ctx.ellipse(0, 0, 42, 28, -0.08, 0, TAU);
      ctx.fill();
    }
  } else {
    // 展开后：蓬松软糯的手粉云雾 + 顶部微弧形柔光（绝不用生硬等距直线横纹）
    for (const [cxOff, cyOff, rxF, ryF, alpha] of [
      [-0.18, -0.14, 0.34, 0.42, 0.46],
      [0.2, 0.08, 0.3, 0.38, 0.38],
      [0.02, -0.26, 0.42, 0.22, 0.32],
    ] as const) {
      const gx = bodyW * cxOff;
      const gy = bodyH * cyOff;
      const r = Math.max(12, Math.max(bodyW * rxF, bodyH * ryF));
      const cloud = ctx.createRadialGradient(gx, gy, 2, gx, gy, r);
      cloud.addColorStop(0, `rgba(255, 255, 255, ${alpha})`);
      cloud.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = cloud;
      ctx.beginPath();
      ctx.ellipse(gx, gy, Math.max(8, bodyW * rxF), Math.max(8, bodyH * ryF), -0.1, 0, TAU);
      ctx.fill();
    }

    // 极轻盈的麦香暖色边缘柔影，突出手擀厚实弹润感
    const bottomShade = ctx.createLinearGradient(0, bodyH * 0.15, 0, bodyH * 0.52);
    bottomShade.addColorStop(0, 'rgba(218, 196, 162, 0)');
    bottomShade.addColorStop(1, 'rgba(202, 178, 140, 0.24)');
    ctx.fillStyle = bottomShade;
    ctx.fillRect(-bodyW * 0.55, bodyH * 0.12, bodyW * 1.1, bodyH * 0.45);

    // 顶部柔和暖白受光弧
    ctx.fillStyle = 'rgba(255, 255, 255, 0.42)';
    ctx.beginPath();
    ctx.ellipse(-bodyW * 0.06, -bodyH * 0.36, Math.max(10, bodyW * 0.38), 6.5, 0, 0, TAU);
    ctx.fill();

    // 下一刀位置的极轻盈柔光微影（绝对不是硬虚线！）
    if (strip.cutsDone < strip.totalCuts) {
      const nextWx = getStripCutLineWorldX(strip);
      const localNx = nextWx - bodyCx;
      if (localNx > -bodyW * 0.49 && localNx < bodyW * 0.46) {
        const pulse = 0.16 + Math.sin(time * 8.5) * 0.08;
        ctx.fillStyle = `rgba(208, 172, 118, ${pulse.toFixed(3)})`;
        ctx.fillRect(localNx - 1.0, -bodyH * 0.44, 2.0, bodyH * 0.88);
        ctx.fillStyle = `rgba(255, 255, 255, ${(pulse * 1.9).toFixed(3)})`;
        ctx.fillRect(localNx - 2.3, -bodyH * 0.44, 1.3, bodyH * 0.88);
      }
    }
  }

  // 散落几粒可爱雪白面粉小点
  ctx.fillStyle = 'rgba(255, 255, 255, 0.88)';
  for (const [px, py, pr] of [
    [-0.24, -0.24, 1.9],
    [0.18, -0.18, 1.6],
    [0.32, 0.2, 1.7],
    [-0.12, 0.26, 1.5],
    [0.04, -0.3, 1.4],
    [-0.32, 0.08, 1.3],
    [0.24, -0.32, 1.2],
  ]) {
    ctx.beginPath();
    ctx.arc(px * bodyW, py * bodyH, pr, 0, TAU);
    ctx.fill();
  }

  if (strip.flash > 0.02) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(strip.flash * 0.48).toFixed(3)})`;
    ctx.fillRect(-bodyW, -bodyH, bodyW * 2, bodyH * 2);
  }
  ctx.restore();

  // 温润外缘描边
  traceBody(0, 0);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.lineWidth = 1.4;
  ctx.stroke();
  ctx.strokeStyle = 'rgba(182, 156, 118, 0.34)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  ctx.restore();
}

/** 绘制单根 7 节柔软弹性粗乌冬面（丝滑二次贝塞尔曲线！） */
function drawUdonNoodleStrand(ctx: CanvasRenderingContext2D, n: NoodleStrand, scale: number): void {
  const nodes = n.nodes;
  if (nodes.length < 2) return;
  const liftY = -n.z * 0.65;
  const w = Math.max(2.6, n.thickness * scale);

  const traceCurve = (ox: number, oy: number) => {
    ctx.beginPath();
    ctx.moveTo(nodes[0].x + ox, nodes[0].y + oy);
    for (let i = 1; i < nodes.length - 1; i++) {
      const mx = (nodes[i].x + nodes[i + 1].x) * 0.5;
      const my = (nodes[i].y + nodes[i + 1].y) * 0.5;
      ctx.quadraticCurveTo(nodes[i].x + ox, nodes[i].y + oy, mx + ox, my + oy);
    }
    const last = nodes[nodes.length - 1];
    ctx.lineTo(last.x + ox, last.y + oy);
  };

  ctx.save();
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // 1. 轻柔贴板投影
  traceCurve(2.4, liftY + 4.8);
  ctx.strokeStyle = 'rgba(62, 36, 14, 0.17)';
  ctx.lineWidth = w * 1.05;
  ctx.stroke();

  // 2. 暖麦色底缘厚度（手切乌冬饱满立体感）
  traceCurve(0.85, liftY + 2.7);
  ctx.strokeStyle = '#d3be9c';
  ctx.lineWidth = w;
  ctx.stroke();

  // 3. 饱满奶白乌冬面身（温润淡象牙色，和亮白高光拉开层次）
  traceCurve(0, liftY);
  ctx.strokeStyle = '#fbf2df';
  ctx.lineWidth = w * 0.96;
  ctx.stroke();

  // 4. 手切方形面棱受光面
  traceCurve(-w * 0.12, liftY - 0.35);
  ctx.strokeStyle = '#fffcf5';
  ctx.lineWidth = Math.max(1.8, w * 0.56);
  ctx.stroke();

  // 5. 柔和亮白受光高光丝
  traceCurve(-w * 0.22, liftY - 0.7);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
  ctx.lineWidth = Math.max(1.2, w * 0.22);
  ctx.stroke();

  // 6. 极淡麦色右侧边线，确保紧挨排排坐时根根分明！
  traceCurve(w * 0.36, liftY + 0.5);
  ctx.strokeStyle = 'rgba(176, 148, 110, 0.34)';
  ctx.lineWidth = 1.0;
  ctx.stroke();

  // 7. 淡淡两粒雪白手粉点缀
  if (scale > 0.7 && nodes.length >= 5) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.86)';
    for (const ni of [2, 4]) {
      const nd = nodes[ni];
      ctx.beginPath();
      ctx.arc(nd.x + (ni === 2 ? -w * 0.12 : w * 0.1), nd.y + liftY, 1.15, 0, TAU);
      ctx.fill();
    }
  }

  ctx.restore();
}

/** 🍣 绘制未切完的日式太卷海苔长卷主体（左端切口露出完整四色太卷剖面！） */
function drawSushiRollBody(
  ctx: CanvasRenderingContext2D,
  strip: PrepStrip,
  liftY: number,
  scaleBoost: number,
  shadowScale: number,
  remainRatio: number
): void {
  const fullRight = strip.x + strip.fullWidth * 0.5 + 10;
  const bodyW = Math.max(16, strip.fullWidth * remainRatio);
  const bodyH = strip.fullHeight;
  const rx = bodyH * 0.5;
  const bodyCx = fullRight - bodyW * 0.5;
  const bodyCy = strip.y + liftY;
  const thick = strip.thickness;
  const breath = Math.sin(strip.breathPhase) * 0.015;
  const sx = Math.exp(strip.squash * 0.35 + breath) * scaleBoost;
  const sy = Math.exp(-strip.squash * 0.35 - breath * 0.5) * scaleBoost;

  ctx.save();
  ctx.translate(bodyCx + strip.wobbleX, bodyCy + strip.wobbleY);
  ctx.rotate(strip.angle);
  ctx.scale(sx, sy);

  const leftX = -bodyW * 0.5;
  const rightX = bodyW * 0.5;

  // 柔和落地影
  ctx.fillStyle = `rgba(42, 24, 10, ${(0.22 * shadowScale).toFixed(3)})`;
  ctx.beginPath();
  ctx.roundRect(leftX + 3, -rx + thick + 3.5, bodyW + 6, bodyH, rx * 0.42);
  ctx.fill();

  // 轻薄圆柱底缘暗影
  ctx.fillStyle = '#0e1912';
  ctx.beginPath();
  ctx.roundRect(leftX, -rx + thick * 0.65, bodyW, bodyH, [12, 16, 16, 12]);
  ctx.fill();

  // 深绿烤海苔圆柱主体
  const noriG = ctx.createLinearGradient(0, -rx, 0, rx);
  noriG.addColorStop(0, '#3e5f4b');
  noriG.addColorStop(0.24, '#274232');
  noriG.addColorStop(0.68, '#182b20');
  noriG.addColorStop(1, '#0e1b13');
  ctx.fillStyle = noriG;
  ctx.beginPath();
  ctx.moveTo(leftX, -rx);
  ctx.lineTo(rightX, -rx);
  ctx.ellipse(rightX, 0, 11, rx, 0, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.lineTo(leftX, rx);
  ctx.ellipse(leftX, 0, 11, rx, 0, Math.PI * 0.5, -Math.PI * 0.5, true);
  ctx.closePath();
  ctx.fill();

  // 烤海苔细腻竖压纹 + 油亮受光弧 + 烘焙白芝麻
  ctx.save();
  ctx.clip();
  ctx.strokeStyle = 'rgba(130, 178, 146, 0.14)';
  ctx.lineWidth = 1.2;
  for (let gx = leftX + 10; gx < rightX; gx += 12) {
    ctx.beginPath();
    ctx.moveTo(gx, -rx);
    ctx.lineTo(gx + 2, rx);
    ctx.stroke();
  }
  ctx.fillStyle = 'rgba(218, 244, 226, 0.16)';
  ctx.fillRect(leftX, -rx + 5, bodyW + 12, 8);

  // 零星烘焙金白芝麻粒
  ctx.fillStyle = '#fff3d4';
  for (let i = 0; i < 9; i++) {
    const sxPos = rightX - 16 - i * 19;
    if (sxPos < leftX + 8) continue;
    const syPos = ((i * 17) % 34) - 17;
    ctx.beginPath();
    ctx.ellipse(sxPos, syPos, 2.2, 1.15, i * 0.7, 0, TAU);
    ctx.fill();
  }
  if (strip.flash > 0.02) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(strip.flash * 0.42).toFixed(3)})`;
    ctx.fillRect(leftX - 14, -rx - 4, bodyW + 28, bodyH + 8);
  }
  ctx.restore();

  // 右端微露一牙四色太卷端面
  drawSushiCrossSection(ctx, rightX, 0, 10.5, rx - 1.5, 0.7);
  // 左端（当前切口面）露出饱满鲜亮的太卷四色内芯！
  drawSushiCrossSection(ctx, leftX, 0, 12.5, rx - 0.8, 1);

  ctx.restore();
}

/** 绘制切下的单片太卷寿司圆段（微微侧倒，露出完整四色三文鱼玉子黄瓜内芯！） */
function drawSushiDisc(ctx: CanvasRenderingContext2D, d: CutDiscPiece, scale: number): void {
  const liftY = -d.z * 0.68;
  const s = scale * Math.exp(d.squash * 0.35);
  const rx = d.rx * (0.68 + d.tilt * 0.32);
  const ry = d.ry;
  const thick = d.thick * (1 - d.tilt * 0.24);

  ctx.save();
  ctx.translate(d.x, d.y + liftY);
  ctx.rotate(d.rot);
  ctx.scale(s, s);

  // 柔和贴板投影
  ctx.fillStyle = 'rgba(42, 24, 10, 0.2)';
  ctx.beginPath();
  ctx.ellipse(3.2, thick + 3.5, rx + 1.5, ry + 1, 0, 0, TAU);
  ctx.fill();

  // 深绿烤海苔薄圆环侧边（轻盈还原！）
  const sg = ctx.createLinearGradient(-rx, 0, rx, thick);
  sg.addColorStop(0, '#2c4837');
  sg.addColorStop(0.6, '#182b20');
  sg.addColorStop(1, '#0d1912');
  ctx.fillStyle = sg;
  ctx.beginPath();
  ctx.ellipse(2.2, thick, rx + 0.6, ry, 0, 0, TAU);
  ctx.fill();
  ctx.fillRect(-rx, 0, rx * 2 + 2, thick);

  // 饱满四色太卷横截面
  drawSushiCrossSection(ctx, 0, 0, rx, ry, 1);

  ctx.restore();
}

/** 绘制精致可爱的四色太卷寿司横截面（海苔圈 → 珍珠白醋饭 → 三文鱼/玉子/黄瓜/樱花松） */
function drawSushiCrossSection(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  alpha: number
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.globalAlpha *= alpha;

  // 外层深绿烤海苔薄圈
  ctx.fillStyle = '#1b3024';
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
  ctx.fill();

  // 珍珠白醋饭层
  const rrx = Math.max(3, rx - 2.3);
  const rry = Math.max(4, ry - 2.4);
  const riceG = ctx.createRadialGradient(-rrx * 0.22, -rry * 0.22, 1, 0, 0, Math.max(rrx, rry));
  riceG.addColorStop(0, '#ffffff');
  riceG.addColorStop(0.75, '#faf5ea');
  riceG.addColorStop(1, '#e6ddcc');
  ctx.fillStyle = riceG;
  ctx.beginPath();
  ctx.ellipse(0, 0, rrx, rry, 0, 0, TAU);
  ctx.fill();

  // 可爱环绕米粒质感小颗粒
  if (rx > 11) {
    ctx.fillStyle = 'rgba(205, 194, 174, 0.45)';
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * TAU;
      ctx.beginPath();
      ctx.ellipse(Math.cos(a) * rrx * 0.74, Math.sin(a) * rry * 0.74, 1.9, 1.1, a + 0.5, 0, TAU);
      ctx.fill();
    }
  }

  // 四色丰富可爱内芯（橘红三文鱼 + 金黄玉子烧 + 翠绿黄瓜 + 柔粉樱花松！）
  const kx = rrx * 0.44;
  const ky = rry * 0.44;
  // 1. 橘红三文鱼心
  ctx.fillStyle = '#ff6e42';
  ctx.beginPath();
  ctx.ellipse(-kx * 0.36, -ky * 0.3, kx * 0.62, ky * 0.56, -0.2, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255, 240, 228, 0.75)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-kx * 0.6, -ky * 0.5);
  ctx.lineTo(-kx * 0.1, -ky * 0.08);
  ctx.stroke();

  // 2. 金黄玉子烧小方块
  ctx.fillStyle = '#ffd048';
  ctx.beginPath();
  ctx.roundRect(kx * 0.02, -ky * 0.72, kx * 0.76, ky * 0.72, 2.2);
  ctx.fill();

  // 3. 翠绿脆黄瓜条
  ctx.fillStyle = '#52b84f';
  ctx.beginPath();
  ctx.ellipse(-kx * 0.3, ky * 0.42, kx * 0.52, ky * 0.48, 0.2, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#d4f5bf';
  ctx.beginPath();
  ctx.ellipse(-kx * 0.3, ky * 0.42, kx * 0.28, ky * 0.26, 0, 0, TAU);
  ctx.fill();

  // 4. 粉嫩樱花松/蟹柳
  ctx.fillStyle = '#ff7da0';
  ctx.beginPath();
  ctx.ellipse(kx * 0.38, ky * 0.36, kx * 0.5, ky * 0.44, -0.25, 0, TAU);
  ctx.fill();

  // 湿润小高光点
  ctx.fillStyle = 'rgba(255, 255, 255, 0.75)';
  ctx.beginPath();
  ctx.arc(-kx * 0.45, -ky * 0.42, Math.max(0.9, rx * 0.09), 0, TAU);
  ctx.fill();

  ctx.restore();
}

/** 🥒 绘制未切完的冰脆小黄瓜主体（带萌系瓜刺、晶莹水珠与右端小黄花蒂！） */
function drawCucumberBody(
  ctx: CanvasRenderingContext2D,
  strip: PrepStrip,
  liftY: number,
  scaleBoost: number,
  shadowScale: number,
  remainRatio: number
): void {
  const fullRight = strip.x + strip.fullWidth * 0.5 + 10;
  const bodyW = Math.max(16, strip.fullWidth * remainRatio);
  const bodyH = strip.fullHeight;
  const rx = bodyH * 0.5;
  const bodyCx = fullRight - bodyW * 0.5;
  const bodyCy = strip.y + liftY;
  const thick = strip.thickness;
  const breath = Math.sin(strip.breathPhase) * 0.015;
  const sx = Math.exp(strip.squash * 0.32 + breath) * scaleBoost;
  const sy = Math.exp(-strip.squash * 0.32 - breath * 0.5) * scaleBoost;

  ctx.save();
  ctx.translate(bodyCx + strip.wobbleX, bodyCy + strip.wobbleY);
  ctx.rotate(strip.angle);
  ctx.scale(sx, sy);

  const leftX = -bodyW * 0.5;
  const rightX = bodyW * 0.5;

  // 柔和贴板投影
  ctx.fillStyle = `rgba(42, 26, 10, ${(0.2 * shadowScale).toFixed(3)})`;
  ctx.beginPath();
  ctx.roundRect(leftX + 2.5, -rx + thick + 3, bodyW + 10, bodyH, rx);
  ctx.fill();

  // 轻薄暗绿底缘
  ctx.fillStyle = '#1b5420';
  ctx.beginPath();
  ctx.roundRect(leftX, -rx + thick * 0.62, bodyW + 4, bodyH, [10, rx, rx, 10]);
  ctx.fill();

  // 鲜嫩翠绿圆柱瓜身
  const cg = ctx.createLinearGradient(0, -rx, 0, rx);
  cg.addColorStop(0, '#96e886');
  cg.addColorStop(0.28, '#4cb84e');
  cg.addColorStop(0.72, '#2d8734');
  cg.addColorStop(1, '#1c5922');
  ctx.fillStyle = cg;
  ctx.beginPath();
  ctx.moveTo(leftX, -rx);
  ctx.lineTo(rightX - 4, -rx);
  ctx.ellipse(rightX - 4, 0, 14, rx, 0, -Math.PI * 0.5, Math.PI * 0.5);
  ctx.lineTo(leftX, rx);
  if (strip.cutsDone > 0) {
    ctx.ellipse(leftX, 0, 9.5, rx, 0, Math.PI * 0.5, -Math.PI * 0.5, true);
  } else {
    ctx.ellipse(leftX, 0, 14, rx, 0, Math.PI * 0.5, -Math.PI * 0.5, false);
  }
  ctx.closePath();
  ctx.fill();

  // 自然纵纹 + 萌系小刺点 + 亮晶晶小水珠
  ctx.save();
  ctx.clip();
  for (const [ryOff, col, lw] of [
    [-rx * 0.48, 'rgba(218, 255, 198, 0.34)', 3.2],
    [-rx * 0.08, 'rgba(22, 86, 28, 0.24)', 2.4],
    [rx * 0.34, 'rgba(182, 240, 158, 0.22)', 2.6],
    [rx * 0.68, 'rgba(16, 62, 22, 0.32)', 2.8],
  ] as const) {
    ctx.strokeStyle = col;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.moveTo(leftX - 14, ryOff);
    ctx.lineTo(rightX + 14, ryOff);
    ctx.stroke();
  }
  // 小瓜刺圆凸点
  for (let i = 0; i < 8; i++) {
    const px = rightX - 18 - i * 21;
    if (px < leftX + 6) continue;
    const py = i % 2 === 0 ? -rx * 0.28 : rx * 0.24;
    ctx.fillStyle = 'rgba(26, 84, 30, 0.45)';
    ctx.beginPath();
    ctx.arc(px + 0.6, py + 0.8, 2.0, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#c8f5a6';
    ctx.beginPath();
    ctx.arc(px, py, 1.5, 0, TAU);
    ctx.fill();
  }
  // 瓜背水润细高光丝 + 小水珠
  ctx.fillStyle = 'rgba(255, 255, 255, 0.48)';
  ctx.beginPath();
  ctx.roundRect(leftX + 8, -rx + 4.5, Math.max(0, bodyW - 22), 4.2, 2.1);
  ctx.fill();
  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  for (let i = 0; i < 4; i++) {
    const dx = rightX - 28 - i * 42;
    if (dx < leftX + 12) continue;
    ctx.beginPath();
    ctx.arc(dx, -rx * 0.56 + (i % 2) * 14, 1.6, 0, TAU);
    ctx.fill();
  }
  if (strip.flash > 0.02) {
    ctx.fillStyle = `rgba(255, 255, 255, ${(strip.flash * 0.45).toFixed(3)})`;
    ctx.fillRect(leftX - 18, -rx - 4, bodyW + 36, bodyH + 8);
  }
  ctx.restore();

  // 已切开时左端露出清透水润黄瓜横截面！
  if (strip.cutsDone > 0) {
    drawCucumberCrossSection(ctx, leftX, 0, 10, rx - 0.5, 0.2);
  }

  // 右端可爱的弯弯嫩绿小瓜梗 + 完整露出的迷你五瓣鹅黄小花蒂（置于瓜身之后避免被遮挡）
  ctx.save();
  ctx.translate(rightX + 11, 0);
  // 嫩绿小托萼短茎
  ctx.strokeStyle = '#2f7a2a';
  ctx.lineWidth = 3.8;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-2, 0);
  ctx.quadraticCurveTo(4, -1, 7, -5);
  ctx.stroke();
  // 五瓣鹅黄小花（带浅橙花心阴影）
  ctx.fillStyle = 'rgba(182, 118, 12, 0.28)';
  ctx.beginPath();
  ctx.arc(4.5, -0.5, 6.4, 0, TAU);
  ctx.fill();
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * TAU - 0.25;
    ctx.fillStyle = i % 2 === 0 ? '#ffe45c' : '#ffd538';
    ctx.beginPath();
    ctx.ellipse(3.6 + Math.cos(a) * 4.9, -1 + Math.sin(a) * 4.9, 3.6, 2.25, a, 0, TAU);
    ctx.fill();
  }
  ctx.fillStyle = '#f59f1a';
  ctx.beginPath();
  ctx.arc(3.6, -1, 2.5, 0, TAU);
  ctx.fill();
  ctx.fillStyle = '#4ba83c';
  ctx.beginPath();
  ctx.arc(-1.8, 0, 2.7, 0, TAU);
  ctx.fill();
  ctx.restore();

  ctx.restore();
}

/** 绘制切下的单片冰脆黄瓜圆片（轻薄清透 5.2px + 三瓣籽腔 + 小水光！） */
function drawCucumberDisc(ctx: CanvasRenderingContext2D, d: CutDiscPiece, scale: number): void {
  const liftY = -d.z * 0.68;
  const s = scale * Math.exp(d.squash * 0.35);
  const rx = d.rx * (0.72 + d.tilt * 0.28);
  const ry = d.ry;
  const thick = d.thick * (1 - d.tilt * 0.32);

  ctx.save();
  ctx.translate(d.x, d.y + liftY);
  ctx.rotate(d.rot);
  ctx.scale(s, s);

  // 柔和贴板投影
  ctx.fillStyle = 'rgba(42, 28, 12, 0.16)';
  ctx.beginPath();
  ctx.ellipse(2.4, thick + 2.8, rx + 1, ry + 0.8, 0, 0, TAU);
  ctx.fill();

  // 纤薄翠绿外皮侧边
  ctx.fillStyle = '#25702a';
  ctx.beginPath();
  ctx.ellipse(1.4, thick, rx + 0.4, ry, 0, 0, TAU);
  ctx.fill();

  // 清透黄瓜切面
  drawCucumberCrossSection(ctx, 0, 0, rx, ry, d.seedOffset);

  ctx.restore();
}

/** 绘制精致水润的黄瓜横截面（翠绿薄皮 → 淡白绿果肉 → 三瓣心形半透明籽腔 + 6 颗嫩籽！） */
function drawCucumberCrossSection(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  seedOffset: number
): void {
  ctx.save();
  ctx.translate(cx, cy);

  // 翠绿薄皮圈
  ctx.fillStyle = '#2f8a36';
  ctx.beginPath();
  ctx.ellipse(0, 0, rx, ry, 0, 0, TAU);
  ctx.fill();

  // 浅翠绿内皮过渡
  ctx.fillStyle = '#a4e391';
  ctx.beginPath();
  ctx.ellipse(0, 0, Math.max(2, rx - 2.1), Math.max(3, ry - 2.2), 0, 0, TAU);
  ctx.fill();

  // 清透嫩白绿果肉
  const frx = Math.max(2, rx - 3.2);
  const fry = Math.max(3, ry - 3.3);
  const fg = ctx.createRadialGradient(-frx * 0.2, -fry * 0.2, 1, 0, 0, Math.max(frx, fry));
  fg.addColorStop(0, '#f4ffea');
  fg.addColorStop(0.68, '#dff5cc');
  fg.addColorStop(1, '#bce8a0');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.ellipse(0, 0, frx, fry, 0, 0, TAU);
  ctx.fill();

  // 三瓣半透明籽腔 + 6 颗整齐水滴小嫩籽
  ctx.fillStyle = 'rgba(134, 204, 114, 0.36)';
  for (let i = 0; i < 3; i++) {
    const a = seedOffset + (i / 3) * TAU;
    ctx.beginPath();
    ctx.ellipse(
      Math.cos(a) * frx * 0.34,
      Math.sin(a) * fry * 0.34,
      frx * 0.34,
      fry * 0.28,
      a,
      0,
      TAU
    );
    ctx.fill();
  }
  if (rx > 10.5) {
    ctx.fillStyle = 'rgba(255, 255, 240, 0.9)';
    for (let i = 0; i < 6; i++) {
      const a = seedOffset + (i / 6) * TAU + 0.22;
      ctx.save();
      ctx.translate(Math.cos(a) * frx * 0.42, Math.sin(a) * fry * 0.42);
      ctx.rotate(a);
      ctx.beginPath();
      ctx.ellipse(0, 0, 2.2, 1.05, 0, 0, TAU);
      ctx.fill();
      ctx.restore();
    }
  }

  // 晶莹反光水弧
  ctx.fillStyle = 'rgba(255, 255, 255, 0.68)';
  ctx.beginPath();
  ctx.ellipse(-frx * 0.32, -fry * 0.38, Math.max(1.2, frx * 0.24), Math.max(0.8, fry * 0.12), -0.45, 0, TAU);
  ctx.fill();

  ctx.restore();
}

function drawStripVipCrown(ctx: CanvasRenderingContext2D, x: number, y: number, time: number): void {
  const bob = Math.sin(time * 4.6) * 2;
  ctx.save();
  ctx.translate(x, y + bob);
  ctx.fillStyle = 'rgba(66, 36, 6, 0.22)';
  ctx.beginPath();
  ctx.arc(1, 2.5, 11, 0, TAU);
  ctx.fill();
  const g = ctx.createRadialGradient(-3, -3, 1, 0, 0, 11);
  g.addColorStop(0, '#fff4a8');
  g.addColorStop(0.6, '#ffc82e');
  g.addColorStop(1, '#d68306');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.arc(0, 0, 10.5, 0, TAU);
  ctx.fill();
  ctx.strokeStyle = '#fff9d6';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  ctx.fillStyle = '#5c2c00';
  ctx.beginPath();
  ctx.moveTo(-5.6, 3.6);
  ctx.lineTo(-6, -2.8);
  ctx.lineTo(-2.2, 0.4);
  ctx.lineTo(0, -4.4);
  ctx.lineTo(2.2, 0.4);
  ctx.lineTo(6, -2.8);
  ctx.lineTo(5.6, 3.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
