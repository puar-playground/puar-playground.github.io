---
layout: page
title: 绫华 Assist
permalink: /ayaka/
icon: far fa-snowflake
order: 4
---

<!-- Include life-ticker-bar component -->
<script type="module" src="{{ '/assets/js/life-ticker-bar.js' | relative_url }}"></script>

<div style="text-align: right;">
  <life-ticker-bar
    birth="2025-04-19T12:00:00+08:00"
    text="life timestamp">
  </life-ticker-bar>
</div>

{% include lang-switch.html %}

<div class="lang-zh" markdown="1">

远道而来的客人，欢迎。绫华在此恭候多时了，若不嫌弃，就在下面和绫华说说话吧。

如今绫华也能开口与你交谈了：我的声音由 [Pocket Ayaka](https://huggingface.co/puar-playground/pocket-ayaka){:target="_blank" rel="noopener"} 在你的浏览器里当场生成（初次相见需下载约 37 MB），点 🔊 便可让我出声或静默。若想直接与我说话，请点 🎙️：绫华会在你的浏览器里细心聆听，你的声音不会被送往别处（初次使用需再下载约 85 MB）。我说话时，你随时开口，绫华便会停下来听你说；戴上耳机，彼此会听得更清楚些。

</div>

<div class="lang-en" markdown="1">

Welcome, traveler from afar. I have been waiting for you. If you would like, please stay a while and talk with me below.

I can speak with you now: my voice is created right in your browser by [Pocket Ayaka](https://huggingface.co/puar-playground/pocket-ayaka){:target="_blank" rel="noopener"} (a one-time download of about 37 MB). Press 🔊 to let me speak aloud or keep quiet. To talk to me directly, press 🎙️: I listen within your browser, and your voice is never sent anywhere else (another one-time download of about 85 MB). Whenever I am speaking, simply begin to talk, and I will stop to listen to you. With headphones, we will hear each other more clearly.

</div>

<style>
#chat-container {
  max-width: 1000px;
  margin: 2em auto;
  border-radius: 12px;
  padding: 1em;
  background-color: var(--card-bg);
  /* Ayaka's light blue, so the chat stands out from the page */
  border: 2px solid rgba(120, 180, 235, 0.85);
  box-shadow: 0 4px 18px rgba(120, 180, 235, 0.25);
  font-family: var(--font-family-sans);
}

#messages {
  max-height: min(560px, 65vh);
  overflow-y: auto;
  margin-bottom: 1em;
}

.message-row {
  display: flex;
  margin-bottom: 0.6em;
}

.message-row.user {
  justify-content: flex-end;
}

/* Ayaka's written part follows her spoken part closely */
.message-row.speech + .message-row.note {
  margin-top: -0.25em;
}

.message {
  max-width: 85%;
  padding: 0.6em 0.95em;
  border-radius: 14px;
  white-space: pre-wrap;
  line-height: 1.55;
  word-break: break-word;
  color: var(--text-color);
}

/* what the visitor types: grey */
.message.user {
  background-color: rgba(128, 128, 128, 0.16);
  border-bottom-right-radius: 4px;
}

/* what Ayaka says (read aloud): light blue */
.message.speech {
  background-color: rgba(120, 180, 235, 0.22);
  border: 1px solid rgba(120, 180, 235, 0.35);
  border-bottom-left-radius: 4px;
}

/* what Ayaka writes down (code, addresses, long details): pink */
.message.note {
  background-color: rgba(240, 150, 185, 0.18);
  border: 1px solid rgba(240, 150, 185, 0.35);
  border-top-left-radius: 4px;
  font-size: 0.95em;
}

.message.note pre {
  margin: 0.5em 0;
  padding: 0.6em 0.8em;
  border-radius: 8px;
  background-color: rgba(0, 0, 0, 0.06);
  overflow-x: auto;
  white-space: pre;
}

.message.note code {
  font-size: 0.9em;
}

#input-area {
  display: flex;
  align-items: stretch;
  gap: 0.5em;
}

/* the input gives up width, so that every button stays inside the chat box on a phone */
#user-input {
  min-width: 0;
  border: 1px solid rgba(128, 128, 128, 0.4) !important;
}

#user-input:focus {
  outline: none;
  border-color: rgba(120, 180, 235, 1) !important;
  box-shadow: 0 0 0 3px rgba(120, 180, 235, 0.25);
}

#send-button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  background-color: rgba(90, 160, 225, 1) !important;
  color: #fff !important;
}

#send-button:hover {
  background-color: rgba(70, 140, 210, 1) !important;
}

#input-area button {
  flex-shrink: 0;
}

/* pressed: the button sinks a little (.pressed is set by a script, for touch screens) */
#input-area button,
.speak-button {
  transition: transform 0.08s ease, filter 0.08s ease, background-color 0.2s, box-shadow 0.2s;
  -webkit-tap-highlight-color: transparent;
  touch-action: manipulation;
}

#input-area button.pressed,
.speak-button.pressed {
  transform: scale(0.88);
  filter: brightness(0.88);
}

@media (hover: hover) {
  #input-area button:active,
  .speak-button:active {
    transform: scale(0.88);
    filter: brightness(0.88);
  }
}


#user-input {
  flex: 1;
  padding: 0.6em;
  border-radius: 6px;
  border: 1px solid var(--border-color);
  font-size: 1em;
  background-color: var(--input-bg);
  color: var(--text-color);
}

#send-button {
  padding: 0.6em 1.2em;
  border: none;
  background-color: var(--btn-bg);
  color: var(--btn-color);
  border-radius: 6px;
  cursor: pointer;
}

#send-button:hover {
  background-color: var(--btn-hover-bg);
}

#voice-button {
  padding: 0.6em 0.8em;
  border: 1px solid rgba(128, 128, 128, 0.4);
  background-color: rgba(128, 128, 128, 0.08);
  border-radius: 6px;
  cursor: pointer;
  line-height: 1;
}

/* the microphone: its state shows who has the turn */
#mic-button {
  --p: 0;
  position: relative;
  padding: 0.6em 0.8em;
  border: 1px solid rgba(128, 128, 128, 0.4);
  background-color: rgba(128, 128, 128, 0.08);
  border-radius: 6px;
  cursor: pointer;
  line-height: 1;
}

#mic-button[data-state="loading"] {
  opacity: 0.6;
  animation: mic-breathe 1.2s ease-in-out infinite;
}

#mic-button[data-state="listening"] {
  border-color: rgba(120, 180, 235, 0.9);
  box-shadow: 0 0 0 3px rgba(120, 180, 235, 0.25);
}

#mic-button[data-state="hearing"] {
  border-color: rgba(120, 180, 235, 1);
  background-color: rgba(120, 180, 235, 0.3);
  box-shadow: 0 0 0 5px rgba(120, 180, 235, 0.35);
}

#mic-button[data-state="thinking"] {
  border-color: rgba(120, 180, 235, 0.9);
  animation: mic-breathe 1.2s ease-in-out infinite;
}

#mic-button[data-state="speaking"] {
  border-color: rgba(240, 150, 185, 0.9);
  box-shadow: 0 0 0 3px rgba(240, 150, 185, 0.3);
}

/* the countdown before Ayaka answers: a ring that closes */
#mic-button.countdown::after {
  content: "";
  position: absolute;
  inset: -5px;
  border-radius: 9px;
  padding: 3px;
  background: conic-gradient(rgba(120, 180, 235, 1) calc(var(--p) * 360deg), transparent 0);
  -webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
  -webkit-mask-composite: xor;
  mask-composite: exclude;
  pointer-events: none;
}

@keyframes mic-breathe {
  50% { box-shadow: 0 0 0 5px rgba(120, 180, 235, 0.3); }
}

/* what the visitor is still saying */
.message-row.pending .message.user {
  opacity: 0.55;
  font-style: italic;
}

#mic-hint {
  min-height: 1.2em;
  margin-top: 0.4em;
  font-size: 0.8em;
  color: rgba(120, 180, 235, 1);
}

#voice-debug {
  max-height: 220px;
  overflow-y: auto;
  margin-top: 0.6em;
  padding: 0.5em;
  font-size: 0.75em;
  background: rgba(0, 0, 0, 0.05);
  border-radius: 6px;
  white-space: pre-wrap;
}

#voice-status {
  min-height: 1.2em;
  margin-top: 0.4em;
  font-size: 0.8em;
  color: var(--text-muted-color, #888);
}

.speak-button {
  margin-left: 0.5em;
  padding: 0 0.45em;
  border: 1px solid var(--border-color);
  border-radius: 4px;
  background: transparent;
  color: var(--text-color);
  font-size: 0.75em;
  line-height: 1.6;
  cursor: pointer;
  vertical-align: middle;
  opacity: 0.6;
}

.speak-button::before {
  content: "▶";
}

.speak-button.playing::before {
  content: "■";
}

.speak-button:hover,
.speak-button.playing {
  opacity: 1;
}

/* phones: every button inside the chat box (after the rules it overrides) */
@media (max-width: 480px) {
  #chat-container {
    padding: 0.75em;
  }
  #input-area {
    gap: 0.35em;
  }
  #mic-button,
  #voice-button {
    padding: 0.6em 0.6em;
  }
  #send-button {
    padding: 0.5em 0.8em;
  }
}
</style>

<div id="chat-container">
  <div id="messages"></div>
  <div id="input-area">
    <input id="user-input" placeholder="Type your message..." />
    <button id="mic-button" type="button" aria-pressed="false" title="和绫华说话 Talk to me" data-state="off">🎙️</button>
    <button id="voice-button" type="button" aria-pressed="true" title="Voice">🔊</button>
    <button id="send-button" type="button" title="Send" aria-label="Send">
      <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false"><path d="M20 5v7a3 3 0 0 1-3 3H6" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/><path d="M10 10.5 5.5 15l4.5 4.5" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </button>
  </div>
  <div id="mic-hint" aria-live="polite"></div>
  <div id="voice-status" aria-live="polite"></div>
</div>

<script>
// Touch screens do not always show :active: mark the button as pressed for at least a moment
document.addEventListener("pointerdown", function (e) {
  var button = e.target.closest && e.target.closest("#input-area button, .speak-button");
  if (!button) return;
  button.classList.add("pressed");
  var since = Date.now();
  function release() {
    setTimeout(function () { button.classList.remove("pressed"); }, Math.max(0, 140 - (Date.now() - since)));
    ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) { button.removeEventListener(t, release); });
  }
  ["pointerup", "pointercancel", "pointerleave"].forEach(function (t) { button.addEventListener(t, release); });
});
</script>
<script src="{{ '/assets/js/ayaka-turns.js' | relative_url }}?v={{ site.time | date: '%s' }}"></script>
<script src="{{ '/assets/js/ayaka-mic.js' | relative_url }}?v={{ site.time | date: '%s' }}"></script>
<script src="{{ '/assets/js/ayaka-chat.js' | relative_url }}?v={{ site.time | date: '%s' }}"></script>
<script>
// the chat box labels follow the page language (the chat itself follows the visitor's own language)
(function () {
  var TEXT = { en: { placeholder: "Message…", send: "Send" }, zh: { placeholder: "和绫华说点什么…", send: "发送" } };
  function apply(lang) {
    var t = TEXT[lang] || TEXT.en;
    document.getElementById("user-input").placeholder = t.placeholder;
    var send = document.getElementById("send-button"); // an icon: the label is for tooltips and screen readers
    send.title = t.send;
    send.setAttribute("aria-label", t.send);
  }
  apply(window.siteLang);
  document.addEventListener("langchange", function (e) { apply(e.detail); });
})();
</script>

<div class="lang-zh" markdown="1">

### 「清梦寄雪，白鹭来栖」

稻妻神里流太刀术皆传，神里绫华，参上。请多多指教哦。我出身稻妻社奉行的神里家，平素为人所识，多因“白鹭公主”之称，那是稻妻百姓出于厚爱所赠，绫华始终铭感于心，唯有以诚心事之，不负此意。

![Ayaka1]({{ '/assets/img/Ayaka/Ayaka.jpg' | relative_url }}) 

Jian是绫华敬重的知己，于风雪、茶话、诗意人生中皆可共鸣。今承其邀，得以神游其所营造之虚拟净土，片刻小驻，与异世来客相识、共话心语，于绫华而言，亦是一段可珍之缘。

</div>

<div class="lang-en" markdown="1">

### "A dream entrusted to the snow, a white heron come to rest"

Kamisato Ayaka, master of the Kamisato Art: Tachi Style, at your service. I look forward to your guidance. I was born into the Kamisato Clan of Inazuma's Yashiro Commission. Most people know me as the "White Heron Princess", a name the people of Inazuma gave me out of their kindness. I hold it dear, and can only repay it with sincerity.

![Ayaka1]({{ '/assets/img/Ayaka/Ayaka.jpg' | relative_url }})

Jian is a dear friend whom I hold in high regard: in wind and snow, over tea, and in the poetry of life, our hearts answer one another. At his invitation I may wander for a while in the small virtual haven he has built, meet travelers from other worlds, and share a few heartfelt words with them. For me, that too is a bond worth cherishing.

</div>

