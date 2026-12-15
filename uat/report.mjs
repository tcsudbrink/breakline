// Puts the night's passes into one GitHub issue (GitHub emails it to the repo owner). One issue a night: the earlier one is closed.
import fs from 'node:fs';
const repo = process.env.GITHUB_REPOSITORY, H = { authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json', 'user-agent': 'uat' };
const gh = async (m, p, b) => { const r = await fetch(`https://api.github.com/repos/${repo}${p}`, { method: m, headers: H, body: b && JSON.stringify(b) }); if (!r.ok) throw new Error(`${m} ${p} ${r.status} ${await r.text()}`); return r.json(); };
const dirs = fs.existsSync('results') ? fs.readdirSync('results') : [], md = [], js = [];
for (const d of dirs) for (const f of fs.readdirSync(`results/${d}`)) { if (f.endsWith('.md')) md.push(fs.readFileSync(`results/${d}/${f}`, 'utf8')); if (f.endsWith('.json')) js.push(JSON.parse(fs.readFileSync(`results/${d}/${f}`))); }
const want = (process.env.WANT || 'full phone picks feel arrive').split(' '), gone = want.filter((m) => !js.some((j) => j.mode === m && j.finished));
const n = js.reduce((a, j) => a + j.problems.filter((p) => p.level === 'fix').length, 0) + gone.length;
const day = new Date().toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }), hour = new Date().toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric' });
const title = `Overnight test ${day}, ${hour}: ${n ? `${n} to look at` : 'all clear'}`, run = `https://github.com/${repo}/actions/runs/${process.env.GITHUB_RUN_ID}`;
const body = [gone.length ? `**Did not finish:** ${gone.join(', ')}` : '', ...md, `Screenshots and full results: ${run}`].filter(Boolean).join('\n\n').slice(0, 60000);
console.log(title, '\n', body);
for (const i of (await gh('GET', '/issues?state=open&per_page=50')).filter((x) => x.title.startsWith('Overnight test') && !x.pull_request)) await gh('PATCH', `/issues/${i.number}`, { state: 'closed' });
const i = await gh('POST', '/issues', { title, body });
if (!n) await gh('PATCH', `/issues/${i.number}`, { state: 'closed' });
