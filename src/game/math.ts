import type { Vec2 } from './types';

export const TAU = Math.PI * 2;

export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function randRange(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

export function randInt(min: number, max: number): number {
  return Math.floor(randRange(min, max + 1));
}

export function pick<T>(arr: readonly T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

export function dist(ax: number, ay: number, bx: number, by: number): number {
  return Math.hypot(bx - ax, by - ay);
}

export function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

export function cross(ax: number, ay: number, bx: number, by: number): number {
  return ax * by - ay * bx;
}

export function dot(ax: number, ay: number, bx: number, by: number): number {
  return ax * bx + ay * by;
}

export function rotatePoint(x: number, y: number, angle: number): Vec2 {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return {
    x: x * c - y * s,
    y: x * s + y * c,
  };
}

export function easeOutCubic(t: number): number {
  const u = 1 - clamp(t, 0, 1);
  return 1 - u * u * u;
}

export function easeInOutCubic(t: number): number {
  const x = clamp(t, 0, 1);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutBack(t: number, overshoot = 1.6): number {
  const x = clamp(t, 0, 1) - 1;
  return 1 + (overshoot + 1) * x * x * x + overshoot * x * x;
}

export function easeOutElastic(t: number): number {
  const x = clamp(t, 0, 1);
  if (x === 0 || x === 1) return x;
  const c4 = (2 * Math.PI) / 3;
  return Math.pow(2, -10 * x) * Math.sin((x * 10 - 0.75) * c4) + 1;
}

/**
 * 确定性伪随机（用于稳定生成木纹、斑点、墨汁形状，避免闪烁）
 */
export function seededRandom(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

/**
 * 点到线段的最短距离与投影参数 t
 */
export function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): { dist: number; t: number; cx: number; cy: number } {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-8) {
    return { dist: Math.hypot(px - ax, py - ay), t: 0, cx: ax, cy: ay };
  }
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  const cx = ax + dx * t;
  const cy = ay + dy * t;
  return { dist: Math.hypot(px - cx, py - cy), t, cx, cy };
}

/**
 * 判断两条二维线段是否相交（用于高速滑动切章鱼触手 CCD）
 */
export function segmentsIntersect(
  a: Vec2,
  b: Vec2,
  c: Vec2,
  d: Vec2,
  pad = 0
): Vec2 | null {
  const rX = b.x - a.x;
  const rY = b.y - a.y;
  const sX = d.x - c.x;
  const sY = d.y - c.y;
  const denom = cross(rX, rY, sX, sY);

  if (Math.abs(denom) > 1e-7) {
    const qpX = c.x - a.x;
    const qpY = c.y - a.y;
    const t = cross(qpX, qpY, sX, sY) / denom;
    const u = cross(qpX, qpY, rX, rY) / denom;
    if (t >= -0.02 && t <= 1.02 && u >= -0.02 && u <= 1.02) {
      return { x: a.x + t * rX, y: a.y + t * rY };
    }
  }

  if (pad > 0) {
    const midX = (c.x + d.x) * 0.5;
    const midY = (c.y + d.y) * 0.5;
    const p = pointToSegmentDist(midX, midY, a.x, a.y, b.x, b.y);
    if (p.dist <= pad) {
      return { x: p.cx, y: p.cy };
    }
  }

  return null;
}

/**
 * 计算两条无向直线的最小夹角（弧度 0..PI/2）
 */
export function undirectedAngleDiff(angleA: number, angleB: number): number {
  let diff = Math.abs(angleA - angleB) % Math.PI;
  if (diff > Math.PI * 0.5) {
    diff = Math.PI - diff;
  }
  return diff;
}

/**
 * 十六进制颜色混合工具
 */
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((ch) => ch + ch)
          .join('')
      : clean;
  const num = parseInt(full, 16);
  const r = (num >> 16) & 255;
  const g = (num >> 8) & 255;
  const b = num & 255;
  return `rgba(${r}, ${g}, ${b}, ${clamp(alpha, 0, 1).toFixed(3)})`;
}
