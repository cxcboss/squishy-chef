import {
  PHYSICS,
  WORLD,
  type FoodId,
  type PolyVertex,
  type SlicePiece,
  type Tentacle,
  type TentacleNode,
  type Vec2,
} from './types';
import {
  TAU,
  clamp,
  easeInOutCubic,
  randRange,
  rotatePoint,
  segmentsIntersect,
} from './math';
import {
  createCapsulePolygon,
  createDomePolygon,
  createOvalPolygon,
  createRoundedRectPolygon,
  polygonArea,
  polygonBoundRadius,
  splitPolygonBySegment,
} from './polygon';
import { FOOD_RECIPES } from './recipes';

let nextPieceId = 1;
let nextTentacleId = 1;

export function resetEntityIds(): void {
  nextPieceId = 1;
  nextTentacleId = 1;
}

/**
 * 按配方构建初始饱满凸多边形
 */
export function buildRecipePolygon(recipeId: FoodId): PolyVertex[] {
  const r = FOOD_RECIPES[recipeId];
  switch (r.shape) {
    case 'circle':
      return createOvalPolygon(r.rx, r.ry, 26);
    case 'oval':
      return createOvalPolygon(r.rx, r.ry, 26);
    case 'dome':
      return createDomePolygon(r.rx, r.ry, 26);
    case 'capsule':
      return createCapsulePolygon(r.rx, r.ry);
    case 'roundedRect':
      return createRoundedRectPolygon(r.rx, r.ry, r.cornerRadius ?? 14, 5);
  }
}

/**
 * 创建完整食材主体与（若是章鱼）多节弹性触手
 */
export function createFoodEntities(
  recipeId: FoodId,
  groupId: number,
  x: number,
  y: number,
  options?: {
    vx?: number;
    vy?: number;
    z?: number;
    vz?: number;
    angle?: number;
    isTitleDemo?: boolean;
  }
): { piece: SlicePiece; tentacles: Tentacle[] } {
  const recipe = FOOD_RECIPES[recipeId];
  const vertices = buildRecipePolygon(recipeId);
  const area = polygonArea(vertices);
  const angle = options?.angle ?? randRange(-0.18, 0.18);

  const piece: SlicePiece = {
    id: nextPieceId++,
    groupId,
    recipeId,
    x,
    y,
    vx: options?.vx ?? 0,
    vy: options?.vy ?? 0,
    z: options?.z ?? 0,
    vz: options?.vz ?? 0,
    angle,
    angularVel: 0,
    vertices: options?.isTitleDemo
      ? vertices.map((v) => ({ ...v, x: v.x * 1.2, y: v.y * 1.2 }))
      : vertices,
    area: options?.isTitleDemo ? area * 1.44 : area,
    origArea: options?.isTitleDemo ? area * 1.44 : area,
    boundRadius: polygonBoundRadius(vertices) * (options?.isTitleDemo ? 1.2 : 1),
    texOriginX: 0,
    texOriginY: 0,
    squash: 0,
    squashVel: 0,
    squashAngle: 0,
    stiffness: recipe.stiffness,
    damping: recipe.damping,
    thickness: recipe.thickness,
    flash: 0,
    cutCooldown: 0.05,
    generation: 0,
    isMainBody: true,
    hasBeenCut: false,
    mood: recipe.isHazard ? 'angry' : 'happy',
    moodTimer: 0,
    blinkTimer: randRange(1.4, 3.6),
    guideHitFlags: recipe.guides.map(() => false),
    serving: false,
    serveT: 0,
    serveStartX: x,
    serveStartY: y,
    serveStartScale: 1,
    serveTargetX: WORLD.servePlate.x,
    serveTargetY: WORLD.servePlate.y,
    removing: false,
    alpha: 1,
    isTitleDemo: options?.isTitleDemo ?? false,
    breathPhase: randRange(0, TAU),
  };

  const tentacles: Tentacle[] = [];
  if (recipe.isOctopus) {
    const count = recipe.tentacleCount ?? 6;
    const demoScale = options?.isTitleDemo ? 1.22 : 1;
    const totalLen = (recipe.tentacleLength ?? 62) * demoScale;
    const segCount = recipe.isBoss ? 9 : 8;
    const baseRadius = (recipe.isBoss ? 14.5 : 11) * demoScale;

    // 俯视放射状舒展触手，下方略密、上方留出大眼睛萌感空间
    for (let i = 0; i < count; i++) {
      let baseAngle: number;
      if (count === 6) {
        const spread = [-0.28, 0.22, 0.72, Math.PI - 0.72, Math.PI - 0.22, Math.PI + 0.28];
        baseAngle = spread[i];
      } else {
        baseAngle = (i / count) * TAU + 0.22;
      }
      const worldAngle = angle + baseAngle;
      const attachX = x + Math.cos(worldAngle) * (recipe.rx * demoScale * 0.76);
      const attachY = y + Math.sin(worldAngle) * (recipe.ry * demoScale * 0.76);
      const step = totalLen / (segCount - 1);

      const nodes: TentacleNode[] = [];
      for (let s = 0; s < segCount; s++) {
        const t = s / (segCount - 1);
        const curve = Math.sin(t * Math.PI * 1.15) * (i % 2 === 0 ? 1 : -1) * 10;
        const perpX = -Math.sin(worldAngle);
        const perpY = Math.cos(worldAngle);
        nodes.push({
          x: attachX + Math.cos(worldAngle) * step * s + perpX * curve,
          y: attachY + Math.sin(worldAngle) * step * s + perpY * curve,
          vx: 0,
          vy: 0,
          radius: baseRadius * (1 - t * 0.62),
        });
      }

      tentacles.push({
        id: nextTentacleId++,
        baseAngle,
        baseDist: 0.76,
        phase: (i / count) * TAU + randRange(-0.2, 0.2),
        detached: false,
        nodes,
        cutCooldown: 0.04,
        z: piece.z,
        vz: piece.vz,
        color: recipe.palette.outer,
        colorDark: recipe.palette.outerDark,
        innerColor: recipe.palette.inner,
        serving: false,
        serveT: 0,
        serveStartX: attachX,
        serveStartY: attachY,
        groupId,
        alpha: 1,
        cutStart: false,
        cutEnd: false,
      });
    }
  }

  return { piece, tentacles };
}

/**
 * 将世界坐标转换到切块局部坐标
 */
export function worldToPieceLocal(piece: SlicePiece, wx: number, wy: number): Vec2 {
  return rotatePoint(wx - piece.x, wy - piece.y, -piece.angle);
}

/**
 * 将切块局部坐标转换到世界坐标
 */
export function pieceLocalToWorld(piece: SlicePiece, lx: number, ly: number): Vec2 {
  const r = rotatePoint(lx, ly, piece.angle);
  return { x: piece.x + r.x, y: piece.y + r.y };
}

/**
 * 给切块施加一次 Q 弹局部冲量（用于落地、碰撞、轻点戳一戳、切割震荡）
 */
export function applyJiggleImpulse(
  piece: SlicePiece,
  worldPoint: Vec2,
  impulseX: number,
  impulseY: number,
  radius = 75,
  squashKick = 0.24
): void {
  const localP = worldToPieceLocal(piece, worldPoint.x, worldPoint.y);
  const localImp = rotatePoint(impulseX, impulseY, -piece.angle);
  const maxVel = 360;

  for (const v of piece.vertices) {
    const d = Math.hypot(v.x - localP.x, v.y - localP.y);
    const falloff = Math.exp(-(d * d) / (2 * radius * radius * 0.45));
    v.vox = clamp(v.vox + localImp.x * falloff, -maxVel, maxVel);
    v.voy = clamp(v.voy + localImp.y * falloff, -maxVel, maxVel);
  }

  const impLen = Math.hypot(impulseX, impulseY);
  if (impLen > 1) {
    piece.squashAngle = Math.atan2(impulseY, impulseX) - piece.angle;
  }
  piece.squashVel = clamp(piece.squashVel + squashKick * 14, -12, 12);
}

/**
 * 给切块施加均匀果冻径向弹跳（落地 duang 效果）
 */
export function applyRadialBounce(piece: SlicePiece, strength: number): void {
  const clamped = clamp(strength, 0.1, 1.4);
  piece.squashVel = clamp(piece.squashVel - clamped * 6.8, -10, 10);
  piece.squash = clamp(piece.squash + clamped * 0.1, -0.24, 0.24);

  const n = piece.vertices.length;
  for (let i = 0; i < n; i++) {
    const v = piece.vertices[i];
    const len = Math.hypot(v.x, v.y) || 1;
    const wave = 1 + 0.35 * Math.sin(i * 1.9);
    const boost = clamped * 125 * wave;
    v.vox = clamp(v.vox + (v.x / len) * boost, -260, 260);
    v.voy = clamp(v.voy + (v.y / len) * boost, -260, 260);
  }
}

/**
 * 手指慢滑靠近食材时施加轻微“刀刃压凹”反馈
 */
export function applyBladeIndent(piece: SlicePiece, wx: number, wy: number, vx: number, vy: number): void {
  const distCenter = Math.hypot(wx - piece.x, wy - piece.y);
  if (distCenter > piece.boundRadius + 24) return;
  const localP = worldToPieceLocal(piece, wx, wy);
  const localV = rotatePoint(vx, vy, -piece.angle);

  for (const v of piece.vertices) {
    const dx = v.x - localP.x;
    const dy = v.y - localP.y;
    const d = Math.hypot(dx, dy);
    if (d < 34 && d > 0.5) {
      const f = (1 - d / 34) * 32;
      v.vox = clamp(v.vox + (dx / d) * f + localV.x * 0.04, -220, 220);
      v.voy = clamp(v.voy + (dy / d) * f + localV.y * 0.04, -220, 220);
    }
  }
}

/**
 * 使用世界坐标滑动线段尝试切开单个切块，返回新生成的两块与切点信息
 */
export function trySlicePiece(
  piece: SlicePiece,
  worldA: Vec2,
  worldB: Vec2
): {
  pieces: [SlicePiece, SlicePiece];
  cutMidWorld: Vec2;
  cutAngle: number;
  cutLength: number;
} | null {
  if (piece.cutCooldown > 0 || piece.serving || piece.removing) return null;

  // 快速包围圆过滤
  const minX = Math.min(worldA.x, worldB.x) - piece.boundRadius - 14;
  const maxX = Math.max(worldA.x, worldB.x) + piece.boundRadius + 14;
  const minY = Math.min(worldA.y, worldB.y) - piece.boundRadius - 14;
  const maxY = Math.max(worldA.y, worldB.y) + piece.boundRadius + 14;
  if (piece.x < minX || piece.x > maxX || piece.y < minY || piece.y > maxY) {
    return null;
  }

  const localA = worldToPieceLocal(piece, worldA.x, worldA.y);
  const localB = worldToPieceLocal(piece, worldB.x, worldB.y);

  // 允许最多切到 4 代，避免产生看不清的微粒
  const minArea = Math.max(PHYSICS.minSliceArea, piece.origArea * 0.045);
  if (piece.area < minArea * 1.9 || piece.generation >= 4) return null;

  const split = splitPolygonBySegment(piece.vertices, localA, localB, minArea, 12);
  if (!split) return null;

  const cutAngle = Math.atan2(worldB.y - worldA.y, worldB.x - worldA.x);
  const dirX = Math.cos(cutAngle);
  const dirY = Math.sin(cutAngle);
  // 垂直于刀痕的单位法向量（指向 positive 侧）
  const normX = -dirY;
  const normY = dirX;

  const buildChild = (
    half: { vertices: PolyVertex[]; centroid: Vec2; area: number },
    sideSign: 1 | -1,
    isLarger: boolean
  ): SlicePiece => {
    const worldOffset = rotatePoint(half.centroid.x, half.centroid.y, piece.angle);
    const sepSpeed = randRange(135, 195);
    const shearSpeed = randRange(24, 52) * sideSign;
    const child: SlicePiece = {
      id: nextPieceId++,
      groupId: piece.groupId,
      recipeId: piece.recipeId,
      x: piece.x + worldOffset.x + normX * sideSign * 3.5,
      y: piece.y + worldOffset.y + normY * sideSign * 3.5,
      vx: piece.vx * 0.65 + normX * sideSign * sepSpeed + dirX * shearSpeed,
      vy: piece.vy * 0.65 + normY * sideSign * sepSpeed + dirY * shearSpeed,
      z: Math.max(piece.z, 2),
      vz: randRange(165, 255),
      angle: piece.angle,
      angularVel: piece.angularVel * 0.5 + sideSign * randRange(1.1, 2.9),
      vertices: half.vertices,
      area: half.area,
      origArea: piece.origArea,
      boundRadius: polygonBoundRadius(half.vertices),
      // 关键：锁定原始材质中心，确保切开后纹理严丝合缝！
      texOriginX: piece.texOriginX - half.centroid.x,
      texOriginY: piece.texOriginY - half.centroid.y,
      squash: 0.17,
      squashVel: -5.6,
      squashAngle: cutAngle - piece.angle,
      stiffness: piece.stiffness,
      damping: piece.damping * 0.94,
      thickness: piece.thickness,
      flash: 0.9,
      cutCooldown: PHYSICS.pieceSliceCooldown,
      generation: piece.generation + 1,
      isMainBody: piece.isMainBody && isLarger,
      hasBeenCut: true,
      mood: 'ouch',
      moodTimer: 0.65,
      blinkTimer: randRange(1.5, 3.0),
      guideHitFlags: [...piece.guideHitFlags],
      serving: false,
      serveT: 0,
      serveStartX: 0,
      serveStartY: 0,
      serveStartScale: 1,
      serveTargetX: WORLD.servePlate.x,
      serveTargetY: WORLD.servePlate.y,
      removing: false,
      alpha: 1,
      breathPhase: piece.breathPhase + sideSign * 0.5,
    };

    // 给新切口顶点施加向内的绷断回弹果冻波！
    const localNorm = rotatePoint(normX * sideSign, normY * sideSign, -piece.angle);
    for (const v of child.vertices) {
      if (v.isCut) {
        v.ox = -localNorm.x * 4.2;
        v.oy = -localNorm.y * 4.2;
        v.vox = localNorm.x * randRange(145, 230);
        v.voy = localNorm.y * randRange(145, 230);
      } else {
        v.vox = localNorm.x * randRange(35, 85);
        v.voy = localNorm.y * randRange(35, 85);
      }
    }

    return child;
  };

  const posLarger = split.positive.area >= split.negative.area;
  const childPos = buildChild(split.positive, 1, posLarger);
  const childNeg = buildChild(split.negative, -1, !posLarger);
  const cutMidWorld = pieceLocalToWorld(piece, split.cutMidpoint.x, split.cutMidpoint.y);

  return {
    pieces: [childPos, childNeg],
    cutMidWorld,
    cutAngle,
    cutLength: split.cutLength,
  };
}

/**
 * 尝试用世界坐标线段切断章鱼触手（支持精准在交点处分段，断腿还能继续再切！）
 */
export function trySliceTentacle(
  tentacle: Tentacle,
  worldA: Vec2,
  worldB: Vec2
): {
  severed: Tentacle;
  hitPoint: Vec2;
  removeOriginal: boolean;
} | null {
  if (tentacle.cutCooldown > 0 || tentacle.serving || tentacle.nodes.length < 3) {
    return null;
  }

  const cutAngle = Math.atan2(worldB.y - worldA.y, worldB.x - worldA.x);
  const normX = -Math.sin(cutAngle);
  const normY = Math.cos(cutAngle);
  const dirX = Math.cos(cutAngle);
  const dirY = Math.sin(cutAngle);

  for (let i = 0; i < tentacle.nodes.length - 1; i++) {
    const n0 = tentacle.nodes[i];
    const n1 = tentacle.nodes[i + 1];
    const hit = segmentsIntersect(
      worldA,
      worldB,
      n0,
      n1,
      Math.max(8, (n0.radius + n1.radius) * 0.52)
    );
    if (!hit) continue;

    // 切点至少留出 2 个节点给被切下来的断段（若贴近根部则整条切下）
    const splitIdx = clamp(i + 1, 1, tentacle.nodes.length - 2);
    const keepNodes = tentacle.nodes.slice(0, splitIdx);
    const tailNodes = tentacle.nodes.slice(splitIdx).map((node, idx) => {
      const side =
        (node.x - hit.x) * normX + (node.y - hit.y) * normY >= 0 ? 1 : -1;
      const spread = 125 + idx * 14;
      return {
        x: node.x + normX * side * 4,
        y: node.y + normY * side * 4,
        vx: node.vx * 0.4 + normX * side * spread + dirX * randRange(-40, 60),
        vy: node.vy * 0.4 + normY * side * spread + dirY * randRange(-40, 60),
        radius: node.radius,
      };
    });

    // 在断口补上精准切点节点，让雪白圆切面严丝合缝
    const cutRadius = (n0.radius + n1.radius) * 0.5;
    tailNodes.unshift({
      x: hit.x,
      y: hit.y,
      vx: tailNodes[0].vx * 0.9,
      vy: tailNodes[0].vy * 0.9,
      radius: cutRadius,
    });

    const severed: Tentacle = {
      id: nextTentacleId++,
      baseAngle: tentacle.baseAngle,
      baseDist: tentacle.baseDist,
      phase: tentacle.phase + 1.1,
      detached: true,
      nodes: tailNodes,
      cutCooldown: 0.12,
      z: Math.max(tentacle.z, 3),
      vz: randRange(180, 260),
      color: tentacle.color,
      colorDark: tentacle.colorDark,
      innerColor: tentacle.innerColor,
      serving: false,
      serveT: 0,
      serveStartX: hit.x,
      serveStartY: hit.y,
      groupId: tentacle.groupId,
      alpha: 1,
      cutStart: true,
      cutEnd: tentacle.cutEnd,
    };

    if (keepNodes.length >= 2) {
      tentacle.nodes = keepNodes;
      tentacle.cutEnd = true;
      tentacle.cutCooldown = 0.14;
      // 母体残端微微回弹收缩
      const last = tentacle.nodes[tentacle.nodes.length - 1];
      const first = tentacle.nodes[0];
      const bx = first.x - last.x;
      const by = first.y - last.y;
      const bl = Math.hypot(bx, by) || 1;
      last.vx += (bx / bl) * 140;
      last.vy += (by / bl) * 140;
      return { severed, hitPoint: hit, removeOriginal: false };
    }

    return { severed, hitPoint: hit, removeOriginal: true };
  }

  return null;
}

/**
 * 固定步长更新单个软体切块的运动、弹跳、边界回弹与果冻顶点波动
 * @returns 若发生明显落地反弹则返回冲击强度（用于触发 duang 音效）
 */
export function stepPiecePhysics(piece: SlicePiece, dt: number, time: number): number {
  let bounceImpact = 0;

  if (piece.cutCooldown > 0) piece.cutCooldown = Math.max(0, piece.cutCooldown - dt);
  if (piece.flash > 0) piece.flash = Math.max(0, piece.flash - dt * 6.5);
  if (piece.moodTimer > 0) {
    piece.moodTimer -= dt;
    if (piece.moodTimer <= 0) {
      const recipe = FOOD_RECIPES[piece.recipeId];
      piece.mood = recipe.isHazard ? 'angry' : piece.hasBeenCut ? 'dizzy' : 'happy';
    }
  }
  piece.blinkTimer -= dt;
  if (piece.blinkTimer <= -0.14) {
    piece.blinkTimer = randRange(1.8, 4.2);
  }
  piece.breathPhase += dt * (piece.isTitleDemo ? 2.8 : 3.4);

  if (piece.serving) {
    piece.serveT = Math.min(1, piece.serveT + dt * 2.55);
    const e = easeInOutCubic(piece.serveT);
    const arc = Math.sin(piece.serveT * Math.PI) * 58;
    piece.x = piece.serveStartX + (piece.serveTargetX - piece.serveStartX) * e;
    piece.y = piece.serveStartY + (piece.serveTargetY - piece.serveStartY) * e - arc * 0.45;
    piece.z = arc;
    piece.angle += dt * 4.5;
    piece.alpha = piece.serveT > 0.8 ? (1 - piece.serveT) / 0.2 : 1;
    return 0;
  }

  if (piece.removing) {
    piece.alpha = Math.max(0, piece.alpha - dt * 3.0);
  }

  // 水平位移与砧板阻尼（空中阻尼小、落地摩擦力适中）
  const drag = piece.z > 1 ? PHYSICS.boardDrag * 0.25 : PHYSICS.boardDrag;
  const decay = Math.exp(-drag * dt);
  piece.vx *= decay;
  piece.vy *= decay;
  piece.x += piece.vx * dt;
  piece.y += piece.vy * dt;

  // 标题页大章鱼 gently 保持在砧板正中央浮动呼吸
  if (piece.isTitleDemo) {
    const homeX = WORLD.board.x + WORLD.board.w * 0.5;
    const homeY = WORLD.board.y + WORLD.board.h * 0.51;
    piece.vx += (homeX - piece.x) * 18 * dt;
    piece.vy += (homeY - piece.y) * 18 * dt;
    piece.angularVel += (Math.sin(time * 1.1) * 0.08 - piece.angle) * 14 * dt;
  }

  // 旋转阻尼
  piece.angularVel *= Math.exp(-PHYSICS.angDrag * dt);
  piece.angle += piece.angularVel * dt;

  // 垂直高度弹跳（实现立体落地 duang 感）
  if (piece.z > 0 || piece.vz !== 0) {
    piece.vz -= PHYSICS.gravityZ * dt;
    piece.z += piece.vz * dt;
    if (piece.z <= 0) {
      piece.z = 0;
      const impact = -piece.vz;
      if (impact > 95) {
        const bounceRatio = piece.stiffness < 165 ? 0.38 : 0.26;
        piece.vz = impact * bounceRatio;
        const normImpact = clamp(impact / 520, 0.15, 1.0);
        applyRadialBounce(piece, normImpact * 0.65);
        bounceImpact = normImpact;
      } else {
        piece.vz = 0;
      }
    }
  }

  // 砧板内边界柔和弹性约束（允许进入动画时先从边缘滑入）
  const margin = Math.min(piece.boundRadius * 0.72, 46);
  const left = WORLD.board.x + 12 + margin;
  const right = WORLD.board.x + WORLD.board.w - 12 - margin;
  const top = WORLD.board.y + 14 + margin;
  const bottom = WORLD.board.y + WORLD.board.h - 16 - margin;

  if (piece.x < left && piece.vx < 0) {
    piece.x = left;
    const spd = Math.abs(piece.vx);
    piece.vx = spd * 0.52;
    if (spd > 65) applyJiggleImpulse(piece, { x: left - margin, y: piece.y }, spd * 0.5, 0, 58, 0.18);
  } else if (piece.x > right && piece.vx > 0) {
    piece.x = right;
    const spd = Math.abs(piece.vx);
    piece.vx = -spd * 0.52;
    if (spd > 65) applyJiggleImpulse(piece, { x: right + margin, y: piece.y }, -spd * 0.5, 0, 58, 0.18);
  }
  if (piece.y < top && piece.vy < 0) {
    piece.y = top;
    const spd = Math.abs(piece.vy);
    piece.vy = spd * 0.52;
    if (spd > 65) applyJiggleImpulse(piece, { x: piece.x, y: top - margin }, 0, spd * 0.5, 58, 0.18);
  } else if (piece.y > bottom && piece.vy > 0) {
    piece.y = bottom;
    const spd = Math.abs(piece.vy);
    piece.vy = -spd * 0.52;
    if (spd > 65) applyJiggleImpulse(piece, { x: piece.x, y: bottom + margin }, 0, -spd * 0.5, 58, 0.18);
  }

  // 正交挤压拉伸二阶弹簧（限制最大形变 0.24，保证饱满胖乎乎的 Q 弹感而不拉成细长条）
  const squashAcc = -piece.stiffness * 0.85 * piece.squash - piece.damping * 1.15 * piece.squashVel;
  piece.squashVel = clamp(piece.squashVel + squashAcc * dt, -10.5, 10.5);
  piece.squash = clamp(piece.squash + piece.squashVel * dt, -0.24, 0.24);

  // 轮廓顶点局部弹簧 + 相邻张力波耦合
  const verts = piece.vertices;
  const n = verts.length;
  const k = piece.stiffness;
  const c = piece.damping * 1.1;
  const kNeighbor = k * 0.42;
  const maxOff = clamp(piece.boundRadius * 0.19, 3.5, 13);

  // 读取快照避免单帧不对称偏置
  for (let i = 0; i < n; i++) {
    const v = verts[i];
    const prev = verts[(i - 1 + n) % n];
    const next = verts[(i + 1) % n];
    const fx = -k * v.ox - c * v.vox + kNeighbor * (prev.ox + next.ox - 2 * v.ox);
    const fy = -k * v.oy - c * v.voy + kNeighbor * (prev.oy + next.oy - 2 * v.oy);
    v.vox = clamp(v.vox + fx * dt, -380, 380);
    v.voy = clamp(v.voy + fy * dt, -380, 380);
  }
  for (let i = 0; i < n; i++) {
    const v = verts[i];
    v.ox = clamp(v.ox + v.vox * dt, -maxOff, maxOff);
    v.oy = clamp(v.oy + v.voy * dt, -maxOff, maxOff);
    if (!Number.isFinite(v.ox) || !Number.isFinite(v.oy)) {
      v.ox = 0;
      v.oy = 0;
      v.vox = 0;
      v.voy = 0;
    }
  }

  return bounceImpact;
}

/**
 * 切块之间柔和 Q 弹碰撞分离（让新递来的菜和桌上的果冻互相 duang-duang 撞击）
 */
export function resolvePieceCollisions(pieces: SlicePiece[]): void {
  const len = pieces.length;
  for (let i = 0; i < len; i++) {
    const a = pieces[i];
    if (a.serving || a.removing) continue;
    for (let j = i + 1; j < len; j++) {
      const b = pieces[j];
      if (b.serving || b.removing) continue;
      if (Math.abs(a.z - b.z) > 28) continue;

      const minDist = (a.boundRadius + b.boundRadius) * 0.78;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dSq = dx * dx + dy * dy;
      if (dSq >= minDist * minDist || dSq < 1e-4) continue;

      const d = Math.sqrt(dSq);
      const nx = dx / d;
      const ny = dy / d;
      const overlap = minDist - d;

      const totalArea = a.area + b.area;
      const shareA = b.area / totalArea;
      const shareB = a.area / totalArea;

      a.x -= nx * overlap * shareA * 0.55;
      a.y -= ny * overlap * shareA * 0.55;
      b.x += nx * overlap * shareB * 0.55;
      b.y += ny * overlap * shareB * 0.55;

      const relVx = b.vx - a.vx;
      const relVy = b.vy - a.vy;
      const sepVel = relVx * nx + relVy * ny;
      if (sepVel < 0) {
        const restitution = 0.42;
        const jImp = -(1 + restitution) * sepVel;
        a.vx -= nx * jImp * shareA;
        a.vy -= ny * jImp * shareA;
        b.vx += nx * jImp * shareB;
        b.vy += ny * jImp * shareB;

        if (-sepVel > 45) {
          const hitPt = { x: a.x + nx * a.boundRadius * 0.65, y: a.y + ny * a.boundRadius * 0.65 };
          const strength = clamp(-sepVel * 0.45, 25, 130);
          applyJiggleImpulse(a, hitPt, -nx * strength, -ny * strength, 52, 0.14);
          applyJiggleImpulse(b, hitPt, nx * strength, ny * strength, 52, 0.14);
        }
      }
    }
  }
}

/**
 * 固定步长更新章鱼多节触手（波浪蠕动 + 指针躲避 + 距离约束）
 */
export function stepTentaclePhysics(
  tentacle: Tentacle,
  host: SlicePiece | undefined,
  dt: number,
  time: number,
  pointerWorld: Vec2 | null
): void {
  if (tentacle.cutCooldown > 0) tentacle.cutCooldown = Math.max(0, tentacle.cutCooldown - dt);

  if (tentacle.serving) {
    tentacle.serveT = Math.min(1, tentacle.serveT + dt * 2.7);
    const e = easeInOutCubic(tentacle.serveT);
    const tx = WORLD.servePlate.x;
    const ty = WORLD.servePlate.y;
    const head = tentacle.nodes[0];
    const targetX = tentacle.serveStartX + (tx - tentacle.serveStartX) * e;
    const targetY = tentacle.serveStartY + (ty - tentacle.serveStartY) * e - Math.sin(tentacle.serveT * Math.PI) * 32;
    const shiftX = targetX - head.x;
    const shiftY = targetY - head.y;
    for (const node of tentacle.nodes) {
      node.x += shiftX;
      node.y += shiftY;
    }
    tentacle.alpha = tentacle.serveT > 0.72 ? (1 - tentacle.serveT) / 0.28 : 1;
    return;
  }

  const nodes = tentacle.nodes;
  if (nodes.length === 0) return;

  const restStep = host?.isTitleDemo
    ? 10.6
    : host && FOOD_RECIPES[host.recipeId].isBoss
      ? 10.2
      : 8.8;

  if (!tentacle.detached && host && !host.serving) {
    const recipe = FOOD_RECIPES[host.recipeId];
    const demoScale = host.isTitleDemo ? 1.2 : 1;
    const worldAngle = host.angle + tentacle.baseAngle;
    const breath = 1 + Math.sin(host.breathPhase) * 0.03;
    const attachX = host.x + Math.cos(worldAngle) * (recipe.rx * demoScale * tentacle.baseDist * breath);
    const attachY = host.y + Math.sin(worldAngle) * (recipe.ry * demoScale * tentacle.baseDist * breath);

    nodes[0].x = attachX;
    nodes[0].y = attachY;
    nodes[0].vx = host.vx;
    nodes[0].vy = host.vy;
    tentacle.z = host.z;

    const dirX = Math.cos(worldAngle);
    const dirY = Math.sin(worldAngle);
    const perpX = -dirY;
    const perpY = dirX;
    const speedMult = host.mood === 'ouch' ? 9.5 : host.mood === 'nervous' ? 6.2 : 3.6;

    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      const t = i / Math.max(1, nodes.length - 1);
      const wave =
        Math.sin(time * speedMult + tentacle.phase - i * 0.62) * (12 + t * 18) *
        (host.mood === 'ouch' ? 1.45 : 1);
      const curl = Math.sin(t * Math.PI * 0.85) * 6 * (tentacle.id % 2 === 0 ? 1 : -1);
      const targetX = attachX + dirX * restStep * i + perpX * (wave + curl);
      const targetY = attachY + dirY * restStep * i + perpY * (wave + curl);

      const springK = 52 - t * 14;
      n.vx += (targetX - n.x) * springK * dt;
      n.vy += (targetY - n.y) * springK * dt;

      // 玩家手指靠近时，触手微微紧张摆动躲避（超有生命感！）
      if (pointerWorld) {
        const pdx = n.x - pointerWorld.x;
        const pdy = n.y - pointerWorld.y;
        const pd = Math.hypot(pdx, pdy);
        if (pd < 68 && pd > 1) {
          const flee = (1 - pd / 68) * 260;
          n.vx += (pdx / pd) * flee * dt;
          n.vy += (pdy / pd) * flee * dt;
        }
      }

      const damp = Math.exp(-6.8 * dt);
      n.vx *= damp;
      n.vy *= damp;
      n.x += n.vx * dt;
      n.y += n.vy * dt;
    }

    // 迭代距离约束保持触手长度自然不拉丝
    for (let iter = 0; iter < 4; iter++) {
      nodes[0].x = attachX;
      nodes[0].y = attachY;
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.001;
        const diff = (d - restStep) / d;
        if (i === 0) {
          b.x -= dx * diff;
          b.y -= dy * diff;
        } else {
          a.x += dx * diff * 0.35;
          a.y += dy * diff * 0.35;
          b.x -= dx * diff * 0.65;
          b.y -= dy * diff * 0.65;
        }
      }
    }
  } else {
    // 已切断的独立章鱼腿：弹跳落地 + 微微鲜活抽动！
    if (tentacle.z > 0 || tentacle.vz !== 0) {
      tentacle.vz -= PHYSICS.gravityZ * dt;
      tentacle.z += tentacle.vz * dt;
      if (tentacle.z <= 0) {
        tentacle.z = 0;
        tentacle.vz = Math.abs(tentacle.vz) > 100 ? Math.abs(tentacle.vz) * 0.34 : 0;
      }
    }

    const left = WORLD.board.x + 18;
    const right = WORLD.board.x + WORLD.board.w - 18;
    const top = WORLD.board.y + 18;
    const bottom = WORLD.board.y + WORLD.board.h - 20;

    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      // 刚切下的鲜活微微扭动
      const wiggle = Math.sin(time * 10 + tentacle.phase + i * 0.9) * 28;
      n.vx += Math.cos(tentacle.phase + i) * wiggle * dt;
      n.vy += Math.sin(tentacle.phase + i) * wiggle * dt;

      const damp = Math.exp(-(tentacle.z > 1 ? 1.8 : 5.4) * dt);
      n.vx *= damp;
      n.vy *= damp;
      n.x += n.vx * dt;
      n.y += n.vy * dt;

      if (n.x < left) {
        n.x = left;
        n.vx = Math.abs(n.vx) * 0.45;
      } else if (n.x > right) {
        n.x = right;
        n.vx = -Math.abs(n.vx) * 0.45;
      }
      if (n.y < top) {
        n.y = top;
        n.vy = Math.abs(n.vy) * 0.45;
      } else if (n.y > bottom) {
        n.y = bottom;
        n.vy = -Math.abs(n.vy) * 0.45;
      }
    }

    for (let iter = 0; iter < 3; iter++) {
      for (let i = 0; i < nodes.length - 1; i++) {
        const a = nodes[i];
        const b = nodes[i + 1];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy) || 0.001;
        const diff = ((d - restStep) / d) * 0.5;
        a.x += dx * diff;
        a.y += dy * diff;
        b.x -= dx * diff;
        b.y -= dy * diff;
      }
    }
  }
}
