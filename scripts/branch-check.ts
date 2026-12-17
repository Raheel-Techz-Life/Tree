/* Checks for src/lib/branch.ts: run with  npx tsx scripts/branch-check.ts */
import { buildIndex, layoutGraph } from '../src/lib/layout';
import { branchGraph, branchOptions } from '../src/lib/branch';
import type { Graph, Person, Union, ParentChild } from '../src/lib/types';

let n = 0;
const persons: Person[] = [], unions: Union[] = [], edges: ParentChild[] = [];
const P = (given: string, family: string, birth: string | null = null, sex: Person['sex'] = 'u'): string => {
  const id = `p${++n}`;
  persons.push({ id, tree_id: 't', given_name: given, family_name: family, nickname: null, sex,
    birth_date: birth, birth_place: null, death_date: null, death_place: null, living: true,
    occupation: null, notes: null, photo_url: null, photo_path: null, created_by: null,
    created_at: String(n).padStart(4, '0'), updated_at: '' });
  return id;
};
const M = (a: string, b: string) => unions.push({ id: `u${unions.length}`, tree_id: 't', partner_a: a, partner_b: b,
  kind: 'marriage', status: 'current', start_date: null, end_date: null, notes: null });
const kid = (c: string, ...ps: string[]) => ps.forEach((p) =>
  edges.push({ id: `e${edges.length}`, tree_id: 't', parent_id: p, child_id: c, relation: 'biological' }));

/* Three founding families X, Y, Z joined by marriages, like one combined tree. */
const x = P('Xavier', 'Ahmed', '1900', 'm'), xw = P('Xena', 'Ahmed', '1905', 'f'); M(x, xw);
const y = P('Yusuf', 'Bano', '1902', 'm'), yw = P('Yasmin', 'Bano', '1906', 'f'); M(y, yw);
const z = P('Zaid', 'Khan', '1898', 'm'); // single parent

const x1 = P('Xa', 'Ahmed', '1930', 'm'); kid(x1, x, xw);
const x2 = P('Xb', 'Ahmed', '1932', 'm'); kid(x2, x, xw);
const y1 = P('Ya', 'Bano', '1931', 'f'); kid(y1, y, yw);
const y2 = P('Yb', 'Bano', '1934', 'm'); kid(y2, y, yw);
const z1 = P('Za', 'Khan', '1929', 'f'); kid(z1, z);

M(x1, y1);                                 // X's son marries Y's daughter
const xy = P('XYkid', 'Ahmed', '1960'); kid(xy, x1, y1);
M(y2, z1);                                 // Y's son marries Z's daughter
const yz = P('YZkid', 'Bano', '1962'); kid(yz, y2, z1);
const xbw = P('Outsider', 'Shaikh', '1935', 'f'); M(x2, xbw);
const xbk = P('XbKid', 'Ahmed', '1965'); kid(xbk, x2, xbw);
// the outsider's child from an earlier marriage must NOT appear in X's branch
const exh = P('ExHusband', 'Patel', null, 'm'); M(xbw, exh);
const step = P('StepKid', 'Patel', '1958'); kid(step, xbw, exh);

const g: Graph = { persons, unions, edges };
const ix = buildIndex(g);
const names = (gr: Graph) => gr.persons.map((p) => p.given_name).sort().join(',');

let fails = 0;
const expect = (label: string, got: string, want: string) => {
  if (got !== want) { fails++; console.log(`  FAIL ${label}\n    got  ${got}\n    want ${want}`); }
  else console.log(`  ok   ${label}`);
};

// 'all': every descendant, through sons and daughters
const bx = branchGraph(g, ix, x, 'all');
expect("X's descendants", names(bx), 'Outsider,Xa,Xavier,Xb,XbKid,Xena,XYkid,Ya'.split(',').sort().join(','));
const by = branchGraph(g, ix, y, 'all');
expect("Y's descendants", names(by), 'Ya,Yasmin,Yb,Yusuf,XYkid,Xa,YZkid,Za'.split(',').sort().join(','));

// 'line' (default): a daughter who marries out is shown, her children are not
const ly = branchGraph(g, ix, y);
expect("Y's family line", names(ly), 'Ya,Yasmin,Yb,Yusuf,Xa,YZkid,Za'.split(',').sort().join(','));
const lz = branchGraph(g, ix, z);
expect("Z's family line", names(lz), 'Yb,Za,Zaid'.split(',').sort().join(','));
// ...and from the daughter's own side, her children are shown
expect("Za's own children", names(branchGraph(g, ix, z1)), 'Yb,YZkid,Za'.split(',').sort().join(','));

for (const [lbl, b] of [['X', bx], ['Y', by], ['Y line', ly], ['Z line', lz]] as const) {
  const ids = new Set(b.persons.map((p) => p.id));
  const bad = b.edges.filter((e) => !ids.has(e.parent_id) || !ids.has(e.child_id)).length +
              b.unions.filter((u) => (u.partner_a && !ids.has(u.partner_a)) || (u.partner_b && !ids.has(u.partner_b))).length;
  expect(`${lbl} is self-contained`, String(bad), '0');
  const L = layoutGraph(b);
  expect(`${lbl} lays out everyone`, String(L.nodes.length), String(b.persons.length));
}

// one entry per family; a husband who married in heads his own family
const opts = branchOptions(g, ix);
expect('families listed', opts.map((o) => o.title).sort().join(' | '),
  ['Ahmed family', 'Bano family', 'Khan family', 'Patel family'].sort().join(' | '));
expect('no married-in wives listed', String(opts.some((o) => o.rootId === xw || o.rootId === yw)), 'false');
const everyone = new Set(opts.flatMap((o) => branchGraph(g, ix, o.rootId).persons.map((p) => p.id)));
expect('everyone is in some family', String(persons.length - everyone.size), '0');

console.log(fails ? `${fails} FAILURES` : 'ALL BRANCH CHECKS PASSED');
process.exit(fails ? 1 : 0);
