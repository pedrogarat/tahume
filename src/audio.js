// ============================================================================
// Procedural Spatialized Maritime Storm Audio Engine (Web Audio API)
// Diesel Engine + Storm Wind + Ocean Surf + Bow Slams + 3D Spatial Thunder
// ============================================================================

export class StormAudioEngine {
  constructor() {
    this.ctx = null;
    this.enabled = false;
    this.masterGain = null;
    this.windGain = null;
    this.windFilter1 = null;
    this.windFilter2 = null;
    this.surfGain = null;
    this.engineGain = null;
    this.engineOsc1 = null;
    this.engineOsc2 = null;
    this.engineLfo = null;
    this.noiseBuffer = null;
    this.lastSplashTime = 0;
  }

  init() {
    if (this.ctx) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    this.ctx = ctx;

    // Master output with gentle limiter
    const compressor = ctx.createDynamicsCompressor();
    compressor.threshold.value = -12;
    compressor.ratio.value = 4;
    compressor.connect(ctx.destination);

    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.0;
    this.masterGain.connect(compressor);

    // Pre-generate 4 seconds of pink/brown-tinted noise for wind, surf, splash, thunder
    const sr = ctx.sampleRate;
    const len = sr * 4;
    const buf = ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0;
      for (let i = 0; i < len; i++) {
        const white = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + white * 0.0555179;
        b1 = 0.99332 * b1 + white * 0.0750759;
        b2 = 0.96900 * b2 + white * 0.1538520;
        b3 = 0.86650 * b3 + white * 0.3104856;
        b4 = 0.55000 * b4 + white * 0.5329522;
        b5 = -0.7616 * b5 - white * 0.0168980;
        data[i] = (b0 + b1 + b2 + b3 + b4 + b5 + white * 0.5362) * 0.09;
      }
    }
    this.noiseBuffer = buf;

    // 1. Storm Wind (Dual stereo-swept resonant bandpass filters)
    const windSrc = ctx.createBufferSource();
    windSrc.buffer = buf;
    windSrc.loop = true;

    this.windFilter1 = ctx.createBiquadFilter();
    this.windFilter1.type = 'bandpass';
    this.windFilter1.frequency.value = 340;
    this.windFilter1.Q.value = 2.8;

    this.windFilter2 = ctx.createBiquadFilter();
    this.windFilter2.type = 'bandpass';
    this.windFilter2.frequency.value = 680;
    this.windFilter2.Q.value = 3.5;

    const panL = ctx.createStereoPanner();
    panL.pan.value = -0.45;
    const panR = ctx.createStereoPanner();
    panR.pan.value = 0.45;

    this.windGain = ctx.createGain();
    this.windGain.gain.value = 0.38;

    windSrc.connect(this.windFilter1);
    windSrc.connect(this.windFilter2);
    this.windFilter1.connect(panL);
    this.windFilter2.connect(panR);
    panL.connect(this.windGain);
    panR.connect(this.windGain);
    this.windGain.connect(this.masterGain);
    windSrc.start();

    // 2. Ocean Surf / Sea Roar (deep lowpass continuous wash)
    const surfSrc = ctx.createBufferSource();
    surfSrc.buffer = buf;
    surfSrc.loop = true;
    const surfFilter = ctx.createBiquadFilter();
    surfFilter.type = 'lowpass';
    surfFilter.frequency.value = 420;
    this.surfGain = ctx.createGain();
    this.surfGain.gain.value = 0.42;
    surfSrc.connect(surfFilter);
    surfFilter.connect(this.surfGain);
    this.surfGain.connect(this.masterGain);
    surfSrc.start();

    // 3. Marine Diesel Engine (Tahume heavy low-RPM trawler diesel)
    this.engineOsc1 = ctx.createOscillator();
    this.engineOsc1.type = 'sawtooth';
    this.engineOsc1.frequency.value = 34;

    this.engineOsc2 = ctx.createOscillator();
    this.engineOsc2.type = 'triangle';
    this.engineOsc2.frequency.value = 68;

    const engFilter = ctx.createBiquadFilter();
    engFilter.type = 'lowpass';
    engFilter.frequency.value = 145;
    engFilter.Q.value = 2.2;

    // Rhythmic cylinder chug LFO
    this.engineLfo = ctx.createOscillator();
    this.engineLfo.frequency.value = 6.5;
    const lfoDepth = ctx.createGain();
    lfoDepth.gain.value = 0.04;

    this.engineGain = ctx.createGain();
    this.engineGain.gain.value = 0.14;

    this.engineOsc1.connect(engFilter);
    this.engineOsc2.connect(engFilter);
    engFilter.connect(this.engineGain);
    this.engineLfo.connect(lfoDepth);
    lfoDepth.connect(this.engineGain.gain);
    this.engineGain.connect(this.masterGain);

    this.engineOsc1.start();
    this.engineOsc2.start();
    this.engineLfo.start();
  }

  setEnabled(on) {
    if (on && !this.ctx) this.init();
    if (!this.ctx) return;
    if (on && this.ctx.state === 'suspended') {
      this.ctx.resume();
    }
    this.enabled = on;
    const now = this.ctx.currentTime;
    this.masterGain.gain.cancelScheduledValues(now);
    this.masterGain.gain.setTargetAtTime(on ? 0.78 : 0.0, now, 0.25);
  }

  toggle() {
    this.setEnabled(!this.enabled);
    return this.enabled;
  }

  update(time, speed, throttle, stormMode, cameraPos, cameraForward, cameraUp) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;

    // Update 3D AudioListener to match camera
    const listener = this.ctx.listener;
    if (listener.positionX) {
      listener.positionX.setTargetAtTime(cameraPos.x, now, 0.05);
      listener.positionY.setTargetAtTime(cameraPos.y, now, 0.05);
      listener.positionZ.setTargetAtTime(cameraPos.z, now, 0.05);
      listener.forwardX.setTargetAtTime(cameraForward.x, now, 0.05);
      listener.forwardY.setTargetAtTime(cameraForward.y, now, 0.05);
      listener.forwardZ.setTargetAtTime(cameraForward.z, now, 0.05);
      listener.upX.setTargetAtTime(cameraUp.x, now, 0.05);
      listener.upY.setTargetAtTime(cameraUp.y, now, 0.05);
      listener.upZ.setTargetAtTime(cameraUp.z, now, 0.05);
    }

    // Wind gust modulation
    const gust = 0.5 + 0.5 * Math.sin(time * 0.42) * Math.cos(time * 0.19);
    this.windFilter1.frequency.setTargetAtTime(240 + gust * 290 * stormMode, now, 0.2);
    this.windFilter2.frequency.setTargetAtTime(520 + gust * 460 * stormMode, now, 0.2);
    this.windGain.gain.setTargetAtTime((0.12 + 0.34 * stormMode) * (0.75 + 0.45 * gust), now, 0.25);
    this.surfGain.gain.setTargetAtTime(0.18 + 0.30 * stormMode + Math.abs(speed) * 0.025, now, 0.2);

    // Diesel RPM & chug scaling with throttle
    const load = Math.min(1, Math.abs(throttle) * 0.7 + Math.abs(speed) / 9.0);
    this.engineOsc1.frequency.setTargetAtTime(28 + load * 26, now, 0.15);
    this.engineOsc2.frequency.setTargetAtTime(56 + load * 52, now, 0.15);
    this.engineLfo.frequency.setTargetAtTime(5.2 + load * 6.5, now, 0.15);
    this.engineGain.gain.setTargetAtTime(0.10 + load * 0.12, now, 0.15);
  }

  // Trigger physical PANTOCAZO (bow-slam hull impact thud + roaring water curtain)
  playBowSplash(intensity = 0.7, worldPos = null) {
    if (!this.ctx || !this.enabled || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;
    if (now - this.lastSplashTime < 1.05) return;
    this.lastSplashTime = now;

    // 1. Deep steel hull impact "THUD" (92 Hz -> 32 Hz sub-bass drop)
    const thudOsc = this.ctx.createOscillator();
    thudOsc.type = 'triangle';
    thudOsc.frequency.setValueAtTime(88 + intensity * 24, now);
    thudOsc.frequency.exponentialRampToValueAtTime(30, now + 0.30);

    const thudGain = this.ctx.createGain();
    const thudPeak = Math.min(0.65, 0.28 + intensity * 0.35);
    thudGain.gain.setValueAtTime(0.001, now);
    thudGain.gain.linearRampToValueAtTime(thudPeak, now + 0.025);
    thudGain.gain.exponentialRampToValueAtTime(0.001, now + 0.42);
    thudOsc.connect(thudGain);

    // 2. Massive breaking water curtain roar
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;
    src.playbackRate.value = 0.80 + Math.random() * 0.30;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1150 + intensity * 750, now + 0.04);
    filter.frequency.exponentialRampToValueAtTime(240, now + 1.55);
    filter.Q.value = 0.75;

    const gain = this.ctx.createGain();
    const peak = Math.min(0.70, 0.26 + intensity * 0.42);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(peak, now + 0.10);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 1.75);

    src.connect(filter);
    filter.connect(gain);

    if (worldPos) {
      const panner = this.ctx.createPanner();
      panner.panningModel = 'HRTF';
      panner.refDistance = 20;
      panner.maxDistance = 280;
      panner.positionX.value = worldPos.x;
      panner.positionY.value = worldPos.y;
      panner.positionZ.value = worldPos.z;
      thudGain.connect(panner);
      gain.connect(panner);
      panner.connect(this.masterGain);
    } else {
      thudGain.connect(this.masterGain);
      gain.connect(this.masterGain);
    }

    thudOsc.start(now);
    thudOsc.stop(now + 0.45);
    src.start(now, Math.random() * 1.5, 1.85);
  }

  // Trigger 3D spatialized rolling thunderclap delayed after lightning bolt
  playThunder(boltPos, delaySec = 0.65) {
    if (!this.ctx || !this.enabled || !this.noiseBuffer) return;
    const start = this.ctx.currentTime + delaySec;

    // 1. Sharp distant crack
    const crack = this.ctx.createBufferSource();
    crack.buffer = this.noiseBuffer;
    const crackFilter = this.ctx.createBiquadFilter();
    crackFilter.type = 'bandpass';
    crackFilter.frequency.setValueAtTime(620, start);
    crackFilter.frequency.exponentialRampToValueAtTime(110, start + 0.8);
    crackFilter.Q.value = 0.7;

    const crackGain = this.ctx.createGain();
    crackGain.gain.setValueAtTime(0.001, start);
    crackGain.gain.linearRampToValueAtTime(0.75, start + 0.06);
    crackGain.gain.exponentialRampToValueAtTime(0.001, start + 1.4);

    // 2. Deep sub-bass rolling thunder rumble
    const rumble = this.ctx.createBufferSource();
    rumble.buffer = this.noiseBuffer;
    rumble.loop = true;
    const rumbleFilter = this.ctx.createBiquadFilter();
    rumbleFilter.type = 'lowpass';
    rumbleFilter.frequency.setValueAtTime(140, start);
    rumbleFilter.frequency.exponentialRampToValueAtTime(48, start + 3.8);

    const rumbleGain = this.ctx.createGain();
    rumbleGain.gain.setValueAtTime(0.001, start);
    rumbleGain.gain.linearRampToValueAtTime(0.85, start + 0.25);
    rumbleGain.gain.setTargetAtTime(0.28, start + 0.8, 0.6);
    rumbleGain.gain.exponentialRampToValueAtTime(0.001, start + 4.4);

    // 3D HRTF Spatial Panner positioned at lightning bolt direction
    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 90;
    panner.maxDistance = 800;
    panner.rolloffFactor = 0.6;
    panner.positionX.value = boltPos.x;
    panner.positionY.value = boltPos.y;
    panner.positionZ.value = boltPos.z;

    crack.connect(crackFilter);
    crackFilter.connect(crackGain);
    crackGain.connect(panner);

    rumble.connect(rumbleFilter);
    rumbleFilter.connect(rumbleGain);
    rumbleGain.connect(panner);

    panner.connect(this.masterGain);

    crack.start(start, 0, 1.6);
    rumble.start(start, Math.random() * 1.5, 4.6);
  }

  // Hydroacoustic marine sonar ping (subtle single ping, or double echo when fish school detected!)
  playSonarPing(hasFishEcho = false) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;

    const osc = this.ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hasFishEcho ? 1850 : 1420, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(hasFishEcho ? 0.08 : 0.032, now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + (hasFishEcho ? 0.28 : 0.16));

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.30);

    if (hasFishEcho) {
      // Soft return echo chirp
      const echo = this.ctx.createOscillator();
      echo.type = 'sine';
      echo.frequency.setValueAtTime(2220, now + 0.11);
      const eg = this.ctx.createGain();
      eg.gain.setValueAtTime(0.0001, now + 0.11);
      eg.gain.linearRampToValueAtTime(0.055, now + 0.125);
      eg.gain.exponentialRampToValueAtTime(0.0001, now + 0.36);
      echo.connect(eg);
      eg.connect(this.masterGain);
      echo.start(now + 0.11);
      echo.stop(now + 0.38);
    }
  }

  // Hydraulic line-hauler / winch sound when hauling a fish school
  playWinchStart() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.linearRampToValueAtTime(165, now + 0.6);
    const f = this.ctx.createBiquadFilter();
    f.type = 'lowpass';
    f.frequency.value = 340;
    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.1);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.9);
    osc.connect(f);
    f.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.95);
  }

  // Clean maritime chime when catch is landed aboard!
  playCatchComplete() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    [523.25, 659.25, 783.99].forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now + idx * 0.09);
      g.gain.linearRampToValueAtTime(0.14, now + idx * 0.09 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.09 + 0.45);
      osc.connect(g);
      g.connect(this.masterGain);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.48);
    });
  }

  // Last-10-seconds alert Tic-Tac countdown beep
  playCountdownTick(secondsLeft) {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const isEven = secondsLeft % 2 === 0;
    const freq = secondsLeft <= 3 ? (isEven ? 1180 : 960) : (isEven ? 880 : 660);

    const osc = this.ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(freq, now);

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(secondsLeft <= 3 ? 0.22 : 0.14, now + 0.01);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    osc.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.14);
  }

  // Deep maritime ship foghorn / siren at End of Marea (00:00)
  playEndSiren() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const freqs = [116.5, 118.2, 233.0]; // Rich detuned brassy ship horn!
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 520;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.28, now + 0.18);
    g.gain.setValueAtTime(0.26, now + 1.85);
    g.gain.exponentialRampToValueAtTime(0.001, now + 2.75);

    filter.connect(g);
    g.connect(this.masterGain);

    freqs.forEach((f) => {
      const osc = this.ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, now);
      osc.frequency.linearRampToValueAtTime(f * 0.96, now + 2.6);
      osc.connect(filter);
      osc.start(now);
      osc.stop(now + 2.8);
    });
  }

  // Metallic crunch + rocky grinding crash impact when hitting a cliff or islet!
  playCrashImpact(severity = 0.8) {
    if (!this.ctx || !this.enabled || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Massive low-frequency steel hull crunch boom
    const boom = this.ctx.createOscillator();
    boom.type = 'sawtooth';
    boom.frequency.setValueAtTime(105, now);
    boom.frequency.exponentialRampToValueAtTime(24, now + 0.55);

    const boomFilter = this.ctx.createBiquadFilter();
    boomFilter.type = 'lowpass';
    boomFilter.frequency.value = 260;

    const boomGain = this.ctx.createGain();
    boomGain.gain.setValueAtTime(0.001, now);
    boomGain.gain.linearRampToValueAtTime(Math.min(0.85, 0.45 + severity * 0.4), now + 0.02);
    boomGain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    boom.connect(boomFilter);
    boomFilter.connect(boomGain);
    boomGain.connect(this.masterGain);
    boom.start(now);
    boom.stop(now + 0.75);

    // 2. Grinding rock/steel scrape noise burst
    const scrape = this.ctx.createBufferSource();
    scrape.buffer = this.noiseBuffer;
    const scrapeFilter = this.ctx.createBiquadFilter();
    scrapeFilter.type = 'bandpass';
    scrapeFilter.frequency.setValueAtTime(720, now);
    scrapeFilter.frequency.exponentialRampToValueAtTime(180, now + 1.1);
    scrapeFilter.Q.value = 1.4;

    const scrapeGain = this.ctx.createGain();
    scrapeGain.gain.setValueAtTime(0.001, now);
    scrapeGain.gain.linearRampToValueAtTime(0.65, now + 0.04);
    scrapeGain.gain.exponentialRampToValueAtTime(0.001, now + 1.25);

    scrape.connect(scrapeFilter);
    scrapeFilter.connect(scrapeGain);
    scrapeGain.connect(this.masterGain);
    scrape.start(now, Math.random() * 1.5, 1.3);
  }

  // Maritime General Emergency Klaxon Alarm (pulses when hull integrity <= 50% or fire on board!)
  playEmergencyAlarmPulse() {
    if (!this.ctx || !this.enabled) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.linearRampToValueAtTime(760, now + 0.35);
    osc.frequency.linearRampToValueAtTime(520, now + 0.65);

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 680;
    filter.Q.value = 1.8;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.11, now + 0.05);
    g.gain.setValueAtTime(0.10, now + 0.55);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    osc.connect(filter);
    filter.connect(g);
    g.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.75);
  }

  // Deep rushing water + structural groaning when the Tahume begins sinking!
  playSinkingFlood() {
    if (!this.ctx || !this.enabled || !this.noiseBuffer) return;
    const now = this.ctx.currentTime;

    // 1. Low metal hull groan descending in pitch
    const groan = this.ctx.createOscillator();
    groan.type = 'sawtooth';
    groan.frequency.setValueAtTime(92, now);
    groan.frequency.exponentialRampToValueAtTime(36, now + 3.2);
    const gf = this.ctx.createBiquadFilter();
    gf.type = 'lowpass';
    gf.frequency.value = 180;
    const gg = this.ctx.createGain();
    gg.gain.setValueAtTime(0.001, now);
    gg.gain.linearRampToValueAtTime(0.28, now + 0.35);
    gg.gain.exponentialRampToValueAtTime(0.001, now + 3.6);
    groan.connect(gf);
    gf.connect(gg);
    gg.connect(this.masterGain);
    groan.start(now);
    groan.stop(now + 3.7);

    // 2. Heavy rushing flood water & bubbling air
    const flood = this.ctx.createBufferSource();
    flood.buffer = this.noiseBuffer;
    flood.loop = true;
    const ff = this.ctx.createBiquadFilter();
    ff.type = 'bandpass';
    ff.frequency.setValueAtTime(480, now);
    ff.frequency.linearRampToValueAtTime(160, now + 4.5);
    ff.Q.value = 1.2;
    const fg = this.ctx.createGain();
    fg.gain.setValueAtTime(0.001, now);
    fg.gain.linearRampToValueAtTime(0.42, now + 0.5);
    fg.gain.exponentialRampToValueAtTime(0.001, now + 5.2);
    flood.connect(ff);
    ff.connect(fg);
    fg.connect(this.masterGain);
    flood.start(now, 0, 5.4);
  }
}
