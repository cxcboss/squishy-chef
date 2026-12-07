import {
  PHYSICS,
  WORLD,
  type CutDiscPiece,
  type FoodId,
  type NoodleNode,
  type NoodleStrand,
  type PrepStrip,
  type Vec2,
} from './types';
import { clamp, easeInOutCubic, randRange } from './math';
import { FOOD_RECIPES } from './recipes';

let nextStripId = 1;
let nextNoodleId = 1;
let nextDiscId = 1;

export function resetStripIds(): void {
  nextStripId = 1;
  nextNoodleId = 1;
  nextDiscId = 1;
}

/**
 * 创建贴板连切型食材实体（手打乌冬面团 / 日式太卷寿司 / 冰脆小黄瓜）
 */
export function createPrepStrip(
  recipeId: FoodId,
  groupId: number,
  x: number,
  y: number,
  options?: {
    totalCuts?: number;
    isVip?: boolean;
    isSpecialOrder?: boolean;
    z?: number;
    vz?: number;
    angle?: number;
    preFlattened?: boolean;
  }
): PrepStrip {
  const recipe = FOOD_RECIPES[recipeId];
  const cfg = recipe.stripConfig;
  if (!cfg) {
    throw new Error(`Recipe "${recipeId}" is not a PrepStrip food`);
  }
  const patNeeded = options?.preFlattened ? 0 : cfg.patNeeded;
  const startFlat = patNeeded === 0 ? 1 : 0;
  const totalCuts = Math.max(2, options?.totalCuts ?? recipe.requiredCuts);
  const fullWidth = options?.isSpecialOrder ? Math.min(276, cfg.width + 24) : cfg.width;
  const fullHeight = options?.isSpecialOrder ? cfg.height + 10 : cfg.height;

  // 保证水平连切食材完全舒展在桧木砧板安全区内
  const marginX = fullWidth * 0.5 + 32;
  const marginY = fullHeight * 0.5 + 38;
  const safeX = clamp(x, WORLD.board.x + marginX, WORLD.board.x + WORLD.board.w - marginX);
  const safeY = clamp(y, WORLD.board.y + marginY, WORLD.board.y + WORLD.board.h - marginY);

  return {
    id: nextStripId++,
    groupId,
    recipeId,
    kind: cfg.kind,
    x: safeX,
    y: safeY,
    z: options?.z ?? 36,
    vz: options?.vz ?? 120,
    angle: options?.angle ?? randRange(-0.025, 0.025),
    fullWidth,
    fullHeight,
    thickness: recipe.thickness,
    patNeeded: cfg.patNeeded,
    patDone: options?.preFlattened ? cfg.patNeeded : 0,
    flatten: startFlat,
    flattenVel: 0,
    totalCuts,
    cutsDone: 0,
    cutRatio: 0,
    cutRatioVisual: 0,
    squash: 0,
    squashVel: 0,
    wobbleX: 0,
    wobbleVx: 0,
    wobbleY: 0,
    wobbleVy: 0,
    flash: 0,
    cutFlash: 0,
    lastCutWorldX: safeX - fullWidth * 0.5,
    cutCooldown: 0.05,
    breathPhase: randRange(0, Math.PI * 2),
    isVip: Boolean(options?.isVip),
    isSpecialOrder: Boolean(options?.isSpecialOrder),
    noodles: [],
    slices: [],
    serving: false,
    serveT: 0,
    serveStartX: safeX,
    serveStartY: safeY,
    serveTargetX: WORLD.servePlate.x,
    serveTargetY: WORLD.servePlate.y,
    removing: false,
    alpha: 1,
  };
}

/**
 * 获取当前未拍扁/已展开时的可视化半宽与半高
 */
export function getStripCurrentSize(strip: PrepStrip): { w: number; h: number } {
  if (strip.kind !== 'udon') {
    return { w: strip.fullWidth, h: strip.fullHeight };
  }
  const f = clamp(strip.flatten, 0, 1.15);
  // 拍扁前是白胖圆润麻薯面团 (108 × 94)，拍扁 2 下后展开为宽大柔软面皮 (fullWidth × fullHeight)
  const w = 108 + (strip.fullWidth - 108) * f;
  const h = 94 + (strip.fullHeight - 94) * f;
  return { w, h };
}

/**
 * 获取下一刀即将落刀的世界 X 坐标（从左向右整齐推进！）
 */
export function getStripCutLineWorldX(strip: PrepStrip): number {
  const stepRatio = 1 / (strip.totalCuts + 0.15);
  const nextRatio = clamp((strip.cutsDone + 1) * stepRatio, 0.05, 0.96);
  // 切下的左侧面条/圆片稍微往左推开，主体略偏右平衡构图
  const bodyRight = strip.x + strip.fullWidth * 0.5 + 10;
  const bodyLeft = bodyRight - strip.fullWidth;
  return bodyLeft + strip.fullWidth * nextRatio;
}

/**
 * 宽松触控命中检测（支持手机单手快速连点剁切，四周留 30px 舒适冗余）
 */
export function hitTestStripPoint(strip: PrepStrip, wx: number, wy: number, pad = 30): boolean {
  if (strip.serving || strip.removing) return false;
  const { w, h } = getStripCurrentSize(strip);
  const halfW = w * 0.5 + pad + (strip.cutsDone > 0 ? 18 : 0);
  const halfH = h * 0.5 + pad;
  return Math.abs(wx - strip.x) <= halfW && Math.abs(wy - strip.y) <= halfH;
}

/**
 * 滑切线段命中检测（判断线段是否穿过连切食材包围盒）
 */
export function hitTestStripSegment(strip: PrepStrip, a: Vec2, b: Vec2, pad = 18): boolean {
  if (strip.serving || strip.removing) return false;
  const { w, h } = getStripCurrentSize(strip);
  const minX = strip.x - w * 0.5 - pad - (strip.cutsDone > 0 ? 12 : 0);
  const maxX = strip.x + w * 0.5 + pad + 12;
  const minY = strip.y - h * 0.5 - pad;
  const maxY = strip.y + h * 0.5 + pad;

  // 快速 AABB 排除
  if (Math.max(a.x, b.x) < minX || Math.min(a.x, b.x) > maxX) return false;
  if (Math.max(a.y, b.y) < minY || Math.min(a.y, b.y) > maxY) return false;

  // 采样 5 个点即可精准覆盖短滑切段
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const px = a.x + (b.x - a.x) * t;
    const py = a.y + (b.y - a.y) * t;
    if (px >= minX && px <= maxX && py >= minY && py <= maxY) return true;
  }
  return false;
}

/**
 * 拍扁乌冬面团一下（噗叽！回弹展开）
 */
export function patPrepStrip(strip: PrepStrip): { justFlattened: boolean; patDone: number; patNeeded: number } {
  strip.patDone = Math.min(strip.patNeeded, strip.patDone + 1);
  strip.squash = 0.24;
  strip.squashVel = -6.8;
  strip.flattenVel += 4.2;
  strip.flash = 0.55;
  const justFlattened = strip.patDone >= strip.patNeeded;
  // 第 1 下短冷却保证快速双拍顺手；刚展开面皮时留 0.16s 缓冲，防止同一笔余滑误切第 1 根面条
  strip.cutCooldown = justFlattened ? 0.16 : 0.045;
  return { justFlattened, patDone: strip.patDone, patNeeded: strip.patNeeded };
}

/**
 * 执行一次「贴板推切」：
 * - 乌冬面皮 → 切出 1 根 7 节柔软弹性粗乌冬面，轻柔向左滑开整齐排成一排；
 * - 太卷寿司 / 冰脆小黄瓜 → 切出 1 片微侧倒饱满圆段，多米诺骨牌般斜叠排开！
 *
 * 最后一刀时将剩余一小段尾端也一起变成最后一根面条/最后一片圆段，视觉完整零废料！
 */
export function chopPrepStrip(
  strip: PrepStrip,
  allowOvercut = false
): { cutX: number; cutY: number; completed: boolean; overcut: boolean } | null {
  if (strip.serving || strip.removing || strip.cutCooldown > 0) return null;
  if (strip.patDone < strip.patNeeded) return null;

  const isAlreadyDone = strip.cutsDone >= strip.totalCuts;
  if (isAlreadyDone && !allowOvercut) return null;

  const cutX = getStripCutLineWorldX(strip);
  const cutY = strip.y;

  strip.cutsDone++;
  strip.cutCooldown = 0.052;
  strip.flash = 0.42;
  strip.cutFlash = 1.0;
  strip.lastCutWorldX = cutX;
  strip.squash = 0.14;
  strip.squashVel = -6.2;
  strip.wobbleVx += 46;
  strip.wobbleVy += randRange(-18, 18);

  if (isAlreadyDone) {
    // VIP 过切触发
    return { cutX, cutY, completed: false, overcut: true };
  }

  const completed = strip.cutsDone >= strip.totalCuts;
  const bodyRight = strip.x + strip.fullWidth * 0.5 + 10;
  const bodyLeft = bodyRight - strip.fullWidth;
  strip.cutRatio = completed ? 1 : clamp(strip.cutsDone / strip.totalCuts, 0, 0.94);

  const idx = strip.cutsDone - 1;
  const slotW = strip.fullWidth / strip.totalCuts;

  if (strip.kind === 'udon') {
    // 饱满手打粗乌冬直径与紧密排排坐中心距（每根之间留 5.2~6.8px 清晰呼吸缝，根根分明不粘连）
    const thick = clamp(slotW * 0.54, 10.4, 13.8);
    const maxBoardSpan = WORLD.board.w - 78;
    const desiredStep = thick + clamp(thick * 0.48, 5.4, 7.0);
    const stepX =
      strip.totalCuts > 1
        ? Math.min(desiredStep, maxBoardSpan / (strip.totalCuts - 1))
        : desiredStep;

    const spawnOneNoodle = (nIdx: number, spawnX: number) => {
      const len = strip.fullHeight * randRange(0.97, 1.05);
      const segs = 7;
      const curlSign: 1 | -1 = nIdx % 2 === 0 ? 1 : -1;
      const nodes: NoodleNode[] = [];
      for (let s = 0; s < segs; s++) {
        const t = s / (segs - 1);
        const ny = strip.y + (t - 0.5) * len;
        const kick = Math.sin(t * Math.PI) * randRange(-26, 26);
        nodes.push({
          x: spawnX,
          y: ny,
          vx: -randRange(34, 62) + kick,
          vy: (t - 0.5) * randRange(8, 18),
        });
      }
      const strand: NoodleStrand = {
        id: nextNoodleId++,
        nodes,
        targetX: spawnX - 10,
        baseY: strip.y + randRange(-2.5, 2.5),
        length: len,
        thickness: thick,
        phase: nIdx * 0.92 + randRange(-0.18, 0.18),
        curlSign,
        z: 3,
        vz: randRange(88, 132),
        serveStartX: spawnX,
        serveStartY: strip.y,
      };
      strip.noodles.push(strand);
    };

    const spawnX = bodyLeft + (idx + 0.5) * slotW;
    spawnOneNoodle(idx, spawnX);
    if (completed && strip.noodles.length < strip.totalCuts) {
      spawnOneNoodle(strip.noodles.length, bodyRight - slotW * 0.4);
    }

    // 刀背轻推排布：半切时紧贴剩余面皮左侧整齐排开；切满后整排丝滑居中铺满砧板！
    const count = strip.noodles.length;
    const minLeftX = WORLD.board.x + 42;
    if (completed) {
      const totalSpan = stepX * Math.max(0, count - 1);
      const startX = strip.x - totalSpan * 0.5;
      for (let k = 0; k < count; k++) {
        strip.noodles[k].targetX = startX + k * stepX;
      }
    } else {
      const remainLeft = bodyLeft + strip.fullWidth * strip.cutRatio;
      const anchorRight = remainLeft - (thick * 0.5 + 11);
      const rawStart = anchorRight - (count - 1) * stepX;
      const startX = Math.max(minLeftX, rawStart);
      const activeStep =
        count > 1 && rawStart < minLeftX ? (anchorRight - minLeftX) / (count - 1) : stepX;
      for (let k = 0; k < count; k++) {
        strip.noodles[k].targetX = startX + k * activeStep;
      }
    }
  } else {
    // 寿司卷 / 小黄瓜：切出一片微侧翻饱满圆段，多米诺骨牌般优雅斜叠排开！
    const isSushi = strip.kind === 'sushi';
    const spreadSpan = Math.min(WORLD.board.w - 86, strip.fullWidth + 46);
    const startX = strip.x - spreadSpan * 0.5 + 16;
    const spacing = spreadSpan / Math.max(1, strip.totalCuts);
    const targetX = startX + idx * spacing;
    // 微微错落成自然活泼的手作摆盘微弧
    const arcY = Math.sin((idx / Math.max(1, strip.totalCuts - 1)) * Math.PI) * -5;
    const targetY = strip.y + arcY + randRange(-2.5, 2.5);
    const spawnX = bodyLeft + (idx + 0.5) * slotW;

    const disc: CutDiscPiece = {
      id: nextDiscId++,
      kind: isSushi ? 'sushi' : 'cucumber',
      x: spawnX,
      y: strip.y,
      targetX,
      targetY,
      z: 3,
      vz: isSushi ? randRange(88, 130) : randRange(120, 175),
      rx: isSushi ? 20 : 17,
      ry: isSushi ? 25 : 21,
      thick: isSushi ? 9.5 : 5.2,
      tilt: 0.1,
      rot: randRange(-0.14, 0.14) + (isSushi ? -0.06 : -0.1),
      squash: 0.18,
      squashVel: -6.4,
      seedOffset: randRange(0, Math.PI * 2),
      serveStartX: targetX,
      serveStartY: targetY,
    };
    strip.slices.push(disc);
  }

  return { cutX, cutY, completed, overcut: false };
}

/**
 * 启动连切食材整排飞入右上角出餐盘
 */
export function startStripServe(strip: PrepStrip): void {
  if (strip.serving) return;
  strip.serving = true;
  strip.serveT = 0;
  strip.serveStartX = strip.x;
  strip.serveStartY = strip.y;
  strip.serveTargetX = WORLD.servePlate.x + randRange(-28, 28);
  strip.serveTargetY = WORLD.servePlate.y + randRange(-6, 6);
  for (const n of strip.noodles) {
    n.serveStartX = n.nodes[Math.floor(n.nodes.length * 0.5)]?.x ?? n.targetX;
    n.serveStartY = n.baseY;
  }
  for (const d of strip.slices) {
    d.serveStartX = d.x;
    d.serveStartY = d.y;
  }
}

/**
 * 固定步长更新连切食材本体、拍扁弹簧、软体面条波浪与骨牌圆片物理
 */
export function stepPrepStripPhysics(strip: PrepStrip, dt: number, time: number): void {
  if (strip.cutCooldown > 0) strip.cutCooldown = Math.max(0, strip.cutCooldown - dt);
  if (strip.flash > 0) strip.flash = Math.max(0, strip.flash - dt * 5.5);
  if (strip.cutFlash > 0) strip.cutFlash = Math.max(0, strip.cutFlash - dt * 6.5);
  strip.breathPhase += dt * 2.8;

  if (strip.removing) {
    strip.alpha = Math.max(0, strip.alpha - dt * 4.5);
    strip.z += 120 * dt;
    return;
  }

  if (strip.serving) {
    strip.serveT = Math.min(1, strip.serveT + dt * 2.35);
    const e = easeInOutCubic(strip.serveT);
    const arc = Math.sin(strip.serveT * Math.PI) * 52;
    const tx = strip.serveTargetX;
    const ty = strip.serveTargetY;
    strip.x = strip.serveStartX + (tx - strip.serveStartX) * e;
    strip.y = strip.serveStartY + (ty - strip.serveStartY) * e - arc;
    strip.alpha = strip.serveT > 0.72 ? (1 - strip.serveT) / 0.28 : 1;

    // 整排面条齐刷刷跟着飞进出餐盘！
    for (let ni = 0; ni < strip.noodles.length; ni++) {
      const n = strip.noodles[ni];
      const stagger = clamp((strip.serveT - ni * 0.018) / (1 - Math.min(0.25, strip.noodles.length * 0.018)), 0, 1);
      const ne = easeInOutCubic(stagger);
      const nArc = Math.sin(stagger * Math.PI) * 48;
      const cx = n.serveStartX + (tx - n.serveStartX) * ne;
      const cy = n.serveStartY + (ty - n.serveStartY) * ne - nArc;
      const shrink = 1 - ne * 0.62;
      const segs = n.nodes.length;
      for (let s = 0; s < segs; s++) {
        const t = s / (segs - 1);
        n.nodes[s].x = cx + Math.sin(time * 12 + n.phase + s) * 3.5 * shrink;
        n.nodes[s].y = cy + (t - 0.5) * n.length * shrink;
      }
    }

    // 整溜寿司段/黄瓜片像彩虹桥一样依次飞进出餐盘！
    for (let di = 0; di < strip.slices.length; di++) {
      const d = strip.slices[di];
      const stagger = clamp((strip.serveT - di * 0.024) / (1 - Math.min(0.28, strip.slices.length * 0.024)), 0, 1);
      const de = easeInOutCubic(stagger);
      d.x = d.serveStartX + (tx - d.serveStartX) * de;
      d.y = d.serveStartY + (ty - d.serveStartY) * de - Math.sin(stagger * Math.PI) * 56;
    }
    return;
  }

  // 落地抛物弹跳
  if (strip.z > 0 || strip.vz !== 0) {
    strip.vz -= PHYSICS.gravityZ * dt;
    strip.z += strip.vz * dt;
    if (strip.z <= 0) {
      strip.z = 0;
      if (Math.abs(strip.vz) > 120) {
        strip.squash = Math.min(0.22, Math.abs(strip.vz) * 0.0005);
        strip.squashVel = -4.5;
        strip.vz = Math.abs(strip.vz) * 0.28;
      } else {
        strip.vz = 0;
      }
    }
  }

  // 拍扁展开二阶欠阻尼弹簧（Q 弹过冲超有手感！）
  const targetFlat = strip.patNeeded > 0 ? strip.patDone / strip.patNeeded : 1;
  const fAcc = (targetFlat - strip.flatten) * 190 - strip.flattenVel * 11.5;
  strip.flattenVel = clamp(strip.flattenVel + fAcc * dt, -14, 14);
  strip.flatten = clamp(strip.flatten + strip.flattenVel * dt, 0, 1.14);

  // 切口推进平滑追随
  strip.cutRatioVisual += (strip.cutRatio - strip.cutRatioVisual) * Math.min(1, dt * 22);

  // 体积守恒挤压弹簧
  const sAcc = -240 * strip.squash - 11.5 * strip.squashVel;
  strip.squashVel = clamp(strip.squashVel + sAcc * dt, -14, 14);
  strip.squash = clamp(strip.squash + strip.squashVel * dt, -0.26, 0.3);

  // 主体受刀轻微左右抖动回弹
  strip.wobbleVx += (-260 * strip.wobbleX - 15 * strip.wobbleVx) * dt;
  strip.wobbleVy += (-260 * strip.wobbleY - 15 * strip.wobbleVy) * dt;
  strip.wobbleX = clamp(strip.wobbleX + strip.wobbleVx * dt, -14, 14);
  strip.wobbleY = clamp(strip.wobbleY + strip.wobbleVy * dt, -10, 10);

  // 更新每根切出的 Q 弹粗乌冬面条（7 节柔软 S 弯轻颤！）
  for (const n of strip.noodles) {
    if (n.z > 0 || n.vz !== 0) {
      n.vz -= PHYSICS.gravityZ * 0.85 * dt;
      n.z += n.vz * dt;
      if (n.z <= 0) {
        n.z = 0;
        n.vz = Math.abs(n.vz) > 70 ? Math.abs(n.vz) * 0.25 : 0;
      }
    }
    const segs = n.nodes.length;
    for (let s = 0; s < segs; s++) {
      const node = n.nodes[s];
      const t = s / (segs - 1);
      // 同向渐进柔和微弯（像大师一刀刀切出的柔顺手打粗乌冬，根根平行不交叉打结！）+ 呼吸轻颤
      const restWave = Math.sin(t * Math.PI * 1.18 + n.phase * 0.24) * 3.1;
      const alive = Math.sin(time * 4.0 + n.phase * 0.55 + t * 2.0) * 0.9;
      const gx = n.targetX + restWave + alive;
      const gy = n.baseY + (t - 0.5) * n.length;
      node.vx += (gx - node.x) * 145 * dt;
      node.vy += (gy - node.y) * 145 * dt;
      const damp = Math.exp(-9.5 * dt);
      node.vx *= damp;
      node.vy *= damp;
      node.x += node.vx * dt;
      node.y += node.vy * dt;
    }
  }

  // 更新每片切出的寿司段 / 黄瓜圆片（滑开 + 微微侧倒露大剖面！）
  for (const d of strip.slices) {
    if (d.z > 0 || d.vz !== 0) {
      d.vz -= PHYSICS.gravityZ * 0.9 * dt;
      d.z += d.vz * dt;
      if (d.z <= 0) {
        d.z = 0;
        if (Math.abs(d.vz) > 85) {
          d.squash = 0.14;
          d.squashVel = -5.0;
          d.vz = Math.abs(d.vz) * 0.28;
        } else {
          d.vz = 0;
        }
      }
    }
    const follow = Math.min(1, dt * 16);
    d.x += (d.targetX - d.x) * follow;
    d.y += (d.targetY - d.y) * follow;
    d.tilt += (1 - d.tilt) * Math.min(1, dt * 14);
    const da = -220 * d.squash - 12 * d.squashVel;
    d.squashVel = clamp(d.squashVel + da * dt, -10, 10);
    d.squash = clamp(d.squash + d.squashVel * dt, -0.22, 0.25);
  }
}
