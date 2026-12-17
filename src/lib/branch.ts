import { assignGenerations, buildIndex, type Index } from './layout';
import { fullName, type Graph, type Person } from './types';

/* ------------------------------------------------------------------ *
 * Families
 *
 * One shared tree usually holds several families: great-grandfather's
 * line, the family a daughter married into, grandmother's own parents'
 * family, and so on. These helpers cut out one family at a time.
 *
 * Two ways to cut:
 *
 *  'line' (default) — a family name passes from father to children. A
 *      daughter who marries out is still shown, with her husband, but her
 *      children belong to her husband's family and are left out here.
 *      A woman with no husband recorded keeps her children in her own line.
 *
 *  'all' — the person and every descendant, through sons and daughters.
 *
 * Either way the root's own parents and siblings, and the relatives of
 * anyone who married in, are left out: they belong to other families.
 * ------------------------------------------------------------------ */

export type BranchMode = 'line' | 'all';

/** Partners by union, plus anyone they had a child with. */
function partnersOf(ix: Index, id: string): string[] {
  const out = new Set<string>();
  for (const u of ix.unionsOf.get(id) ?? []) {
    const o = u.partner_a === id ? u.partner_b : u.partner_a;
    if (o && ix.persons.has(o)) out.add(o);
  }
  for (const k of ix.childrenOf.get(id) ?? []) {
    for (const p of ix.parentsOf.get(k) ?? []) if (p !== id) out.add(p);
  }
  return [...out];
}

/**
 * Does this person pass the family on to their children? Men do; women
 * don't. Sex left blank counts as a man unless their partner is a man,
 * so "Farzana (sex not set) married to Abdul Rasheed" still works.
 */
export function carriesLine(ix: Index, id: string): boolean {
  const p = ix.persons.get(id);
  if (!p) return false;
  if (p.sex === 'm') return true;
  if (p.sex === 'f') return false;
  return !partnersOf(ix, id).some((o) => ix.persons.get(o)?.sex === 'm');
}

/** Everyone descended from `rootId`, the root included. */
export function descendantsOf(ix: Index, rootId: string, mode: BranchMode = 'all'): Set<string> {
  const out = new Set<string>();
  if (!ix.persons.has(rootId)) return out;
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    // the root always shows their own children; below that, in 'line' mode,
    // only people who carry the family name pass it on
    if (mode === 'line' && cur !== rootId && !carriesLine(ix, cur)) continue;
    for (const k of ix.childrenOf.get(cur) ?? []) if (!out.has(k)) stack.push(k);
  }
  return out;
}

/** The part of `g` that belongs to `rootId`'s family. */
export function branchGraph(g: Graph, ix: Index, rootId: string, mode: BranchMode = 'line'): Graph {
  const blood = descendantsOf(ix, rootId, mode);
  if (!blood.size) return { persons: [], unions: [], edges: [] };

  const keep = new Set(blood);
  for (const id of blood) {
    // spouses and partners of anyone in the family
    for (const u of ix.unionsOf.get(id) ?? []) {
      const other = u.partner_a === id ? u.partner_b : u.partner_a;
      if (other) keep.add(other);
    }
    // the other parent of a family member, even without a recorded union
    if (id !== rootId) for (const p of ix.parentsOf.get(id) ?? []) keep.add(p);
  }

  return {
    persons: g.persons.filter((p) => keep.has(p.id)),
    // a child edge counts only if it points into the family itself, so a
    // married-in spouse's children from another marriage stay out
    edges: g.edges.filter((e) => blood.has(e.child_id) && keep.has(e.parent_id)),
    unions: g.unions.filter((u) => {
      const a = u.partner_a, b = u.partner_b;
      if (!a && !b) return false;
      return (!a || keep.has(a)) && (!b || keep.has(b)) && (blood.has(a ?? '') || blood.has(b ?? ''));
    }),
  };
}

/* ------------------------------------------------------------------ *
 * Naming
 * ------------------------------------------------------------------ */

/** "----", "..", "unknown" and blanks are placeholders, not names. */
const meaningful = (s: string | null | undefined) => {
  const t = (s ?? '').trim();
  return /\p{L}/u.test(t) && !/^unknown$/i.test(t);
};

const givenOrFull = (p: Person, fam: string | null) =>
  fam && p.family_name?.trim() === fam && meaningful(p.given_name) ? p.given_name.trim() : fullName(p);

/** The surname the family goes by: what its sons are called, else the head's own. */
export function familySurname(ix: Index, rootId: string): string | null {
  const blood = descendantsOf(ix, rootId, 'line');
  const counts = new Map<string, number>();
  for (const id of blood) {
    if (id === rootId || !carriesLine(ix, id)) continue;
    const f = ix.persons.get(id)?.family_name?.trim();
    if (meaningful(f)) counts.set(f!, (counts.get(f!) ?? 0) + 1);
  }
  const best = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (best) return best;
  const own = ix.persons.get(rootId)?.family_name?.trim();
  return meaningful(own) ? own! : null;
}

/** "Abdul Munaf & Fatima Bi Kusugal": the head and whoever they had children with. */
export function coupleLabel(ix: Index, rootId: string): string {
  const root = ix.persons.get(rootId);
  if (!root) return 'Unknown';
  const all = [root, ...partnersOf(ix, rootId).map((id) => ix.persons.get(id)!).filter(Boolean)];
  const named = all.filter((p) => meaningful(p.given_name) || meaningful(p.family_name));
  if (!named.length) {
    // nobody in the couple has a name yet: describe them by their children
    const kids = (ix.childrenOf.get(rootId) ?? [])
      .map((k) => ix.persons.get(k)!)
      .filter((p) => p && meaningful(p.given_name))
      .map((p) => p.given_name.trim());
    if (!kids.length) return 'Unnamed couple';
    const list = kids.length > 1 ? `${kids.slice(0, -1).join(', ')} & ${kids.at(-1)}` : kids[0];
    return `Parents of ${list}`;
  }
  const fam = root.family_name?.trim();
  const sameFam = meaningful(fam) && named.every((p) => p.family_name?.trim() === fam);
  if (sameFam) {
    const given = named.filter((p) => meaningful(p.given_name)).map((p) => givenOrFull(p, fam!));
    return given.length ? `${given.join(' & ')} ${fam}` : `${fam} (first names not entered)`;
  }
  return named.map(fullName).join(' & ');
}

/** "Kusugal family", or a description when the family has no surname. */
export function familyTitle(ix: Index, rootId: string): string {
  const s = familySurname(ix, rootId);
  if (s) return `${s} family`;
  const c = coupleLabel(ix, rootId);
  return c.startsWith('Parents of ') ? c : `Family of ${c}`;
}

/* ------------------------------------------------------------------ *
 * The list of families in a tree
 * ------------------------------------------------------------------ */

export type BranchOption = {
  rootId: string;
  title: string;        // "Kusugal family"
  couple: string;       // "Abdul Munaf & Fatima Bi Kusugal"
  gen: number;          // 0 = oldest generation listed
  size: number;         // people shown, married-in included
};

/**
 * Who starts a family of their own:
 *  - a man (or blank-sex person) with children and no parents in the tree:
 *    a founder, or a husband who married in;
 *  - a woman with children that no man in the tree is father to: she heads
 *    her own family (e.g. a widow whose husband was never entered).
 * A man with parents in the tree just continues his father's family.
 */
export function familyHeads(g: Graph, ix: Index = buildIndex(g)): string[] {
  const heads: string[] = [];
  const claimed = new Set<string>(); // children already placed under a head
  const gen = assignGenerations(ix, g);
  const byAge = [...g.persons].sort((a, b) =>
    ((gen.get(a.id) ?? 0) - (gen.get(b.id) ?? 0)) ||
    (Number(!carriesLine(ix, a.id)) - Number(!carriesLine(ix, b.id))) ||
    ((ix.order.get(a.id) ?? 0) - (ix.order.get(b.id) ?? 0)));

  for (const p of byAge) {
    const kids = ix.childrenOf.get(p.id) ?? [];
    if (!kids.length) continue;
    if (carriesLine(ix, p.id)) {
      // continues their parents' family unless nobody above carries them
      const parents = ix.parentsOf.get(p.id) ?? [];
      if (parents.length) continue;
      if (kids.every((k) => claimed.has(k))) continue; // the other half of a couple
      heads.push(p.id);
    } else {
      // a woman heads a family only for children with no father in the tree
      const fatherless = kids.filter((k) =>
        !(ix.parentsOf.get(k) ?? []).some((q) => q !== p.id && carriesLine(ix, q)));
      if (!fatherless.length || fatherless.every((k) => claimed.has(k))) continue;
      heads.push(p.id);
    }
    kids.forEach((k) => claimed.add(k));
  }
  return heads;
}

export function branchOptions(g: Graph, ix: Index = buildIndex(g)): BranchOption[] {
  const gen = assignGenerations(ix, g);
  const out = familyHeads(g, ix).map((id) => ({
    rootId: id,
    title: familyTitle(ix, id),
    couple: coupleLabel(ix, id),
    gen: gen.get(id) ?? 0,
    size: branchGraph(g, ix, id, 'line').persons.length,
  }));
  const minGen = out.length ? Math.min(...out.map((o) => o.gen)) : 0;
  out.forEach((o) => { o.gen -= minGen; });
  return out.sort((a, b) => a.gen - b.gen || a.title.localeCompare(b.title));
}
