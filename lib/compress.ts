import zlib from "zlib";
import { promisify } from "util";

const brotliAsync = promisify(zlib.brotliCompress);
const gzipAsync = promisify(zlib.gzip);

const MIN_COMPRESS_BYTES = 1024;

export type ContentEncoding = "br" | "gzip";

export function negotiateEncoding(req?: Request | null): ContentEncoding | null {
  const accept = (req?.headers.get("accept-encoding") ?? "").toLowerCase();
  if (!accept) return null;
  if (/\bbr\b/.test(accept)) return "br";
  if (/\bgzip\b/.test(accept)) return "gzip";
  return null;
}

export function isCompressibleType(contentType: string | null): boolean {
  if (!contentType) return false;
  return /^(application\/(json|javascript|xml|ld\+json)|text\/(plain|csv|html|css|xml)|image\/svg\+xml)\b/i.test(
    contentType.trim()
  );
}

export async function compressBuffer(data: Buffer, encoding: ContentEncoding): Promise<Buffer> {
  if (encoding === "br") {
    return brotliAsync(data, {
      params: {
        [zlib.constants.BROTLI_PARAM_MODE]: zlib.constants.BROTLI_MODE_TEXT,
        [zlib.constants.BROTLI_PARAM_QUALITY]: 4,
      },
    });
  }
  return gzipAsync(data, { level: 6 });
}

function appendVaryAcceptEncoding(headers: Headers) {
  const existing = headers.get("Vary");
  if (!existing) {
    headers.set("Vary", "Accept-Encoding");
    return;
  }
  if (!existing.toLowerCase().includes("accept-encoding")) {
    headers.set("Vary", `${existing}, Accept-Encoding`);
  }
}

export async function withCompression(req: Request, res: Response): Promise<Response> {
  if (res.status === 204 || res.status === 304) return res;
  if (res.headers.has("Content-Encoding")) return res;
  if (!isCompressibleType(res.headers.get("Content-Type"))) return res;

  const encoding = negotiateEncoding(req);
  if (!encoding) return res;

  const raw = Buffer.from(await res.arrayBuffer());
  if (raw.byteLength < MIN_COMPRESS_BYTES) {
    const headers = new Headers(res.headers);
    appendVaryAcceptEncoding(headers);
    return new Response(raw, { status: res.status, statusText: res.statusText, headers });
  }

  const compressed = await compressBuffer(raw, encoding);
  const headers = new Headers(res.headers);
  appendVaryAcceptEncoding(headers);
  if (compressed.byteLength >= raw.byteLength) {
    return new Response(raw, { status: res.status, statusText: res.statusText, headers });
  }

  headers.set("Content-Encoding", encoding);
  headers.delete("Content-Length");
  return new Response(new Uint8Array(compressed), {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}
