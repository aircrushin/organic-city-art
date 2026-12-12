(function () {
  "use strict";

  const LYDIAN_PENTATONIC = [0, 2, 4, 6, 7, 9, 11, 12, 14, 16, 19, 21];

  function createOrganicAudio() {
    let audioCtx = null;
    let masterGain = null;
    let compressor = null;
    let delayNode = null;
    let delayFeedback = null;
    let droneOscA = null;
    let droneOscB = null;
    let droneFilter = null;
    let droneGain = null;
    let droneLfo = null;
    let airNoise = null;
    let airFilter = null;
    let airGain = null;
    let airPanner = null;
    let rabbitPresenceGain = null;
    let rabbitPresencePanner = null;
    let enabled = true;
    let unlocked = false;
    let reducedMotion = Boolean(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
    let lastGlideNoteTime = 0;
    let lastRabbitState = null;

    function clamp(value, min, max) {
      return Math.max(min, Math.min(max, value));
    }

    function clampPan(value) {
      return clamp(value, -0.82, 0.82);
    }

    function smoothParam(param, value, now, time = 0.2) {
      if (!param) return;
      param.setTargetAtTime(value, now, time);
    }

    function makeNoiseBuffer(context, seconds = 2) {
      const length = Math.max(1, Math.floor(context.sampleRate * seconds));
      const buffer = context.createBuffer(1, length, context.sampleRate);
      const data = buffer.getChannelData(0);
      let last = 0;
      for (let index = 0; index < length; index++) {
        const white = Math.random() * 2 - 1;
        last = last * 0.985 + white * 0.015;
        data[index] = last * 2.7;
      }
      return buffer;
    }

    function ensureContext() {
      if (!enabled) return false;
      if (!audioCtx) {
        const Ctx = window.AudioContext || window.webkitAudioContext;
        if (!Ctx) return false;
        audioCtx = new Ctx();

        masterGain = audioCtx.createGain();
        masterGain.gain.value = 0.3;

        compressor = audioCtx.createDynamicsCompressor();
        compressor.threshold.value = -18;
        compressor.knee.value = 18;
        compressor.ratio.value = 3.2;
        compressor.attack.value = 0.012;
        compressor.release.value = 0.45;

        delayNode = audioCtx.createDelay(1.2);
        delayNode.delayTime.value = 0.34;
        delayFeedback = audioCtx.createGain();
        delayFeedback.gain.value = 0.26;

        const delayFilter = audioCtx.createBiquadFilter();
        delayFilter.type = "lowpass";
        delayFilter.frequency.value = 1900;
        delayFilter.Q.value = 0.4;

        delayNode.connect(delayFilter);
        delayFilter.connect(delayFeedback);
        delayFeedback.connect(delayNode);
        delayFilter.connect(compressor);
        masterGain.connect(compressor);
        masterGain.connect(delayNode);
        compressor.connect(audioCtx.destination);

        droneGain = audioCtx.createGain();
        droneGain.gain.value = 0.0001;
        droneFilter = audioCtx.createBiquadFilter();
        droneFilter.type = "lowpass";
        droneFilter.frequency.value = 320;
        droneFilter.Q.value = 1.1;

        droneOscA = audioCtx.createOscillator();
        droneOscA.type = "sine";
        droneOscA.frequency.value = 98;
        droneOscB = audioCtx.createOscillator();
        droneOscB.type = "triangle";
        droneOscB.frequency.value = 146.83;
        droneOscA.connect(droneFilter);
        droneOscB.connect(droneFilter);
        droneFilter.connect(droneGain);
        droneGain.connect(masterGain);

        droneLfo = audioCtx.createOscillator();
        const droneLfoGain = audioCtx.createGain();
        droneLfo.type = "sine";
        droneLfo.frequency.value = 0.075;
        droneLfoGain.gain.value = 34;
        droneLfo.connect(droneLfoGain);
        droneLfoGain.connect(droneFilter.frequency);

        const noiseSource = audioCtx.createBufferSource();
        noiseSource.buffer = makeNoiseBuffer(audioCtx);
        noiseSource.loop = true;
        airNoise = noiseSource;
        airFilter = audioCtx.createBiquadFilter();
        airFilter.type = "bandpass";
        airFilter.frequency.value = 520;
        airFilter.Q.value = 0.45;
        airGain = audioCtx.createGain();
        airGain.gain.value = 0.0001;
        airPanner = audioCtx.createStereoPanner ? audioCtx.createStereoPanner() : null;
        airNoise.connect(airFilter);
        airFilter.connect(airGain);
        if (airPanner) {
          airGain.connect(airPanner);
          airPanner.connect(masterGain);
        } else {
          airGain.connect(masterGain);
        }

        rabbitPresenceGain = audioCtx.createGain();
        rabbitPresenceGain.gain.value = 0.0001;
        rabbitPresencePanner = audioCtx.createStereoPanner ? audioCtx.createStereoPanner() : null;
        const presenceOsc = audioCtx.createOscillator();
        const presenceFilter = audioCtx.createBiquadFilter();
        presenceOsc.type = "sine";
        presenceOsc.frequency.value = 196;
        presenceFilter.type = "lowpass";
        presenceFilter.frequency.value = 640;
        presenceOsc.connect(presenceFilter);
        presenceFilter.connect(rabbitPresenceGain);
        if (rabbitPresencePanner) {
          rabbitPresenceGain.connect(rabbitPresencePanner);
          rabbitPresencePanner.connect(masterGain);
        } else {
          rabbitPresenceGain.connect(masterGain);
        }

        droneOscA.start();
        droneOscB.start();
        droneLfo.start();
        airNoise.start();
        presenceOsc.start();
      }

      if (audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
      unlocked = true;
      const now = audioCtx.currentTime;
      smoothParam(droneGain.gain, enabled ? 0.042 : 0.0001, now, 0.8);
      smoothParam(airGain.gain, enabled ? 0.012 : 0.0001, now, 1.2);
      smoothParam(rabbitPresenceGain.gain, enabled ? 0.012 : 0.0001, now, 0.8);
      return true;
    }

    function hueToFrequency(hue, lightness, octaveShift = 0) {
      const normalizedHue = ((hue % 360) + 360) % 360;
      const degreeIndex = Math.floor((normalizedHue / 360) * LYDIAN_PENTATONIC.length);
      const semitone = LYDIAN_PENTATONIC[Math.min(LYDIAN_PENTATONIC.length - 1, degreeIndex)];
      const baseOctave = lightness > 0.62 ? 12 : lightness < 0.28 ? -12 : 0;
      const midiNote = 60 + semitone + baseOctave + octaveShift * 12;
      return 440 * Math.pow(2, (midiNote - 69) / 12);
    }

    function playTone(freq, options = {}) {
      if (!enabled || !unlocked || !audioCtx) return;
      const now = audioCtx.currentTime;
      const duration = options.duration ?? 1.4;
      const volume = options.volume ?? 0.14;
      const pan = options.pan ?? 0;
      const waveform = options.waveform ?? "sine";
      const shimmer = options.shimmer ?? 0.4;
      const osc = audioCtx.createOscillator();
      const overtone = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      const overtoneGain = audioCtx.createGain();
      const filter = audioCtx.createBiquadFilter();

      osc.type = waveform;
      osc.frequency.setValueAtTime(Math.max(20, freq), now);
      if (options.glideTo) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, options.glideTo), now + duration * 0.62);
      }

      overtone.type = "triangle";
      overtone.frequency.setValueAtTime(Math.max(20, freq * 2.003), now);
      overtoneGain.gain.setValueAtTime(volume * shimmer * 0.32, now);
      overtoneGain.gain.exponentialRampToValueAtTime(0.0001, now + duration * 0.65);

      filter.type = "lowpass";
      filter.frequency.setValueAtTime(Math.min(7200, freq * (3.0 + shimmer * 3.2)), now);
      filter.frequency.exponentialRampToValueAtTime(Math.max(240, freq * 1.35), now + duration);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(volume, now + (options.attack ?? 0.018));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

      osc.connect(filter);
      overtone.connect(overtoneGain);
      overtoneGain.connect(filter);
      filter.connect(gain);
      if (audioCtx.createStereoPanner) {
        const panner = audioCtx.createStereoPanner();
        panner.pan.setValueAtTime(clampPan(pan), now);
        gain.connect(panner);
        panner.connect(masterGain);
      } else {
        gain.connect(masterGain);
      }

      osc.start(now);
      overtone.start(now);
      osc.stop(now + duration + 0.05);
      overtone.stop(now + duration + 0.05);
    }

    function triggerResonance(sample, normalizedX, modeName) {
      if (!ensureContext()) return;
      const pan = normalizedX * 2 - 1;
      const freq = hueToFrequency(sample.h, sample.l, modeName === "bloom" ? 1 : 0);
      const waveform = modeName === "portal" ? "triangle" : "sine";
      playTone(freq, {
        duration: reducedMotion ? 1.2 : modeName === "portal" ? 2.4 : 1.7,
        volume: 0.13,
        pan: reducedMotion ? pan * 0.35 : pan,
        waveform,
        shimmer: 0.35 + sample.edge * 0.65
      });
      playTone(freq * 1.498, {
        duration: reducedMotion ? 0.9 : 1.3,
        volume: 0.052,
        pan: reducedMotion ? -pan * 0.15 : -pan * 0.4,
        waveform: "sine",
        attack: 0.06,
        shimmer: 0.5
      });
    }

    function triggerSupernova(sample, normalizedX, power) {
      if (!ensureContext()) return;
      const pan = normalizedX * 2 - 1;
      const base = hueToFrequency(sample.h, sample.l, 0);
      const ratios = reducedMotion ? [0.5, 1, 1.498, 2.0] : [0.5, 1, 1.25, 1.498, 1.875, 2.0, 2.5];
      ratios.forEach((ratio, idx) => {
        window.setTimeout(() => {
          playTone(base * ratio, {
            duration: reducedMotion ? 1.1 : 1.8 + idx * 0.18,
            volume: Math.min(0.115, (0.05 + power * 0.055) / (1 + idx * 0.18)),
            pan: clampPan((reducedMotion ? pan * 0.35 : pan) + (idx - 2) * 0.13),
            waveform: idx === 0 ? "triangle" : "sine",
            attack: 0.025,
            shimmer: 0.62
          });
        }, idx * (reducedMotion ? 68 : 45));
      });
    }

    function triggerEcho(sample, normalizedX) {
      if (!ensureContext()) return;
      const pan = normalizedX * 2 - 1;
      const freq = hueToFrequency(sample.h, sample.l, -1);
      playTone(freq * 1.5, {
        glideTo: freq,
        duration: reducedMotion ? 1.2 : 1.9,
        volume: 0.11,
        pan: reducedMotion ? pan * 0.35 : pan,
        waveform: "triangle",
        attack: 0.08,
        shimmer: 0.55
      });
    }

    function triggerGlideSpark(sample, normalizedX, speedFactor) {
      if (!enabled || !unlocked || !audioCtx) return;
      const nowMs = performance.now();
      const minGap = Math.max(reducedMotion ? 240 : 85, 220 - speedFactor * 95);
      if (nowMs - lastGlideNoteTime < minGap) return;
      lastGlideNoteTime = nowMs;
      const freq = hueToFrequency(sample.h, sample.l, 1);
      playTone(freq, {
        duration: reducedMotion ? 0.38 : 0.55,
        volume: Math.min(0.052, 0.016 + speedFactor * 0.032),
        pan: (normalizedX * 2 - 1) * (reducedMotion ? 0.35 : 1),
        waveform: "sine",
        attack: 0.012,
        shimmer: 0.3 + sample.edge * 0.5
      });
    }

    function triggerRabbitState(nextState, normalizedX = 0.72, chargeLevel = 0, engaged = true) {
      if (nextState === lastRabbitState && nextState !== "charge") return;
      const previousState = lastRabbitState;
      lastRabbitState = nextState;
      if (!ensureContext()) return;

      const presence = engaged ? 1 : 0.32;
      const pan = (normalizedX * 2 - 1) * (reducedMotion ? 0.28 : 0.78);
      const root = 174 + chargeLevel * 110;
      if (nextState === "charge") {
        playTone(root, { duration: reducedMotion ? 0.55 : 0.9, volume: (0.045 + chargeLevel * 0.035) * presence, pan, waveform: "sine", shimmer: 0.72 });
      } else if (nextState === "warp" || nextState === "jump") {
        playTone(root * 1.25, { duration: reducedMotion ? 0.46 : 0.72, volume: 0.08 * presence, pan, glideTo: root * 2.05, waveform: "triangle", attack: 0.02, shimmer: 0.8 });
      } else if (nextState === "land") {
        playTone(root * 0.5, { duration: reducedMotion ? 0.7 : 1.15, volume: 0.095 * presence, pan, waveform: "sine", shimmer: 0.28 });
        playTone(root * 1.5, { duration: reducedMotion ? 0.45 : 0.76, volume: 0.055 * presence, pan: -pan * 0.4, waveform: "sine", attack: 0.01, shimmer: 0.92 });
      } else if (nextState === "run" && previousState === "sleep") {
        playTone(root * 0.75, { duration: reducedMotion ? 0.75 : 1.35, volume: 0.06 * presence, pan, glideTo: root, waveform: "sine", attack: 0.09, shimmer: 0.75 });
      } else if (nextState === "sleep") {
        playTone(root * 0.5, { duration: reducedMotion ? 0.9 : 1.6, volume: 0.035, pan, glideTo: root * 0.36, waveform: "sine", attack: 0.14, shimmer: 0.2 });
      }
    }

    function updateAtmosphere(zoomVelocity, holdAmount, dominantHue) {
      if (!enabled || !unlocked || !audioCtx || !droneFilter || !droneGain) return;
      const now = audioCtx.currentTime;
      const motionScale = reducedMotion ? 0.28 : 1;
      const hueRad = (dominantHue * Math.PI) / 180;
      const baseFreq = 96 + Math.sin(hueRad) * 15;
      const velocity = Math.abs(zoomVelocity) * motionScale;
      smoothParam(droneOscA.frequency, baseFreq, now, 0.9);
      smoothParam(droneOscB.frequency, baseFreq * (holdAmount > 0.2 ? 1.334 : 1.498), now, 0.65);
      smoothParam(droneFilter.frequency, 250 + Math.min(1100, velocity * 500 + holdAmount * 800), now, 0.28);
      smoothParam(droneGain.gain, 0.034 + holdAmount * 0.038, now, 0.3);
      smoothParam(airFilter.frequency, 430 + Math.min(1000, velocity * 460 + holdAmount * 420), now, 0.4);
      smoothParam(airGain.gain, 0.009 + Math.min(0.025, velocity * 0.014 + holdAmount * 0.018), now, 0.38);
      if (airPanner) smoothParam(airPanner.pan, clampPan(Math.sin(hueRad) * 0.24 * motionScale), now, 0.8);
    }

    function updateRabbitPresence(state, chargeLevel, normalizedX) {
      if (!enabled || !unlocked || !audioCtx || !rabbitPresenceGain) return;
      const now = audioCtx.currentTime;
      const presence = state === "sleep" ? 0.008 : 0.014 + chargeLevel * 0.026 + (state === "jump" ? 0.012 : 0);
      smoothParam(rabbitPresenceGain.gain, presence, now, state === "sleep" ? 1.1 : 0.28);
      if (rabbitPresencePanner) {
        smoothParam(rabbitPresencePanner.pan, (normalizedX * 2 - 1) * (reducedMotion ? 0.22 : 0.55), now, 0.32);
      }
    }

    function setReducedMotion(nextReducedMotion) {
      reducedMotion = Boolean(nextReducedMotion);
    }

    function setEnabled(nextEnabled) {
      enabled = Boolean(nextEnabled);
      if (audioCtx && masterGain) {
        const now = audioCtx.currentTime;
        smoothParam(masterGain.gain, enabled ? 0.3 : 0.0001, now, 0.12);
        smoothParam(droneGain.gain, enabled ? 0.04 : 0.0001, now, 0.2);
        smoothParam(airGain.gain, enabled ? 0.012 : 0.0001, now, 0.24);
        smoothParam(rabbitPresenceGain.gain, enabled ? 0.012 : 0.0001, now, 0.24);
      }
      if (enabled) ensureContext();
    }

    const motionQuery = window.matchMedia ? window.matchMedia("(prefers-reduced-motion: reduce)") : null;
    if (motionQuery) {
      const onMotionPreferenceChange = (event) => setReducedMotion(event.matches);
      if (motionQuery.addEventListener) motionQuery.addEventListener("change", onMotionPreferenceChange);
      else if (motionQuery.addListener) motionQuery.addListener(onMotionPreferenceChange);
    }

    return {
      unlock: ensureContext,
      isEnabled: () => enabled,
      isReducedMotion: () => reducedMotion,
      setEnabled,
      setReducedMotion,
      triggerResonance,
      triggerSupernova,
      triggerEcho,
      triggerGlideSpark,
      triggerRabbitState,
      rabbitFootfall(steer) {
        if (!enabled || !unlocked || !audioCtx || reducedMotion) return;
        playTone(104, { duration: 0.14, volume: 0.016, waveform: "sine", glideTo: 56, pan: steer * 0.3, attack: 0.012, shimmer: 0 });
      },
      updateAtmosphere,
      updateRabbitPresence
    };
  }

  window.createOrganicAudio = createOrganicAudio;
})();
