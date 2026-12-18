---
# the default layout is 'page'
title: About Me
icon: fas fa-user
order: 1
---
<!-- Include Font Awesome -->
<link rel="stylesheet" href="https://cdnjs.cloudflare.com/ajax/libs/font-awesome/6.0.0/css/all.min.css">

<!-- Include life-ticker-bar component -->
<script type="module" src="{{ '/assets/js/life-ticker-bar.js' | relative_url }}"></script>

## Hi, I'm Jian Chen

I'm a Senior AI Researcher at Dolby Laboratories. I work on building large-scale synthetic data, training and distilling generative models, designing LLM agent systems, and post-training LLMs for tool use. Recent projects include a fast voice cloning model and an agent for Dolby Atmos mixing.

>[<i class="fas fa-envelope"></i>](mailto:cjcobalt@icloud.com) cjcobalt@icloud.com · [<i class="fas fa-user-graduate"></i>](https://scholar.google.com/citations?user=uBGjz-EAAAAJ) Google Scholar · [<i class="fab fa-github"></i>](https://github.com/puar-playground) GitHub · [<i class="fab fa-linkedin"></i>](https://www.linkedin.com/in/jian-chen-1a0b9a11b/) LinkedIn

<style>
  .content a.cv-btn, .content a.cv-btn:visited {
    display: inline-block; font-size: 0.875rem; padding: 0.3em 1em; border-radius: 1.5em;
    color: var(--text-color) !important; text-decoration: none;
    background: linear-gradient(135deg, rgba(128,128,128,0.08), rgba(128,128,128,0.28));
    border: 1px solid rgba(128, 128, 128, 0.5) !important;
    transition: all 0.2s ease-in-out;
  }
  .content a.cv-btn:hover {
    background: linear-gradient(135deg, rgba(128,128,128,0.18), rgba(128,128,128,0.42));
    border-color: rgba(128, 128, 128, 0.8) !important;
  }
</style>
<p style="margin: 0.6em 0;">
  <a href="{{ site.url }}/download/Jian_Chen_CV_en.pdf" download class="cv-btn">
    <i class="fas fa-file-arrow-down"></i>&nbsp; Download my CV (PDF)
  </a>
</p>

{% include pdf-viewer.html src="/download/Jian_Chen_CV_en.pdf" fit="1.0" %}

## Beyond Research

### Tennis 🎾
After moving to Atlanta in 2025, I started playing tennis. I take lessons, practice regularly, and slowly work on my [UTR](https://app.utrsports.net/profiles/5990914). Since I started in my 30s, I know I'll never be a pro, and that's fine. I just want to get a little better within my own limits and enjoy making progress.

### Music 🎸
I used to play fingerstyle guitar and share my arrangements on [YouTube](https://www.youtube.com/@jianchen2550). These days I've switched to electric guitar, though I haven't practiced as hard as I'd like, and I hope to find time to get better. I also took a songwriting course from Berklee Online in 2025 and picked up a few techniques, though I'm still not much of a songwriter.

I also build small audio tools for fun. [**Wave Studio**]({{ '/sound_lab/studio/' | relative_url }}) is a multitrack audio viewer and editor with a spectrogram that runs entirely in your browser (still a work in progress).

### Life Timestamp 💗
The counter below shows how many seconds I have been alive. Sometime before it reaches a number starting with 3 — about three billion seconds, roughly 95 years — my time will be up. I keep it here to see my life at that scale: every experience and feeling, good or bad, is temporary.

<div style="text-align: right;">
  <life-ticker-bar
    birth="1992-12-23T05:00:00+08:00"
    text="life timestamp">
  </life-ticker-bar>
</div>
