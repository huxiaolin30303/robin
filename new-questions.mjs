// Run once a month by GitHub (see .github/workflows/new-questions.yml).
// Asks AI for new questions, checks them, adds the good ones to questions.txt
// and writes a report for you to read before you merge.
import { readFileSync, writeFileSync, appendFileSync } from 'node:fs';

const KEY = process.env.OPENROUTER_API_KEY;
const MODEL = process.env.MODEL || 'anthropic/claude-sonnet-5.6';
const REPORT = process.env.REPORT || 'report.md';
if (!KEY) throw new Error('OPENROUTER_API_KEY is missing. Add it under Settings, Secrets and variables, Actions.');

const app = readFileSync('index.html', 'utf8');
const file = readFileSync('questions.txt', 'utf8');
const plain = t => t.replace(/[\s，。、！？；：,.!?;:“”"《》]/g, '');
const known = plain(app + file);

// What the app already has, so AI is told not to repeat it.
const between = (a, b) => { const i = app.indexOf(a); return i < 0 ? '' : app.slice(i + a.length, app.indexOf(b, i + a.length)); };
const firsts = text => text.split('\n').map(l => l.split('|')[0]).filter(Boolean);
const added = name => file.split('\n').filter(l => l.startsWith(name + '|')).map(l => l.split('|')[1]);
const idioms = [...(between('const THEMES={', '};') + file.split('\n').filter(l => l.startsWith('找成语|')).join(' ')).matchAll(/[\u4e00-\u9fff]{4}/g)].map(m => m[0]);

const chinese = t => typeof t === 'string' && /^[\u4e00-\u9fff\u3007，、。！？：；“”]+$/.test(t);
const three = o => new Set(o).size === 3;

const KINDS = [
  { name: '接下句', count: 30, unit: '句', have: [...firsts(between('const SAY=`', '`')), ...added('接下句')],
    ask: `常见的谚语、俗语，或小学中学课本里人人熟悉的古诗名句。给出上半句和下半句，再编两个错误的下半句。错误选项字数相同或相近，读起来通顺有趣，但明显不是原句，也不能是另一种常见说法。原句必须一字不差，拿不准的不要写。
格式：[{"q":"上半句","a":"下半句","w1":"错误","w2":"错误"}]`,
    fields: x => [x.q, x.a, x.w1, x.w2],
    ok: f => f.every(chinese) && f[0].length <= 14 && f.slice(1).every(o => o.length <= 14) && three(f.slice(1)),
    show: f => `${f[0]}，**${f[1]}**　（错误选项：${f[2]}、${f[3]}）`, options: f => f.slice(1, 4), answer: f => f[1] },
  { name: '猜灯谜', count: 30, unit: '条', have: [...firsts(between('const RID=cut(`', '`')), ...added('猜灯谜')],
    ask: `民间流传的传统谜语，谜底是老人熟悉的食物、动物、植物、日用品、自然现象，或一个常用汉字（字谜约占三分之一）。给出谜面、类别（如“打一动物”“打一字”）、谜底和两个错误选项。错误选项要同类，但明显不符合谜面。谜面里不能出现谜底。字谜要写一句解释，说清字是怎么拼成的；其他谜语解释留空。
格式：[{"q":"谜面","c":"打一……","a":"谜底","w1":"错误","w2":"错误","why":"解释或空"}]`,
    fields: x => [x.q, x.c, x.a, x.w1, x.w2, ...(x.why ? [String(x.why).replace(/。$/, '')] : [])],
    ok: f => f.slice(0, 5).every(chinese) && f[1].startsWith('打') && f[0].length <= 48 && !f[0].includes(f[2]) && f.slice(2, 5).every(o => o.length <= 6) && three(f.slice(2, 5)) && !(f[1] === '打一字' && !f[5]),
    show: f => `${f[0]}（${f[1]}）**${f[2]}**　（错误选项：${f[3]}、${f[4]}）${f[5] ? ' 解释：' + f[5] : ''}`, options: f => f.slice(2, 5), answer: f => f[2] },
  { name: '对对联', count: 20, unit: '副', have: [...firsts(between('const CPL=cut(`', '`')), ...added('对对联')],
    ask: `著名的对联，或古诗里对仗工整的一联。只要五个字或七个字的，上下联字数相同，不加标点。必须是真实流传的句子，一字不差，拿不准的不要写。
格式：[{"q":"上联","a":"下联"}]`,
    fields: x => [x.q, x.a],
    ok: f => f.every(t => /^[\u4e00-\u9fff]+$/.test(t)) && [5, 7].includes(f[0].length) && f[0].length === f[1].length,
    show: f => `${f[0]}，**${f[1]}**` },
  { name: '找成语', count: 4, unit: '组', have: idioms,
    ask: `给出几个主题，每个主题八个常见的四字成语，意思吉利或中性，老人一看就懂。主题名二到六个字，不要和已有主题重复。
格式：[{"theme":"主题","idioms":["八个四字成语"]}]`,
    fields: x => [x.theme, (x.idioms || []).filter(w => /^[\u4e00-\u9fff]{4}$/.test(w) && !known.includes(w)).filter((w, i, a) => a.indexOf(w) === i).slice(0, 8).join(' ')],
    ok: f => chinese(f[0]) && f[0].length <= 6 && f[1].split(' ').length >= 6,
    show: f => `**${f[0]}**：${f[1].replaceAll(' ', '、')}` }
];

async function askAI(prompt) {
  let problem;
  for (let turn = 1; turn <= 3; turn++) {
    try {
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST', signal: AbortSignal.timeout(300000),
        headers: { 'content-type': 'application/json', authorization: 'Bearer ' + KEY },
        body: JSON.stringify({ model: MODEL, max_tokens: 12000, messages: [{ role: 'user', content: prompt }] })
      });
      const text = await res.text();
      if (!res.ok) throw new Error(`OpenRouter said ${res.status}: ${text.slice(0, 300)}`);
      const answer = JSON.parse(text).choices[0].message.content;
      const list = JSON.parse(answer.slice(answer.indexOf('['), answer.lastIndexOf(']') + 1));
      if (!Array.isArray(list)) throw new Error('The answer was not a list');
      return list;
    } catch (e) { problem = e; console.log(`Try ${turn} failed: ${e.message}`); await new Promise(r => setTimeout(r, turn * 3000)); }
  }
  throw problem;
}

const shuffle = a => a.map(v => [Math.random(), v]).sort((x, y) => x[0] - y[0]).map(x => x[1]);
const good = [], doubtful = [];

for (const kind of KINDS) {
  const made = await askAI(`你在为一位八十多岁、只看中文的老人准备益智游戏“${kind.name}”的题目。用简体中文。请出${kind.count}${kind.unit}新题。
${kind.ask}
不要涉及死亡、疾病、政治、贫穷或嘲笑老人的内容。
下面这些已经有了，不要重复：${kind.have.join('；')}
只输出 JSON 数组，不要别的文字。`);

  const seen = new Set(), items = [];
  for (const x of made) {
    let f; try { f = kind.fields(x).map(v => String(v ?? '').trim()); } catch { continue; }
    if (f.some(v => /[|\n=]/.test(v)) || !kind.ok(f) || seen.has(plain(f[0]))) continue;
    if (kind.name !== '找成语' && known.includes(plain(f[0]))) continue;
    if (kind.name === '找成语' && app.includes(`'${f[0]}':`)) continue;
    seen.add(plain(f[0])); items.push(f);
  }
  console.log(`${kind.name}: ${made.length} written, ${items.length} new and well formed`);
  if (!items.length) continue;

  // Second look. For questions with choices, AI is not told which answer was meant.
  const quiz = !!kind.options;
  const checks = await askAI(`你是严格的中文审校。请逐条检查下面的“${kind.name}”内容。
${quiz ? '每题有三个选项。fits 填所有说得通的选项原文（可能不止一个，也可能一个都没有）。' : 'fits 填 []。'}
real：${kind.name === '猜灯谜' ? '谜面合理、说得通，字谜的拆字正确' : kind.name === '找成语' ? '全部是真实、常见、没有错字的成语' : '是真实流传的原句，一字不差'}，是就填 true，有错或拿不准填 false。
note：有问题时用一句话说明，没有就留空。
${JSON.stringify(items.map((f, n) => quiz ? { n, question: f[0], ...(kind.name === '猜灯谜' ? { type: f[1], why: f[5] || '' } : {}), options: shuffle(kind.options(f)) } : { n, text: f.join(kind.name === '对对联' ? '，' : '：') }))}
只输出 JSON 数组：[{"n":0,"fits":["选项"],"real":true,"note":""}]`);

  items.forEach((f, n) => {
    const c = checks.find(v => v.n === n), line = [kind.name, ...f].join('|');
    const single = !quiz || (c?.fits?.length === 1 && c.fits[0] === kind.answer(f));
    if (c?.real === true && single) good.push({ kind, f, line });
    else doubtful.push({ kind, f, line, note: String(c?.note || (c ? '答案可能不止一个，或者对不上' : '没有检查到')).replace(/\s+/g, ' ') });
  });
}

const out = t => process.env.GITHUB_OUTPUT && appendFileSync(process.env.GITHUB_OUTPUT, t + '\n');
if (!good.length) { console.log('No new questions passed the checks this time.'); out('count=0'); process.exit(0); }

// New questions start three days from now, which gives you time to look at them.
const start = new Date(Date.now() + 3 * 864e5).toISOString().slice(0, 10);
writeFileSync('questions.txt', file.trimEnd() + `\n\n== ${start}\n` + good.map(g => g.line).join('\n') + '\n');

const tally = KINDS.map(k => [k, good.filter(g => g.kind === k)]).filter(x => x[1].length);
const summary = tally.map(([k, g]) => `${k.name} ${g.length}${k.unit}`).join('、');
const safe = t => t.replace(/[<>@`]/g, '');
writeFileSync(REPORT, `Please look through these questions, then:

- **Accept:** click **Merge pull request**, then **Confirm merge**.
- **Remove or fix one first:** open **Files changed**, click **…** beside questions.txt, choose **Edit file**, delete or correct that line, and commit.
- **Reject all:** click **Close pull request**.

They start on ${start}, or when you merge if that is later. The correct answer is in bold.

${tally.map(([k, g]) => `## ${k.name}（${g.length}${k.unit}）\n\n${g.map(x => '1. ' + safe(k.show(x.f))).join('\n')}`).join('\n\n')}
${doubtful.length ? `\n## Left out because the check was unsure (${doubtful.length})\n\nThese will **not** be added. If you know one is right, copy its line into questions.txt.\n\n${doubtful.map(d => `- \`${safe(d.line)}\`\n  ${safe(d.note)}`).join('\n')}\n` : ''}`.slice(0, 60000));
out(`count=${good.length}`);
out(`title=New questions to check: ${summary}`);
console.log(`Added ${good.length}, left out ${doubtful.length}.`);
