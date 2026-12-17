/*
 * Split one exported tree into a file per family.
 *
 *   npx tsx scripts/split-families.ts <export.json> [out-dir] [--all]
 *
 * Writes <out-dir>/<Family>.json for every family (each can be imported
 * into its own tree with the app's Import button) and <out-dir>/index.html,
 * an overview with a drawing of every family. Families follow the same
 * rule as the app's family picker: a daughter who married out is shown,
 * her children go to her husband's family. --all keeps her children too.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'fs';
import { basename, join } from 'path';
import { buildIndex, layoutGraph, NODE_H, NODE_W } from '../src/lib/layout';
import { branchGraph, branchOptions, type BranchMode } from '../src/lib/branch';
import type { Graph } from '../src/lib/types';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const mode: BranchMode = process.argv.includes('--all') ? 'all' : 'line';
const src = args[0];
if (!src) { console.error('usage: tsx scripts/split-families.ts <export.json> [out-dir] [--all]'); process.exit(2); }
const outDir = args[1] ?? src.replace(/\.json$/i, '') + '-families';
mkdirSync(outDir, { recursive: true });

const raw = JSON.parse(readFileSync(src, 'utf8')) as Graph & { tree?: string };
const g: Graph = { persons: raw.persons, unions: raw.unions ?? [], edges: raw.edges ?? [] };
const ix = buildIndex(g);
const treeName = raw.tree ?? basename(src, '.json');
const opts = branchOptions(g, ix);

const esc = (s: string) => s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' }[c]!));
const SEX: Record<string, string> = { m: '#3d7fd6', f: '#c0569a', o: '#7a5cc4', u: '#8a939d' };
const used = new Set<string>();
const fileName = (title: string, couple: string) => {
  let base = (title.includes(couple) ? title : `${title} - ${couple}`).replace(/[^\p{L}\p{N} &(),-]+/gu, '').replace(/\s+/g, ' ').trim();
  let name = base, i = 2;
  while (used.has(name.toLowerCase())) name = `${base} ${i++}`;
  used.add(name.toLowerCase());
  return name;
};

function drawing(sub: Graph, headId: string): { svg: string; problems: string[] } {
  const L = layoutGraph(sub);
  const problems: string[] = [];
  for (let i = 0; i < L.nodes.length; i++) for (let j = i + 1; j < L.nodes.length; j++) {
    const a = L.nodes[i], b = L.nodes[j];
    if (Math.abs(a.x - b.x) < NODE_W - 1 && Math.abs(a.y - b.y) < NODE_H - 1) problems.push(`overlap ${a.person.given_name}/${b.person.given_name}`);
  }
  if (L.nodes.length !== sub.persons.length) problems.push(`${sub.persons.length - L.nodes.length} not drawn`);
  const parts: string[] = [];
  for (const d of L.descentLinks) {
    if (!d.children.length) continue;
    const xs = d.children.map((c) => c.x);
    parts.push(`<path d="M ${d.originX} ${d.originY} V ${d.busY} M ${Math.min(d.originX, ...xs)} ${d.busY} H ${Math.max(d.originX, ...xs)}" class="ln"/>`);
    for (const c of d.children) parts.push(`<path d="M ${c.x} ${d.busY} V ${c.y}" class="ln"/>`);
  }
  for (const s of L.spouseLinks) parts.push(`<line x1="${s.x1}" y1="${s.y}" x2="${s.x2}" y2="${s.y}" class="ln sp"/>`);
  for (const nd of L.nodes) {
    const p = nd.person;
    const head = nd.id === headId;
    parts.push(
      `<g transform="translate(${nd.x},${nd.y})"><title>${esc(`${p.given_name} ${p.family_name}`.trim())}</title>` +
      `<rect width="${NODE_W}" height="${NODE_H}" rx="10" class="card${head ? ' head' : ''}"${p.living ? '' : ' stroke-dasharray="6 4"'}/>` +
      `<rect width="5" height="${NODE_H}" fill="${SEX[p.sex] ?? SEX.u}"/>` +
      `<text x="16" y="32" class="nm">${esc(p.given_name || '—')}${p.living ? '' : ' †'}</text>` +
      `<text x="16" y="52" class="fm">${esc(p.family_name || '')}</text>` +
      (p.birth_date ? `<text x="16" y="67" class="fm">${esc(p.birth_date)}</text>` : '') +
      `</g>`);
  }
  return {
    svg: `<svg viewBox="${L.minX} ${L.minY} ${L.width} ${L.height}" width="${Math.round(L.width)}" height="${Math.round(L.height)}">${parts.join('')}</svg>`,
    problems,
  };
}

const sections: string[] = [];
const rows: string[] = [];
let problemCount = 0;
for (const o of opts) {
  const sub = branchGraph(g, ix, o.rootId, mode);
  const name = fileName(o.title, o.couple);
  writeFileSync(join(outDir, `${name}.json`), JSON.stringify({
    version: 1, tree: `${treeName} - ${name}`, exported_at: new Date().toISOString(),
    family: { title: o.title, head: o.couple, mode }, ...sub,
  }, null, 2));
  const { svg, problems } = drawing(sub, o.rootId);
  problemCount += problems.length;
  const id = `f${rows.length}`;
  rows.push(`<tr><td>${o.gen + 1}</td><td><a href="#${id}">${esc(o.title)}</a></td><td>${esc(o.title.includes(o.couple) ? '' : o.couple)}</td><td class="n">${sub.persons.length}</td><td><a href="${esc(encodeURIComponent(name))}.json">${esc(name)}.json</a></td></tr>`);
  sections.push(`<section id="${id}"><h2>${esc(o.title)} <small>${esc(o.title.includes(o.couple) ? '' : o.couple)} · ${sub.persons.length} people</small></h2>` +
    (problems.length ? `<p class="warn">${esc(problems.join('; '))}</p>` : '') +
    `<div class="scroll">${svg}</div></section>`);
  console.log(`${String(sub.persons.length).padStart(4)}  ${name}${problems.length ? '   !! ' + problems.join('; ') : ''}`);
}

const everyone = new Set(opts.flatMap((o) => branchGraph(g, ix, o.rootId, mode).persons.map((p) => p.id)));
const left = g.persons.filter((p) => !everyone.has(p.id));

writeFileSync(join(outDir, 'index.html'), `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(treeName)} — families</title>
<style>
body{font:14px/1.45 system-ui,sans-serif;margin:0;padding:24px;background:#f6f7f9;color:#16202b}
h1{margin:0 0 4px;font-size:22px} .sub{color:#6b7784;margin:0 0 18px}
table{border-collapse:collapse;background:#fff;border:1px solid #e2e6ea;margin-bottom:28px}
td,th{padding:6px 12px;border-bottom:1px solid #e2e6ea;text-align:left} th{font-size:12px;color:#6b7784}
.n{text-align:right;font-variant-numeric:tabular-nums}
section{background:#fff;border:1px solid #e2e6ea;border-radius:10px;padding:14px 16px;margin-bottom:22px}
h2{margin:0 0 10px;font-size:17px} h2 small{font-weight:400;color:#6b7784;font-size:13px}
.scroll{overflow:auto;max-height:80vh} svg{display:block}
.ln{stroke:#c9d0d8;stroke-width:1.6;fill:none} .sp{stroke-width:2}
.card{fill:#fff;stroke:#c9d0d8} .card.head{stroke:#2f6fd0;stroke-width:2.5}
.nm{font-size:13px;font-weight:650} .fm{font-size:11px;fill:#6b7784} .warn{color:#c0392b}
</style></head><body>
<h1>${esc(treeName)}: ${opts.length} families</h1>
<p class="sub">${g.persons.length} people in the whole tree.
${mode === 'line' ? 'A daughter who married out is shown in her parents&rsquo; family; her children are in her husband&rsquo;s family.' : 'Every descendant is included, through sons and daughters.'}
The head of each family has a blue outline.${left.length ? ` Not in any family: ${esc(left.map((p) => `${p.given_name} ${p.family_name}`.trim()).join(', '))}.` : ''}</p>
<table><tr><th>Gen</th><th>Family</th><th>Head</th><th>People</th><th>File</th></tr>${rows.join('')}</table>
${sections.join('\n')}
</body></html>`);

console.log(`\n${opts.length} families written to ${outDir}`);
console.log(left.length ? `not in any family: ${left.length}` : 'everyone is in at least one family');
if (problemCount) { console.log(`${problemCount} drawing problems`); process.exit(1); }
