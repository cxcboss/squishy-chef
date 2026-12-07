import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * Vite 构建配置：
 * 使用相对路径与单文件打包，确保零外部依赖，
 * 在 GitHub Pages、镜像站或离线本地均可直接打开游玩。
 */
export default defineConfig({
  base: './',
  plugins: [viteSingleFile()],
  build: {
    target: 'es2020',
    assetsInlineLimit: 100000000,
    cssCodeSplit: false,
    sourcemap: false,
  },
});
