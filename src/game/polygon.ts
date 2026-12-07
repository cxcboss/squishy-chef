import type { PolyVertex, Vec2 } from './types';
import { TAU } from './math';

const EPS = 1e-4;

export function makeVertex(x: number, y: number, isCut = false): PolyVertex {
  return { x, y, isCut, ox: 0, oy: 0, vox: 0, voy: 0 };
}

/**
 * 生成饱满的椭圆/圆形凸多边形（逆时针）
 */
export function createOvalPolygon(rx: number, ry: number, segments = 24): PolyVertex[] {
  const pts: PolyVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    pts.push(makeVertex(Math.cos(a) * rx, Math.sin(a) * ry, false));
  }
  return pts;
}

/**
 * 生成真实可爱的鸡蛋形凸多边形（一端圆润饱满、一端优雅微收尖，用于爆浆溏心蛋）
 */
export function createEggPolygon(rx: number, ry: number, segments = 28): PolyVertex[] {
  const pts: PolyVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // 严格保持正曲率凸性：右端微收窄，左端圆鼓饱满
    const eggTaper = 1 - 0.16 * ca;
    pts.push(makeVertex(ca * rx, sa * ry * eggTaper, false));
  }
  return pts;
}

/**
 * 生成圆角矩形凸多边形（用于豆腐、三文鱼、玉子烧）
 */
export function createRoundedRectPolygon(
  rx: number,
  ry: number,
  cornerRadius: number,
  cornerSegs = 5
): PolyVertex[] {
  const r = Math.min(cornerRadius, rx * 0.92, ry * 0.92);
  const ix = rx - r;
  const iy = ry - r;
  const corners = [
    { cx: ix, cy: iy, start: 0, end: Math.PI * 0.5 },
    { cx: -ix, cy: iy, start: Math.PI * 0.5, end: Math.PI },
    { cx: -ix, cy: -iy, start: Math.PI, end: Math.PI * 1.5 },
    { cx: ix, cy: -iy, start: Math.PI * 1.5, end: TAU },
  ];

  const pts: PolyVertex[] = [];
  for (const c of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const t = i / cornerSegs;
      const a = c.start + (c.end - c.start) * t;
      const x = c.cx + Math.cos(a) * r;
      const y = c.cy + Math.sin(a) * r;
      const prev = pts[pts.length - 1];
      if (!prev || Math.hypot(x - prev.x, y - prev.y) > 0.5) {
        pts.push(makeVertex(x, y, false));
      }
    }
  }
  // 去重首尾
  if (pts.length > 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) < 0.5) {
      pts.pop();
    }
  }
  return pts;
}

/**
 * 生成微拱形/布丁果冻多边形（底部略宽、顶部圆润，保持严格凸性）
 */
export function createDomePolygon(rx: number, ry: number, segments = 24): PolyVertex[] {
  const pts: PolyVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    const sinA = Math.sin(a);
    // 顶部略收窄，底部饱满，同时保证曲率为正
    const widthScale = 1 + 0.08 * sinA;
    pts.push(makeVertex(Math.cos(a) * rx * widthScale, sinA * ry, false));
  }
  return pts;
}

/**
 * 生成胶囊形凸多边形
 */
export function createCapsulePolygon(rx: number, ry: number): PolyVertex[] {
  return createRoundedRectPolygon(rx, ry, Math.min(rx, ry) * 0.95, 7);
}

/**
 * 生成真实三文鱼楔形鱼柳凸多边形（左端宽厚、右端优雅收窄）
 */
export function createWedgePolygon(rx: number, ry: number, segments = 26): PolyVertex[] {
  const pts: PolyVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // 超椭圆圆角矩形基底 + 柔和楔形收窄（严格保持凸性）
    const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.62);
    const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 0.68);
    const taper = 1 - sx * 0.16;
    pts.push(makeVertex(sx * rx, sy * ry * taper, false));
  }
  return pts;
}

/**
 * 生成微鼓枕头形烤年糕凸多边形（四季圆润鼓胀）
 */
export function createPillowPolygon(rx: number, ry: number, segments = 26): PolyVertex[] {
  const pts: PolyVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    const sx = Math.sign(ca) * Math.pow(Math.abs(ca), 0.72);
    const sy = Math.sign(sa) * Math.pow(Math.abs(sa), 0.72);
    pts.push(makeVertex(sx * rx, sy * ry, false));
  }
  return pts;
}

/**
 * 生成波浪布丁/果冻基底凸多边形（物理碰撞保持严格凸性，视觉绘制时叠加优雅 8 瓣波浪裙边）
 */
export function createFlutedBasePolygon(rx: number, ry: number, segments = 28): PolyVertex[] {
  return createOvalPolygon(rx, ry, segments);
}

/**
 * 生成饱满弧形大虎虾的严格凸包多边形（内部 C 字弯弧由高清裁剪渲染，确保任意切割 100% 稳定）
 */
export function createShrimpArcPolygon(rx: number, ry: number, segments = 28): PolyVertex[] {
  const pts: PolyVertex[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * TAU;
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    // 上拱圆背、下微平（严格凸）
    const yScale = sa < 0 ? ry * 0.96 : ry * 0.68;
    pts.push(makeVertex(ca * rx, sa * yScale, false));
  }
  return pts;
}

/**
 * 计算简单多边形有向面积（Canvas Y 向下时，逆时针/正角度增长为正面积）
 */
export function polygonSignedArea(vertices: readonly Vec2[]): number {
  let sum = 0;
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    sum += a.x * b.y - b.x * a.y;
  }
  return sum * 0.5;
}

export function polygonArea(vertices: readonly Vec2[]): number {
  return Math.abs(polygonSignedArea(vertices));
}

/**
 * 计算多边形真实几何质心
 */
export function polygonCentroid(vertices: readonly Vec2[]): Vec2 {
  const n = vertices.length;
  if (n === 0) return { x: 0, y: 0 };
  let signed = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const f = a.x * b.y - b.x * a.y;
    signed += f;
    cx += (a.x + b.x) * f;
    cy += (a.y + b.y) * f;
  }
  if (Math.abs(signed) < 1e-6) {
    let sx = 0;
    let sy = 0;
    for (const v of vertices) {
      sx += v.x;
      sy += v.y;
    }
    return { x: sx / n, y: sy / n };
  }
  const inv = 1 / (3 * signed);
  return { x: cx * inv, y: cy * inv };
}

/**
 * 计算相对原点的最大外接半径
 */
export function polygonBoundRadius(vertices: readonly Vec2[]): number {
  let maxSq = 0;
  for (const v of vertices) {
    const d = v.x * v.x + v.y * v.y;
    if (d > maxSq) maxSq = d;
  }
  return Math.sqrt(maxSq);
}

/**
 * 去除过近的冗余顶点，保持切口边标记正确
 */
function cleanupPolygon(raw: PolyVertex[]): PolyVertex[] {
  const out: PolyVertex[] = [];
  for (const v of raw) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(v.x - prev.x, v.y - prev.y) > 0.35) {
      out.push(v);
    } else if (v.isCut) {
      prev.isCut = true;
    }
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first.x - last.x, first.y - last.y) <= 0.35) {
      if (last.isCut) first.isCut = true;
      out.pop();
    }
  }
  return out;
}

/**
 * 使用有向直线 (a -> b) 裁剪凸多边形，保留 `sign * side(p) >= 0` 的一侧
 * 并准确标记新生成的切口边 `isCut = true`
 */
function clipHalfPlane(
  vertices: readonly PolyVertex[],
  a: Vec2,
  b: Vec2,
  keepPositive: boolean
): PolyVertex[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const sign = keepPositive ? 1 : -1;
  const n = vertices.length;
  const out: PolyVertex[] = [];

  const sideOf = (p: Vec2) => sign * (dx * (p.y - a.y) - dy * (p.x - a.x));

  for (let i = 0; i < n; i++) {
    const cur = vertices[i];
    const next = vertices[(i + 1) % n];
    const sCur = sideOf(cur);
    const sNext = sideOf(next);
    const inCur = sCur >= -EPS;
    const inNext = sNext >= -EPS;

    if (inCur && inNext) {
      // 整条边都在保留侧，继承原边 isCut 属性
      out.push(makeVertex(cur.x, cur.y, cur.isCut));
    } else if (inCur && !inNext) {
      // 从保留侧穿出到裁除侧：cur -> inter 为原边，inter -> 下一个进入点 为新切口边！
      out.push(makeVertex(cur.x, cur.y, cur.isCut));
      const denom = sCur - sNext;
      if (Math.abs(denom) > 1e-8) {
        const t = sCur / denom;
        const ix = cur.x + (next.x - cur.x) * t;
        const iy = cur.y + (next.y - cur.y) * t;
        out.push(makeVertex(ix, iy, true));
      }
    } else if (!inCur && inNext) {
      // 从裁除侧穿入保留侧：inter -> next 属于原边
      const denom = sCur - sNext;
      if (Math.abs(denom) > 1e-8) {
        const t = sCur / denom;
        const ix = cur.x + (next.x - cur.x) * t;
        const iy = cur.y + (next.y - cur.y) * t;
        out.push(makeVertex(ix, iy, cur.isCut));
      }
    }
  }

  return cleanupPolygon(out);
}

/**
 * 在长切口边中点适当细分，让切开后的剖面也能出现细腻的果冻波动
 */
function subdivideLongCutEdges(vertices: PolyVertex[], maxLen = 28): PolyVertex[] {
  const out: PolyVertex[] = [];
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const cur = vertices[i];
    const next = vertices[(i + 1) % n];
    out.push(cur);
    if (cur.isCut) {
      const len = Math.hypot(next.x - cur.x, next.y - cur.y);
      if (len > maxLen) {
        const steps = Math.min(4, Math.ceil(len / maxLen));
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          out.push(
            makeVertex(cur.x + (next.x - cur.x) * t, cur.y + (next.y - cur.y) * t, true)
          );
        }
      }
    }
  }
  return out;
}

export interface SplitPolygonResult {
  positive: {
    vertices: PolyVertex[];
    centroid: Vec2;
    area: number;
  };
  negative: {
    vertices: PolyVertex[];
    centroid: Vec2;
    area: number;
  };
  cutMidpoint: Vec2;
  cutLength: number;
}

/**
 * 判断局部坐标系下的滑动线段 [a, b] 是否有效切过凸多边形，若有效则精确拆分为两半。
 * @param vertices 局部坐标凸多边形（逆时针/正面积）
 * @param a 切割线段起点（局部坐标）
 * @param b 切割线段终点（局部坐标）
 * @param minArea 单块最小有效面积，避免产生像素级退化碎片
 * @param segmentExtend 允许线段两端外延的像素距离（优化手机快速划过边缘的容错）
 */
export function splitPolygonBySegment(
  vertices: readonly PolyVertex[],
  a: Vec2,
  b: Vec2,
  minArea = 240,
  segmentExtend = 10
): SplitPolygonResult | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const segLen = Math.hypot(dx, dy);
  if (segLen < 2) return null;

  const dirX = dx / segLen;
  const dirY = dy / segLen;

  // 先检查直线与多边形的投影交点区间 [tMin, tMax]
  let hasPos = false;
  let hasNeg = false;
  const hitTs: number[] = [];
  const n = vertices.length;

  for (let i = 0; i < n; i++) {
    const cur = vertices[i];
    const next = vertices[(i + 1) % n];
    const sCur = dirX * (cur.y - a.y) - dirY * (cur.x - a.x);
    const sNext = dirX * (next.y - a.y) - dirY * (next.x - a.x);

    if (sCur > EPS) hasPos = true;
    if (sCur < -EPS) hasNeg = true;

    if (Math.abs(sCur) <= EPS) {
      hitTs.push((cur.x - a.x) * dirX + (cur.y - a.y) * dirY);
    } else if ((sCur > 0 && sNext < 0) || (sCur < 0 && sNext > 0)) {
      const ratio = sCur / (sCur - sNext);
      const ix = cur.x + (next.x - cur.x) * ratio;
      const iy = cur.y + (next.y - cur.y) * ratio;
      hitTs.push((ix - a.x) * dirX + (iy - a.y) * dirY);
    }
  }

  if (!hasPos || !hasNeg || hitTs.length < 2) return null;

  const tMin = Math.min(...hitTs);
  const tMax = Math.max(...hitTs);
  const cutLength = tMax - tMin;
  if (cutLength < 6) return null;

  // 验证实际滑动线段与多边形内部交线段有显著重叠
  const overlapStart = Math.max(-segmentExtend, tMin);
  const overlapEnd = Math.min(segLen + segmentExtend, tMax);
  if (overlapEnd - overlapStart < Math.min(10, cutLength * 0.35)) {
    return null;
  }

  const posRaw = clipHalfPlane(vertices, a, b, true);
  const negRaw = clipHalfPlane(vertices, a, b, false);

  if (posRaw.length < 3 || negRaw.length < 3) return null;

  const posArea = polygonArea(posRaw);
  const negArea = polygonArea(negRaw);

  if (posArea < minArea || negArea < minArea) return null;

  const posCentroid = polygonCentroid(posRaw);
  const negCentroid = polygonCentroid(negRaw);

  const recenter = (list: PolyVertex[], c: Vec2) =>
    subdivideLongCutEdges(
      list.map((v) => makeVertex(v.x - c.x, v.y - c.y, v.isCut)),
      26
    );

  const midT = (tMin + tMax) * 0.5;
  return {
    positive: {
      vertices: recenter(posRaw, posCentroid),
      centroid: posCentroid,
      area: posArea,
    },
    negative: {
      vertices: recenter(negRaw, negCentroid),
      centroid: negCentroid,
      area: negArea,
    },
    cutMidpoint: {
      x: a.x + dirX * midT,
      y: a.y + dirY * midT,
    },
    cutLength,
  };
}

/**
 * 判断点是否在凸多边形内部（用于“轻点戳一戳”Q 弹交互）
 */
export function pointInPolygon(px: number, py: number, vertices: readonly Vec2[]): boolean {
  let inside = false;
  const n = vertices.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = vertices[i].x;
    const yi = vertices[i].y;
    const xj = vertices[j].x;
    const yj = vertices[j].y;
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
