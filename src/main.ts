import './style.css';
import { SquishyChefEngine } from './game/engine';
import { UIController } from './game/ui';

/**
 * 《弹弹主厨 · Squishy Chef》入口
 */
function bootstrap(): void {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  if (!canvas) throw new Error('未找到 #game-canvas');

  let ui: UIController | null = null;
  const engine = new SquishyChefEngine(canvas, (snap) => {
    ui?.applySnapshot(snap);
  });
  ui = new UIController(engine);
  // 首帧同步标题页最高分与状态
  engine.setupTitleScene();
  engine.startLoop();

  // 禁止右键菜单干扰桌面端快速滑切
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
}

bootstrap();
