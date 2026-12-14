let audioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  try {
    const AudioContextClass =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioContextClass) return null;
    if (!audioCtx) {
      audioCtx = new AudioContextClass();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    return audioCtx;
  } catch {
    return null;
  }
}

export function unlockAudio(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const buffer = ctx.createBuffer(1, 1, 22050);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // ignore
  }
}

export function playChime(doubleTone = true): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    const notes = doubleTone ? [587.33, 880.0] : [659.25];
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.16);
      gain.gain.setValueAtTime(0.001, now + idx * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.22, now + idx * 0.16 + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.45);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.16);
      osc.stop(now + idx * 0.16 + 0.48);
    });
  } catch {
    // Ignore audio errors if autoplay blocked
  }
}

/**
 * Plays a distinct multi-note mobile message ringtone when a customer's turn arrives.
 */
export function playMessageRingtone(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;
    // Cheerful, unmistakable 5-note message ringtone sequence
    const pattern = [
      { freq: 659.25, delay: 0.0, dur: 0.16 }, // E5
      { freq: 783.99, delay: 0.14, dur: 0.16 }, // G5
      { freq: 987.77, delay: 0.28, dur: 0.16 }, // B5
      { freq: 1318.51, delay: 0.42, dur: 0.34 }, // E6
      { freq: 987.77, delay: 0.72, dur: 0.36 }, // B5
    ];

    pattern.forEach(({ freq, delay, dur }) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + delay);
      gain.gain.setValueAtTime(0.001, now + delay);
      gain.gain.exponentialRampToValueAtTime(0.28, now + delay + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + delay + dur);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + dur + 0.03);
    });
  } catch {
    // Ignore audio errors if autoplay blocked
  }
}

function formatSpokenToken(tokenNumber: string): string {
  // Turn "D-014" into "D, 0, 1, 4" so TTS reads every character clearly
  return tokenNumber
    .replace(/-/g, ' ')
    .split('')
    .filter((ch) => ch.trim() !== '')
    .join(', ');
}

function formatSpokenCounter(counterName: string): string {
  const match = /^C(\d+)$/i.exec(counterName.trim());
  if (match) {
    return `Counter ${match[1]}`;
  }
  return counterName;
}

/**
 * Plays a chime and speaks the called token number & counter on the Public TV Display.
 */
export function announceToken(tokenNumber: string, counterName: string): void {
  playChime(true);
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const spokenToken = formatSpokenToken(tokenNumber);
    const spokenCounter = formatSpokenCounter(counterName);
    const utterance = new SpeechSynthesisUtterance(
      `Token ${spokenToken}, please proceed to ${spokenCounter}.`
    );
    utterance.lang = 'en-US';
    utterance.rate = 0.92;
    utterance.pitch = 1.0;
    utterance.volume = 1.0;

    // Slight delay so the chime rings cleanly before the voice announcement begins
    window.setTimeout(() => {
      try {
        synth.speak(utterance);
      } catch {
        // ignore speech synthesis errors
      }
    }, 380);
  } catch {
    // ignore speech synthesis errors
  }
}

export function stopAnnouncements(): void {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

export function triggerVibration(pattern: number[] = [240, 120, 240]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(pattern);
    } catch {
      // ignore
    }
  }
}
