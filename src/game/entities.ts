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
  createEggPolygon,
  createFlutedBasePolygon,
  createOvalPolygon,
  createPillowPolygon,
  createRoundedRectPolygon,
  createShrimpArcPolygon,
  createWedgePolygon,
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
 * 按配方构建初始饱满凸多边形（支持楔形三文鱼、枕头年糕、波浪布丁、C 字虎虾）
 */
export function buildRecipePolygon(recipeId: FoodId): PolyVertex[] {
  const r = FOOD_RECIPES[recipeId];
  switch (r.shape) {
    case 'circle':
      return createOvalPolygon(r.rx, r.ry, 28);
    case 'oval':
      return createOvalPolygon(r.rx, r.ry, 28);
    case 'egg':
      return createEggPolygon(r.rx, r.ry, 28);
    case 'fluted':
      return createFlutedBasePolygon(r.rx, r.ry, 28);
    case 'wedge':
      return createWedgePolygon(r.rx, r.ry, 28);
    case 'pillow':
      return createPillowPolygon(r.rx, r.ry, 28);
    case 'shrimp_arc':
      return createShrimpArcPolygon(r.rx, r.ry, 28);
    case 'roundedRect':
      return createRoundedRectPolygon(r.rx, r.ry, r.cornerRadius ?? 14, 5);
  }
}

/**
 * 创建完整食材主体与（若是章鱼）多节吸盘弹性触手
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
    iceHits?: number;
    isVip?: boolean;
  }
): { piece: SlicePiece; tentacles: Tentacle[] } {
  const recipe = FOOD_RECIPES[recipeId];
  const baseVerts = buildRecipePolygon(recipeId);
  const demoScale = options?.isTitleDemo ? 1.22 : 1;
  const vertices =
    demoScale === 1
      ? baseVerts
      : baseVerts.map((v) => ({ ...v, x: v.x * demoScale, y: v.y * demoScale }));
  const area = polygonArea(vertices);
  const angle = options?.angle ?? randRange(-0.18, 0.18);
  const vx = options?.vx ?? 0;
  const vy = options?.vy ?? 0;

  const piece: SlicePiece = {
    id: nextPieceId++,
    groupId,
    recipeId,
    x,
    y,
    vx,
    vy,
    prevVx: vx,
    prevVy: vy,
    topLagX: 0,
    topLagY: 0,
    topLagVx: -vx * 0.16,
    topLagVy: -vy * 0.16,
    z: options?.z ?? 0,
    vz: options?.vz ?? 0,
    angle,
    angularVel: 0,
    vertices,
    area,
    origArea: area,
    boundRadius: polygonBoundRadius(vertices),
    texOriginX: 0,
    texOriginY: 0,
    squash: 0,
    squashVel: 0,
    squashAngle: 0,
    tipReveal: 0,
    tipRevealTarget: 0,
    stiffness: recipe.stiffness,
    damping: recipe.damping,
    thickness: recipe.thickness * (options?.isTitleDemo ? 1.15 : 1),
    flash: 0,
    cutCooldown: 0.05,
    generation: 0,
    isMainBody: true,
    hasBeenCut: false,
    mood: recipe.isHazard ? 'angry' : 'happy',
    moodTimer: 0,
    blinkTimer: randRange(1.4, 3.6),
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
    iceHp: options?.iceHits ?? 0,
    iceMaxHp: options?.iceHits ?? 0,
    iceFlash: 0,
    isVip: options?.isVip ?? false,
    stalkPhase: randRange(0, TAU),
  };

  const tentacles: Tentacle[] = [];
  if (recipe.isOctopus) {
    const count = recipe.tentacleCount ?? 6;
    const totalLen = (recipe.tentacleLength ?? 106) * demoScale;
    const segCount = recipe.isBoss ? 13 : 12;
    const baseRadius = (recipe.isBoss ? 14.0 : 10.6) * demoScale;

    for (let i = 0; i < count; i++) {
      let baseAngle: number;
      if (count === 6) {
        // 6 条修长灵活触手：两侧舒展 + 下方优雅撇开，绝不挡脸且超级好切！
        const spread = [-0.36, 0.22, 0.88, Math.PI - 0.88, Math.PI - 0.22, Math.PI + 0.36];
        baseAngle = spread[i];
      } else {
        baseAngle = (i / count) * TAU + 0.26;
      }
      const worldAngle = angle + baseAngle;
      const attachX = x + Math.cos(worldAngle) * (recipe.rx * demoScale * 0.66);
      const attachY = y + Math.sin(worldAngle) * (recipe.ry * demoScale * 0.66);
      const step = totalLen / (segCount - 1);

      const nodes: TentacleNode[] = [];
      const curlSign = i < count * 0.5 ? (i % 2 === 0 ? -1 : 1) : i % 2 === 0 ? 1 : -1;
      for (let s = 0; s < segCount; s++) {
        const t = s / (segCount - 1);
        // 优美 S 弯 + 末端俏皮小卷勾！
        const sWave = Math.sin(t * Math.PI * 1.45) * curlSign * (13 * demoScale);
        const tipHook = t > 0.68 ? Math.pow((t - 0.68) / 0.32, 2) * curlSign * (11 * demoScale) : 0;
        const perpX = -Math.sin(worldAngle);
        const perpY = Math.cos(worldAngle);
        const backPull = t > 0.78 ? Math.pow((t - 0.78) / 0.22, 2) * (7 * demoScale) : 0;
        nodes.push({
          x: attachX + Math.cos(worldAngle) * (step * s - backPull) + perpX * (sWave + tipHook),
          y: attachY + Math.sin(worldAngle) * (step * s - backPull) + perpY * (sWave + tipHook),
          vx: 0,
          vy: 0,
          // 从饱满软肉根部流畅收细到纤巧卷须尖端
          radius: baseRadius * Math.pow(1 - t * 0.76, 1.05),
        });
      }

      const tip = nodes[nodes.length - 1];
      tentacles.push({
        id: nextTentacleId++,
        baseAngle,
        baseDist: 0.66,
        phase: (i / count) * TAU + randRange(-0.2, 0.2),
        detached: false,
        gripX: tip.x,
        gripY: tip.y,
        gripActive: false,
        gripTimer: randRange(0.7, 2.2),
        nodes,
        cutCooldown: 0.04,
        z: piece.z,
        vz: piece.vz,
        color: recipe.palette.outer,
        colorLight: recipe.palette.outerLight,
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

export function worldToPieceLocal(piece: SlicePiece, wx: number, wy: number): Vec2 {
  return rotatePoint(wx - piece.x, wy - piece.y, -piece.angle);
}

export function pieceLocalToWorld(piece: SlicePiece, lx: number, ly: number): Vec2 {
  const r = rotatePoint(lx, ly, piece.angle);
  return { x: piece.x + r.x, y: piece.y + r.y };
}

/**
 * 给切块施加 Q 弹局部冲量 + 「底稳顶晃」顶面甩动冲量！
 */
export function applyJiggleImpulse(
  piece: SlicePiece,
  worldPoint: Vec2,
  impulseX: number,
  impulseY: number,
  radius = 75,
  squashKick = 0.22
): void {
  const recipe = FOOD_RECIPES[piece.recipeId];
  const localP = worldToPieceLocal(piece, worldPoint.x, worldPoint.y);
  const localImp = rotatePoint(impulseX, impulseY, -piece.angle);
  const maxVel = 310;

  for (const v of piece.vertices) {
    const d = Math.hypot(v.x - localP.x, v.y - localP.y);
    const falloff = Math.exp(-(d * d) / (2 * radius * radius * 0.45));
    v.vox = clamp(v.vox + localImp.x * falloff, -maxVel, maxVel);
    v.voy = clamp(v.voy + localImp.y * falloff, -maxVel, maxVel);
  }

  // 顶部相对贴板底部产生剧烈果冻剪切甩动！
  const wg = recipe.wobbleGain;
  piece.topLagVx = clamp(piece.topLagVx + impulseX * 0.55 * wg, -220, 220);
  piece.topLagVy = clamp(piece.topLagVy + impulseY * 0.55 * wg, -220, 220);

  const impLen = Math.hypot(impulseX, impulseY);
  if (impLen > 1) {
    piece.squashAngle = Math.atan2(impulseY, impulseX) - piece.angle;
  }
  piece.squashVel = clamp(piece.squashVel + squashKick * 12, -10.5, 10.5);
}

/**
 * 落地 / 轻戳果冻径向弹跳 + 随机方向顶面 duang-duang 摇摆
 */
export function applyRadialBounce(piece: SlicePiece, strength: number): void {
  const recipe = FOOD_RECIPES[piece.recipeId];
  const clamped = clamp(strength, 0.1, 1.4);
  piece.squashVel = clamp(piece.squashVel - clamped * 6.5, -10, 10);
  piece.squash = clamp(piece.squash + clamped * 0.1, -0.22, 0.22);

  // 落地时顶面略微下压并向轻微偏角甩动，瞬间有“真布丁坐在木板上晃”的灵魂！
  const wagAngle = randRange(0, TAU);
  const wagSpeed = clamped * 88 * recipe.wobbleGain;
  piece.topLagVx = clamp(piece.topLagVx + Math.cos(wagAngle) * wagSpeed, -220, 220);
  piece.topLagVy = clamp(piece.topLagVy + clamped * 72 * recipe.wobbleGain, -220, 220);

  const n = piece.vertices.length;
  for (let i = 0; i < n; i++) {
    const v = piece.vertices[i];
    const len = Math.hypot(v.x, v.y) || 1;
    const wave = 1 + 0.35 * Math.sin(i * 1.9);
    const boost = clamped * 118 * wave;
    v.vox = clamp(v.vox + (v.x / len) * boost, -250, 250);
    v.voy = clamp(v.voy + (v.y / len) * boost, -250, 250);
  }
}

/**
 * 手指慢滑靠近食材时的“刀刃压凹 + 顶部轻拖”反馈
 */
export function applyBladeIndent(piece: SlicePiece, wx: number, wy: number, vx: number, vy: number): void {
  const distCenter = Math.hypot(wx - piece.x, wy - piece.y);
  if (distCenter > piece.boundRadius + 26) return;
  const localP = worldToPieceLocal(piece, wx, wy);
  const localV = rotatePoint(vx, vy, -piece.angle);

  for (const v of piece.vertices) {
    const dx = v.x - localP.x;
    const dy = v.y - localP.y;
    const d = Math.hypot(dx, dy);
    if (d < 36 && d > 0.5) {
      const f = (1 - d / 36) * 34;
      v.vox = clamp(v.vox + (dx / d) * f + localV.x * 0.045, -210, 210);
      v.voy = clamp(v.voy + (dy / d) * f + localV.y * 0.045, -210, 210);
    }
  }
  const wg = FOOD_RECIPES[piece.recipeId].wobbleGain;
  piece.topLagVx = clamp(piece.topLagVx + vx * 0.02 * wg, -180, 180);
  piece.topLagVy = clamp(piece.topLagVy + vy * 0.02 * wg, -180, 180);
}

/**
 * 使用世界坐标滑动线段切开单个切块，并返回面积均衡比（用于无虚线「完美均分！」奖励）与切口锚点（用于芝士拉丝）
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
  /** 0..1，越接近 1 表示切得越均匀对半！ */
  balanceRatio: number;
  /** 切口在原始完整食材中心附近的穿越距离（用于溏心蛋精准开蛋心判断） */
  distToOrigCenter: number;
  /** 切口两端在两半各自局部坐标系里的起止点（供芝士年糕拉丝附着） */
  strandAnchors: Array<{ aLocal: Vec2; bLocal: Vec2 }>;
} | null {
  if (piece.cutCooldown > 0 || piece.serving || piece.removing || piece.iceHp > 0) return null;

  const minX = Math.min(worldA.x, worldB.x) - piece.boundRadius - 14;
  const maxX = Math.max(worldA.x, worldB.x) + piece.boundRadius + 14;
  const minY = Math.min(worldA.y, worldB.y) - piece.boundRadius - 14;
  const maxY = Math.max(worldA.y, worldB.y) + piece.boundRadius + 14;
  if (piece.x < minX || piece.x > maxX || piece.y < minY || piece.y > maxY) {
    return null;
  }

  const localA = worldToPieceLocal(piece, worldA.x, worldA.y);
  const localB = worldToPieceLocal(piece, worldB.x, worldB.y);

  const minArea = Math.max(PHYSICS.minSliceArea, piece.origArea * 0.045);
  if (piece.area < minArea * 1.9 || piece.generation >= 4) return null;

  const split = splitPolygonBySegment(piece.vertices, localA, localB, minArea, 12);
  if (!split) return null;

  const recipe = FOOD_RECIPES[piece.recipeId];
  const cutAngle = Math.atan2(worldB.y - worldA.y, worldB.x - worldA.x);
  const dirX = Math.cos(cutAngle);
  const dirY = Math.sin(cutAngle);
  const normX = -dirY;
  const normY = dirX;

  // 计算切线到原始食材中心的距离
  const ldx = localB.x - localA.x;
  const ldy = localB.y - localA.y;
  const lLen = Math.hypot(ldx, ldy) || 1;
  const distToOrigCenter =
    Math.abs(ldx * (piece.texOriginY - localA.y) - ldy * (piece.texOriginX - localA.x)) / lLen;

  // 切后翻面展露大剖面（第 1~2 代切块最明显，雪媚娘/溏心蛋/三文鱼/玉子烧最诱人！）
  const revealAmt =
    piece.generation <= 1 ? recipe.cutEffects.tipRevealAmount : recipe.cutEffects.tipRevealAmount * 0.45;

  // 芝士年糕切开初速度稍微温柔一点，让玩家清楚欣赏弹性拉丝越拉越细再“啪”地绷断！
  const isStretchy = Boolean(recipe.cutEffects.cheeseStretch);
  const sepMin = isStretchy ? 105 : 138;
  const sepMax = isStretchy ? 148 : 198;

  const buildChild = (
    half: { vertices: PolyVertex[]; centroid: Vec2; area: number },
    sideSign: 1 | -1,
    isLarger: boolean
  ): SlicePiece => {
    const worldOffset = rotatePoint(half.centroid.x, half.centroid.y, piece.angle);
    const sepSpeed = randRange(sepMin, sepMax);
    const shearSpeed = randRange(20, 48) * sideSign;
    const cvx = piece.vx * 0.62 + normX * sideSign * sepSpeed + dirX * shearSpeed;
    const cvy = piece.vy * 0.62 + normY * sideSign * sepSpeed + dirY * shearSpeed;

    const child: SlicePiece = {
      id: nextPieceId++,
      groupId: piece.groupId,
      recipeId: piece.recipeId,
      x: piece.x + worldOffset.x + normX * sideSign * 3.5,
      y: piece.y + worldOffset.y + normY * sideSign * 3.5,
      vx: cvx,
      vy: cvy,
      prevVx: cvx,
      prevVy: cvy,
      // 切开瞬间顶面先往切口反方向微微拉扯，再猛地弹回！
      topLagX: -normX * sideSign * 5.5 * recipe.wobbleGain,
      topLagY: -normY * sideSign * 5.5 * recipe.wobbleGain,
      topLagVx: normX * sideSign * 115 * recipe.wobbleGain,
      topLagVy: normY * sideSign * 115 * recipe.wobbleGain,
      z: Math.max(piece.z, 2),
      vz: randRange(150, 235),
      angle: piece.angle,
      angularVel: piece.angularVel * 0.45 + sideSign * randRange(0.9, 2.5),
      vertices: half.vertices,
      area: half.area,
      origArea: piece.origArea,
      boundRadius: polygonBoundRadius(half.vertices),
      texOriginX: piece.texOriginX - half.centroid.x,
      texOriginY: piece.texOriginY - half.centroid.y,
      squash: 0.16,
      squashVel: -5.4,
      squashAngle: cutAngle - piece.angle,
      tipReveal: piece.tipReveal * 0.5,
      tipRevealTarget: revealAmt,
      stiffness: piece.stiffness,
      damping: piece.damping * 0.95,
      thickness: piece.thickness,
      flash: 0.85,
      cutCooldown: PHYSICS.pieceSliceCooldown,
      generation: piece.generation + 1,
      isMainBody: piece.isMainBody && isLarger,
      hasBeenCut: true,
      mood: 'ouch',
      moodTimer: 0.65,
      blinkTimer: randRange(1.5, 3.0),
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
      oozeTriggered: piece.oozeTriggered,
      iceHp: 0,
      iceMaxHp: 0,
      iceFlash: 0,
      isVip: piece.isVip,
      stalkPhase: piece.stalkPhase,
    };

    const localNorm = rotatePoint(normX * sideSign, normY * sideSign, -piece.angle);
    for (const v of child.vertices) {
      if (v.isCut) {
        v.ox = -localNorm.x * 3.8;
        v.oy = -localNorm.y * 3.8;
        v.vox = localNorm.x * randRange(135, 210);
        v.voy = localNorm.y * randRange(135, 210);
      } else {
        v.vox = localNorm.x * randRange(30, 75);
        v.voy = localNorm.y * randRange(30, 75);
      }
    }

    return child;
  };

  const posLarger = split.positive.area >= split.negative.area;
  const childPos = buildChild(split.positive, 1, posLarger);
  const childNeg = buildChild(split.negative, -1, !posLarger);
  const cutMidWorld = pieceLocalToWorld(piece, split.cutMidpoint.x, split.cutMidpoint.y);
  const balanceRatio =
    Math.min(split.positive.area, split.negative.area) /
    Math.max(split.positive.area, split.negative.area);

  // 沿切口中心分布 5 个有机错位拉丝锚点（避免等距平行像木梯子！）
  const strandAnchors: Array<{ aLocal: Vec2; bLocal: Vec2 }> = [];
  const ux = ldx / lLen;
  const uy = ldy / lLen;
  const span = split.cutLength * 0.34;
  const strandCount = recipe.cutEffects.cheeseStretch?.strandCount ?? 0;
  for (let i = 0; i < strandCount; i++) {
    const baseT = strandCount === 1 ? 0 : (i / (strandCount - 1)) * 2 - 1;
    const tA = clamp(baseT + randRange(-0.18, 0.18), -0.95, 0.95);
    const tB = clamp(baseT + randRange(-0.24, 0.24), -0.95, 0.95);
    const ax = split.cutMidpoint.x + ux * span * tA;
    const ay = split.cutMidpoint.y + uy * span * tA;
    const bx = split.cutMidpoint.x + ux * span * tB;
    const by = split.cutMidpoint.y + uy * span * tB;
    strandAnchors.push({
      aLocal: { x: ax - split.positive.centroid.x, y: ay - split.positive.centroid.y },
      bLocal: { x: bx - split.negative.centroid.x, y: by - split.negative.centroid.y },
    });
  }

  return {
    pieces: [childPos, childNeg],
    cutMidWorld,
    cutAngle,
    cutLength: split.cutLength,
    balanceRatio,
    distToOrigCenter,
    strandAnchors,
  };
}

/**
 * 尝试用世界坐标线段切断章鱼触手（精准在交点处分段，断腿可继续再切！）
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
      Math.max(8, (n0.radius + n1.radius) * 0.54)
    );
    if (!hit) continue;

    // 被切瞬间吸盘“啵”地松开抓板！
    tentacle.gripActive = false;

    const splitIdx = clamp(i + 1, 1, tentacle.nodes.length - 2);
    const keepNodes = tentacle.nodes.slice(0, splitIdx);
    const tailNodes = tentacle.nodes.slice(splitIdx).map((node, idx) => {
      const side = (node.x - hit.x) * normX + (node.y - hit.y) * normY >= 0 ? 1 : -1;
      const spread = 128 + idx * 14;
      return {
        x: node.x + normX * side * 4,
        y: node.y + normY * side * 4,
        vx: node.vx * 0.4 + normX * side * spread + dirX * randRange(-40, 60),
        vy: node.vy * 0.4 + normY * side * spread + dirY * randRange(-40, 60),
        radius: node.radius,
      };
    });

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
      gripX: hit.x,
      gripY: hit.y,
      gripActive: false,
      gripTimer: 0,
      nodes: tailNodes,
      cutCooldown: 0.12,
      z: Math.max(tentacle.z, 3),
      vz: randRange(180, 260),
      color: tentacle.color,
      colorLight: tentacle.colorLight,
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
      const last = tentacle.nodes[tentacle.nodes.length - 1];
      const first = tentacle.nodes[0];
      const bx = first.x - last.x;
      const by = first.y - last.y;
      const bl = Math.hypot(bx, by) || 1;
      last.vx += (bx / bl) * 145;
      last.vy += (by / bl) * 145;
      return { severed, hitPoint: hit, removeOriginal: false };
    }

    return { severed, hitPoint: hit, removeOriginal: true };
  }

  return null;
}

/**
 * 固定步长更新软体切块：含「底稳顶晃」剪切弹簧、切后微侧翻展面与顶点张力波
 */
export function stepPiecePhysics(piece: SlicePiece, dt: number, time: number): number {
  let bounceImpact = 0;
  const recipe = FOOD_RECIPES[piece.recipeId];

  if (piece.cutCooldown > 0) piece.cutCooldown = Math.max(0, piece.cutCooldown - dt);
  if (piece.flash > 0) piece.flash = Math.max(0, piece.flash - dt * 6.5);
  if (piece.iceFlash > 0) piece.iceFlash = Math.max(0, piece.iceFlash - dt * 5.8);
  if (piece.moodTimer > 0) {
    piece.moodTimer -= dt;
    if (piece.moodTimer <= 0) {
      piece.mood = recipe.isHazard ? 'angry' : piece.hasBeenCut ? 'dizzy' : 'happy';
    }
  }
  piece.blinkTimer -= dt;
  if (piece.blinkTimer <= -0.14) {
    piece.blinkTimer = randRange(1.8, 4.2);
  }
  piece.breathPhase += dt * (piece.isTitleDemo ? 2.8 : 3.4);

  // 切后平滑弹性侧翻展露大剖面（让草莓雪媚娘/溏心蛋/三文鱼/玉子烧越看越香！）
  if (piece.hasBeenCut && piece.tipReveal < piece.tipRevealTarget) {
    piece.tipReveal = Math.min(
      piece.tipRevealTarget,
      piece.tipReveal + (piece.tipRevealTarget - piece.tipReveal) * Math.min(1, dt * 8.5) + dt * 0.18
    );
  }

  if (piece.serving) {
    piece.serveT = Math.min(1, piece.serveT + dt * 2.55);
    const e = easeInOutCubic(piece.serveT);
    const arc = Math.sin(piece.serveT * Math.PI) * 58;
    piece.x = piece.serveStartX + (piece.serveTargetX - piece.serveStartX) * e;
    piece.y = piece.serveStartY + (piece.serveTargetY - piece.serveStartY) * e - arc * 0.45;
    piece.z = arc;
    piece.angle += dt * 4.5;
    piece.topLagX *= 0.85;
    piece.topLagY *= 0.85;
    piece.alpha = piece.serveT > 0.8 ? (1 - piece.serveT) / 0.2 : 1;
    return 0;
  }

  if (piece.removing) {
    piece.alpha = Math.max(0, piece.alpha - dt * 3.0);
  }

  const prevVx = piece.vx;
  const prevVy = piece.vy;

  const drag = piece.z > 1 ? PHYSICS.boardDrag * 0.24 : PHYSICS.boardDrag;
  const decay = Math.exp(-drag * dt);
  piece.vx *= decay;
  piece.vy *= decay;
  piece.x += piece.vx * dt;
  piece.y += piece.vy * dt;

  // 标题页大章鱼 gently 保持在砧板正中微微呼吸摇摆
  if (piece.isTitleDemo) {
    const homeX = WORLD.board.x + WORLD.board.w * 0.5;
    const homeY = WORLD.board.y + WORLD.board.h * 0.51;
    piece.vx += (homeX - piece.x) * 18 * dt;
    piece.vy += (homeY - piece.y) * 18 * dt;
    piece.angularVel += (Math.sin(time * 1.1) * 0.08 - piece.angle) * 14 * dt;
  }

  piece.angularVel *= Math.exp(-PHYSICS.angDrag * dt);
  piece.angle += piece.angularVel * dt;

  // 垂直高度弹跳
  if (piece.z > 0 || piece.vz !== 0) {
    piece.vz -= PHYSICS.gravityZ * dt;
    piece.z += piece.vz * dt;
    if (piece.z <= 0) {
      piece.z = 0;
      const impact = -piece.vz;
      if (impact > 90) {
        const bounceRatio = piece.stiffness < 165 ? 0.38 : 0.26;
        piece.vz = impact * bounceRatio;
        const normImpact = clamp(impact / 520, 0.15, 1.0);
        applyRadialBounce(piece, normImpact * 0.68);
        bounceImpact = normImpact;
      } else {
        piece.vz = 0;
      }
    }
  }

  // 砧板边界柔和回弹
  const margin = Math.min(piece.boundRadius * 0.72, 46);
  const left = WORLD.board.x + 12 + margin;
  const right = WORLD.board.x + WORLD.board.w - 12 - margin;
  const top = WORLD.board.y + 14 + margin;
  const bottom = WORLD.board.y + WORLD.board.h - 16 - margin;

  if (piece.x < left && piece.vx < 0) {
    piece.x = left;
    const spd = Math.abs(piece.vx);
    piece.vx = spd * 0.52;
    if (spd > 60) applyJiggleImpulse(piece, { x: left - margin, y: piece.y }, spd * 0.55, 0, 58, 0.18);
  } else if (piece.x > right && piece.vx > 0) {
    piece.x = right;
    const spd = Math.abs(piece.vx);
    piece.vx = -spd * 0.52;
    if (spd > 60) applyJiggleImpulse(piece, { x: right + margin, y: piece.y }, -spd * 0.55, 0, 58, 0.18);
  }
  if (piece.y < top && piece.vy < 0) {
    piece.y = top;
    const spd = Math.abs(piece.vy);
    piece.vy = spd * 0.52;
    if (spd > 60) applyJiggleImpulse(piece, { x: piece.x, y: top - margin }, 0, spd * 0.55, 58, 0.18);
  } else if (piece.y > bottom && piece.vy > 0) {
    piece.y = bottom;
    const spd = Math.abs(piece.vy);
    piece.vy = -spd * 0.52;
    if (spd > 60) applyJiggleImpulse(piece, { x: piece.x, y: bottom + margin }, 0, -spd * 0.55, 58, 0.18);
  }

  // 核心物理灵魂：「底稳顶晃（Base-Pinned Top Shear Spring）」
  // 根据底面速度变化（刹车/加速/撞墙）自动向顶面注入反向惯性力，让果冻/布丁/豆腐上半身 Q 弹甩动！
  const ax = (piece.vx - prevVx) / dt;
  const ay = (piece.vy - prevVy) / dt;
  const shearK = piece.stiffness * 0.92;
  const shearC = piece.damping * 0.78;
  const inertiaScale = 0.042 * recipe.wobbleGain;
  const maxLag = clamp(piece.thickness * 0.62 * recipe.wobbleGain, 4, 14);

  piece.topLagVx = clamp(
    piece.topLagVx + (-shearK * piece.topLagX - shearC * piece.topLagVx - ax * inertiaScale) * dt,
    -240,
    240
  );
  piece.topLagVy = clamp(
    piece.topLagVy + (-shearK * piece.topLagY - shearC * piece.topLagVy - ay * inertiaScale) * dt,
    -240,
    240
  );
  piece.topLagX = clamp(piece.topLagX + piece.topLagVx * dt, -maxLag, maxLag);
  piece.topLagY = clamp(piece.topLagY + piece.topLagVy * dt, -maxLag, maxLag);
  if (!Number.isFinite(piece.topLagX) || !Number.isFinite(piece.topLagY)) {
    piece.topLagX = 0;
    piece.topLagY = 0;
    piece.topLagVx = 0;
    piece.topLagVy = 0;
  }
  piece.prevVx = piece.vx;
  piece.prevVy = piece.vy;

  // 正交挤压拉伸二阶弹簧（体积守恒，限制 0.22 保持饱满胖乎乎外观）
  const squashAcc = -piece.stiffness * 0.88 * piece.squash - piece.damping * 1.15 * piece.squashVel;
  piece.squashVel = clamp(piece.squashVel + squashAcc * dt, -10.5, 10.5);
  piece.squash = clamp(piece.squash + piece.squashVel * dt, -0.22, 0.22);

  // 轮廓顶点局部弹簧 + 相邻张力波耦合
  const verts = piece.vertices;
  const n = verts.length;
  const k = piece.stiffness;
  const c = piece.damping * 1.12;
  const kNeighbor = k * 0.42;
  const maxOff = clamp(piece.boundRadius * 0.18, 3.2, 12);

  for (let i = 0; i < n; i++) {
    const v = verts[i];
    const prev = verts[(i - 1 + n) % n];
    const next = verts[(i + 1) % n];
    const fx = -k * v.ox - c * v.vox + kNeighbor * (prev.ox + next.ox - 2 * oxVal(v));
    const fy = -k * v.oy - c * v.voy + kNeighbor * (prev.oy + next.oy - 2 * oyVal(v));
    v.vox = clamp(v.vox + fx * dt, -360, 360);
    v.voy = clamp(v.voy + fy * dt, -360, 360);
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

function oxVal(v: PolyVertex): number {
  return v.ox;
}
function oyVal(v: PolyVertex): number {
  return v.oy;
}

/**
 * 贴身游走河豚 AI：缓慢带着 Q 弹小跳步绕着最近活跃食材游走当“肉盾”，
 * 打破无脑乱划的舒适区（冰镇急冻或 FEVER 时不主动追击）。
 */
export function stepHazardStalker(
  hazard: SlicePiece,
  targets: readonly SlicePiece[],
  dt: number,
  time: number,
  frozen: boolean
): void {
  if (frozen || hazard.serving || hazard.removing) return;
  let nearest: SlicePiece | null = null;
  let bestD = Infinity;
  for (const t of targets) {
    if (t.id === hazard.id || t.serving || t.removing || !t.isMainBody) continue;
    const r = FOOD_RECIPES[t.recipeId];
    if (r.isHazard) continue;
    const d = Math.hypot(t.x - hazard.x, t.y - hazard.y);
    if (d < bestD) {
      bestD = d;
      nearest = t;
    }
  }
  if (!nearest) return;

  hazard.stalkPhase += dt * 1.15;
  const orbitR = nearest.boundRadius + hazard.boundRadius * 0.95 + 20;
  const goalX = clamp(
    nearest.x + Math.cos(hazard.stalkPhase) * orbitR,
    WORLD.board.x + 56,
    WORLD.board.x + WORLD.board.w - 56
  );
  const goalY = clamp(
    nearest.y + Math.sin(hazard.stalkPhase) * orbitR,
    WORLD.board.y + 62,
    WORLD.board.y + WORLD.board.h - 62
  );
  const dx = goalX - hazard.x;
  const dy = goalY - hazard.y;
  const d = Math.hypot(dx, dy) || 1;
  const accel = clamp(d * 2.1, 45, 195);
  hazard.vx += (dx / d) * accel * dt;
  hazard.vy += (dy / d) * accel * dt;

  // 可爱的小跳步节奏
  if (hazard.z === 0 && Math.sin(time * 5.2 + hazard.id * 1.7) > 0.96) {
    hazard.vz = 115;
  }
}

/**
 * 切块之间柔和 Q 弹碰撞分离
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

        if (-sepVel > 40) {
          const hitPt = { x: a.x + nx * a.boundRadius * 0.65, y: a.y + ny * a.boundRadius * 0.65 };
          const strength = clamp(-sepVel * 0.48, 26, 135);
          applyJiggleImpulse(a, hitPt, -nx * strength, -ny * strength, 52, 0.14);
          applyJiggleImpulse(b, hitPt, nx * strength, ny * strength, 52, 0.14);
        }
      }
    }
  }
}

/**
 * 固定步长更新章鱼多节触手（波浪蠕动 + 吸盘短暂抓板爬行拉扯 + 指针躲避）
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
    const targetY =
      tentacle.serveStartY + (ty - tentacle.serveStartY) * e - Math.sin(tentacle.serveT * Math.PI) * 32;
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
    ? 11.4
    : host && FOOD_RECIPES[host.recipeId].isBoss
      ? 10.6
      : 9.6;

  if (!tentacle.detached && host && !host.serving) {
    const recipe = FOOD_RECIPES[host.recipeId];
    const demoScale = host.isTitleDemo ? 1.22 : 1;
    const worldAngle = host.angle + tentacle.baseAngle;
    const breath = 1 + Math.sin(host.breathPhase) * 0.03;
    const attachX = host.x + Math.cos(worldAngle) * (recipe.rx * demoScale * tentacle.baseDist * breath);
    const attachY = host.y + Math.sin(worldAngle) * (recipe.ry * demoScale * tentacle.baseDist * breath);

    nodes[0].x = attachX;
    nodes[0].y = attachY;
    nodes[0].vx = host.vx;
    nodes[0].vy = host.vy;
    tentacle.z = host.z;

    // 吸盘交替短暂抓板状态机（让章鱼真的像在砧板上“吸住→轻拉→松开”）
    const tip = nodes[nodes.length - 1];
    tentacle.gripTimer -= dt;
    if (host.z > 4 || host.mood === 'ouch' || nodes.length < 5) {
      tentacle.gripActive = false;
    } else if (tentacle.gripTimer <= 0) {
      if (tentacle.gripActive) {
        tentacle.gripActive = false;
        tentacle.gripTimer = randRange(0.9, 2.0);
      } else {
        tentacle.gripActive = true;
        tentacle.gripX = clamp(tip.x, WORLD.board.x + 24, WORLD.board.x + WORLD.board.w - 24);
        tentacle.gripY = clamp(tip.y, WORLD.board.y + 24, WORLD.board.y + WORLD.board.h - 24);
        tentacle.gripTimer = randRange(0.6, 1.35);
      }
    }

    const dirX = Math.cos(worldAngle);
    const dirY = Math.sin(worldAngle);
    const perpX = -dirY;
    const perpY = dirX;
    const speedMult = host.mood === 'ouch' ? 9.5 : host.mood === 'nervous' ? 6.2 : 3.5;

    for (let i = 1; i < nodes.length; i++) {
      const n = nodes[i];
      const t = i / Math.max(1, nodes.length - 1);
      const curlSign = tentacle.id % 2 === 0 ? 1 : -1;
      const wave =
        Math.sin(time * speedMult + tentacle.phase - i * 0.52) *
        (10 + t * 23) *
        (host.mood === 'ouch' ? 1.4 : tentacle.gripActive ? 0.42 : 1);
      // 优雅 S 弯 + 末端自然小卷勾（长触角灵动可爱的灵魂！）
      const sCurve = Math.sin(t * Math.PI * 1.35) * 11 * curlSign;
      const tipHook = t > 0.66 ? Math.pow((t - 0.66) / 0.34, 1.8) * 14 * curlSign : 0;
      const backPull = t > 0.76 ? Math.pow((t - 0.76) / 0.24, 1.8) * 9 : 0;
      const targetX = clamp(
        attachX + dirX * (restStep * i - backPull) + perpX * (wave + sCurve + tipHook),
        WORLD.board.x + 14,
        WORLD.board.x + WORLD.board.w - 14
      );
      const targetY = clamp(
        attachY + dirY * (restStep * i - backPull) + perpY * (wave + sCurve + tipHook),
        WORLD.board.y + 16,
        WORLD.board.y + WORLD.board.h - 16
      );

      const springK = 48 - t * 14;
      n.vx += (targetX - n.x) * springK * dt;
      n.vy += (targetY - n.y) * springK * dt;

      // 吸盘抓板时尖端粘滞锚定，并轻轻拉动章鱼本体微晃！
      if (tentacle.gripActive && i >= nodes.length - 2) {
        const pull = i === nodes.length - 1 ? 110 : 50;
        n.vx += (tentacle.gripX - n.x) * pull * dt;
        n.vy += (tentacle.gripY - n.y) * pull * dt;
        if (!host.isTitleDemo && i === nodes.length - 1) {
          host.vx += clamp((tentacle.gripX - host.x) * 0.14, -18, 18) * dt;
          host.vy += clamp((tentacle.gripY - host.y) * 0.14, -18, 18) * dt;
        }
      }

      if (pointerWorld) {
        const pdx = n.x - pointerWorld.x;
        const pdy = n.y - pointerWorld.y;
        const pd = Math.hypot(pdx, pdy);
        if (pd < 72 && pd > 1) {
          tentacle.gripActive = false;
          const flee = (1 - pd / 72) * 280;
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

    // 拉伸过远时自动松开吸盘
    if (
      tentacle.gripActive &&
      Math.hypot(tentacle.gripX - attachX, tentacle.gripY - attachY) > restStep * nodes.length * 1.18
    ) {
      tentacle.gripActive = false;
    }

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
      const wiggle = Math.sin(time * 10.5 + tentacle.phase + i * 0.9) * 30;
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
