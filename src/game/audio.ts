import type { SoundMaterial } from './types';
import { clamp, randRange } from './math';

/**
 * 日式五声音阶频率（C5 → E6），随连击逐步递增，
 * 让连续切菜听起来像爽快的料理打击乐！
 */
const PENTATONIC_HZ = [
  523.25, // C5
  587.33, // D5
  659.25, // E5
  783.99, // G5
  880.0, // A5
  1046.5, // C6
  1174.66, // D6
  1318.51, // E6
];

/**
 * 基于 Web Audio API 的拟真 ASMR 音效与自适应分层 BGM 引擎
 * 遵循音频总线架构：Master (Limiter) ← { SFX, Music, UI }
 * 零外部音频文件，兼容 iOS Safari 首次手势解锁。
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private sfxBus: GainNode | null = null;
  private musicBus: GainNode | null = null;
  private uiBus: GainNode | null = null;
  private noiseBuffer: AudioBuffer | null = null;

  private sfxEnabled = true;
  private bgmEnabled = true;
  private vibeEnabled = true;
  private bgmTimer: number | null = null;
  private bgmStep = 0;
  private isFever = false;
  private isPlaying = false;
  private lastWhooshAt = 0;

  public setOptions(opts: { sfx?: boolean; bgm?: boolean; vibe?: boolean }): void {
    if (opts.sfx !== undefined) {
      this.sfxEnabled = opts.sfx;
      if (this.sfxBus && this.ctx) {
        this.sfxBus.gain.setTargetAtTime(opts.sfx ? 0.85 : 0, this.ctx.currentTime, 0.03);
      }
      if (this.uiBus && this.ctx) {
        this.uiBus.gain.setTargetAtTime(opts.sfx ? 0.65 : 0, this.ctx.currentTime, 0.03);
      }
    }
    if (opts.bgm !== undefined) {
      this.bgmEnabled = opts.bgm;
      if (this.musicBus && this.ctx) {
        this.musicBus.gain.setTargetAtTime(
          opts.bgm && this.isPlaying ? 0.24 : 0,
          this.ctx.currentTime,
          0.12
        );
      }
    }
    if (opts.vibe !== undefined) {
      this.vibeEnabled = opts.vibe;
    }
  }

  /**
   * 首次用户交互时解锁 AudioContext
   */
  public unlock(): void {
    if (typeof window === 'undefined') return;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      this.ctx = ctx;

      const limiter = ctx.createDynamicsCompressor();
      limiter.threshold.value = -4;
      limiter.knee.value = 12;
      limiter.ratio.value = 10;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.14;

      const master = ctx.createGain();
      master.gain.value = 0.9;

      const sfxBus = ctx.createGain();
      sfxBus.gain.value = this.sfxEnabled ? 0.85 : 0;

      const musicBus = ctx.createGain();
      musicBus.gain.value = this.bgmEnabled && this.isPlaying ? 0.24 : 0;

      const uiBus = ctx.createGain();
      uiBus.gain.value = this.sfxEnabled ? 0.65 : 0;

      sfxBus.connect(limiter);
      musicBus.connect(limiter);
      uiBus.connect(limiter);
      limiter.connect(master);
      master.connect(ctx.destination);

      this.sfxBus = sfxBus;
      this.musicBus = musicBus;
      this.uiBus = uiBus;
      this.noiseBuffer = this.createNoiseBuffer(ctx);
      this.startBgmScheduler();
    }

    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  public setMusicState(playing: boolean, fever: boolean): void {
    this.isPlaying = playing;
    this.isFever = fever;
    if (this.musicBus && this.ctx) {
      const target = this.bgmEnabled && playing ? (fever ? 0.3 : 0.22) : 0;
      this.musicBus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.18);
    }
  }

  public vibrate(pattern: number | number[]): void {
    if (!this.vibeEnabled) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      try {
        navigator.vibrate(pattern);
      } catch {
        // 忽略部分浏览器震动限制
      }
    }
  }

  private createNoiseBuffer(ctx: AudioContext): AudioBuffer {
    const length = ctx.sampleRate * 1.0;
    const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * 刀锋快速挥动破风声（带节流防刷屏）
   */
  public playWhoosh(speed: number): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastWhooshAt < 0.11) return;
    this.lastWhooshAt = now;

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    const baseFreq = clamp(900 + speed * 0.7, 1000, 3200);
    filter.frequency.setValueAtTime(baseFreq * 0.65, now);
    filter.frequency.exponentialRampToValueAtTime(baseFreq * 1.45, now + 0.055);
    filter.Q.value = 1.9;

    const gain = this.ctx.createGain();
    const vol = clamp((speed - 650) / 2800, 0.03, 0.14);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.018);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.11);
  }

  /**
   * 核心切割音效：木质砧板咚声 + 材质专属 ASMR 声 + 五声音阶连击叮声
   */
  public playSlice(material: SoundMaterial, combo: number, perfect: boolean): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const pitchJitter = randRange(0.94, 1.07);

    // 1. 桧木砧板温润「咚/哒」低频敲击
    const thud = ctx.createOscillator();
    thud.type = 'triangle';
    const thudStart = (material === 'crisp' ? 235 : 185) * pitchJitter;
    thud.frequency.setValueAtTime(thudStart, now);
    thud.frequency.exponentialRampToValueAtTime(62, now + 0.075);

    const thudGain = ctx.createGain();
    thudGain.gain.setValueAtTime(0.28, now);
    thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.085);
    thud.connect(thudGain);
    thudGain.connect(this.sfxBus);
    thud.start(now);
    thud.stop(now + 0.09);

    // 2. 材质专属质感层
    if (material === 'jelly' || material === 'squish') {
      // 极致 Q 弹「duang/噗叽」弹性正弦扫频
      const boing = ctx.createOscillator();
      boing.type = 'sine';
      const f0 = (material === 'jelly' ? 290 : 230) * pitchJitter;
      boing.frequency.setValueAtTime(f0 * 0.72, now);
      boing.frequency.exponentialRampToValueAtTime(f0 * 1.65, now + 0.045);
      boing.frequency.exponentialRampToValueAtTime(f0 * 1.08, now + 0.14);

      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.0001, now);
      bg.gain.linearRampToValueAtTime(material === 'jelly' ? 0.24 : 0.17, now + 0.01);
      bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
      boing.connect(bg);
      bg.connect(this.sfxBus);
      boing.start(now);
      boing.stop(now + 0.17);
    }

    if (material === 'wet' || material === 'firm' || material === 'squish') {
      // 湿润刀刃切肉「噗嗤」滤波噪声
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const filt = ctx.createBiquadFilter();
      filt.type = 'bandpass';
      filt.frequency.setValueAtTime(material === 'wet' ? 1400 * pitchJitter : 2100 * pitchJitter, now);
      filt.frequency.exponentialRampToValueAtTime(material === 'wet' ? 3200 : 880, now + 0.065);
      filt.Q.value = material === 'wet' ? 3.2 : 1.8;

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.24, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);
      src.connect(filt);
      filt.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now);
      src.stop(now + 0.08);
    }

    if (material === 'ooze') {
      // 爆浆溏心蛋专属：柔和蛋白破口 + 浓稠暖滑「咕叽」气泡滑音
      const goo = ctx.createOscillator();
      goo.type = 'sine';
      goo.frequency.setValueAtTime(360 * pitchJitter, now);
      goo.frequency.exponentialRampToValueAtTime(165 * pitchJitter, now + 0.08);
      goo.frequency.exponentialRampToValueAtTime(280 * pitchJitter, now + 0.16);
      const gg = ctx.createGain();
      gg.gain.setValueAtTime(0.0001, now);
      gg.gain.linearRampToValueAtTime(0.22, now + 0.015);
      gg.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);
      goo.connect(gg);
      gg.connect(this.sfxBus);
      goo.start(now);
      goo.stop(now + 0.21);

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.frequency.setValueAtTime(950 * pitchJitter, now + 0.02);
      lp.frequency.exponentialRampToValueAtTime(480, now + 0.14);
      lp.Q.value = 3.5;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.18, now + 0.02);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now + 0.02);
      src.stop(now + 0.16);
    }

    if (material === 'wet') {
      // 章鱼触手绷断小 pop 气泡音
      const pop = ctx.createOscillator();
      pop.type = 'sine';
      pop.frequency.setValueAtTime(340 * pitchJitter, now + 0.01);
      pop.frequency.exponentialRampToValueAtTime(740 * pitchJitter, now + 0.055);
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.16, now + 0.01);
      pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
      pop.connect(pg);
      pg.connect(this.sfxBus);
      pop.start(now + 0.01);
      pop.stop(now + 0.08);
    }

    if (material === 'dough') {
      // 手打乌冬面皮专属：软糯沉稳的木案板「噗-哒」轻闷切面声 + 细微手粉沙沙声
      const thud = ctx.createOscillator();
      thud.type = 'sine';
      thud.frequency.setValueAtTime(175 * pitchJitter, now);
      thud.frequency.exponentialRampToValueAtTime(72 * pitchJitter, now + 0.052);
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0001, now);
      tg.gain.linearRampToValueAtTime(0.24, now + 0.004);
      tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.068);
      thud.connect(tg);
      tg.connect(this.sfxBus);
      thud.start(now);
      thud.stop(now + 0.075);

      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2200 * pitchJitter, now);
      bp.Q.value = 1.1;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.09, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.055);
      src.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now);
      src.stop(now + 0.06);
    }

    if (material === 'crisp') {
      // 西瓜/虎虾清脆「咔嚓」双重瞬态
      for (let k = 0; k < 2; k++) {
        const t = now + k * 0.018;
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime((2400 + k * 900) * pitchJitter, t);
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.24 - k * 0.08, t);
        cg.gain.exponentialRampToValueAtTime(0.0001, t + 0.045);
        src.connect(hp);
        hp.connect(cg);
        cg.connect(this.sfxBus);
        src.start(t);
        src.stop(t + 0.055);
      }
    }

    // 3. 连击 / 完美刀工五声音阶清脆反馈
    if (combo >= 2 || perfect) {
      const idx = Math.min(PENTATONIC_HZ.length - 1, Math.max(0, (combo - 1) % PENTATONIC_HZ.length));
      const freq = PENTATONIC_HZ[idx] * (perfect ? 1.5 : 1.0);
      const chime = ctx.createOscillator();
      chime.type = 'sine';
      chime.frequency.setValueAtTime(freq, now);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(perfect ? 0.19 : 0.085, now);
      cg.gain.exponentialRampToValueAtTime(0.0001, now + (perfect ? 0.28 : 0.15));
      chime.connect(cg);
      cg.connect(this.sfxBus);
      chime.start(now);
      chime.stop(now + (perfect ? 0.3 : 0.16));

      if (perfect) {
        const over = ctx.createOscillator();
        over.type = 'triangle';
        over.frequency.setValueAtTime(freq * 1.25, now + 0.035);
        const og = ctx.createGain();
        og.gain.setValueAtTime(0.11, now + 0.035);
        og.gain.exponentialRampToValueAtTime(0.0001, now + 0.3);
        over.connect(og);
        og.connect(this.sfxBus);
        over.start(now + 0.035);
        over.stop(now + 0.32);
      }
    }
  }

  /**
   * 拍扁手打乌冬面团的软萌「噗叽！」压面音效
   */
  public playDoughPat(stepIndex: number): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const base = stepIndex >= 2 ? 175 : 138;
    osc.frequency.setValueAtTime(base * 1.18, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.56, now + 0.085);
    osc.frequency.exponentialRampToValueAtTime(base * 0.92, now + 0.14);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.17);

    if (this.noiseBuffer) {
      const src = ctx.createBufferSource();
      src.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, now);
      lp.frequency.exponentialRampToValueAtTime(420, now + 0.09);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.18, now);
      ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.1);
      src.connect(lp);
      lp.connect(ng);
      ng.connect(this.sfxBus);
      src.start(now);
      src.stop(now + 0.11);
    }
  }

  /**
   * 食材落地 / 手指轻点「duang」Q 弹回弹音
   */
  public playBounce(intensity = 0.6, soft = true): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const base = (soft ? 190 : 145) * randRange(0.92, 1.1);
    osc.frequency.setValueAtTime(base * 0.78, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.55, now + 0.055);
    osc.frequency.exponentialRampToValueAtTime(base * 0.96, now + 0.14);

    const g = ctx.createGain();
    const vol = clamp(intensity * 0.18, 0.025, 0.18);
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(vol, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.17);
  }

  /**
   * 上菜入盘清脆「叮！」服务铃
   */
  public playServeBell(isBoss = false): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = isBoss ? [523.25, 659.25, 783.99, 1046.5] : [880, 1318.51];
    notes.forEach((hz, i) => {
      const t = now + i * (isBoss ? 0.075 : 0.055);
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(isBoss ? 0.18 : 0.14, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  }

  /**
   * 格子抹布横扫擦砧板「唰——」
   */
  public playWipe(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filt = ctx.createBiquadFilter();
    filt.type = 'bandpass';
    filt.frequency.setValueAtTime(650, now);
    filt.frequency.exponentialRampToValueAtTime(1650, now + 0.25);
    filt.frequency.exponentialRampToValueAtTime(520, now + 0.56);
    filt.Q.value = 1.2;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.58);
    src.connect(filt);
    filt.connect(g);
    g.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.6);
  }

  /**
   * 进入 FEVER 狂热时刻的明亮和弦
   */
  public playFeverStart(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5, 1318.51];
    chord.forEach((hz, i) => {
      const t = now + i * 0.045;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  /**
   * 误切河豚炸弹 / 漏菜提示音
   */
  public playBomb(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;

    const osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.34);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(600, now);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.32, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.38);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.4);

    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.24, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    src.connect(lp);
    src.start(now);
    src.stop(now + 0.3);
  }

  /**
   * 芝士烤年糕拉丝绷断时的轻脆「啪叽」粘弹音
   */
  public playCheeseSnap(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    const base = randRange(440, 560);
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * 1.9, now + 0.032);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.085, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.05);
  }

  /**
   * 🧊 冰冻硬壳：滑切弹刀「叮！」或连点敲冰「咔嚓！」
   */
  public playIceClink(deflect: boolean): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = deflect ? 'triangle' : 'sine';
    const base = (deflect ? 1680 : 1240) * randRange(0.92, 1.09);
    osc.frequency.setValueAtTime(base, now);
    osc.frequency.exponentialRampToValueAtTime(base * (deflect ? 1.32 : 0.76), now + 0.09);
    const g = ctx.createGain();
    g.gain.setValueAtTime(deflect ? 0.2 : 0.22, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.12);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.13);
  }

  /**
   * 🧊 整块冰壳彻底炸裂清脆音
   */
  public playIceShatter(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [1318.5, 1760, 2349.3].forEach((hz, i) => {
      const t = now + i * 0.022;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz * randRange(0.95, 1.05), t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + 0.2);
    });
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 3400;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.26, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    src.connect(hp);
    hp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.16);
  }

  /**
   * ❄️ 冰镇急冻道具清冽风铃音
   */
  public playFreezeCast(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [1567.98, 1318.51, 1046.5, 2093].forEach((hz, i) => {
      const t = now + i * 0.055;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(hz, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.14, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.42);
      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + 0.45);
    });
  }

  /**
   * ⚡ 厨神一闪全屏拔刀斩音效
   */
  public playMegaSlash(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus || !this.noiseBuffer) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(4200, now);
    bp.frequency.exponentialRampToValueAtTime(750, now + 0.24);
    bp.Q.value = 1.6;
    const ng = ctx.createGain();
    ng.gain.setValueAtTime(0.32, now);
    ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    src.connect(bp);
    bp.connect(ng);
    ng.connect(this.sfxBus);
    src.start(now);
    src.stop(now + 0.3);

    [880, 1174.66, 1760].forEach((hz, i) => {
      const t = now + 0.03 + i * 0.04;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.15, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.36);
      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + 0.38);
    });
  }

  /**
   * 营业过关欢快和弦
   */
  public playStageClear(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [523.25, 659.25, 783.99, 1046.5, 1318.51, 1567.98].forEach((hz, i) => {
      const t = now + i * 0.065;
      const osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(hz, t);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.16, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.45);
      osc.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + 0.48);
    });
  }

  /**
   * 👑 VIP 过切作废低沉提示音
   */
  public playOvercutFail(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    [290, 195].forEach((hz, i) => {
      const t = now + i * 0.09;
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(hz, t);
      osc.frequency.exponentialRampToValueAtTime(hz * 0.72, t + 0.14);
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 680;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.22, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(lp);
      lp.connect(g);
      g.connect(this.sfxBus!);
      osc.start(t);
      osc.stop(t + 0.18);
    });
  }

  public playInkSquirt(): void {
    if (!this.sfxEnabled || !this.ctx || !this.sfxBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, now);
    osc.frequency.exponentialRampToValueAtTime(125, now + 0.16);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.16, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.18);
    osc.connect(g);
    g.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.2);
  }

  public playClick(): void {
    if (!this.sfxEnabled || !this.ctx || !this.uiBus) return;
    const ctx = this.ctx;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(620, now);
    osc.frequency.exponentialRampToValueAtTime(860, now + 0.045);
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.14, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + 0.06);
    osc.connect(g);
    g.connect(this.uiBus);
    osc.start(now);
    osc.stop(now + 0.07);
  }

  /**
   * 轻量温暖日式马林巴/木琴循环节拍（FEVER 时自动叠加高八度与轻快沙锤层）
   */
  private startBgmScheduler(): void {
    if (this.bgmTimer !== null) return;
    const bassLine = [261.63, 0, 196.0, 0, 220.0, 0, 174.61, 0]; // C4 G3 A3 F3
    const melody = [523.25, 659.25, 783.99, 659.25, 587.33, 659.25, 880.0, 783.99, 523.25, 0, 659.25, 587.33, 440.0, 523.25, 659.25, 0];

    this.bgmTimer = window.setInterval(() => {
      if (!this.ctx || !this.musicBus || !this.bgmEnabled || !this.isPlaying) return;
      if (this.ctx.state !== 'running') return;

      const ctx = this.ctx;
      const now = ctx.currentTime;
      const step = this.bgmStep++;

      // 温暖马林巴低音
      const bassHz = bassLine[step % bassLine.length];
      if (bassHz > 0) {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(bassHz * (this.isFever ? 1.122 : 1), now);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.18, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
        osc.connect(g);
        g.connect(this.musicBus);
        osc.start(now);
        osc.stop(now + 0.26);
      }

      // 轻巧旋律点缀
      const melHz = melody[step % melody.length];
      if (melHz > 0 && (step % 2 === 0 || this.isFever)) {
        const osc = ctx.createOscillator();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(melHz * (this.isFever ? 1.122 : 1), now);
        const g = ctx.createGain();
        g.gain.setValueAtTime(this.isFever ? 0.14 : 0.085, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);
        osc.connect(g);
        g.connect(this.musicBus);
        osc.start(now);
        osc.stop(now + 0.19);
      }

      // FEVER 额外叠加轻快木鱼/沙锤律动层
      if (this.isFever && this.noiseBuffer) {
        const src = ctx.createBufferSource();
        src.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.value = 5500;
        const g = ctx.createGain();
        g.gain.setValueAtTime(step % 2 === 0 ? 0.09 : 0.04, now);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
        src.connect(hp);
        hp.connect(g);
        g.connect(this.musicBus);
        src.start(now);
        src.stop(now + 0.045);
      }
    }, 220);
  }

  public dispose(): void {
    if (this.bgmTimer !== null) {
      window.clearInterval(this.bgmTimer);
      this.bgmTimer = null;
    }
    if (this.ctx) {
      void this.ctx.close();
      this.ctx = null;
    }
    this.sfxBus = null;
    this.musicBus = null;
    this.uiBus = null;
  }
}
