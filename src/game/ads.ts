/**
 * 激励视频广告适配器（AdService）
 *
 * Web 试玩版提供 3 秒可视化模拟激励视频弹窗（含中途取消与埋点统计）；
 * 后续打包至微信小游戏 / 抖音小游戏时，仅需将 `showRewardedAd` 内部替换为：
 *   - 微信：`const ad = wx.createRewardedVideoAd({ adUnitId })`
 *   - 抖音：`const ad = tt.createRewardedVideoAd({ adUnitId })`
 * 业务层无需修改任何调用代码。
 */

export type AdPlacement =
  | 'prop_freeze'
  | 'prop_slash'
  | 'prop_fever'
  | 'revive'
  | 'starter_fever';

export interface AdPlacementStat {
  clicks: number;
  completions: number;
  cancels: number;
}

export type AdStatsMap = Record<AdPlacement, AdPlacementStat>;

export interface AdResult {
  rewarded: boolean;
  placement: AdPlacement;
}

export interface AdProvider {
  showRewardedAd(placement: AdPlacement, rewardLabel: string): Promise<AdResult>;
}

const PLACEMENT_META: Record<AdPlacement, { tag: string; copy: string; accent: string }> = {
  prop_freeze: {
    tag: '道具补给 · 冰镇急冻',
    copy: '急冻全场 10 秒，所有倒计时暂停、河豚与章鱼定身！',
    accent: '#4cc9f0',
  },
  prop_slash: {
    tag: '道具补给 · 厨神一闪',
    copy: '全屏耀眼斩击，瞬间完美出餐 + 弹飞河豚 + 擦净黑墨！',
    accent: '#ffd166',
  },
  prop_fever: {
    tag: '道具补给 · 狂热金刀',
    copy: '12 秒黄金无敌狂热：一刀破冰、切爆河豚、免疫过切！',
    accent: '#ff9f1c',
  },
  revive: {
    tag: '临门一脚 · 免费续命',
    copy: '恢复 2 颗心 + 清空炸弹黑墨 + 补满全部耐心并附带保护！',
    accent: '#ff625c',
  },
  starter_fever: {
    tag: '连败助力 · 开局金刀',
    copy: '开局直接免费试用 10 秒【狂热金刀】，爽快破冰冲关！',
    accent: '#ffb703',
  },
};

export function createEmptyAdStats(): AdStatsMap {
  return {
    prop_freeze: { clicks: 0, completions: 0, cancels: 0 },
    prop_slash: { clicks: 0, completions: 0, cancels: 0 },
    prop_fever: { clicks: 0, completions: 0, cancels: 0 },
    revive: { clicks: 0, completions: 0, cancels: 0 },
    starter_fever: { clicks: 0, completions: 0, cancels: 0 },
  };
}

/**
 * Web 试玩版模拟激励视频服务（3 秒倒计时体验真实 IAA 闭环）
 */
export class MockRewardedAdService implements AdProvider {
  private stats: AdStatsMap;
  private onStatsChange?: (stats: AdStatsMap) => void;
  private busy = false;
  /** 可调模拟时长（毫秒），默认 3000ms，自动化测试可快速缩短 */
  public durationMs = 3000;

  constructor(initialStats?: Partial<AdStatsMap>, onStatsChange?: (stats: AdStatsMap) => void) {
    const base = createEmptyAdStats();
    if (initialStats) {
      for (const key of Object.keys(base) as AdPlacement[]) {
        if (initialStats[key]) {
          base[key] = { ...base[key], ...initialStats[key] };
        }
      }
    }
    this.stats = base;
    this.onStatsChange = onStatsChange;
  }

  public getStats(): AdStatsMap {
    return JSON.parse(JSON.stringify(this.stats)) as AdStatsMap;
  }

  public showRewardedAd(placement: AdPlacement, rewardLabel: string): Promise<AdResult> {
    if (this.busy) {
      return Promise.resolve({ rewarded: false, placement });
    }
    this.busy = true;
    this.stats[placement].clicks++;
    this.onStatsChange?.(this.stats);

    const overlay = document.getElementById('ad-overlay');
    const tagEl = document.getElementById('ad-tag');
    const titleEl = document.getElementById('ad-reward-title');
    const copyEl = document.getElementById('ad-copy');
    const countEl = document.getElementById('ad-countdown');
    const barEl = document.getElementById('ad-progress-fill');
    const closeBtn = document.getElementById('btn-ad-close') as HTMLButtonElement | null;
    const claimBtn = document.getElementById('btn-ad-claim') as HTMLButtonElement | null;

    if (!overlay || !tagEl || !titleEl || !copyEl || !countEl || !barEl || !closeBtn || !claimBtn) {
      this.busy = false;
      this.stats[placement].completions++;
      this.onStatsChange?.(this.stats);
      return Promise.resolve({ rewarded: true, placement });
    }

    const meta = PLACEMENT_META[placement];
    tagEl.textContent = meta.tag;
    tagEl.style.color = meta.accent;
    titleEl.textContent = rewardLabel;
    copyEl.textContent = meta.copy;
    barEl.style.width = '0%';
    barEl.style.background = `linear-gradient(90deg, ${meta.accent}, #fff3b0)`;
    claimBtn.classList.add('hidden');
    closeBtn.textContent = '放弃奖励';

    overlay.classList.remove('hidden');

    return new Promise<AdResult>((resolve) => {
      const startAt = performance.now();
      let timerId = 0;
      let completed = false;

      const cleanup = (rewarded: boolean) => {
        if (timerId) window.clearInterval(timerId);
        closeBtn.removeEventListener('click', onCancel);
        claimBtn.removeEventListener('click', onClaim);
        overlay.classList.add('hidden');
        this.busy = false;
        if (rewarded) {
          this.stats[placement].completions++;
        } else {
          this.stats[placement].cancels++;
        }
        this.onStatsChange?.(this.stats);
        resolve({ rewarded, placement });
      };

      const onCancel = () => cleanup(completed);
      const onClaim = () => cleanup(true);

      closeBtn.addEventListener('click', onCancel);
      claimBtn.addEventListener('click', onClaim);

      const update = () => {
        const elapsed = performance.now() - startAt;
        const ratio = Math.min(1, elapsed / Math.max(120, this.durationMs));
        const remainSec = Math.max(0, Math.ceil((this.durationMs - elapsed) / 1000));
        barEl.style.width = `${Math.round(ratio * 100)}%`;

        if (ratio >= 1) {
          completed = true;
          countEl.textContent = '奖励已就绪 ✓';
          closeBtn.textContent = '关闭并领取';
          claimBtn.classList.remove('hidden');
          window.clearInterval(timerId);
          timerId = 0;
          // 额外留 240ms 自动领取，体验极其顺滑
          window.setTimeout(() => {
            if (this.busy && completed) cleanup(true);
          }, 260);
        } else {
          countEl.textContent = `${remainSec}s 后领奖`;
        }
      };

      update();
      timerId = window.setInterval(update, 50);
    });
  }
}
