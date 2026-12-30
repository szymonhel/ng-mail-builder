import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyOperations, BLOCK_DEFAULTS, buildRow, newDoc, patchNamed, undefinedTokens, type Container } from '../src/doc.ts';

const container: Container = {
  id: 'c', name: 'C', settings: null, savedColors: [], buttonDefaults: { bg: '#112233', color: '#ffffff', borderRadius: 9 },
  globalData: [{ id: 'g', name: 'company', value: 'Acme' }], fromName: null, fromEmail: null,
};
const sample = () => newDoc([
  buildRow({ columns: [{ blocks: [{ type: 'heading', props: { text: 'Hi {{name}} from {{company}}' } }, { type: 'button', props: { label: 'Go' , href: 'https://x.test' } }] }] }, container.buttonDefaults),
  buildRow({ columns: [{ blocks: [{ type: 'text', props: { html: '<p>Two</p>' } }] }] }, null),
], container);

test('new buttons take the container button defaults', () => {
  assert.equal(sample().rows[0].columns[0].blocks[1].props.bg, '#112233');
  assert.equal(BLOCK_DEFAULTS.button.bg, '#1a73e8');
});

test('updates merge props and leave the source untouched', () => {
  const doc = sample();
  const block = doc.rows[0].columns[0].blocks[0];
  const { doc: next } = applyOperations(doc, [{ op: 'update_block', blockId: block.id, props: { color: '#ff0000' } }], null);
  assert.equal(next.rows[0].columns[0].blocks[0].props.color, '#ff0000');
  assert.equal(next.rows[0].columns[0].blocks[0].props.text, block.props.text);
  assert.equal(block.props.color, '#222222');
});

test('rows and blocks move and disappear', () => {
  const doc = sample();
  const [a, b] = doc.rows;
  const { doc: next } = applyOperations(doc, [
    { op: 'move_row', rowId: b.id, index: 0 },
    { op: 'move_block', blockId: a.columns[0].blocks[1].id, columnId: b.columns[0].id, index: 0 },
    { op: 'remove_row', rowId: a.id },
  ], null);
  assert.deepEqual(next.rows.map(r => r.id), [b.id]);
  assert.deepEqual(next.rows[0].columns[0].blocks.map(x => x.type), ['button', 'text']);
});

test('bad input is refused with a useful message', () => {
  const doc = sample();
  const blockId = doc.rows[0].columns[0].blocks[0].id;
  const update = (props: Record<string, unknown>) => () => applyOperations(doc, [{ op: 'update_block', blockId, props }], null);
  assert.throws(update({ colour: '#fff' }), /colour/);
  assert.throws(update({ color: 'red" onclick="' }), /hex color/);
  assert.throws(() => applyOperations(doc, [{ op: 'remove_row', rowId: 'nope' }], null), /No row with id "nope"/);
  assert.throws(() => buildRow({ columns: [{ blocks: [{ type: 'image', props: {} }] }] }, null), /needs: src/);
});

test('tokens and named lists', () => {
  const doc = sample();
  assert.deepEqual(undefinedTokens(doc, container), ['name']);
  doc.variables = patchNamed(doc.variables, [{ name: 'name', defaultValue: 'you' }], []);
  assert.deepEqual(undefinedTokens(doc, container), []);
  const again = patchNamed(doc.variables, [{ name: 'name', defaultValue: 'x' }], []);
  assert.equal(again[0].id, doc.variables[0].id);
  assert.throws(() => patchNamed(again, [], ['gone']), /Not found: gone/);
});
