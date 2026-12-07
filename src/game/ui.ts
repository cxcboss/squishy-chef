import type { FoodId, HudSnapshot, KnifeId, PropId } from './types';
import { ALL_BOOK_FOOD_IDS, FOOD_RECIPES, KNIFE_ORDER, KNIFE_SKINS } from './recipes';
import { getChefRank, type SquishyChefEngine } from './engine';

const ICON_SOUND_ON = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.5 8.5a5 5 0 0 1 0 7"/><path d="M19 5a9.5 9.5 0 0 1 0 14"/></svg>`;
const ICON_SOUND_OFF = `<svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="22" y1="9" x2="16" y2="15"/><line x1="16" y1="9" x2="22" y2="15"/></svg>`;
const ICON_PAUSE = `<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><rect x="6" y="5" width="4.2" height="14" rx="1.8"/><rect x="13.8" y="5" width="4.2" height="14" rx="1.8"/></svg>`;
const ICON_HEART_FULL = `<svg viewBox="0 0 24 24" width="20" height="20" fill="#ff5a5f" stroke="#fff6eb" stroke-width="1.6"><path d="M12 20.4s-7.4-4.7-9.3-8.8C1.2 8.2 3.2 4.6 6.8 4.6c2.1 0 3.7 1.1 5.2 2.9 1.5-1.8 3.1-2.9 5.2-2.9 3.6 0 5.6 3.6 4.1 7-1.9 4.1-9.3 8.8-9.3 8.8z"/></svg>`;
const ICON_HEART_EMPTY = `<svg viewBox="0 0 24 24" width="20" height="20" fill="rgba(50,28,16,0.35)" stroke="rgba(255,240,220,0.4)" stroke-width="1.5"><path d="M12 20.4s-7.4-4.7-9.3-8.8C1.2 8.2 3.2 4.6 6.8 4.6c2.1 0 3.7 1.1 5.2 2.9 1.5-1.8 3.1-2.9 5.2-2.9 3.6 0 5.6 3.6 4.1 7-1.9 4.1-9.3 8.8-9.3 8.8z"/></svg>`;

/**
 * 为图鉴卡片生成精致矢量迷你食材图标（零外部资源）
 */
function buildFoodSvgIcon(id: FoodId): string {
  const r = FOOD_RECIPES[id];
  const p = r.palette;
  if (id === 'octopus' || id === 'boss_octopus') {
    const crown =
      id === 'boss_octopus'
        ? `<polygon points="18,12 21,5 24,10 28,4 32,10 35,5 38,12" fill="#ffd147" stroke="#8f5505" stroke-width="1.2"/>`
        : '';
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <path d="M12 36c1 9 5 11 7 4 2 9 6 10 9 3 3 7 7 6 9-3 2 7 6 5 7-4" fill="none" stroke="${p.outerDark}" stroke-width="6.5" stroke-linecap="round"/>
      <path d="M12 34c1 9 5 11 7 4 2 9 6 10 9 3 3 7 7 6 9-3 2 7 6 5 7-4" fill="none" stroke="${p.outer}" stroke-width="5.5" stroke-linecap="round"/>
      <ellipse cx="28" cy="26" rx="16" ry="14" fill="${p.outer}" stroke="${p.outerDark}" stroke-width="1.4"/>
      <ellipse cx="22" cy="19" rx="5.5" ry="2.8" fill="#fff" opacity="0.52" transform="rotate(-24 22 19)"/>
      <circle cx="22.5" cy="27" r="3" fill="#261410"/><circle cx="33.5" cy="27" r="3" fill="#261410"/>
      <circle cx="21.7" cy="26" r="1.1" fill="#fff"/><circle cx="32.7" cy="26" r="1.1" fill="#fff"/>
      ${crown}
    </svg>`;
  }
  if (id === 'salmon') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <rect x="6" y="17" width="44" height="23" rx="9" fill="${p.side}"/>
      <rect x="6" y="14" width="44" height="22" rx="9" fill="${p.outer}"/>
      <path d="M16 15l5 20M26 15l5 20M36 15l5 20" stroke="#fff2e8" stroke-width="3.2" stroke-linecap="round" opacity="0.85"/>
    </svg>`;
  }
  if (id === 'tofu') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <rect x="11" y="14" width="34" height="30" rx="7" fill="${p.side}"/>
      <rect x="11" y="10" width="34" height="29" rx="7" fill="${p.outer}" stroke="#dfd1b8" stroke-width="1.2"/>
      <circle cx="24" cy="22" r="3.4" fill="none" stroke="#5ca84f" stroke-width="2.2"/>
      <circle cx="31" cy="26" r="3.1" fill="none" stroke="#5ca84f" stroke-width="2.2"/>
      <circle cx="27" cy="19" r="2.4" fill="none" stroke="#75c268" stroke-width="2"/>
    </svg>`;
  }
  if (id === 'daifuku') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <ellipse cx="28" cy="31" rx="18" ry="15" fill="${p.side}"/>
      <ellipse cx="28" cy="27" rx="18" ry="15" fill="${p.outer}" stroke="#e3cbc6" stroke-width="1.2"/>
      <circle cx="28" cy="27" r="8" fill="#ffb8c6" opacity="0.45"/>
      <circle cx="28" cy="26" r="4.5" fill="#ff4763"/>
      <ellipse cx="31" cy="22" rx="3.2" ry="1.6" fill="#4ea854" transform="rotate(-28 31 22)"/>
    </svg>`;
  }
  if (id === 'tamago') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <rect x="8" y="18" width="40" height="22" rx="7" fill="${p.side}"/>
      <rect x="8" y="14" width="40" height="22" rx="7" fill="${p.outer}"/>
      <rect x="16" y="16" width="6" height="18" rx="3" fill="#c97a16" opacity="0.28"/>
      <rect x="28" y="16" width="6" height="18" rx="3" fill="#c97a16" opacity="0.28"/>
      <rect x="39" y="16" width="5" height="18" rx="2.5" fill="#c97a16" opacity="0.28"/>
    </svg>`;
  }
  if (id === 'watermelon') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <circle cx="28" cy="28" r="19" fill="#2f7d3a"/>
      <circle cx="28" cy="28" r="15.5" fill="#eaf5cc"/>
      <circle cx="28" cy="28" r="13.5" fill="#ff4f5e"/>
      <circle cx="23" cy="24" r="1.6" fill="#2c1915"/><circle cx="33" cy="24" r="1.6" fill="#2c1915"/>
      <circle cx="28" cy="33" r="1.6" fill="#2c1915"/><circle cx="22" cy="31" r="1.4" fill="#2c1915"/>
      <circle cx="34" cy="31" r="1.4" fill="#2c1915"/>
    </svg>`;
  }
  if (id === 'matcha_pudding') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <ellipse cx="28" cy="31" rx="18" ry="15" fill="${p.side}"/>
      <ellipse cx="28" cy="27" rx="18" ry="15" fill="${p.outer}"/>
      <circle cx="28" cy="25" r="10.5" fill="#5e3015"/>
      <ellipse cx="24" cy="21" rx="4" ry="2" fill="#ffe2ba" opacity="0.45" transform="rotate(-25 24 21)"/>
    </svg>`;
  }
  if (id === 'onsen_egg') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <ellipse cx="28" cy="31" rx="18" ry="14" fill="#d8cbb5"/>
      <ellipse cx="28" cy="27" rx="18" ry="14" fill="#fffdf8"/>
      <circle cx="28" cy="27" r="9.5" fill="#ffb838" opacity="0.55"/>
      <circle cx="28" cy="27" r="6" fill="#ff9e1b"/>
      <ellipse cx="22" cy="20" rx="5" ry="2.4" fill="#fff" opacity="0.7" transform="rotate(-22 22 20)"/>
    </svg>`;
  }
  if (id === 'cheese_mochi') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <rect x="9" y="18" width="38" height="24" rx="11" fill="#c49860"/>
      <rect x="9" y="14" width="38" height="23" rx="11" fill="#fff3dd"/>
      <ellipse cx="27" cy="25" rx="12" ry="7" fill="#c77526" opacity="0.62"/>
      <path d="M19 26q8-4 16 0" fill="none" stroke="#fff9d6" stroke-width="2" stroke-linecap="round"/>
    </svg>`;
  }
  if (id === 'sakura_raindrop') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <circle cx="28" cy="28" r="18" fill="#d8f2ff" opacity="0.72" stroke="#ffffff" stroke-width="2"/>
      <g fill="#ff96b8" transform="translate(28 28)">
        <circle cx="0" cy="-6" r="4"/><circle cx="5.7" cy="-1.8" r="4"/>
        <circle cx="3.5" cy="4.8" r="4"/><circle cx="-3.5" cy="4.8" r="4"/><circle cx="-5.7" cy="-1.8" r="4"/>
      </g>
      <circle cx="28" cy="28" r="2.4" fill="#e84a76"/>
      <ellipse cx="21" cy="19" rx="5.5" ry="2.4" fill="#fff" opacity="0.9" transform="rotate(-28 21 19)"/>
    </svg>`;
  }
  if (id === 'shrimp') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <path d="M41 33l9 4c-1 5-6 8-10 6z" fill="#e03a18"/>
      <path d="M13 33c-3-14 10-22 23-16 7 3 10 10 6 16-3 3-8 1-9-4-2-6-11-6-12 3-1 5-6 5-8 1z" fill="${p.outer}"/>
      <path d="M18 22l4 8M27 16l0 9M35 19l-3 8" stroke="#fff4ea" stroke-width="3.2" stroke-linecap="round"/>
    </svg>`;
  }
  if (id === 'udon_dough') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <rect x="7" y="19" width="42" height="22" rx="9" fill="#d8c5a6"/>
      <rect x="7" y="15" width="42" height="22" rx="9" fill="#fffaf0" stroke="#dfd0b4" stroke-width="1.2"/>
      <path d="M16 17v18M23 17v18M30 17v18" stroke="#e2d1b2" stroke-width="2" stroke-linecap="round"/>
      <circle cx="39" cy="24" r="1.5" fill="#fff"/><circle cx="42" cy="29" r="1.2" fill="#fff"/>
    </svg>`;
  }
  if (id === 'sushi_roll') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <rect x="8" y="18" width="40" height="22" rx="9" fill="#132219"/>
      <rect x="8" y="15" width="40" height="21" rx="9" fill="#233a2c"/>
      <ellipse cx="17" cy="25.5" rx="7.5" ry="9" fill="#fffdf7"/>
      <circle cx="15" cy="23.5" r="2.6" fill="#ff6e42"/>
      <rect x="17.5" y="21" width="3.8" height="3.8" rx="1" fill="#ffd048"/>
      <circle cx="15.5" cy="28" r="2.2" fill="#52b84f"/>
      <circle cx="19.5" cy="27.8" r="2" fill="#ff7da0"/>
      <circle cx="34" cy="22" r="1.1" fill="#fff3d4"/><circle cx="40" cy="28" r="1.1" fill="#fff3d4"/>
    </svg>`;
  }
  if (id === 'cucumber') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <rect x="7" y="21" width="39" height="16" rx="8" fill="#1e5e24"/>
      <rect x="7" y="18" width="39" height="16" rx="8" fill="#48a84a"/>
      <ellipse cx="15" cy="26" rx="5.5" ry="6.8" fill="#e2f7d2" stroke="#2c8232" stroke-width="1.5"/>
      <circle cx="15" cy="26" r="2.4" fill="#a8e094"/>
      <circle cx="46.5" cy="26" r="3" fill="#ffe052"/>
      <path d="M25 22h14" stroke="#fff" stroke-width="2" stroke-linecap="round" opacity="0.45"/>
    </svg>`;
  }
  if (id === 'puffer_bomb') {
    return `<svg viewBox="0 0 56 56" width="44" height="44">
      <circle cx="28" cy="28" r="21" fill="none" stroke="#e53935" stroke-width="2" stroke-dasharray="4 3"/>
      <circle cx="28" cy="28" r="15" fill="${p.outer}" stroke="${p.outerDark}" stroke-width="1.6"/>
      <path d="M19 23l6 2M37 23l-6 2" stroke="#4a1d0c" stroke-width="2.2" stroke-linecap="round"/>
      <circle cx="23" cy="28" r="2.2" fill="#261410"/><circle cx="33" cy="28" r="2.2" fill="#261410"/>
    </svg>`;
  }
  // strawberry_jelly
  return `<svg viewBox="0 0 56 56" width="44" height="44">
    <ellipse cx="28" cy="31" rx="18" ry="15" fill="${p.side}"/>
    <ellipse cx="28" cy="27" rx="18" ry="15" fill="${p.outer}"/>
    <circle cx="28" cy="26" r="8.5" fill="#ffb8c9" opacity="0.65"/>
    <circle cx="28" cy="26" r="4.5" fill="#e62e53"/>
    <ellipse cx="22" cy="19" rx="5" ry="2.4" fill="#fff" opacity="0.62" transform="rotate(-24 22 19)"/>
  </svg>`;
}

/**
 * 事件驱动 UI 控制器（管理 HUD、标题层、刀具库、食材图鉴、暂停与结算弹窗）
 */
export class UIController {
  private engine: SquishyChefEngine;
  private lastLives = -1;
  private lastCombo = -1;
  private lastScore = -1;
  private lastPhase = '';

  private els: {
    hud: HTMLElement;
    hudScore: HTMLElement;
    hudComboWrap: HTMLElement;
    hudCombo: HTMLElement;
    hudFreezeChip: HTMLElement;
    hudDayTag: HTMLElement;
    hudDishCount: HTMLElement;
    stageProgressTrack: HTMLElement;
    stageProgressFill: HTMLElement;
    hudLives: HTMLElement;
    btnSound: HTMLButtonElement;
    btnPause: HTMLButtonElement;
    feverTrack: HTMLElement;
    feverFill: HTMLElement;
    feverLabel: HTMLElement;
    bossBanner: HTMLElement;
    bossIcon: HTMLElement;
    bossName: HTMLElement;
    bossCutsLeft: HTMLElement;
    bossTimer: HTMLElement;
    bossHpFill: HTMLElement;
    propBar: HTMLElement;
    propFreeze: HTMLButtonElement;
    propSlash: HTMLButtonElement;
    propFever: HTMLButtonElement;
    propBadgeFreeze: HTMLElement;
    propBadgeSlash: HTMLElement;
    propBadgeFever: HTMLElement;
    titleOverlay: HTMLElement;
    titleBtnKnife: HTMLButtonElement;
    titleBtnBook: HTMLButtonElement;
    titleBtnSound: HTMLButtonElement;
    modeClassic: HTMLButtonElement;
    modeClassicDesc: HTMLElement;
    modeZen: HTMLButtonElement;
    dayPicker: HTMLElement;
    btnDayPrev: HTMLButtonElement;
    btnDayNext: HTMLButtonElement;
    dayPickerLabel: HTMLElement;
    btnStart: HTMLButtonElement;
    bestScoreChip: HTMLElement;
    pauseOverlay: HTMLElement;
    optSfx: HTMLInputElement;
    optBgm: HTMLInputElement;
    optVibe: HTMLInputElement;
    optBlade: HTMLInputElement;
    optReducedShake: HTMLInputElement;
    btnResume: HTMLButtonElement;
    btnPauseKnife: HTMLButtonElement;
    btnRestartFromPause: HTMLButtonElement;
    btnHomeFromPause: HTMLButtonElement;
    reviveOverlay: HTMLElement;
    reviveDayTag: HTMLElement;
    reviveHeadline: HTMLElement;
    reviveSub: HTMLElement;
    reviveProgText: HTMLElement;
    reviveProgFill: HTMLElement;
    btnReviveAd: HTMLButtonElement;
    btnReviveSkip: HTMLButtonElement;
    stageClearOverlay: HTMLElement;
    clearDayBadge: HTMLElement;
    clearStars: HTMLElement;
    clearTitle: HTMLElement;
    clearScore: HTMLElement;
    clearTotalScore: HTMLElement;
    clearCombo: HTMLElement;
    clearPerfect: HTMLElement;
    clearNextHint: HTMLElement;
    btnNextDay: HTMLButtonElement;
    btnClearHome: HTMLButtonElement;
    knifeOverlay: HTMLElement;
    knifeGrid: HTMLElement;
    btnCloseKnife: HTMLButtonElement;
    bookOverlay: HTMLElement;
    bookGrid: HTMLElement;
    btnCloseBook: HTMLButtonElement;
    gameoverOverlay: HTMLElement;
    resultBadge: HTMLElement;
    resultRank: HTMLElement;
    resultScore: HTMLElement;
    resultNewBest: HTMLElement;
    statDishes: HTMLElement;
    statSlices: HTMLElement;
    statMaxCombo: HTMLElement;
    statPerfect: HTMLElement;
    btnRetryGold: HTMLButtonElement;
    btnRetry: HTMLButtonElement;
    btnResultHome: HTMLButtonElement;
    zenBar: HTMLElement;
    btnZenWipe: HTMLButtonElement;
    btnZenOctopus: HTMLButtonElement;
  };

  constructor(engine: SquishyChefEngine) {
    this.engine = engine;
    const byId = <T extends HTMLElement>(id: string) => {
      const el = document.getElementById(id);
      if (!el) throw new Error(`缺少 DOM 元素 #${id}`);
      return el as T;
    };

    this.els = {
      hud: byId('hud'),
      hudScore: byId('hud-score'),
      hudComboWrap: byId('hud-combo-wrap'),
      hudCombo: byId('hud-combo'),
      hudFreezeChip: byId('hud-freeze-chip'),
      hudDayTag: byId('hud-day-tag'),
      hudDishCount: byId('hud-dish-count'),
      stageProgressTrack: byId('stage-progress-track'),
      stageProgressFill: byId('stage-progress-fill'),
      hudLives: byId('hud-lives'),
      btnSound: byId('btn-sound'),
      btnPause: byId('btn-pause'),
      feverTrack: byId('fever-track'),
      feverFill: byId('fever-fill'),
      feverLabel: byId('fever-label'),
      bossBanner: byId('boss-banner'),
      bossIcon: byId('boss-icon'),
      bossName: byId('boss-name'),
      bossCutsLeft: byId('boss-cuts-left'),
      bossTimer: byId('boss-timer'),
      bossHpFill: byId('boss-hp-fill'),
      propBar: byId('prop-bar'),
      propFreeze: byId('prop-freeze'),
      propSlash: byId('prop-slash'),
      propFever: byId('prop-fever'),
      propBadgeFreeze: byId('prop-badge-freeze'),
      propBadgeSlash: byId('prop-badge-slash'),
      propBadgeFever: byId('prop-badge-fever'),
      titleOverlay: byId('title-overlay'),
      titleBtnKnife: byId('title-btn-knife'),
      titleBtnBook: byId('title-btn-book'),
      titleBtnSound: byId('title-btn-sound'),
      modeClassic: byId('mode-classic'),
      modeClassicDesc: byId('mode-classic-desc'),
      modeZen: byId('mode-zen'),
      dayPicker: byId('day-picker'),
      btnDayPrev: byId('btn-day-prev'),
      btnDayNext: byId('btn-day-next'),
      dayPickerLabel: byId('day-picker-label'),
      btnStart: byId('btn-start'),
      bestScoreChip: byId('best-score-chip'),
      pauseOverlay: byId('pause-overlay'),
      optSfx: byId('opt-sfx'),
      optBgm: byId('opt-bgm'),
      optVibe: byId('opt-vibe'),
      optBlade: byId('opt-blade'),
      optReducedShake: byId('opt-reduced-shake'),
      btnResume: byId('btn-resume'),
      btnPauseKnife: byId('btn-pause-knife'),
      btnRestartFromPause: byId('btn-restart-from-pause'),
      btnHomeFromPause: byId('btn-home-from-pause'),
      reviveOverlay: byId('revive-overlay'),
      reviveDayTag: byId('revive-day-tag'),
      reviveHeadline: byId('revive-headline'),
      reviveSub: byId('revive-sub'),
      reviveProgText: byId('revive-prog-text'),
      reviveProgFill: byId('revive-prog-fill'),
      btnReviveAd: byId('btn-revive-ad'),
      btnReviveSkip: byId('btn-revive-skip'),
      stageClearOverlay: byId('stageclear-overlay'),
      clearDayBadge: byId('clear-day-badge'),
      clearStars: byId('clear-stars'),
      clearTitle: byId('clear-title'),
      clearScore: byId('clear-score'),
      clearTotalScore: byId('clear-total-score'),
      clearCombo: byId('clear-combo'),
      clearPerfect: byId('clear-perfect'),
      clearNextHint: byId('clear-next-hint'),
      btnNextDay: byId('btn-next-day'),
      btnClearHome: byId('btn-clear-home'),
      knifeOverlay: byId('knife-overlay'),
      knifeGrid: byId('knife-grid'),
      btnCloseKnife: byId('btn-close-knife'),
      bookOverlay: byId('book-overlay'),
      bookGrid: byId('book-grid'),
      btnCloseBook: byId('btn-close-book'),
      gameoverOverlay: byId('gameover-overlay'),
      resultBadge: byId('result-badge'),
      resultRank: byId('result-rank'),
      resultScore: byId('result-score'),
      resultNewBest: byId('result-new-best'),
      statDishes: byId('stat-dishes'),
      statSlices: byId('stat-slices'),
      statMaxCombo: byId('stat-max-combo'),
      statPerfect: byId('stat-perfect'),
      btnRetryGold: byId('btn-retry-gold'),
      btnRetry: byId('btn-retry'),
      btnResultHome: byId('btn-result-home'),
      zenBar: byId('zen-bar'),
      btnZenWipe: byId('btn-zen-wipe'),
      btnZenOctopus: byId('btn-zen-octopus'),
    };

    this.els.btnPause.innerHTML = ICON_PAUSE;
    this.syncSoundIcons();
    this.syncSettingsControls();
    this.bindActions();
  }

  private bindActions(): void {
    const toggleSound = () => {
      this.engine.sound.unlock();
      const anyOn = this.engine.save.settings.sfx || this.engine.save.settings.bgm;
      this.engine.updateSettings({ sfx: !anyOn, bgm: !anyOn });
      this.syncSoundIcons();
      this.syncSettingsControls();
      if (!anyOn) this.engine.sound.playClick();
    };

    this.els.btnSound.addEventListener('click', toggleSound);
    this.els.titleBtnSound.addEventListener('click', toggleSound);
    this.els.btnPause.addEventListener('click', () => this.engine.pauseGame());

    this.els.modeClassic.addEventListener('click', () => this.engine.setMode('classic'));
    this.els.modeZen.addEventListener('click', () => this.engine.setMode('zen'));
    this.els.btnStart.addEventListener('click', () => this.engine.startNewGame(this.engine.getMode(), false));

    this.els.btnResume.addEventListener('click', () => this.engine.resumeGame());
    this.els.btnRestartFromPause.addEventListener('click', () =>
      this.engine.getMode() === 'classic'
        ? this.engine.retryCurrentDay(false)
        : this.engine.startNewGame('zen', false)
    );
    this.els.btnHomeFromPause.addEventListener('click', () => this.engine.setupTitleScene());

    // 标题页营业天数切换
    this.els.btnDayPrev.addEventListener('click', () =>
      this.engine.selectDay(this.engine.save.currentDay - 1)
    );
    this.els.btnDayNext.addEventListener('click', () =>
      this.engine.selectDay(this.engine.save.currentDay + 1)
    );

    // 底部 3 大救命道具槽（免费库存 / 激励视频）
    this.els.propFreeze.addEventListener('click', () => void this.engine.useProp('freeze'));
    this.els.propSlash.addEventListener('click', () => void this.engine.useProp('slash'));
    this.els.propFever.addEventListener('click', () => void this.engine.useProp('fever'));

    // 临门一脚复活弹窗
    this.els.btnReviveAd.addEventListener('click', () => void this.engine.requestRevive());
    this.els.btnReviveSkip.addEventListener('click', () => this.engine.declineRevive());

    // 营业过关庆祝弹窗
    this.els.btnNextDay.addEventListener('click', () => this.engine.startNextDay());
    this.els.btnClearHome.addEventListener('click', () => this.engine.setupTitleScene());

    // 失败结算（普通重战 / 免费试用狂热金刀重战）
    this.els.btnRetryGold.addEventListener('click', () => void this.engine.requestStarterFeverRetry());
    this.els.btnRetry.addEventListener('click', () =>
      this.engine.getMode() === 'classic'
        ? this.engine.retryCurrentDay(false)
        : this.engine.startNewGame('zen', false)
    );
    this.els.btnResultHome.addEventListener('click', () => this.engine.setupTitleScene());

    // 刀具库
    const openKnife = () => {
      this.engine.sound.unlock();
      this.engine.sound.playClick();
      this.renderKnifeGrid();
      this.els.knifeOverlay.classList.remove('hidden');
    };
    this.els.titleBtnKnife.addEventListener('click', openKnife);
    this.els.btnPauseKnife.addEventListener('click', openKnife);
    this.els.btnCloseKnife.addEventListener('click', () => {
      this.engine.sound.playClick();
      this.els.knifeOverlay.classList.add('hidden');
    });
    this.els.knifeOverlay.addEventListener('click', (e) => {
      if (e.target === this.els.knifeOverlay) this.els.knifeOverlay.classList.add('hidden');
    });

    // 食材图鉴
    this.els.titleBtnBook.addEventListener('click', () => {
      this.engine.sound.unlock();
      this.engine.sound.playClick();
      this.renderBookGrid();
      this.els.bookOverlay.classList.remove('hidden');
    });
    this.els.btnCloseBook.addEventListener('click', () => {
      this.engine.sound.playClick();
      this.els.bookOverlay.classList.add('hidden');
    });
    this.els.bookOverlay.addEventListener('click', (e) => {
      if (e.target === this.els.bookOverlay) this.els.bookOverlay.classList.add('hidden');
    });

    // 暂停页设置开关
    this.els.optSfx.addEventListener('change', () => {
      this.engine.updateSettings({ sfx: this.els.optSfx.checked });
      this.syncSoundIcons();
    });
    this.els.optBgm.addEventListener('change', () => {
      this.engine.updateSettings({ bgm: this.els.optBgm.checked });
      this.syncSoundIcons();
    });
    this.els.optVibe.addEventListener('change', () => {
      this.engine.updateSettings({ vibe: this.els.optVibe.checked });
    });
    this.els.optBlade.addEventListener('change', () => {
      this.engine.updateSettings({ showBlade: this.els.optBlade.checked });
    });
    this.els.optReducedShake.addEventListener('change', () => {
      this.engine.updateSettings({ reducedShake: this.els.optReducedShake.checked });
    });

    // 禅意模式快捷操作
    this.els.btnZenWipe.addEventListener('click', () => this.engine.triggerManualWipe());
    this.els.btnZenOctopus.addEventListener('click', () => this.engine.spawnExtraOctopus());
  }

  private syncSoundIcons(): void {
    const anyOn = this.engine.save.settings.sfx || this.engine.save.settings.bgm;
    const svg = anyOn ? ICON_SOUND_ON : ICON_SOUND_OFF;
    this.els.btnSound.innerHTML = svg;
    this.els.titleBtnSound.innerHTML = svg;
    this.els.btnSound.classList.toggle('muted', !anyOn);
    this.els.titleBtnSound.classList.toggle('muted', !anyOn);
  }

  private syncSettingsControls(): void {
    const s = this.engine.save.settings;
    this.els.optSfx.checked = s.sfx;
    this.els.optBgm.checked = s.bgm;
    this.els.optVibe.checked = s.vibe;
    this.els.optBlade.checked = s.showBlade;
    this.els.optReducedShake.checked = s.reducedShake;
    const skin = KNIFE_SKINS[s.knifeId];
    const dot = this.els.titleBtnKnife.querySelector('.btn-dot') as HTMLElement | null;
    if (dot) dot.style.background = skin.sparkColor;
  }

  private renderKnifeGrid(): void {
    const cur = this.engine.save.settings.knifeId;
    this.els.knifeGrid.innerHTML = KNIFE_ORDER.map((id: KnifeId) => {
      const k = KNIFE_SKINS[id];
      const active = id === cur;
      return `
        <button class="knife-card ${active ? 'selected' : ''}" data-knife="${id}" type="button">
          <div class="knife-preview" style="background: linear-gradient(135deg, ${k.trailOuter}, ${k.trailMid});">
            <svg viewBox="0 0 110 34" width="96" height="30">
              <path d="M98 16 Q72 7 38 9 L40 25 Q72 27 98 16Z" fill="${k.bladeMetal}" stroke="#5b6670" stroke-width="1.4"/>
              <path d="M41 23.5 Q72 25 96 16" fill="none" stroke="${k.bladeEdge}" stroke-width="2.2"/>
              <rect x="31" y="10" width="8" height="11" fill="${k.handleAccent}"/>
              <rect x="6" y="9" width="26" height="13" rx="5" fill="${k.handleColor}"/>
            </svg>
          </div>
          <div class="knife-name">${k.name}</div>
          <div class="knife-sub">${k.subtitle}</div>
          <span class="knife-tag">${active ? '已装备' : '选用'}</span>
        </button>
      `;
    }).join('');

    this.els.knifeGrid.querySelectorAll<HTMLButtonElement>('[data-knife]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.knife as KnifeId;
        this.engine.setKnife(id);
        this.syncSettingsControls();
        this.renderKnifeGrid();
      });
    });
  }

  private renderBookGrid(): void {
    const discovered = new Set(this.engine.save.discoveredFoods);
    this.els.bookGrid.innerHTML = ALL_BOOK_FOOD_IDS.map((id) => {
      const r = FOOD_RECIPES[id];
      const seen = discovered.has(id);
      return `
        <div class="book-card ${seen ? 'seen' : ''}">
          <div class="book-icon">${buildFoodSvgIcon(id)}</div>
          <div class="book-info">
            <div class="book-title-row">
              <span class="book-name">${r.name}</span>
              ${seen ? '<span class="seen-badge">已切过</span>' : ''}
            </div>
            <div class="book-tag">${r.tag} · ${r.goalLabel}</div>
            <p class="book-desc">${r.description}</p>
          </div>
        </div>
      `;
    }).join('');
  }

  public applySnapshot(snap: HudSnapshot): void {
    // 切换主要屏幕显隐
    if (snap.phase !== this.lastPhase) {
      this.lastPhase = snap.phase;
      this.els.titleOverlay.classList.toggle('hidden', snap.phase !== 'title');
      this.els.hud.classList.toggle('hidden', snap.phase === 'title');
      this.els.pauseOverlay.classList.toggle('hidden', snap.phase !== 'paused');
      this.els.reviveOverlay.classList.toggle('hidden', snap.phase !== 'revive');
      this.els.stageClearOverlay.classList.toggle('hidden', snap.phase !== 'stageclear');
      this.els.gameoverOverlay.classList.toggle('hidden', snap.phase !== 'gameover');

      if (snap.phase === 'playing') {
        this.els.knifeOverlay.classList.add('hidden');
        this.els.bookOverlay.classList.add('hidden');
      }

      if (snap.phase === 'revive') {
        const remain = Math.max(1, snap.targetDishes - snap.stageDishes);
        const pct = Math.min(99, Math.round((snap.stageDishes / Math.max(1, snap.targetDishes)) * 100));
        this.els.reviveDayTag.textContent = `Day ${snap.day} · 剩余复活 ${snap.maxRevives - snap.reviveUsed} 次`;
        this.els.reviveHeadline.textContent = snap.boss
          ? snap.boss.accent === 'noodle'
            ? `手打乌冬只差 ${snap.boss.cutsLeft} 条！`
            : `章鱼王只差 ${snap.boss.cutsLeft} 刀！`
          : `只差 ${remain} 单就过关！`;
        this.els.reviveSub.textContent =
          pct >= 55 ? '都已经切这么多了，现在放弃太可惜！' : '续命后直接清空炸弹与黑墨，轻松翻盘';
        this.els.reviveProgText.textContent = `${snap.stageDishes} / ${snap.targetDishes} 单 (${pct}%)`;
        this.els.reviveProgFill.style.width = `${Math.max(6, pct)}%`;
      }

      if (snap.phase === 'stageclear') {
        const stars = snap.lives >= 3 ? '★★★' : snap.lives === 2 ? '★★☆' : '★☆☆';
        this.els.clearDayBadge.textContent = `Day ${snap.day} 营业达成`;
        this.els.clearStars.textContent = stars;
        this.els.clearTitle.textContent = `${snap.dayTitle} · 圆满打烊！`;
        this.els.clearScore.textContent = snap.stageScore.toLocaleString('zh-CN');
        this.els.clearTotalScore.textContent = snap.score.toLocaleString('zh-CN');
        this.els.clearCombo.textContent = `x${snap.maxCombo}`;
        this.els.clearPerfect.textContent = String(snap.perfectCount);
        this.els.clearNextHint.textContent = snap.nextDayHint || '明天迎来更高挑战！';
        this.els.btnNextDay.textContent = `进入 Day ${snap.day + 1} 营业`;
      }

      if (snap.phase === 'gameover') {
        const { rank, badge } = getChefRank(snap.score, snap.dishes);
        this.els.resultBadge.textContent = `Day ${snap.day} · ${badge}`;
        this.els.resultRank.textContent = rank;
        this.els.resultScore.textContent = snap.score.toLocaleString('zh-CN');
        this.els.resultNewBest.classList.toggle('hidden', !snap.isNewBest);
        this.els.statDishes.textContent = String(snap.dishes);
        this.els.statSlices.textContent = String(snap.slices);
        this.els.statMaxCombo.textContent = `x${snap.maxCombo}`;
        this.els.statPerfect.textContent = String(snap.perfectCount);
        this.els.btnRetryGold.classList.toggle('hidden', snap.mode !== 'classic');
        this.els.btnRetryGold.innerHTML = `<span class="play-tri">▶</span> 免费试用【狂热金刀】重战 Day ${snap.day}`;
        this.els.btnRetry.textContent = `普通重战 Day ${snap.day}`;
      }
    }

    // 标题页模式、营业天数选择与最高分
    this.els.modeClassic.classList.toggle('active', snap.mode === 'classic');
    this.els.modeClassic.setAttribute('aria-selected', String(snap.mode === 'classic'));
    this.els.modeClassicDesc.textContent = `Day ${snap.day} · ${snap.dayTitle}`;
    this.els.modeZen.classList.toggle('active', snap.mode === 'zen');
    this.els.modeZen.setAttribute('aria-selected', String(snap.mode === 'zen'));
    this.els.bestScoreChip.textContent = `最高 ${snap.bestScore.toLocaleString('zh-CN')}`;
    this.els.btnStart.textContent =
      snap.mode === 'classic' ? `开切 · Day ${snap.day}` : '进入禅意切菜';

    const showPicker = snap.mode === 'classic' && snap.bestDay > 1;
    this.els.dayPicker.classList.toggle('hidden', !showPicker);
    if (showPicker) {
      this.els.dayPickerLabel.textContent = `D${snap.day}`;
      this.els.btnDayPrev.disabled = snap.day <= 1;
      this.els.btnDayNext.disabled = snap.day >= snap.bestDay;
    }

    // 底部道具槽（闯关专属）与禅意栏
    this.els.propBar.classList.toggle('hidden', !(snap.phase === 'playing' && snap.mode === 'classic'));
    this.els.zenBar.classList.toggle('hidden', !(snap.phase === 'playing' && snap.mode === 'zen'));

    // 刷新 3 大救命道具库存/广告角标与智能危机高亮
    const syncProp = (id: PropId, btn: HTMLButtonElement, badge: HTMLElement) => {
      const count = snap.props[id];
      if (count > 0) {
        badge.textContent = String(count);
        badge.classList.remove('ad-mode');
      } else {
        badge.textContent = '▶ 免费';
        badge.classList.add('ad-mode');
      }
      btn.classList.toggle('urgent', snap.urgentProps[id]);
    };
    syncProp('freeze', this.els.propFreeze, this.els.propBadgeFreeze);
    syncProp('slash', this.els.propSlash, this.els.propBadgeSlash);
    syncProp('fever', this.els.propFever, this.els.propBadgeFever);

    // 急冻倒计时小胶囊
    if (snap.freezeTimer > 0.05) {
      this.els.hudFreezeChip.classList.remove('hidden');
      this.els.hudFreezeChip.textContent = `❄ ${snap.freezeTimer.toFixed(1)}s`;
    } else {
      this.els.hudFreezeChip.classList.add('hidden');
    }

    // 得分跳动动画
    if (snap.score !== this.lastScore) {
      this.lastScore = snap.score;
      this.els.hudScore.textContent = snap.score.toLocaleString('zh-CN');
      this.els.hudScore.classList.remove('pop');
      void this.els.hudScore.offsetWidth;
      this.els.hudScore.classList.add('pop');
    }

    // 营业天数与出餐进度
    if (snap.mode === 'classic') {
      this.els.hudDayTag.classList.remove('hidden');
      this.els.hudDayTag.textContent = snap.isRushHour ? `🔥 D${snap.day}` : `Day ${snap.day}`;
      this.els.hudDayTag.classList.toggle('rush', snap.isRushHour);
      this.els.hudDishCount.textContent = `${snap.stageDishes}/${snap.targetDishes}`;
      this.els.stageProgressTrack.classList.remove('hidden');
      const pct = Math.min(100, Math.round((snap.stageDishes / Math.max(1, snap.targetDishes)) * 100));
      this.els.stageProgressFill.style.width = `${pct}%`;
      this.els.stageProgressFill.classList.toggle('rush', snap.isRushHour);
    } else {
      this.els.hudDayTag.classList.add('hidden');
      this.els.stageProgressTrack.classList.add('hidden');
      this.els.hudDishCount.textContent = String(snap.dishes);
    }

    // 连击胶囊
    if (snap.combo !== this.lastCombo) {
      this.lastCombo = snap.combo;
      if (snap.combo >= 2) {
        this.els.hudComboWrap.classList.remove('hidden');
        this.els.hudCombo.textContent = `x${snap.combo}`;
        this.els.hudComboWrap.classList.remove('pop');
        void this.els.hudComboWrap.offsetWidth;
        this.els.hudComboWrap.classList.add('pop');
      } else {
        this.els.hudComboWrap.classList.add('hidden');
      }
    }

    // 生命爱心（禅意模式显示柔和 ∞ 徽章）
    const livesKey = snap.mode === 'zen' ? 99 : snap.lives;
    if (livesKey !== this.lastLives) {
      this.lastLives = livesKey;
      if (snap.mode === 'zen') {
        this.els.hudLives.innerHTML = `<span class="zen-badge">禅意 ∞</span>`;
      } else {
        let html = '';
        for (let i = 0; i < snap.maxLives; i++) {
          html += `<span class="heart-icon ${i < snap.lives ? 'full' : 'empty'}">${
            i < snap.lives ? ICON_HEART_FULL : ICON_HEART_EMPTY
          }</span>`;
        }
        this.els.hudLives.innerHTML = html;
      }
    }

    // FEVER 狂热能量条
    const feverWrap = this.els.feverTrack.parentElement;
    if (feverWrap) {
      feverWrap.classList.toggle('hidden', snap.mode === 'zen');
    }
    this.els.feverFill.style.width = `${Math.round(snap.fever)}%`;
    this.els.feverTrack.classList.toggle('active', snap.feverActive);
    this.els.feverLabel.textContent = snap.feverActive ? '🔥 ×3 狂热!' : 'FEVER';
    this.els.feverLabel.classList.toggle('active', snap.feverActive);

    // BOSS 章鱼王 / 🍜 限时手打乌冬特供挑战横幅
    if (snap.boss) {
      this.els.bossBanner.classList.remove('hidden');
      this.els.bossBanner.classList.toggle('noodle', snap.boss.accent === 'noodle');
      this.els.bossIcon.textContent = snap.boss.icon ?? '👑';
      this.els.bossName.textContent = snap.boss.name;
      this.els.bossCutsLeft.textContent = snap.boss.actionHint ?? `剩 ${snap.boss.cutsLeft} 刀`;
      this.els.bossTimer.textContent = `${snap.boss.timeLeft.toFixed(1)}s`;
      this.els.bossHpFill.style.width = `${Math.round(snap.boss.ratio * 100)}%`;
    } else {
      this.els.bossBanner.classList.add('hidden');
      this.els.bossBanner.classList.remove('noodle');
    }
  }
}
