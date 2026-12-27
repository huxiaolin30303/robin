// Cloudflare Worker: passes chat messages to OpenRouter and keeps your API key off the web page.
// Add these under the Worker's Settings, Variables and Secrets:
//   OPENROUTER_API_KEY (secret)  your OpenRouter key
//   FAMILY_PASS        (secret)  a long random word you make up, used in your father's link
//   SITE               (text)    https://YOUR-GITHUB-NAME.github.io
//   MODEL              (text)    optional: another model name from openrouter.ai/models
const MODEL = 'anthropic/claude-sonnet-5.6';

// The app and OpenRouter describe messages differently. These two functions translate.
function toOpenRouter(m) {
  if (typeof m.content === 'string') return [m];
  const results = m.content.filter(b => b.type === 'tool_result');
  if (results.length) return results.map(b => ({ role: 'tool', tool_call_id: b.tool_use_id, content: b.content }));
  const calls = m.content.filter(b => b.type === 'tool_use');
  return [{
    role: m.role,
    content: m.content.filter(b => b.type === 'text').map(b => b.text).join('') || null,
    ...(calls.length && { tool_calls: calls.map(b => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input) } })) })
  }];
}
function fromOpenRouter(msg) {
  const content = msg.content ? [{ type: 'text', text: msg.content }] : [];
  for (const c of msg.tool_calls || []) {
    let input = {};
    try { input = JSON.parse(c.function.arguments); } catch {}
    content.push({ type: 'tool_use', id: c.id, name: c.function.name, input });
  }
  return { content, stop_reason: msg.tool_calls?.length ? 'tool_use' : 'end_turn' };
}

export default {
  async fetch(request, env) {
    const headers = {
      'access-control-allow-origin': env.SITE || 'null',
      'access-control-allow-headers': 'content-type,x-family-pass',
      'access-control-allow-methods': 'POST',
      'content-type': 'application/json', 'vary': 'origin'
    };
    const fail = (status, error) => new Response(JSON.stringify({ error }), { status, headers });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return fail(405, 'POST only');
    if (!env.FAMILY_PASS || request.headers.get('x-family-pass') !== env.FAMILY_PASS) return fail(401, 'Wrong family pass');

    const raw = await request.text();
    if (raw.length > 200000) return fail(413, 'Too long');
    let body;
    try { body = JSON.parse(raw); } catch { return fail(400, 'Bad request'); }

    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'authorization': 'Bearer ' + env.OPENROUTER_API_KEY },
      body: JSON.stringify({
        model: env.MODEL || MODEL, max_tokens: 2000,
        messages: (body.messages || []).flatMap(toOpenRouter),
        tools: body.tools?.length ? body.tools.map(t => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.input_schema } })) : undefined
      })
    });
    const text = await res.text();
    let msg;
    try { msg = JSON.parse(text).choices[0].message; } catch {}
    if (!res.ok || !msg) {
      console.log('OpenRouter error', res.status, text);   // visible in the Worker's logs
      return fail(res.status === 429 ? 429 : 502, 'Chat service error');
    }
    return new Response(JSON.stringify(fromOpenRouter(msg)), { headers });
  }
};
