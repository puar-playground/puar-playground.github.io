---
title: >-
    🎙️ Ayaka can talk now: voice in the browser
date: 2026-12-20 00:00:00 -0500
categories: [Research, Speech Synthesis]
tags: [feature, tts, asr]
---

{% include lang-switch.html %}

<div class="lang-en" markdown="1">

<strong><a href="{{ '/ayaka/' | relative_url }}">Talk to Ayaka →</a></strong>

[绫华 Assist]({{ '/ayaka/' | relative_url }}) used to be a text chat. Now she has a voice, and you can talk to her. You speak, she listens, decides when you have finished, and answers out loud. You can also cut in while she is speaking. Both models, the one that speaks and the one that listens, run in your browser. The server only runs the language model.

### Her voice: Pocket Ayaka
{: data-toc-skip='' }

Ayaka speaks with **Pocket Ayaka**, a small TTS model I trained. It is based on Kyutai's Pocket TTS: same architecture and codec, starting from the small English model. I changed four things:

- **Bilingual text input**: the English pieces of Pocket TTS, plus one token for every tone-numbered Mandarin syllable. It reads Mandarin, English and mixed sentences.
- **One built-in voice**: it is trained without a voice prompt, so it needs no reference audio.
- **A fine-tuned decoder**: the Mimi decoder is fine-tuned on her voice.
- **Long replies in pieces**: replies are cut into pieces of about 10 seconds, joined with pauses that follow the punctuation.

![Pocket Ayaka]({{ '/assets/img/2026-12-20/pocket-ayaka.jpg' | relative_url }})

The whole model has **18.9M parameters**. For the browser I exported it to ONNX with float16 weights, a one-time **37 MB** download. It runs on one CPU thread through WebAssembly, and on a laptop it makes about ten seconds of speech in roughly one second. The text frontend (numbers, polyphones, pinyin) stays on the server, which sends token ids with every reply.

### She looks things up
{: data-toc-skip='' }

Ayaka is not limited to what the language model remembers. She can use a few tools on her own:

- **Web search**, for news and anything recent.
- **Jian's website**: when you ask about me, she reads my CV, my posts and the cats' page first, so her answer follows the site.
- **arXiv**: she can find a paper, download it, read it and explain it.
- **Your earlier messages**, but only from your own conversation.

So when she tells you something, she has often just checked it. She still keeps the answer short and in her own words.

### Writing for the ear
{: data-toc-skip='' }

A reply that reads well is not always a reply that sounds good. Ayaka now answers in two parts:

- **What she says**: a sentence or two, written to be read aloud. No URLs or long numbers; dates and times are written as words. Mandarin polyphones that the frontend tends to misread are marked with their pinyin, and the mark is removed from the text you see.
- **What she writes down**: links, formulas and longer details, shown in a separate bubble and never read aloud.

### Her ears, and when to talk
{: data-toc-skip='' }

Listening runs in the browser too: a voice activity detector (Silero VAD) and a small Paraformer model for Mandarin and English. It is about 80 MB and recognizes a sentence in 0.1–0.2 s. Turn-taking is a few simple rules:

- **When to reply**: when you pause, she waits about 0.8 s. If your sentence sounds unfinished ("嗯…", "and so…"), she waits longer. A ring on the microphone button shows the countdown, and if you keep talking, it starts over.
- **Interruptions**: when the VAD hears you while she is speaking, her voice drops to a whisper at once. About 0.6 s later, the recognizer checks what you said. If it is a real sentence, she stops, and she remembers how much of her answer you actually heard. If it was only "嗯", "对" or "yeah", or her own voice coming back through the speakers, she carries on at full volume.
- **Changing your mind**: if you start talking again while she is still thinking, the request is cancelled. Your two sentences are sent together.

Headphones work best, because the browser's echo cancellation is not perfect on every laptop speaker.

### ASR → LLM → TTS, honestly
{: data-toc-skip='' }

This cascade is not the state of the art. Full-duplex speech-to-speech models listen and speak at the same time. They hear your tone, laugh at the right moment and handle overlap naturally. A pipeline of three separate models can only imitate that with rules about pauses and interruptions, and every stage adds a little delay.

But the cascade is by far the easiest to deploy. A duplex model needs a GPU server that keeps streaming audio both ways. Speech recognition and synthesis, on the other hand, now have small models that need no serious compute: here, both run on one CPU thread in a browser tab. That leaves only the text model on the server, which a cheap API handles well. For a personal website, that trade is easy to make.

</div>

<div class="lang-zh" markdown="1">

<strong><a href="{{ '/ayaka/' | relative_url }}">和绫华聊聊 →</a></strong>

[绫华 Assist]({{ '/ayaka/' | relative_url }}) 以前只能打字聊天。现在她有了声音，你也可以直接对她说话：你开口，她听，判断你说完了，再出声回答；她说话时，你也可以随时插话打断。说话和聆听的两个模型都在你的浏览器里运行，服务器只负责语言模型。

### 她的声音：Pocket Ayaka
{: data-toc-skip='' }

绫华的声音来自 **Pocket Ayaka**，一个我自己训练的小型 TTS 模型。它基于 Kyutai 的 Pocket TTS，沿用相同的结构和编解码器，从英文小模型的权重开始训练。我改了四个地方：

- **中英双语输入**：保留 Pocket TTS 的英文词片，再为每个带声调的普通话音节加一个 token。中文、英文和中英混合的句子都能读。
- **内置单一音色**：训练时不用声音提示，所以合成时不需要参考音频。
- **微调解码器**：用她的声音微调了 Mimi 解码器。
- **长回复分段**：回复切成约 10 秒一段，段与段之间按标点停顿。

![Pocket Ayaka]({{ '/assets/img/2026-12-20/pocket-ayaka.jpg' | relative_url }})

整个模型只有 **1890 万参数**。为了在浏览器里运行，我把它导出成 float16 权重的 ONNX，只需下载一次，约 **37 MB**。它通过 WebAssembly 在单个 CPU 线程上运行，在笔记本上大约一秒就能生成十秒语音。文本前端（数字、多音字、拼音）留在服务器上，每条回复都附带 token id 发给浏览器。

### 她会自己查资料
{: data-toc-skip='' }

绫华知道的不只是语言模型记住的那些。她可以自己使用几样工具：

- **上网搜索**：新闻和各种最新的事。
- **我的网站**：问到我的时候，她会先读我的简历、文章和猫咪页面，再按网站上的内容回答。
- **arXiv**：她能找到论文、下载、读完并讲解。
- **你之前说过的话**：只限于你自己的对话。

所以她告诉你的事，往往是她刚刚查过的。回答仍然简短，用她自己的话说。

### 为耳朵而写
{: data-toc-skip='' }

读起来顺的回复，听起来不一定好。所以绫华现在的回答分成两部分：

- **说出口的话**：一两句，专门为朗读而写。不放网址和长串数字，日期、时间写成读法。前端容易读错的多音字会标上拼音，页面上显示的文字则去掉标注。
- **写下来的内容**：链接、公式和较长的细节，显示在另一个对话框里，不会被念出来。

### 她的耳朵，以及什么时候该说话
{: data-toc-skip='' }

聆听也在浏览器里完成：一个人声检测模型（Silero VAD）加一个支持中英文的小型 Paraformer 模型，约 80 MB，识别一句话只要 0.1–0.2 秒。轮流说话靠几条简单的规则：

- **什么时候回答**：你停下来后，她等大约 0.8 秒；如果你的话听起来还没说完（"嗯……""and so…"），她会多等一会儿。麦克风按钮上的光环显示倒计时，你接着说，倒计时就重新开始。
- **打断**：她说话时，VAD 一听到你的声音，她就立刻把音量压低。大约 0.6 秒后，识别模型确认你说了什么：如果是一句真正的话，她就停下来，并记住你实际听到了她回答的哪一部分；如果只是"嗯""对""yeah"，或者是扬声器漏回来的她自己的声音，她就恢复音量继续说。
- **改主意**：如果她还在思考时你又开口了，原来的请求会被取消，你前后两句话合在一起发送。

戴耳机效果最好，因为不是每台笔记本的扬声器上，浏览器的回声消除都足够可靠。

### ASR → LLM → TTS，说实话
{: data-toc-skip='' }

这种级联方案不是最先进的。全双工的语音到语音模型可以同时听和说：听得出你的语气，会在合适的时候笑，自然地处理两人同时开口。三个独立模型串起来的流水线，只能靠停顿和打断的规则去模仿，每一环还会多一点延迟。

但级联方案部署起来最简单。全双工模型需要一台 GPU 服务器，持续双向传输音频。而语音识别和语音合成，现在都有了不需要强算力的小模型：在这里，它们都在浏览器标签页的单个 CPU 线程上运行。服务器只剩下文本模型，交给便宜的 API 就够了。对个人网站来说，这个取舍很容易做。

</div>
