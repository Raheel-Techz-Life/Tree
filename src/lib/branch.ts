import { assignGenerations, buildIndex, type Index } from './layout';
import { fullName, type Graph, type Person } from './types';

/* ------------------------------------------------------------------ *
 * Branches
 *
 * A branch is one ancestor's family: that person, everyone descended from
 * them, and the people those descendants married or had children with.
 * It is how one shared tree that holds several families (grandfather X's,
 * grandfather Y's, ...) is looked at — or exported — one family at a time.
 *
 * Deliberately left out: the root's own parents and siblings, and the
 * parents/siblings of anyone who married in. Those belong to other branches.
 * ------------------------------------------------------------------ */

/** Everyone descended from `rootId`, the root included. */
export function descendantsOf(ix: Index, rootId: string): Set<string> {
  const out = new Set<string>();
  if (!ix.persons.has(rootId)) return out;
  const stack = [rootId];
  while (stack.length) {
    const cur = stack.pop()!;
    if (out.has(cur)) continue;
    out.add(cur);
    for (const k of ix.childrenOf.get(cur) ?? []) if (!out.has(k)) stack.push(k);
  }
  return out;
}

/** The part of `g` that belongs to `rootId`'s family. */
export function branchGraph(g: Graph, ix: Index, rootId: string): Graph {
  const blood = descendantsOf(ix, rootId);
  if (!blood.size) return { persons: [], unions: [], edges: [] };

  const keep = new Set(blood);
  for (const id of blood) {
    // spouses and partners of anyone in the family
    for (const u of ix.unionsOf.get(id) ?? []) {
      const other = u.partner_a === id ? u.partner_b : u.partner_a;
      if (other) keep.add(other);
    }
    // the other parent of a descendant, even without a recorded union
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

export type BranchOption = {
  rootId: string;
  label: string;        // "Abdul & Salma Hosmani"
  gen: number;          // 0 = oldest generation in the tree
  size: number;         // people in the branch, married-in included
  descendants: number;  // descendants, root excluded
};

/** Couple label for a branch root: the root and whoever they had children with. */
export function branchLabel(ix: Index, rootId: string): string {
  const root = ix.persons.get(rootId);
  if (!root) return 'Unknown';
  const kids = ix.childrenOf.get(rootId) ?? [];
  const coParents: Person[] = [];
  const seen = new Set<string>();
  const add = (id: string | null | undefined) => {
    if (!id || id === rootId || seen.has(id)) return;
    const p = ix.persons.get(id);
    if (p) { seen.add(id); coParents.push(p); }
  };
  for (const k of kids) for (const p of ix.parentsOf.get(k) ?? []) add(p);
  if (!coParents.length) {
    for (const u of ix.unionsOf.get(rootId) ?? []) add(u.partner_a === rootId ? u.partner_b : u.partner_a);
  }
  if (!coParents.length) return fullName(root);

  const names = [root, ...coParents];
  const fam = root.family_name?.trim();
  if (fam && names.every((p) => p.family_name?.trim() === fam)) {
    return `${names.map((p) => p.given_name.trim() || 'Unnamed').join(' & ')} ${fam}`;
  }
  return names.map(fullName).join(' & ');
}

/**
 * Every family in the tree that has children, one entry per couple, oldest
 * generation first. Of a couple, the partner born into the tree is used as
 * the root, so the branch hangs off the right side of the marriage.
 */
export function branchOptions(g: Graph, ix: Index = buildIndex(g)): BranchOption[] {
  const gen = assignGenerations(ix, g);
  const out: BranchOption[] = [];
  const listed = new Set<string>();

  const parentsFirst = g.persons
    .filter((p) => (ix.childrenOf.get(p.id) ?? []).length > 0)
    .sort((a, b) => {
      // blood relatives before married-in partners, then oldest generation, then birth order
      const ia = (ix.parentsOf.get(a.id) ?? []).length ? 0 : 1;
      const ib = (ix.parentsOf.get(b.id) ?? []).length ? 0 : 1;
      const ga = gen.get(a.id) ?? 0, gb = gen.get(b.id) ?? 0;
      if (ga !== gb) return ga - gb;
      if (ia !== ib) return ia - ib;
      return (ix.order.get(a.id) ?? 0) - (ix.order.get(b.id) ?? 0);
    });

  for (const p of parentsFirst) {
    // Skip a parent whose every child is already reached through the other
    // parent: that is the same family seen from the other side of the marriage.
    const kids = ix.childrenOf.get(p.id) ?? [];
    const dup = kids.every((k) =>
      (ix.parentsOf.get(k) ?? []).some((q) => q !== p.id && listed.has(q)));
    if (dup) continue;
    listed.add(p.id);

    const blood = descendantsOf(ix, p.id);
    const sub = branchGraph(g, ix, p.id);
    out.push({
      rootId: p.id,
      label: branchLabel(ix, p.id),
      gen: gen.get(p.id) ?? 0,
      size: sub.persons.length,
      descendants: blood.size - 1,
    });
  }

  // re-number generations so the oldest listed one is "generation 1"
  const minGen = out.length ? Math.min(...out.map((o) => o.gen)) : 0;
  out.forEach((o) => { o.gen -= minGen; });
  return out;
}
