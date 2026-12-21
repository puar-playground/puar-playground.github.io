// Pocket Ayaka text-to-speech in the browser (onnxruntime-web, WASM), run as a module Web Worker.
//
// The chat backend sends the reply as token ids, piece by piece ({ids, pause}); this worker turns every piece into
// 24 kHz audio: the AR flow model one latent (80 ms) per step, then the Mimi decoder over the whole piece.
// Model: huggingface.co/puar-playground/pocket-ayaka (onnx/), written by export_onnx.py of the pocket-ayaka code base.
//
// Messages in:   {type: "load", base}                          download (or read from the cache) and open the model
//                {type: "speak", id, pieces, temperature}      read the pieces aloud
//                {type: "cancel", id}                          stop reading id
// Messages out:  {type: "progress", loaded, total}  {type: "ready"}  {type: "audio", id, samples, last}
//                {type: "done", id}  {type: "error", id, message}

import * as ort from "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort.wasm.bundle.min.mjs";

const FILES = ["flow_lm.json", "flow_lm_fp16.onnx", "mimi_decoder_fp16.onnx"];
const CACHE_NAME = "pocket-ayaka-onnx-v1"; // bump when the files on Hugging Face change
const SAMPLE_RATE = 24000;

ort.env.wasm.numThreads = 1; // GitHub Pages cannot send the headers that threads need
ort.env.wasm.wasmPaths = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/";

let model = null; // {meta, flow, decoder}
let loading = null;
const cancelled = new Set();

async function fetchAll(base) {
  const cache = "caches" in self ? await caches.open(CACHE_NAME).catch(() => null) : null;
  const responses = [];
  for (const name of FILES) {
    const url = base + name;
    let response = cache && (await cache.match(url));
    const cached = Boolean(response);
    if (!cached) {
      response = await fetch(url);
      if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
    }
    responses.push({ url, response, cached });
  }
  const total = responses.reduce((sum, r) => sum + Number(r.response.headers.get("content-length") || 0), 0);
  let loaded = 0;
  const buffers = [];
  for (const { url, response, cached } of responses) {
    const reader = response.clone().body.getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      self.postMessage({ type: "progress", loaded, total });
    }
    const bytes = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let offset = 0;
    for (const c of chunks) {
      bytes.set(c, offset);
      offset += c.length;
    }
    if (cache && !cached) await cache.put(url, response).catch(() => {});
    buffers.push(bytes);
  }
  return buffers;
}

async function load(base) {
  const [metaBytes, flowBytes, decoderBytes] = await fetchAll(base);
  const options = { executionProviders: ["wasm"], graphOptimizationLevel: "all" };
  return {
    meta: JSON.parse(new TextDecoder().decode(metaBytes)),
    flow: await ort.InferenceSession.create(flowBytes, options),
    decoder: await ort.InferenceSession.create(decoderBytes, options),
  };
}

function gaussian(n, scale) {
  const out = new Float32Array(n);
  for (let i = 0; i < n; i += 2) {
    const u = 1 - Math.random();
    const r = Math.sqrt(-2 * Math.log(u)) * scale;
    const t = 2 * Math.PI * Math.random();
    out[i] = r * Math.cos(t);
    if (i + 1 < n) out[i + 1] = r * Math.sin(t);
  }
  return out;
}

// Latents [frames * latent_dim] of one piece, as FlowLM.generate: stop when the eos head fires.
async function generateLatents(ids, temperature, isCancelled) {
  const { meta, flow } = model;
  const dim = meta.latent_dim;
  const emptyCache = new ort.Tensor("float32", new Float32Array(0), [meta.num_layers, 1, 0, meta.num_heads, meta.head_dim]);
  const tokens = BigInt64Array.from([meta.text_start, ...ids].map(BigInt));
  let feeds = {
    tokens: new ort.Tensor("int64", tokens, [tokens.length]),
    latent: new ort.Tensor("float32", Float32Array.from(meta.audio_start), [1, dim]),
    past_k: emptyCache,
    past_v: emptyCache,
  };
  const noTokens = new ort.Tensor("int64", new BigInt64Array(0), [0]);
  const latents = [];
  const noiseScale = Math.sqrt(temperature);
  for (let step = 0; step < meta.max_frames; step++) {
    if (isCancelled()) return null;
    const out = await flow.run({ ...feeds, noise: new ort.Tensor("float32", gaussian(dim, noiseScale), [1, dim]) });
    if (latents.length && out.eos_logit.data[0] > meta.eos_threshold) break;
    latents.push(out.next_latent.data);
    feeds = { tokens: noTokens, latent: out.next_latent, past_k: out.present_k, past_v: out.present_v };
  }
  const all = new Float32Array(latents.length * dim);
  latents.forEach((l, i) => all.set(l, i * dim));
  return { data: all, frames: latents.length };
}

// The speech without the silence around it: 30 ms kept before and 60 ms after (as trim_silence in Python).
function trimSilence(audio) {
  const hop = SAMPLE_RATE / 100;
  const frames = Math.floor(audio.length / hop);
  const energy = new Float32Array(frames);
  let max = 0;
  for (let f = 0; f < frames; f++) {
    let sum = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) sum += audio[i] * audio[i];
    energy[f] = Math.sqrt(sum / hop);
    if (energy[f] > max) max = energy[f];
  }
  let first = -1;
  let last = -1;
  for (let f = 0; f < frames; f++) {
    if (energy[f] > max * 0.01) {
      if (first < 0) first = f;
      last = f;
    }
  }
  if (first < 0) return audio;
  return audio.slice(Math.max(first * hop - 3 * hop, 0), Math.min((last + 6) * hop, audio.length));
}

async function readPiece(piece, temperature, isCancelled) {
  const latents = await generateLatents(piece.ids, temperature, isCancelled);
  if (!latents || !latents.frames) return null;
  const { decoder, meta } = model;
  const out = await decoder.run({
    latents: new ort.Tensor("float32", latents.data, [1, latents.frames, meta.latent_dim]),
  });
  const speech = trimSilence(out.audio.data);
  const pause = Math.round((piece.pause || 0) * SAMPLE_RATE);
  const samples = new Float32Array(speech.length + pause);
  samples.set(speech);
  return samples;
}

async function speak({ id, pieces, temperature = 0.3 }) {
  const isCancelled = () => cancelled.has(id);
  for (let i = 0; i < pieces.length; i++) {
    const samples = await readPiece(pieces[i], temperature, isCancelled);
    if (isCancelled()) break;
    if (samples) self.postMessage({ type: "audio", id, samples, last: i === pieces.length - 1 }, [samples.buffer]);
  }
  cancelled.delete(id);
  self.postMessage({ type: "done", id });
}

// One reading at a time, in the order asked.
let queue = Promise.resolve();

self.onmessage = (event) => {
  const message = event.data;
  if (message.type === "load") {
    loading = loading || load(message.base);
    loading.then(
      (m) => {
        model = m;
        self.postMessage({ type: "ready" });
      },
      (error) => {
        loading = null;
        self.postMessage({ type: "error", message: String(error && error.message ? error.message : error) });
      },
    );
  } else if (message.type === "speak") {
    queue = queue.then(async () => {
      if (cancelled.has(message.id)) {
        cancelled.delete(message.id);
        self.postMessage({ type: "done", id: message.id });
        return;
      }
      try {
        if (!model) {
          if (!loading) throw new Error("the model was not loaded");
          model = await loading;
        }
        await speak(message);
      } catch (error) {
        self.postMessage({ type: "error", id: message.id, message: String(error && error.message ? error.message : error) });
      }
    });
  } else if (message.type === "cancel") {
    cancelled.add(message.id);
  }
};
