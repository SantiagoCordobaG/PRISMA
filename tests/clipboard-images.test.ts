import test from 'node:test';
import assert from 'node:assert/strict';
import { imageFilesFromClipboard } from '../lib/clipboard-images.ts';

const photo = (name: string, type = 'image/png') => new File([new Uint8Array([1, 2, 3])], name, { type });

test('usa files cuando trae imágenes, sin duplicar items', () => {
  const png = photo('a.png');
  const itemCalls: string[] = [];
  const data = {
    files: [png] as unknown as FileList,
    items: [{ kind: 'file', type: 'image/png', getAsFile: () => { itemCalls.push('x'); return png; } }],
  };
  assert.deepEqual(imageFilesFromClipboard(data), [png]);
  assert.equal(itemCalls.length, 0);
});

test('ignora texto y archivos que no son imagen', () => {
  const txt = new File(['hola'], 'a.txt', { type: 'text/plain' });
  assert.deepEqual(imageFilesFromClipboard({ files: [txt] as unknown as FileList }), []);
  assert.deepEqual(imageFilesFromClipboard({ files: [] as unknown as FileList, items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }] }), []);
});

test('recurre a items/file cuando files no expone imágenes', () => {
  const jpg = photo('b.jpg', 'image/jpeg');
  const data = {
    files: [] as unknown as FileList,
    items: [
      { kind: 'string', type: 'text/html', getAsFile: () => null },
      { kind: 'file', type: 'image/jpeg', getAsFile: () => jpg },
    ],
  };
  assert.deepEqual(imageFilesFromClipboard(data), [jpg]);
});

test('fallback decide por el MIME real del File aunque el ítem no declare tipo', () => {
  const webp = photo('c.webp', 'image/webp');
  const data = {
    files: [] as unknown as FileList,
    items: [{ kind: 'file', type: '', getAsFile: () => webp }],
  };
  assert.deepEqual(imageFilesFromClipboard(data), [webp]);
});

test('fallback descarta un File que no es imagen', () => {
  const txt = new File(['hola'], 'd.txt', { type: 'text/plain' });
  const data = {
    files: [] as unknown as FileList,
    items: [{ kind: 'file', type: 'image/png', getAsFile: () => txt }],
  };
  assert.deepEqual(imageFilesFromClipboard(data), []);
});

test('sin datos no hay fotos ni excepción', () => {
  assert.deepEqual(imageFilesFromClipboard(null), []);
  assert.deepEqual(imageFilesFromClipboard(undefined), []);
  assert.deepEqual(imageFilesFromClipboard({}), []);
});
