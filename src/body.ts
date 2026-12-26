import zlib from 'node:zlib';

const DECODERS: Record<string, ((body: Buffer) => Buffer) | undefined> = {
  gzip: zlib.gunzipSync,
  'x-gzip': zlib.gunzipSync,
  br: zlib.brotliDecompressSync,
  zstd: zlib.zstdDecompressSync,
  // "deflate" is meant to be zlib-wrapped, but some servers send it raw
  deflate: (body) => {
    try {
      return zlib.inflateSync(body);
    } catch {
      return zlib.inflateRawSync(body);
    }
  },
};

/**
 * Undo a Content-Encoding so the body can be read. The client still receives the
 * original bytes. A body that cannot be decoded is returned unchanged.
 */
export function decodeContent(body: Buffer, encoding?: string | string[]): Buffer {
  const applied = String(encoding ?? '').toLowerCase().split(',').map((e) => e.trim());
  try {
    return applied.filter(Boolean).reverse().reduce((data, name) => {
      if (name === 'identity') return data;
      const decode = DECODERS[name];
      if (!decode) throw new Error(`unsupported encoding: ${name}`);
      return decode(data);
    }, body);
  } catch {
    return body;
  }
}
