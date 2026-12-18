---
title: >-
    🌊🎛️🎚️ Wave Studio: a Mini DAW in your browser 
date: 2026-12-17 00:00:00 +100
categories: [Music, Tools]
tags: [feature, music]
---

<strong><a href="{{ '/sound_lab/studio/' | relative_url }}" target="_blank" rel="noopener">Open Wave Studio →</a></strong>

Wave Studio is a small multitrack audio editor that runs entirely in your browser. Drop in some audio files, or press **Demo** to load an example. Nothing is uploaded: decoding, analysis, effects and export all happen on your own machine.

### Visualization
- **Spectrogram** with L/R or Mid/Side views, several frequency scales, free zoom and pan, and 10 colormaps.
- **3D surface**: the spectrogram as a height field, with labelled axes, a glowing playhead line, and clickable points that show time, frequency and level.
- **Spectrum + EQ**: the live spectrum with the EQ curve drawn on top.
- **Stereo image**: correlation, width and balance over time.
- **Cymatics**: a Chladni-plate simulation driven by the sound.

![Wave Studio]({{ '/assets/img/2026-12-17/studio.jpg' | relative_url }})

Every view opens as its own panel, so you can have several open side by side and drag the dividers to resize them.

### DAW-style editing
Multiple tracks, split, trim and drag clips, join and merge, crop, normalize, markers and unlimited undo. Each track has volume, mute, solo, stereo width, EQ and reverb, and the effects are heard live while you play.

### Export and formats
Export the full mix, one track, a clip, a selected region, or every section between markers. You choose the **file name**, the **format** and, in Chrome and Edge, **where to save it**. Output formats are **WAV**, **FLAC**, **MP3** and **M4A (AAC)**; input can be anything your browser can decode.

---

Wave Studio is deliberately light: no server and no large models. Heavier jobs like source separation belong in a dedicated app, which I plan to build separately.

<a href="{{ '/sound_lab/studio/' | relative_url }}" target="_blank" rel="noopener">Open Wave Studio →</a>
