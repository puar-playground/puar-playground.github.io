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

{% include lang-switch.html %}

<div class="lang-en" markdown="1">

## Hi, I'm Jian Chen

I'm a Senior AI Researcher at Dolby Laboratories, working on generative models for audio and speech, and on LLM agents. My work covers the whole pipeline: building large-scale synthetic data, training and distilling generative models, designing agent systems, and post-training LLMs for tool use.

Recently, I built an LLM agent for Dolby Atmos mixing, and [Tacit-TTS]({% post_url 2026-09-29-Tacit-TTS %}){:target="_blank" rel="noopener"}, a fast, transcript-free voice cloning model built by cross-architecture distillation. Outside work, I made [Pocket Ayaka](https://huggingface.co/puar-playground/pocket-ayaka){:target="_blank" rel="noopener"} as a small side project: a bilingual text-to-speech model with one voice baked in. It is the voice of [绫华 Assist]({{ '/ayaka/' | relative_url }}){:target="_blank" rel="noopener"}, where you can talk with Ayaka by voice, with speech recognition and synthesis running entirely in your browser.

Beyond these projects, my personal research interests include full-duplex speech models, AI music, model efficiency and interpretability.

</div>

<div class="lang-zh" markdown="1">

## 你好，我是 Jian Chen

我是杜比实验室的高级 AI 研究员，研究方向是音频与语音的生成模型，以及大语言模型智能体。我的工作贯穿整个流程：构建大规模合成数据，训练和蒸馏生成模型，设计智能体系统，以及面向工具调用的大语言模型后训练。

最近，我做了一个用于 Dolby Atmos 混音的智能体，以及 [Tacit-TTS]({% post_url 2026-09-29-Tacit-TTS %}){:target="_blank" rel="noopener"}：一个通过跨架构蒸馏得到的快速声音克隆模型，克隆时不需要参考音频的文字稿。工作之外，我还做了一个小项目 [Pocket Ayaka](https://huggingface.co/puar-playground/pocket-ayaka){:target="_blank" rel="noopener"}：一个单音色的中英双语语音模型。它也是[绫华 Assist]({{ '/ayaka/' | relative_url }}){:target="_blank" rel="noopener"}的声音：在那里，你可以直接和绫华语音对话，语音识别和合成都在你的浏览器里完成。

在这些项目之外，我个人的研究兴趣还包括全双工语音模型、AI 音乐、模型效率和可解释性。

</div>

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
    <i class="fas fa-file-arrow-down"></i>&nbsp; <span class="lang-en">Download my CV (PDF)</span><span class="lang-zh">下载我的简历（英文 PDF）</span>
  </a>
</p>

{% include pdf-viewer.html src="/download/Jian_Chen_CV_en.pdf" fit="1.0" %}

<div class="lang-en" markdown="1">

## Beyond Research

### Music 🎸
I used to play fingerstyle guitar and share my arrangements on [YouTube](https://www.youtube.com/@jianchen2550). These days I've switched to electric guitar, though I haven't practiced as hard as I'd like, and I hope to find time to get better. I also took a songwriting course from Berklee Online in 2025 and picked up a few techniques, though I'm still not much of a songwriter.

I also build small audio tools for fun. [**Wave Studio**]({% post_url 2026-12-17-wave-studio %}) is a multitrack audio viewer and editor with a spectrogram that runs entirely in your browser.

### Tennis 🎾
After moving to Atlanta in 2025, I started playing tennis. I take lessons, practice regularly, and slowly work on my [UTR](https://app.utrsports.net/profiles/5990914). Since I started in my 30s, I know I'll never be a pro, and that's fine. I just want to get a little better within my own limits and enjoy making progress.

### Life Timestamp 💗
The counter below shows how many seconds I have been alive. Sometime before it reaches a number starting with 3 — about three billion seconds, roughly 95 years — my time will be up. I keep it here to see my life at that scale: every experience and feeling, good or bad, is temporary.

</div>

<div class="lang-zh" markdown="1">

## 研究之外

### 音乐 🎸
我以前弹 fingerstyle 吉他，并在 [YouTube](https://www.youtube.com/@jianchen2550) 上分享自己的编曲。现在改弹电吉他，不过练得没有自己希望的那么勤，希望以后能抽时间进步。2025 年我还上了 Berklee Online 的 songwriting 课程，学到了一些技巧，不过写歌依然算不上擅长。

我也会做一些小的音频工具来玩。[**Wave Studio**]({% post_url 2026-12-17-wave-studio %}) 是一个完全在浏览器里运行的多轨音频查看和编辑工具，带 spectrogram。

### 网球 🎾
2025 年搬到 Atlanta 之后，我开始打网球。我上课、定期练习，慢慢提高自己的 [UTR](https://app.utrsports.net/profiles/5990914)。我三十多岁才开始，知道自己永远成不了职业选手，这也没关系。我只想在自己的能力范围内一点点变好，享受进步的过程。

### 人生时间戳 💗
下面的计数器显示我已经活了多少秒。在它变成以 3 开头的数字之前（大约 30 亿秒，约 95 年），我的时间就会走到尽头。我把它放在这里，是为了从这个尺度看自己的一生：每一段经历和感受，无论好坏，都是暂时的。

</div>

<div style="text-align: right;">
  <life-ticker-bar
    birth="1992-12-23T05:00:00+08:00"
    text="life timestamp">
  </life-ticker-bar>
</div>
