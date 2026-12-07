import { describe, expect, it } from 'vitest';
import {
  createDomePolygon,
  createEggPolygon,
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
  stepHazardStalker,
  stepPiecePhysics,
  stepTentaclePhysics,
  trySlicePiece,
  trySliceTentacle,
} from '../src/game/entities';
import { FOOD_RECIPES, NORMAL_FOOD_IDS, pickNextFood } from '../src/game/recipes';
import { evaluateCraftBonus, getChefRank } from '../src/game/engine';
import { getStageConfig } from '../src/game/stages';
import { createEmptyAdStats } from '../src/game/ads';
import {
  chopPrepStrip,
  createPrepStrip,
  hitTestStripPoint,
  hitTestStripSegment,
  patPrepStrip,
  resetStripIds,
  stepPrepStripPhysics,
} from '../src/game/strips';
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
      createEggPolygon(45, 34, 28),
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
    expect(tentacles[0].nodes.length).toBe(12);
    const { tentacles: bossTentacles } = createFoodEntities('boss_octopus', 5, 215, 420, { angle: 0 });
    expect(bossTentacles.length).toBe(8);
    expect(bossTentacles[0].nodes.length).toBe(13);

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
      isVip: false,
      vipGraceTimer: 0,
      hazardStalk: false,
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

describe('stage 1 progression, ice shell, VIP, stalker hazard & ads', () => {
  it('follows the IAA funnel difficulty curve across Day 1 to Day 5+', () => {
    const d1 = getStageConfig(1);
    expect(d1.targetDishes).toBe(7);
    expect(d1.iceChance).toBe(0);
    expect(d1.vipChance).toBe(0);
    expect(d1.hazardChance).toBe(0);
    expect(d1.hasBoss).toBe(false);
    expect(d1.scriptedFoods).toContain('udon_dough');
    expect(d1.scriptedFoods).toContain('sushi_roll');
    expect(d1.scriptedFoods).toContain('cucumber');

    const d2 = getStageConfig(2);
    expect(d2.iceChance).toBeGreaterThan(0);
    expect(d2.iceHits).toBe(3);
    expect(d2.hazardChance).toBeGreaterThan(0);
    expect(d2.hazardStalk).toBe(true);
    expect(d2.vipChance).toBe(0);
    expect(d2.noodleChallenge?.cuts).toBe(9);

    const d3 = getStageConfig(3);
    expect(d3.vipChance).toBeGreaterThan(0);
    expect(d3.hasBoss).toBe(true);
    expect(d3.rushThresholdRatio).toBeGreaterThan(0);
    expect(d3.noodleChallenge?.cuts).toBe(10);

    const d4 = getStageConfig(4);
    expect(d4.maxHazards).toBe(2);

    // 边界 clamp 验证（非法天数与极高天数）
    expect(getStageConfig(0).day).toBe(1);
    const d50 = getStageConfig(50);
    expect(d50.day).toBe(50);
    expect(d50.targetDishes).toBe(20);
    expect(d50.spawnInterval).toBeCloseTo(0.96, 5);
    expect(d50.patienceScale).toBeCloseTo(0.6, 5);
    expect(d50.iceChance).toBeCloseTo(0.58, 5);
    expect(d50.vipChance).toBeCloseTo(0.52, 5);
    expect(d50.bossPatience).toBeCloseTo(9.6, 5);
  });

  it('blocks slicing while ice shell has HP and allows slicing once shattered, preserving VIP flag', () => {
    resetEntityIds();
    const { piece } = createFoodEntities('salmon', 10, 215, 420, {
      angle: 0,
      iceHits: 3,
      isVip: true,
    });
    piece.cutCooldown = 0;
    expect(piece.iceHp).toBe(3);
    expect(piece.iceMaxHp).toBe(3);
    expect(piece.isVip).toBe(true);

    // 冰壳未破时滑切必须返回 null
    expect(trySlicePiece(piece, { x: 215, y: 340 }, { x: 215, y: 500 })).toBeNull();

    // 敲破冰壳后可正常切开，且子块继承 isVip
    piece.iceHp = 0;
    const sliced = trySlicePiece(piece, { x: 215, y: 340 }, { x: 215, y: 500 });
    expect(sliced).not.toBeNull();
    if (!sliced) return;
    expect(sliced.pieces[0].isVip).toBe(true);
    expect(sliced.pieces[1].isVip).toBe(true);
    expect(sliced.pieces[0].iceHp).toBe(0);
  });

  it('steers stalking pufferfish toward nearest active dish unless frozen', () => {
    resetEntityIds();
    const { piece: dish } = createFoodEntities('tofu', 11, 290, 420, { angle: 0 });
    const { piece: hazard } = createFoodEntities('puffer_bomb', 12, 120, 420, { angle: 0 });
    hazard.stalkPhase = Math.PI; // 目标点在 dish 左侧，确保严格向右加速

    // 急冻状态下不得加速移动
    stepHazardStalker(hazard, [dish, hazard], 1 / 60, 0.1, true);
    expect(hazard.vx).toBe(0);
    expect(hazard.vy).toBe(0);

    // 非急冻状态下朝目标食材方向加速
    stepHazardStalker(hazard, [dish, hazard], 0.1, 0.2, false);
    expect(hazard.vx).toBeGreaterThan(0);
  });

  it('initializes all 5 rewarded ad placements with zeroed counters', () => {
    const stats = createEmptyAdStats();
    const keys = Object.keys(stats).sort();
    expect(keys).toEqual(['prop_fever', 'prop_freeze', 'prop_slash', 'revive', 'starter_fever']);
    for (const k of keys as Array<keyof typeof stats>) {
      expect(stats[k]).toEqual({ clicks: 0, completions: 0, cancels: 0 });
    }
  });
});

describe('prep strips: udon dough noodles, sushi roll & cucumber segments', () => {
  it('requires 2 pats to flatten udon dough before producing soft noodle strands', () => {
    resetStripIds();
    const udon = createPrepStrip('udon_dough', 20, 215, 420, { totalCuts: 8, isSpecialOrder: true });
    udon.cutCooldown = 0;

    // 未拍扁前不能直接切面条
    expect(chopPrepStrip(udon)).toBeNull();
    expect(hitTestStripPoint(udon, 215, 420)).toBe(true);
    expect(hitTestStripPoint(udon, 40, 210)).toBe(false);

    const p1 = patPrepStrip(udon);
    expect(p1.justFlattened).toBe(false);
    expect(p1.patDone).toBe(1);
    expect(chopPrepStrip(udon)).toBeNull();

    const p2 = patPrepStrip(udon);
    expect(p2.justFlattened).toBe(true);
    expect(p2.patDone).toBe(2);

    for (let i = 0; i < 60; i++) stepPrepStripPhysics(udon, 1 / 60, i / 60);
    expect(udon.flatten).toBeGreaterThan(0.95);

    // 连续切满 8 刀 → 8 根 7 节软体乌冬面条
    for (let c = 1; c <= 8; c++) {
      udon.cutCooldown = 0;
      const res = chopPrepStrip(udon);
      expect(res).not.toBeNull();
      expect(res?.completed).toBe(c === 8);
    }
    expect(udon.noodles.length).toBe(8);
    expect(udon.noodles[0].nodes.length).toBe(7);
    expect(udon.cutRatio).toBe(1);

    // 物理长期稳定无 NaN
    for (let i = 0; i < 120; i++) stepPrepStripPhysics(udon, 1 / 60, i / 60);
    for (const n of udon.noodles) {
      for (const nd of n.nodes) {
        expect(Number.isFinite(nd.x)).toBe(true);
        expect(Number.isFinite(nd.y)).toBe(true);
      }
    }
  });

  it('chops sushi roll and cucumber immediately into domino discs and flags VIP overcut', () => {
    resetStripIds();
    const sushi = createPrepStrip('sushi_roll', 21, 215, 360, { totalCuts: 6, isVip: true });
    expect(sushi.patNeeded).toBe(0);
    expect(hitTestStripSegment(sushi, { x: 180, y: 290 }, { x: 180, y: 430 })).toBe(true);
    expect(hitTestStripSegment(sushi, { x: 20, y: 200 }, { x: 50, y: 220 })).toBe(false);

    for (let c = 1; c <= 6; c++) {
      sushi.cutCooldown = 0;
      const res = chopPrepStrip(sushi);
      expect(res?.completed).toBe(c === 6);
    }
    expect(sushi.slices.length).toBe(6);
    expect(sushi.slices[0].kind).toBe('sushi');

    // 默认不允许过切；允许检测时正确标记 overcut
    sushi.cutCooldown = 0;
    expect(chopPrepStrip(sushi, false)).toBeNull();
    const over = chopPrepStrip(sushi, true);
    expect(over?.overcut).toBe(true);

    const cuc = createPrepStrip('cucumber', 22, 215, 500, { totalCuts: 7 });
    for (let c = 1; c <= 7; c++) {
      cuc.cutCooldown = 0;
      chopPrepStrip(cuc);
    }
    expect(cuc.slices.length).toBe(7);
    expect(cuc.slices[0].kind).toBe('cucumber');
    for (let i = 0; i < 60; i++) stepPrepStripPhysics(cuc, 1 / 60, i / 60);
    expect(cuc.slices[0].tilt).toBeGreaterThan(0.95);
  });
});
