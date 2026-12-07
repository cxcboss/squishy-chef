import { describe, expect, it } from 'vitest';
import {
  createDomePolygon,
  createOvalPolygon,
  createRoundedRectPolygon,
  pointInPolygon,
  polygonArea,
  polygonCentroid,
  splitPolygonBySegment,
} from '../src/game/polygon';
import {
  applyJiggleImpulse,
  applyRadialBounce,
  createFoodEntities,
  resetEntityIds,
  stepPiecePhysics,
  stepTentaclePhysics,
  trySlicePiece,
  trySliceTentacle,
} from '../src/game/entities';
import { FOOD_RECIPES, NORMAL_FOOD_IDS, pickNextFood } from '../src/game/recipes';
import { getChefRank } from '../src/game/engine';
import { undirectedAngleDiff } from '../src/game/math';

describe('polygon geometry & arbitrary slicing', () => {
  it('splits an oval polygon cleanly while conserving total area', () => {
    const oval = createOvalPolygon(50, 45, 26);
    const origArea = polygonArea(oval);

    const res = splitPolygonBySegment(oval, { x: -80, y: -15 }, { x: 80, y: 20 }, 100);
    expect(res).not.toBeNull();
    if (!res) return;

    const sumArea = res.positive.area + res.negative.area;
    expect(Math.abs(sumArea - origArea)).toBeLessThan(1e-2);
    expect(res.positive.vertices.some((v) => v.isCut)).toBe(true);
    expect(res.negative.vertices.some((v) => v.isCut)).toBe(true);

    // 切块顶点应以各自质心归零
    const cPos = polygonCentroid(res.positive.vertices);
    const cNeg = polygonCentroid(res.negative.vertices);
    expect(Math.hypot(cPos.x, cPos.y)).toBeLessThan(0.05);
    expect(Math.hypot(cNeg.x, cNeg.y)).toBeLessThan(0.05);
  });

  it('supports recursive multi-generation slicing on rounded rect and dome polygons', () => {
    const rect = createRoundedRectPolygon(70, 36, 16, 5);
    const s1 = splitPolygonBySegment(rect, { x: 0, y: -60 }, { x: 0, y: 60 }, 120);
    expect(s1).not.toBeNull();
    if (!s1) return;

    const s2 = splitPolygonBySegment(
      s1.positive.vertices,
      { x: -60, y: 0 },
      { x: 60, y: 0 },
      120
    );
    expect(s2).not.toBeNull();
    if (!s2) return;
    expect(Math.abs(s2.positive.area + s2.negative.area - s1.positive.area)).toBeLessThan(1e-2);

    const dome = createDomePolygon(48, 46, 26);
    const sDome = splitPolygonBySegment(dome, { x: -70, y: 5 }, { x: 70, y: -5 }, 120);
    expect(sDome).not.toBeNull();
  });

  it('rejects segments that miss the polygon or shave tiny slivers', () => {
    const circle = createOvalPolygon(40, 40, 24);
    expect(splitPolygonBySegment(circle, { x: -60, y: 55 }, { x: 60, y: 55 }, 200)).toBeNull();
    // 擦边极小碎片应被 minArea 过滤
    expect(splitPolygonBySegment(circle, { x: -50, y: 39 }, { x: 50, y: 39 }, 250)).toBeNull();
    // 线段未触达多边形内部
    expect(splitPolygonBySegment(circle, { x: 90, y: 0 }, { x: 140, y: 0 }, 200)).toBeNull();
  });

  it('correctly evaluates pointInPolygon for poke interaction', () => {
    const circle = createOvalPolygon(40, 40, 24);
    expect(pointInPolygon(0, 0, circle)).toBe(true);
    expect(pointInPolygon(18, -12, circle)).toBe(true);
    expect(pointInPolygon(48, 0, circle)).toBe(false);
  });
});

describe('soft-body physics & octopus tentacle slicing', () => {
  it('stays numerically stable under extreme jiggle impulses', () => {
    resetEntityIds();
    const { piece } = createFoodEntities('strawberry_jelly', 1, 215, 400, { z: 80, vz: -650 });

    applyRadialBounce(piece, 5);
    applyJiggleImpulse(piece, { x: 215, y: 400 }, 9999, -9999, 80, 10);

    for (let i = 0; i < 180; i++) {
      stepPiecePhysics(piece, 1 / 60, i / 60);
    }

    expect(Number.isFinite(piece.x)).toBe(true);
    expect(Number.isFinite(piece.y)).toBe(true);
    expect(Number.isFinite(piece.squash)).toBe(true);
    expect(Math.abs(piece.squash)).toBeLessThan(0.25);
    for (const v of piece.vertices) {
      expect(Number.isFinite(v.ox)).toBe(true);
      expect(Number.isFinite(v.oy)).toBe(true);
      expect(Math.hypot(v.ox, v.oy)).toBeLessThan(20);
    }
  });

  it('locks texture UV origin across sliced halves so cross-sections stay seamless', () => {
    resetEntityIds();
    const { piece } = createFoodEntities('daifuku', 2, 200, 380, { angle: 0 });
    piece.cutCooldown = 0;

    const sliced = trySlicePiece(piece, { x: 120, y: 380 }, { x: 280, y: 380 });
    expect(sliced).not.toBeNull();
    if (!sliced) return;

    const [a, b] = sliced.pieces;
    expect(a.generation).toBe(1);
    expect(b.generation).toBe(1);
    expect(a.hasBeenCut).toBe(true);
    // 两半的 texOrigin 应位于原始中心附近且符号相反
    expect(a.texOriginY * b.texOriginY).toBeLessThan(0);
  });

  it('severs octopus tentacles accurately at intersection and marks cut caps', () => {
    resetEntityIds();
    const { piece, tentacles } = createFoodEntities('octopus', 3, 215, 420, { angle: 0 });
    expect(tentacles.length).toBe(6);

    const target = tentacles[0];
    target.cutCooldown = 0;
    const mid = target.nodes[3];
    const res = trySliceTentacle(
      target,
      { x: mid.x - 10, y: mid.y - 35 },
      { x: mid.x + 10, y: mid.y + 35 }
    );
    expect(res).not.toBeNull();
    if (!res) return;

    expect(res.severed.detached).toBe(true);
    expect(res.severed.cutStart).toBe(true);
    expect(res.severed.nodes.length).toBeGreaterThanOrEqual(2);
    if (!res.removeOriginal) {
      expect(target.cutEnd).toBe(true);
    }

    // 模拟断腿落地物理不发散
    for (let i = 0; i < 90; i++) {
      stepTentaclePhysics(res.severed, undefined, 1 / 60, i / 60, null);
      stepTentaclePhysics(target, piece, 1 / 60, i / 60, { x: 215, y: 400 });
    }
    expect(Number.isFinite(res.severed.nodes[0].x)).toBe(true);
    expect(Number.isFinite(res.severed.nodes[0].y)).toBe(true);
  });
});

describe('recipes, wave progression & helpers', () => {
  it('scripts signature opening foods and respects unlock curve', () => {
    expect(pickNextFood(0, null)).toBe('octopus');
    expect(pickNextFood(1, 'octopus')).toBe('strawberry_jelly');
    expect(pickNextFood(2, 'strawberry_jelly')).toBe('salmon');
    expect(pickNextFood(3, 'salmon')).toBe('daifuku');

    for (let i = 0; i < 30; i++) {
      const id = pickNextFood(12, 'octopus');
      expect(NORMAL_FOOD_IDS).toContain(id);
      expect(id).not.toBe('octopus');
      expect(FOOD_RECIPES[id].unlockDish).toBeLessThanOrEqual(12);
    }
  });

  it('computes undirected angle difference within [0, PI/2]', () => {
    expect(undirectedAngleDiff(0, Math.PI)).toBeCloseTo(0, 5);
    expect(undirectedAngleDiff(0, Math.PI * 0.5)).toBeCloseTo(Math.PI * 0.5, 5);
    expect(undirectedAngleDiff(0.2, Math.PI + 0.2)).toBeCloseTo(0, 5);
  });

  it('assigns ascending chef ranks based on score', () => {
    expect(getChefRank(100, 1).rank).toBe('见习切菜学徒');
    expect(getChefRank(650, 5).rank).toBe('元气副主厨');
    expect(getChefRank(1500, 10).rank).toBe('金牌料理达人');
    expect(getChefRank(2800, 16).rank).toBe('米其林三星主厨');
    expect(getChefRank(5000, 26).rank).toBe('传说弹弹厨神');
  });
});
