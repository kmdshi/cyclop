import { MAX_BODY_BYTES, MAX_DECOMPRESSED_BYTES } from '../config';
import { HttpError } from '../errors';

export async function readLimited(
  stream: ReadableStream<Uint8Array> | null,
  limit: number,
): Promise<Uint8Array> {
  if (!stream) return new Uint8Array(0);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      throw new HttpError(413, 'payload_too_large', `Body exceeds ${limit} bytes`);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

function streamOf(data: Uint8Array): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(ctrl) {
      ctrl.enqueue(data);
      ctrl.close();
    },
  });
}

async function inflate(data: Uint8Array, format: 'gzip' | 'deflate' | 'deflate-raw'): Promise<Uint8Array> {
  const ds = new DecompressionStream(format) as unknown as ReadableWritablePair<Uint8Array, Uint8Array>;
  return readLimited(streamOf(data).pipeThrough(ds), MAX_DECOMPRESSED_BYTES);
}

export async function decompress(data: Uint8Array, encoding: string | null | undefined): Promise<Uint8Array> {
  const enc = (encoding ?? '').trim().toLowerCase();
  if (!enc || enc === 'identity') return data;
  if (enc !== 'gzip' && enc !== 'x-gzip' && enc !== 'deflate') {
    throw new HttpError(415, 'unsupported_encoding', `Content-Encoding "${enc}" is not supported (use gzip or deflate)`);
  }
  const formats: Array<'gzip' | 'deflate' | 'deflate-raw'> = enc === 'deflate' ? ['deflate', 'deflate-raw'] : ['gzip'];
  for (const f of formats) {
    try {
      return await inflate(data, f);
    } catch (e) {
      if (e instanceof HttpError) throw e;
    }
  }
  // The platform may have decompressed the body already.
  if (data.length > 0 && data[0] === 0x7b /* { */) return data;
  throw new HttpError(400, 'bad_encoding', 'Failed to decompress body');
}

export async function readBody(req: Request): Promise<Uint8Array> {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > MAX_BODY_BYTES) throw new HttpError(413, 'payload_too_large', `Body exceeds ${MAX_BODY_BYTES} bytes`);
  const raw = await readLimited(req.body, MAX_BODY_BYTES);
  return decompress(raw, req.headers.get('content-encoding'));
}
