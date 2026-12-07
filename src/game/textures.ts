import { WORLD } from './types';
import { seededRandom } from './math';

export interface ProceduralTextures {
  walnutPattern: CanvasPattern | null;
  walnutCanvas: HTMLCanvasElement;
  boardCanvas: HTMLCanvasElement;
  /** 细腻哑光手粉/沙瓤/蛋糕微颗粒平铺纹理（打破塑料纯色感！） */
  grainLightPattern: CanvasPattern | null;
  grainWarmPattern: CanvasPattern | null;
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
): void {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/**
 * 一次性生成高质感程序化离屏纹理（胡桃木料理台 + 日本桧木砧板）
 * 零外部图片依赖，秒开清晰且 60fps 零负担。
 */
export function buildProceduralTextures(): ProceduralTextures {
  // 1. 深暖胡桃木拼接料理台平铺纹理
  const walnutCanvas = document.createElement('canvas');
  walnutCanvas.width = 320;
  walnutCanvas.height = 320;
  const wctx = walnutCanvas.getContext('2d')!;
  const wrng = seededRandom(20261207);

  wctx.fillStyle = '#5a3d2b';
  wctx.fillRect(0, 0, 320, 320);

  // 水平木板拼接条带
  const plankH = 80;
  const plankTones = ['#5d3f2d', '#543827', '#61422f', '#573a29'];
  for (let p = 0; p < 4; p++) {
    const py = p * plankH;
    const grad = wctx.createLinearGradient(0, py, 0, py + plankH);
    grad.addColorStop(0, plankTones[p]);
    grad.addColorStop(0.5, '#664632');
    grad.addColorStop(1, '#4c3222');
    wctx.fillStyle = grad;
    wctx.fillRect(0, py, 320, plankH);

    // 细腻木纹纤维
    for (let i = 0; i < 48; i++) {
      const ly = py + wrng() * plankH;
      const amp = 1.2 + wrng() * 2.8;
      const phase = wrng() * Math.PI * 2;
      wctx.strokeStyle =
        wrng() > 0.38
          ? `rgba(36, 21, 13, ${(0.08 + wrng() * 0.14).toFixed(3)})`
          : `rgba(146, 102, 70, ${(0.06 + wrng() * 0.08).toFixed(3)})`;
      wctx.lineWidth = 0.8 + wrng() * 1.4;
      wctx.beginPath();
      for (let x = 0; x <= 320; x += 16) {
        const y = ly + Math.sin((x / 320) * Math.PI * 2 + phase) * amp;
        if (x === 0) wctx.moveTo(x, y);
        else wctx.lineTo(x, y);
      }
      wctx.stroke();
    }

    // 板缝暗线与微高光
    wctx.fillStyle = 'rgba(28, 16, 10, 0.42)';
    wctx.fillRect(0, py + plankH - 1.5, 320, 1.5);
    wctx.fillStyle = 'rgba(182, 138, 98, 0.08)';
    wctx.fillRect(0, py, 320, 1);
  }

  // 2. 日本桧木（Hinoki）大砧板离屏高精度绘制（含厚边、倒角、木纹、防滑导汁槽、挂孔）
  const scale = 2;
  const pad = 28;
  const bw = WORLD.board.w;
  const bh = WORLD.board.h;
  const br = WORLD.board.radius;
  const thick = WORLD.board.thickness;

  const boardCanvas = document.createElement('canvas');
  boardCanvas.width = Math.round((bw + pad * 2) * scale);
  boardCanvas.height = Math.round((bh + thick + pad * 2) * scale);
  const bctx = boardCanvas.getContext('2d')!;
  bctx.scale(scale, scale);
  bctx.translate(pad, pad);

  const brng = seededRandom(88421);

  // 柔和落地双层阴影
  bctx.save();
  bctx.shadowColor = 'rgba(20, 10, 5, 0.46)';
  bctx.shadowBlur = 24;
  bctx.shadowOffsetX = 0;
  bctx.shadowOffsetY = 14;
  drawRoundedRectPath(bctx, 2, thick, bw - 4, bh - 2, br);
  bctx.fillStyle = '#3b2416';
  bctx.fill();
  bctx.restore();

  // 底部立体木头厚边（2.5D 侧壁）
  const sideGrad = bctx.createLinearGradient(0, 0, bw, 0);
  sideGrad.addColorStop(0, '#ae834f');
  sideGrad.addColorStop(0.18, '#c79b64');
  sideGrad.addColorStop(0.5, '#ba8e57');
  sideGrad.addColorStop(0.85, '#c2955d');
  sideGrad.addColorStop(1, '#9c7240');
  drawRoundedRectPath(bctx, 0, thick, bw, bh, br);
  bctx.fillStyle = sideGrad;
  bctx.fill();

  // 侧壁拼木竖纹
  bctx.save();
  drawRoundedRectPath(bctx, 0, thick, bw, bh, br);
  bctx.clip();
  for (let x = 22; x < bw; x += 26) {
    bctx.fillStyle = 'rgba(92, 60, 26, 0.14)';
    bctx.fillRect(x, bh - 12, 1.5, thick + 24);
  }
  const sideShadow = bctx.createLinearGradient(0, bh - 6, 0, bh + thick);
  sideShadow.addColorStop(0, 'rgba(66, 40, 16, 0.05)');
  sideShadow.addColorStop(1, 'rgba(42, 24, 9, 0.34)');
  bctx.fillStyle = sideShadow;
  bctx.fillRect(0, bh - 6, bw, thick + 10);
  bctx.restore();

  // 砧板顶面（温润浅米黄桧木）
  const topGrad = bctx.createLinearGradient(0, 0, bw * 0.85, bh);
  topGrad.addColorStop(0, '#f5e2c1');
  topGrad.addColorStop(0.45, '#edd5ad');
  topGrad.addColorStop(1, '#e1c292');
  drawRoundedRectPath(bctx, 0, 0, bw, bh, br);
  bctx.fillStyle = topGrad;
  bctx.fill();

  // 裁剪在顶面内画拼接直木纹（7 条温润拼木板）
  bctx.save();
  drawRoundedRectPath(bctx, 0, 0, bw, bh, br);
  bctx.clip();

  const strips = 7;
  const stripW = bw / strips;
  for (let s = 0; s < strips; s++) {
    const sx = s * stripW;
    const toneOffset = (brng() - 0.5) * 14;
    bctx.fillStyle =
      toneOffset > 0
        ? `rgba(255, 248, 232, ${(toneOffset / 120).toFixed(3)})`
        : `rgba(176, 130, 74, ${(-toneOffset / 135).toFixed(3)})`;
    bctx.fillRect(sx, 0, stripW, bh);

    // 细腻纵向桧木年轮纹
    for (let i = 0; i < 18; i++) {
      const gx = sx + brng() * stripW;
      const sway = (brng() - 0.5) * 4.5;
      const freq = 0.008 + brng() * 0.01;
      const phase = brng() * Math.PI * 2;
      bctx.strokeStyle =
        brng() > 0.35
          ? `rgba(181, 138, 84, ${(0.07 + brng() * 0.09).toFixed(3)})`
          : `rgba(255, 250, 238, ${(0.1 + brng() * 0.1).toFixed(3)})`;
      bctx.lineWidth = 0.7 + brng() * 1.4;
      bctx.beginPath();
      for (let y = 0; y <= bh; y += 22) {
        const x = gx + Math.sin(y * freq + phase) * sway;
        if (y === 0) bctx.moveTo(x, y);
        else bctx.lineTo(x, y);
      }
      bctx.stroke();
    }

    // 极柔和拼板接缝
    if (s > 0) {
      bctx.strokeStyle = 'rgba(155, 114, 64, 0.13)';
      bctx.lineWidth = 1;
      bctx.beginPath();
      bctx.moveTo(sx, 0);
      bctx.lineTo(sx, bh);
      bctx.stroke();
    }
  }

  // 一两处极淡的天然木节（增加手作温暖感）
  const drawKnot = (kx: number, ky: number, rx: number, ry: number) => {
    for (let ring = 3; ring >= 1; ring--) {
      bctx.strokeStyle = `rgba(165, 120, 68, ${(0.06 + (4 - ring) * 0.025).toFixed(3)})`;
      bctx.lineWidth = 1.2;
      bctx.beginPath();
      bctx.ellipse(kx, ky, rx * (ring * 0.5), ry * (ring * 0.5), 0.08, 0, Math.PI * 2);
      bctx.stroke();
    }
  };
  drawKnot(54, 110, 12, 26);
  drawKnot(bw - 48, bh - 122, 10, 22);

  // 左上角温暖吊灯柔光（让中央切菜区明亮舒服、视线自然聚焦）
  const spotGrad = bctx.createRadialGradient(bw * 0.44, bh * 0.38, 20, bw * 0.5, bh * 0.5, bh * 0.62);
  spotGrad.addColorStop(0, 'rgba(255, 252, 242, 0.24)');
  spotGrad.addColorStop(0.65, 'rgba(255, 245, 224, 0.02)');
  spotGrad.addColorStop(1, 'rgba(150, 104, 52, 0.14)');
  bctx.fillStyle = spotGrad;
  bctx.fillRect(0, 0, bw, bh);

  // 精致导汁凹槽（贴近边缘一圈）
  const groove = 13;
  drawRoundedRectPath(bctx, groove, groove, bw - groove * 2, bh - groove * 2, br - 10);
  bctx.strokeStyle = 'rgba(148, 106, 56, 0.22)';
  bctx.lineWidth = 3.2;
  bctx.stroke();

  drawRoundedRectPath(bctx, groove + 0.8, groove + 1.1, bw - groove * 2, bh - groove * 2, br - 10);
  bctx.strokeStyle = 'rgba(255, 250, 236, 0.42)';
  bctx.lineWidth = 1.2;
  bctx.stroke();

  // 右下角极淡的日式主厨烙印（"弾" 印章，超有细节！）
  bctx.save();
  bctx.translate(bw - 40, bh - 36);
  bctx.rotate(-0.08);
  bctx.strokeStyle = 'rgba(138, 92, 48, 0.24)';
  bctx.lineWidth = 1.6;
  drawRoundedRectPath(bctx, -13, -13, 26, 26, 5);
  bctx.stroke();
  bctx.fillStyle = 'rgba(138, 92, 48, 0.26)';
  bctx.font = '700 14px "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif';
  bctx.textAlign = 'center';
  bctx.textBaseline = 'middle';
  bctx.fillText('弹', 0, 1);
  bctx.restore();

  // 左上角圆润挂孔
  bctx.save();
  bctx.beginPath();
  bctx.roundRect(26, 22, 34, 11, 5.5);
  bctx.fillStyle = '#4e3322';
  bctx.fill();
  bctx.strokeStyle = 'rgba(116, 80, 42, 0.55)';
  bctx.lineWidth = 2;
  bctx.stroke();
  // 挂孔内侧厚度反光
  bctx.beginPath();
  bctx.roundRect(27.5, 26, 31, 6.5, 3.5);
  bctx.fillStyle = 'rgba(180, 136, 84, 0.35)';
  bctx.fill();
  bctx.restore();

  bctx.restore(); // end clip

  // 顶面外缘倒角亮边 + 细暗轮廓
  drawRoundedRectPath(bctx, 1, 1, bw - 2, bh - 2, br - 0.5);
  bctx.strokeStyle = 'rgba(255, 250, 238, 0.58)';
  bctx.lineWidth = 2;
  bctx.stroke();

  drawRoundedRectPath(bctx, 0.5, 0.5, bw - 1, bh - 1, br);
  bctx.strokeStyle = 'rgba(128, 89, 44, 0.36)';
  bctx.lineWidth = 1.2;
  bctx.stroke();

  // 3. 细腻程序化微颗粒纹理（用于雪媚娘哑光手粉、西瓜沙瓤、玉子烧海绵气孔）
  const makeGrain = (seed: number, r: number, g: number, b: number, maxA: number) => {
    const c = document.createElement('canvas');
    c.width = 96;
    c.height = 96;
    const gctx = c.getContext('2d')!;
    const rng = seededRandom(seed);
    for (let i = 0; i < 320; i++) {
      const gx = rng() * 96;
      const gy = rng() * 96;
      const rad = 0.6 + rng() * 1.4;
      gctx.fillStyle = `rgba(${r}, ${g}, ${b}, ${(rng() * maxA).toFixed(3)})`;
      gctx.beginPath();
      gctx.arc(gx, gy, rad, 0, Math.PI * 2);
      gctx.fill();
    }
    return c;
  };

  const grainLightCanvas = makeGrain(44109, 255, 255, 255, 0.34);
  const grainWarmCanvas = makeGrain(99371, 140, 68, 28, 0.16);

  const tempCtx = document.createElement('canvas').getContext('2d');
  const walnutPattern = tempCtx ? tempCtx.createPattern(walnutCanvas, 'repeat') : null;
  const grainLightPattern = tempCtx ? tempCtx.createPattern(grainLightCanvas, 'repeat') : null;
  const grainWarmPattern = tempCtx ? tempCtx.createPattern(grainWarmCanvas, 'repeat') : null;

  return { walnutPattern, walnutCanvas, boardCanvas, grainLightPattern, grainWarmPattern };
}
