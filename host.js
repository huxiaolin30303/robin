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
  const tts = synth && {
    speak: (text, { rate = 1 } = {}) => new Promise((ok, no) => {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'zh-CN'; u.rate = rate;
      const v = synth.getVoices().find(v => /^zh[-_]CN/i.test(v.lang)); if (v) u.voice = v;
      u.onend = ok; u.onerror = () => no(err('failed'));
      synth.speak(u);
    }),
    stop: () => synth.cancel()
  };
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
