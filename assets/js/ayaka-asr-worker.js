// Ayaka's ears: voice activity detection (Silero VAD) and speech recognition (Paraformer, Chinese + English) in the
// browser, with the sherpa-onnx WebAssembly runtime (assets/sherpa-onnx/), run as a classic Web Worker.
//
// The page sends the microphone as 16 kHz samples. The worker tells it when someone starts or stops speaking, and keeps
// the audio of the current utterance (from just before the first word) until the page takes or drops it; the page
// (ayaka-turns.js) decides what an utterance means: a question for Ayaka, an interruption, or nothing.
//
// Messages in:   {type: "load", lib, version, files: [{url, path}]}   download (or read from the cache) and open the
//                                                               models; version: "?v=..." for the runtime files
//                {type: "audio", samples}                      16 kHz mono Float32Array
//                {type: "recognize", id, take}                 text of the utterance so far; take: and start a new one
//                {type: "drop"}                                forget the utterance
// Messages out:  {type: "progress", loaded, total}  {type: "ready"}  {type: "vad", speaking}
//                {type: "text", id, text, seconds, ms}  {type: "error", message}

const SAMPLE_RATE = 16000;
const CACHE_NAME = "ayaka-asr-v1"; // bump when the model files change
const PREROLL = 0.4 * SAMPLE_RATE; // audio kept from before the VAD notices speech, so the first syllable is not cut
const MAX_UTTERANCE = 30 * SAMPLE_RATE;

let vad = null, vadStream = null, recognizer = null;
let speaking = false;
let recent = []; // the last PREROLL samples, in chunks
let recentLength = 0;
let utterance = null; // chunks of the current utterance, or null
let utteranceLength = 0;

async function fetchAll(files) {
  const cache = "caches" in self ? await caches.open(CACHE_NAME).catch(() => null) : null;
  const responses = [];
  for (const { url } of files) {
    let response = cache && (await cache.match(url));
    const cached = Boolean(response);
    if (!cached) {
      response = await fetch(url);
      if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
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
    if (cache && !cached) await cache.put(url, response).catch(() => {});
    buffers.push(concat(chunks, Uint8Array));
  }
  return buffers;
}

function concat(chunks, Type) {
  const out = new Type(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

function startRuntime(lib, version) {
  return new Promise((resolve, reject) => {
    self.Module = {
      locateFile: (path) => lib + path + version,
      onRuntimeInitialized: () => resolve(self.Module),
      onAbort: (what) => reject(new Error(`sherpa-onnx: ${what}`)),
      print: () => {},
      printErr: (text) => console.debug("sherpa-onnx:", text),
    };
    importScripts(...["sherpa-onnx-wasm-main-vad-asr.js", "sherpa-onnx-online-stream.js", "sherpa-onnx-asr.js",
      "sherpa-onnx-vad.js"].map((name) => lib + name + version));
  });
}

async function load({ lib, version, files }) {
  const [Module, buffers] = await Promise.all([startRuntime(lib, version || ""), fetchAll(files)]);
  files.forEach(({ path }, i) => Module.FS_createDataFile("/", path, buffers[i], true, false, true));

  vad = self.createVad(Module, {
    sileroVad: {
      model: "./silero_vad.onnx",
      threshold: 0.5,
      minSilenceDuration: 0.2, // short: ayaka-turns.js decides how long a pause ends a turn
      minSpeechDuration: 0.15,
      windowSize: 512,
      maxSpeechDuration: 30,
    },
    sampleRate: SAMPLE_RATE,
    numThreads: 1,
    provider: "cpu",
    bufferSizeInSeconds: 30,
  });
  vadStream = vad.createStream();

  const OfflineRecognizer = globalThis[Symbol.for("sherpaOnnx.OfflineRecognizer")];
  recognizer = new OfflineRecognizer({
    featConfig: { sampleRate: SAMPLE_RATE, featureDim: 80 },
    modelConfig: {
      paraformer: { model: "./paraformer.int8.onnx" },
      tokens: "./paraformer-tokens.txt",
      numThreads: 1,
      provider: "cpu",
      debug: 0,
    },
    decodingMethod: "greedy_search",
  }, Module);
}

function onAudio(samples) {
  if (!vad) return;
  vadStream.acceptWaveform(SAMPLE_RATE, samples);
  while (vad.isReady(vadStream)) {
    vad.process(vadStream);
    const detected = vad.isDetected(vadStream);
    while (!vad.isEmpty(vadStream)) vad.pop(vadStream); // finished segments are not used: the page decides
    if (detected !== speaking) {
      speaking = detected;
      if (speaking && !utterance) {
        utterance = recent.slice();
        utteranceLength = recentLength;
      }
      self.postMessage({ type: "vad", speaking });
    }
  }
  if (utterance && utteranceLength < MAX_UTTERANCE) {
    utterance.push(samples);
    utteranceLength += samples.length;
  }
  recent.push(samples);
  recentLength += samples.length;
  while (recent.length > 1 && recentLength - recent[0].length >= PREROLL) recentLength -= recent.shift().length;
}

function recognize(id, take) {
  const samples = utterance ? concat(utterance, Float32Array) : new Float32Array(0);
  if (take) drop();
  let text = "";
  const started = performance.now();
  if (samples.length > 0.2 * SAMPLE_RATE) {
    const stream = recognizer.createStream();
    stream.acceptWaveform(SAMPLE_RATE, samples);
    recognizer.decode(stream);
    text = recognizer.getResult(stream).text.trim();
    stream.free();
  }
  self.postMessage({ type: "text", id, text, seconds: samples.length / SAMPLE_RATE, ms: Math.round(performance.now() - started) });
}

function drop() {
  utterance = speaking ? [] : null; // still speaking: the rest of this speech is a new utterance
  utteranceLength = 0;
}

let loading = null;
self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === "load") {
      if (!loading) loading = load(m);
      await loading;
      self.postMessage({ type: "ready" });
    } else if (m.type === "audio") {
      onAudio(m.samples);
    } else if (m.type === "recognize") {
      if (recognizer) recognize(m.id, m.take);
    } else if (m.type === "drop") {
      drop();
    }
  } catch (err) {
    if (m.type === "load") loading = null;
    self.postMessage({ type: "error", message: String(err && err.message || err) });
  }
};
