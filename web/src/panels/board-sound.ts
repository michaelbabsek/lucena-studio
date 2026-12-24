let audio: AudioContext | null = null;

/** A short wooden knock made on the spot; captures are lower, checks add a soft tone. */
export function moveSound(san: string) {
  audio ??= new AudioContext();
  void audio.resume();
  const now = audio.currentTime;
  const capture = san.includes("x");
  const noise = audio.createBuffer(1, audio.sampleRate * 0.06, audio.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * (1 - i / samples.length) ** 6;
  const knock = new AudioBufferSourceNode(audio, { buffer: noise });
  const wood = new BiquadFilterNode(audio, { type: "bandpass", frequency: capture ? 520 : 880, Q: 1.6 });
  knock.connect(wood).connect(new GainNode(audio, { gain: capture ? 1 : 0.7 })).connect(audio.destination);
  knock.start(now);
  if (!/[+#]/.test(san)) return;
  const tone = new OscillatorNode(audio, { frequency: 620 });
  const fade = new GainNode(audio, { gain: 0.08 });
  fade.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
  tone.connect(fade).connect(audio.destination);
  tone.start(now);
  tone.stop(now + 0.24);
}
