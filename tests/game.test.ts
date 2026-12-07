import { describe, expect, it } from 'vitest';
import {
  createDomePolygon,
  createOvalPolygon,
  createPillowPolygon,
  createRoundedRectPolygon,
  createShrimpArcPolygon,
  createWedgePolygon,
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
import { evaluateCraftBonus, getChefRank } from '../src/game/engine';
import { undirectedAngleDiff } from '../src/game/math';
import type { DishGroup } from '../src/game/types';

describe('polygon geometry & arbitrary slicing', () => {
  it('splits an oval polygon cleanly while conserving total area', () => {
    const oval = createOvalPolygon(50, 45, 28);
    const origArea = polygonArea(oval);

    const res = splitPolygonBySegment(oval, { x: -80, y: -15 }, { x: 80, y: 20 }, 100);
    expect(res).not.toBeNull();
    if (!res) return;

    const sumArea = res.positive.area + res.negative.area;
    expect(Math.abs(sumArea - origArea)).toBeLessThan(1e-2);
    expect(res.positive.vertices.some((v) => v.isCut)).toBe(true);
    expect(res.negative.vertices.some((v) => v.isCut)).toBe(true);

    const cPos = polygonCentroid(res.positive.vertices);
    const cNeg = polygonCentroid(res.negative.vertices);
    expect(Math.hypot(cPos.x, cPos.y)).toBeLessThan(0.05);
    expect(Math.hypot(cNeg.x, cNeg.y)).toBeLessThan(0.05);
  });

  it('supports slicing across wedge, pillow, shrimp arc, rounded rect and dome shapes', () => {
    const shapes = [
      createRoundedRectPolygon(70, 36, 16, 5),
      createWedgePolygon(75, 37, 28),
      createPillowPolygon(56, 40, 28),
      createShrimpArcPolygon(64, 44, 28),
      createDomePolygon(48, 46, 26),
    ];

    for (const poly of shapes) {
      const orig = polygonArea(poly);
      const s = splitPolygonBySegment(poly, { x: 0, y: -80 }, { x: 0, y: 80 }, 120);
      expect(s).not.toBeNull();
      if (!s) continue;
      expect(Math.abs(s.positive.area + s.negative.area - orig)).toBeLessThan(1e-2);
    }
  });

  it('rejects segments that miss the polygon or shave tiny slivers', () => {
    const circle = createOvalPolygon(40, 40, 24);
    expect(splitPolygonBySegment(circle, { x: -60, y: 55 }, { x: 60, y: 55 }, 200)).toBeNull();
    expect(splitPolygonBySegment(circle, { x: -50, y: 39 }, { x: 50, y: 39 }, 250)).toBeNull();
    expect(splitPolygonBySegment(circle, { x: 90, y: 0 }, { x: 140, y: 0 }, 200)).toBeNull();
  });

  it('correctly evaluates pointInPolygon for poke interaction', () => {
    const circle = createOvalPolygon(40, 40, 24);
    expect(pointInPolygon(0, 0, circle)).toBe(true);
    expect(pointInPolygon(18, -12, circle)).toBe(true);
    expect(pointInPolygon(48, 0, circle)).toBe(false);
  });
});

describe('soft-body physics, top-shear wobble & octopus tentacle slicing', () => {
  it('stays numerically stable under extreme impulses including base-pinned topLag', () => {
    resetEntityIds();
    const { piece } = createFoodEntities('sakura_raindrop', 1, 215, 400, { z: 80, vz: -650 });

    applyRadialBounce(piece, 5);
    applyJiggleImpulse(piece, { x: 215, y: 400 }, 9999, -9999, 80, 10);

    let observedTopLag = false;
    for (let i = 0; i < 180; i++) {
      stepPiecePhysics(piece, 1 / 60, i / 60);
      if (Math.hypot(piece.topLagX, piece.topLagY) > 0.5) observedTopLag = true;
    }

    expect(observedTopLag).toBe(true);
    expect(Number.isFinite(piece.x)).toBe(true);
    expect(Number.isFinite(piece.y)).toBe(true);
    expect(Number.isFinite(piece.topLagX)).toBe(true);
    expect(Number.isFinite(piece.topLagY)).toBe(true);
    expect(Math.abs(piece.squash)).toBeLessThan(0.25);
    for (const v of piece.vertices) {
      expect(Number.isFinite(v.ox)).toBe(true);
      expect(Number.isFinite(v.oy)).toBe(true);
      expect(Math.hypot(v.ox, v.oy)).toBeLessThan(16);
    }
  });

  it('locks texture UV origin, triggers tipReveal and builds cheese strand anchors', () => {
    resetEntityIds();
    const { piece: daifuku } = createFoodEntities('daifuku', 2, 200, 380, { angle: 0 });
    daifuku.cutCooldown = 0;
    const sliced = trySlicePiece(daifuku, { x: 120, y: 380 }, { x: 280, y: 380 });
    expect(sliced).not.toBeNull();
    if (!sliced) return;

    const [a, b] = sliced.pieces;
    expect(a.generation).toBe(1);
    expect(a.texOriginY * b.texOriginY).toBeLessThan(0);
    expect(sliced.balanceRatio).toBeGreaterThan(0.95);
    expect(a.tipRevealTarget).toBeCloseTo(1.0, 2);

    for (let i = 0; i < 20; i++) stepPiecePhysics(a, 1 / 60, i / 60);
    expect(a.tipReveal).toBeGreaterThan(0.5);

    // 芝士烤年糕应生成 5 根拉丝锚点
    const { piece: mochi } = createFoodEntities('cheese_mochi', 3, 200, 420, { angle: 0 });
    mochi.cutCooldown = 0;
    const mSlice = trySlicePiece(mochi, { x: 200, y: 350 }, { x: 200, y: 490 });
    expect(mSlice).not.toBeNull();
    expect(mSlice?.strandAnchors.length).toBe(5);
  });

  it('severs octopus tentacles accurately at intersection and marks cut caps', () => {
    resetEntityIds();
    const { piece, tentacles } = createFoodEntities('octopus', 4, 215, 420, { angle: 0 });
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

    for (let i = 0; i < 90; i++) {
      stepTentaclePhysics(res.severed, undefined, 1 / 60, i / 60, null);
      stepTentaclePhysics(target, piece, 1 / 60, i / 60, { x: 215, y: 400 });
    }
    expect(Number.isFinite(res.severed.nodes[0].x)).toBe(true);
    expect(Number.isFinite(res.severed.nodes[0].y)).toBe(true);
  });
});

describe('guideline-free craft bonuses, recipes & progression', () => {
  it('rewards intuitive craft bonuses without visual dotted guide lines', () => {
    const makeGroup = (recipeId: DishGroup['recipeId'], cutAngles: number[] = []): DishGroup => ({
      id: 1,
      recipeId,
      cutsDone: cutAngles.length,
      requiredCuts: 2,
      craftBonusCount: 0,
      cutAngles,
      patience: 10,
      maxPatience: 10,
      state: 'active',
      finishDelay: 0,
      isBoss: false,
      isHazard: false,
      inkTimer: 10,
      pieceCount: 1,
    });

    expect(evaluateCraftBonus('onsen_egg', makeGroup('onsen_egg'), 0.85, 5, 0, 0)).toBe('爆浆流心!');
    expect(evaluateCraftBonus('cheese_mochi', makeGroup('cheese_mochi'), 0.72, 6, 0, 0)).toBe('香浓拉丝!');
    expect(evaluateCraftBonus('daifuku', makeGroup('daifuku'), 0.88, 2, 0, 0)).toBe('完美露草莓!');
    expect(evaluateCraftBonus('tofu', makeGroup('tofu', [0]), 0.6, 10, Math.PI * 0.5, 1)).toBe('豆腐花刀!');
    expect(evaluateCraftBonus('salmon', makeGroup('salmon'), 0.75, 12, 0.2, 0)).toBe('完美刺身!');
  });

  it('scripts signature varied-effect opening foods and respects unlock curve', () => {
    expect(pickNextFood(0, null)).toBe('octopus');
    expect(pickNextFood(1, 'octopus')).toBe('onsen_egg');
    expect(pickNextFood(2, 'onsen_egg')).toBe('cheese_mochi');
    expect(pickNextFood(3, 'cheese_mochi')).toBe('daifuku');
    expect(pickNextFood(4, 'daifuku')).toBe('sakura_raindrop');
    expect(pickNextFood(5, 'sakura_raindrop')).toBe('watermelon');

    for (let i = 0; i < 36; i++) {
      const id = pickNextFood(12, 'octopus');
      expect(NORMAL_FOOD_IDS).toContain(id);
      expect(id).not.toBe('octopus');
      expect(FOOD_RECIPES[id].unlockDish).toBeLessThanOrEqual(12);
    }
  });

  it('computes undirected angle difference and chef ranks accurately', () => {
    expect(undirectedAngleDiff(0, Math.PI)).toBeCloseTo(0, 5);
    expect(undirectedAngleDiff(0, Math.PI * 0.5)).toBeCloseTo(Math.PI * 0.5, 5);
    expect(getChefRank(100, 1).rank).toBe('见习切菜学徒');
    expect(getChefRank(650, 5).rank).toBe('元气副主厨');
    expect(getChefRank(1500, 10).rank).toBe('金牌料理达人');
    expect(getChefRank(2800, 16).rank).toBe('米其林三星主厨');
    expect(getChefRank(5000, 26).rank).toBe('传说弹弹厨神');
  });
});
