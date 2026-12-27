// Settings: paste your Cloudflare Worker address between the quotes, then save.
// Leave it empty to use the app with puzzles only.
const CHAT_URL = 'https://robin-chat.xhu-780.workers.dev/';

// Everything below connects the app to your Worker and to the phone's own voice features.
{
  const pass = new URLSearchParams(location.search).get('k') || '';
  const err = code => Object.assign(new Error(code), { code });

  async function post(messages, tools, signal) {
    let res;
    try {
      res = await fetch(CHAT_URL, {
        method: 'POST', signal,
        headers: { 'content-type': 'application/json', 'x-family-pass': pass },
        body: JSON.stringify({ messages, tools: tools.map(t => ({ name: t.name, description: t.description, input_schema: t.inputSchema })) })
      });
    } catch { throw err('network'); }
    if (res.status === 401 || res.status === 403) throw err('not_granted');
    if (res.status === 429) throw err('rate_limited');
    if (!res.ok) throw err('failed');
    return res.json();
  }

  async function sample(turn, { tools = [], signal, onText } = {}) {
    const messages = turn.map(m => ({ ...m }));
    let text = '';
    for (let round = 0; round < 4; round++) {
      const reply = await post(messages, tools, signal);
      text += (reply.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
      if (text) onText?.({ text });
      const calls = (reply.content || []).filter(b => b.type === 'tool_use');
      if (reply.stop_reason !== 'tool_use' || !calls.length) break;
      messages.push({ role: 'assistant', content: reply.content });
      messages.push({ role: 'user', content: calls.map(c => {
        let out;
        try { out = tools.find(t => t.name === c.name).execute(c.input); } catch { out = { error: true }; }
        return { type: 'tool_result', tool_use_id: c.id, content: JSON.stringify(out) };
      }) });
    }
    return { text };
  }

  const synth = window.speechSynthesis;
  let reading = 0, current = [];          // "current" keeps the speech alive until it ends
  const tell = text => {                  // shows a message at the top of the app
    document.getElementById('noteText').textContent = text;
    document.getElementById('note').hidden = !text;
    if (text) scrollTo(0, 0);
  };
  const chinese = () => {
    const all = synth.getVoices(), find = re => all.find(v => re.test(v.lang));
    return { none: all.length > 0 && !find(/^(zh|cmn|yue)/i), voice: find(/^(zh|cmn)[-_](Hans[-_])?CN/i) || find(/^(zh|cmn)/i) };
  };
  const tts = synth && {
    speak: (text, { rate = 1 } = {}) => new Promise((ok, no) => {
      const id = ++reading, { none, voice } = chinese();
      if (none) { tell('这部手机还没有中文语音。请家人在手机设置里的“文字转语音”下载中文语音。'); return no(err('failed')); }
      const parts = (text.match(/[^。！？!?\n]+[。！？!?\n]*/g) || [text]).filter(t => t.trim());
      let started = false, watch;
      const stopWith = () => { clearTimeout(watch); no(err('failed')); };
      const begin = () => {
        if (id !== reading) return stopWith();
        current = parts.map((t, n) => {
          const u = new SpeechSynthesisUtterance(t);
          u.lang = voice?.lang.replace('_', '-') || 'zh-CN'; u.rate = rate; if (voice) u.voice = voice;
          u.onstart = () => { if (!started) { started = true; clearTimeout(watch); tell(''); } };
          u.onend = () => { if (n === parts.length - 1) { clearTimeout(watch); ok(); } };
          u.onerror = e => {
            if (id === reading && !/interrupted|canceled/.test(e.error)) tell('读不出声音（' + e.error + '）。请再点一次“读给我听”。');
            stopWith();
          };
          return u;
        });
        current.forEach(u => synth.speak(u));
        synth.resume();
        watch = setTimeout(() => {
          if (id === reading && !started) { tell('没有读出声音。请关掉静音，调大音量，再点一次“读给我听”。'); synth.cancel(); stopWith(); }
        }, 5000);
      };
      // Some phones ignore speech that starts in the same instant as a cancel.
      if (synth.speaking || synth.pending) { synth.cancel(); setTimeout(begin, 200); } else begin();
    }),
    stop: () => { reading++; if (synth.speaking || synth.pending) synth.cancel(); }
  };
  synth?.getVoices();                     // asks the phone to load its voices early
  // Phones only allow speech after a tap, so say one word when automatic reading is turned on.
  document.addEventListener('click', e => {
    if (e.target.id === 'aloud' && e.target.getAttribute('aria-pressed') === 'true') tts.speak('好的').catch(() => {});
  });

  const Rec = window.SpeechRecognition || window.webkitSpeechRecognition;
  function makeDictation() {
    const on = { state() {}, partial() {}, final() {} };
    let rec = null;
    return {
      onState: f => { on.state = f; }, onPartial: f => { on.partial = f; }, onFinal: f => { on.final = f; },
      start: () => new Promise((ok, no) => {
        rec = new Rec(); rec.lang = 'zh-CN'; rec.interimResults = true;
        rec.onstart = () => { on.state({ state: 'listening' }); ok(); };
        rec.onresult = e => {
          const r = e.results[e.resultIndex], text = r[0].transcript;
          r.isFinal ? on.final({ text }) : on.partial({ text });
        };
        rec.onerror = e => no(err(e.error === 'not-allowed' ? 'not_granted' : 'dismissed'));
        rec.onend = () => on.state({ state: 'idle' });
        rec.start();
      }),
      stop: async () => rec?.stop()
    };
  }

  window.claude = { use: async name => ({
    sample: CHAT_URL ? sample : null,
    tts: tts || null,
    dictation: Rec ? makeDictation() : null
  })[name] ?? null };
}
