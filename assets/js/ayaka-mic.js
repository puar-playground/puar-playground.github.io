// The microphone for Ayaka's ears: echo-cancelled input, resampled to 16 kHz in an AudioWorklet and sent on in
// chunks of about 100 ms, with the loudness of each chunk.
//
//   const mic = await AyakaMic.open(audioContext, (samples16k, rms) => { ... });
//   mic.close();

(function () {
  // Runs on the audio thread: averages the input down to 16 kHz and posts a chunk every 1600 output samples.
  const WORKLET = `
class AyakaMicProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.step = sampleRate / 16000; // input samples per output sample
    this.acc = 0; this.n = 0; this.pos = 0;
    this.out = new Float32Array(1600); this.len = 0;
  }
  process(inputs) {
    const input = inputs[0] && inputs[0][0];
    if (!input) return true;
    for (let i = 0; i < input.length; i++) {
      this.acc += input[i]; this.n++; this.pos++;
      if (this.pos >= this.step) {
        this.pos -= this.step;
        this.out[this.len++] = this.acc / this.n; // box filter: a cheap low-pass before dropping samples
        this.acc = 0; this.n = 0;
        if (this.len === this.out.length) {
          let sum = 0;
          for (let j = 0; j < this.len; j++) sum += this.out[j] * this.out[j];
          this.port.postMessage({ samples: this.out, rms: Math.sqrt(sum / this.len) }, [this.out.buffer]);
          this.out = new Float32Array(1600); this.len = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor("ayaka-mic", AyakaMicProcessor);
`;

  const loaded = new WeakSet();

  async function open(ctx, onChunk) {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 },
    });
    if (!loaded.has(ctx)) { // a processor name can be registered only once per AudioContext
      const url = URL.createObjectURL(new Blob([WORKLET], { type: "application/javascript" }));
      try {
        await ctx.audioWorklet.addModule(url);
        loaded.add(ctx);
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    const source = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, "ayaka-mic");
    node.port.onmessage = (e) => onChunk(e.data.samples, e.data.rms);
    source.connect(node);
    // The worklet must reach the destination to be pulled; it outputs silence.
    const mute = ctx.createGain();
    mute.gain.value = 0;
    node.connect(mute).connect(ctx.destination);
    return {
      close() {
        node.port.onmessage = null;
        source.disconnect();
        node.disconnect();
        mute.disconnect();
        stream.getTracks().forEach((t) => t.stop());
      },
    };
  }

  window.AyakaMic = { open };
})();
