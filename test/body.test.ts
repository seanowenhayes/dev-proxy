import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { decodeContent } from '../src/body.js';

const text = Buffer.from('{"hello":"world"}');

test('decodes each supported encoding', () => {
  assert.deepEqual(decodeContent(zlib.gzipSync(text), 'gzip'), text);
  assert.deepEqual(decodeContent(zlib.brotliCompressSync(text), 'br'), text);
  assert.deepEqual(decodeContent(zlib.zstdCompressSync(text), 'zstd'), text);
  assert.deepEqual(decodeContent(zlib.deflateSync(text), 'deflate'), text);
  assert.deepEqual(decodeContent(zlib.deflateRawSync(text), 'deflate'), text);
});

test('undoes several encodings in reverse order', () => {
  const body = zlib.brotliCompressSync(zlib.gzipSync(text));
  assert.deepEqual(decodeContent(body, 'gzip, br'), text);
});

test('leaves a body alone when it cannot be decoded', () => {
  assert.deepEqual(decodeContent(text), text);
  assert.deepEqual(decodeContent(text, 'identity'), text);
  assert.deepEqual(decodeContent(text, 'gzip'), text);
  assert.deepEqual(decodeContent(text, 'made-up'), text);
});
