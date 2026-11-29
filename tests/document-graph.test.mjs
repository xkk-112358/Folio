import test from 'node:test';
import assert from 'node:assert/strict';
import { graphEvidence, validateGraph } from '../document-graph.mjs';

const pageSet = new Set([1, 3]);
const valid = { title: 'Study', nodes: [
  { id: 'root', parentId: null, label: 'Study', summary: '', page: null },
  { id: 'method', parentId: 'root', label: 'Method', summary: 'Randomized study', page: 3 },
] };

test('validates connected, bounded trees and allowed citations', () => {
  assert.deepEqual(validateGraph(valid, pageSet), valid);
  for (const invalid of [
    { ...valid, nodes: [...valid.nodes, { ...valid.nodes[1] }] },
    { ...valid, nodes: [{ ...valid.nodes[0], parentId: 'method' }, valid.nodes[1]] },
    { ...valid, nodes: [valid.nodes[0], { ...valid.nodes[1], page: 2 }] },
    { ...valid, nodes: [valid.nodes[0], { ...valid.nodes[1], parentId: 'missing' }] },
    { ...valid, nodes: [valid.nodes[0], { ...valid.nodes[1], summary: 'x'.repeat(1201) }] },
  ]) assert.throws(() => validateGraph(invalid, pageSet));
});

test('rejects disconnected nodes and excessive depth', () => {
  assert.throws(() => validateGraph({ ...valid, nodes: [valid.nodes[0], { ...valid.nodes[1], parentId: null }] }, pageSet));
  const nodes = Array.from({ length: 9 }, (_, i) => ({ id: `n${i}`, parentId: i ? `n${i - 1}` : null, label: 'n', summary: '', page: null }));
  assert.throws(() => validateGraph({ title: 'deep', nodes }, pageSet));
});

test('evidence preserves sent pages and reports context truncation', () => {
  const result = graphEvidence([{ page: 1, text: 'first' }, { page: 3, text: 'second' }]);
  assert.deepEqual([...result.pages], [1, 3]);
  assert.equal(result.truncated, false);
  const clipped = graphEvidence([{ page: 1, text: 'x'.repeat(25000) }]);
  assert.equal(clipped.truncated, true);
  assert.equal(clipped.evidence[0].text.length, 24000);
});
