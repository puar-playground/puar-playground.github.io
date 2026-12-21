# sherpa-onnx (WebAssembly), for Ayaka's ears

From the sherpa-onnx v2.0.4 release (https://github.com/k2-fsa/sherpa-onnx, Apache-2.0),
`sherpa-onnx-wasm-2.0.4-vad-asr-whisper-tiny-en-fire-red-vad.tar.bz2`: the runtime only.

- `sherpa-onnx-wasm-main-vad-asr.js`: the Emscripten loader, with the bundled model package loader removed
  (`assets/js/ayaka-asr-worker.js` downloads the models and writes them into the file system itself).
- `sherpa-onnx-wasm-main-vad-asr.wasm`, `sherpa-onnx-online-stream.js`, `sherpa-onnx-asr.js`, `sherpa-onnx-vad.js`:
  unchanged.
