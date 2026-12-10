import { createReadStream, createWriteStream } from "node:fs";
import { once } from "node:events";
import { createGunzip, createGzip } from "node:zlib";

/**
 * Minimal tar (ustar) writer / reader for the data packages: regular files only, names under 100 bytes, read and
 * written as a stream so a multi-gigabyte package never sits in memory. Standard `tar -tzf` can list the result.
 */
const BLOCK = 512;

function header(name: string, size: number): Buffer {
  const n = Buffer.from(name, "utf8");
  if (n.length > 100) throw new Error(`tar: name too long (${name})`);
  const h = Buffer.alloc(BLOCK);
  n.copy(h, 0);
  h.write("0000644\0", 100, "ascii"); // mode
  h.write("0000000\0", 108, "ascii"); // uid
  h.write("0000000\0", 116, "ascii"); // gid
  h.write(size.toString(8).padStart(11, "0") + "\0", 124, "ascii");
  h.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, "0") + "\0", 136, "ascii");
  h.write("        ", 148, "ascii"); // checksum placeholder
  h.write("0", 156, "ascii"); // regular file
  h.write("ustar\0", 257, "ascii");
  h.write("00", 263, "ascii");
  let sum = 0;
  for (const b of h) sum += b;
  h.write(sum.toString(8).padStart(6, "0") + "\0 ", 148, "ascii");
  return h;
}

export type TarWriter = { add(name: string, data: Buffer): Promise<void>; close(): Promise<void> };

/** Write a .tar.gz; entries are appended in call order. */
export function tarWriter(file: string): TarWriter {
  // Level 1: photos and PDFs barely compress, the JSON lines do; speed matters more than the last percent.
  const gz = createGzip({ level: 1 });
  const out = createWriteStream(file);
  gz.pipe(out);
  const failed = new Promise<never>((_, reject) => {
    gz.on("error", reject);
    out.on("error", reject);
  });
  failed.catch(() => {});
  const write = async (b: Buffer) => {
    if (!gz.write(b)) await Promise.race([once(gz, "drain"), failed]);
  };
  return {
    async add(name, data) {
      await write(header(name, data.length));
      await write(data);
      const pad = (BLOCK - (data.length % BLOCK)) % BLOCK;
      if (pad) await write(Buffer.alloc(pad));
    },
    async close() {
      await write(Buffer.alloc(BLOCK * 2));
      gz.end();
      await Promise.race([once(out, "close"), failed]);
    },
  };
}

export type TarEntry = { name: string; size: number; /** The entry's bytes; call at most once, before asking for the next entry. */ read(): Promise<Buffer> };

/** Read a .tar.gz entry by entry, in file order. An entry that is not `read()` is skipped. */
export async function* tarEntries(file: string): AsyncGenerator<TarEntry> {
  const src = createReadStream(file).pipe(createGunzip());
  const it = src[Symbol.asyncIterator]() as AsyncIterator<Buffer>;
  let chunks: Buffer[] = [];
  let have = 0;
  /** Exactly `n` bytes, or null at a clean end of stream. */
  const take = async (n: number): Promise<Buffer | null> => {
    while (have < n) {
      const r = await it.next();
      if (r.done) {
        if (have === 0) return null;
        throw new Error("tar: 数据包不完整（文件被截断）");
      }
      chunks.push(r.value);
      have += r.value.length;
    }
    const all = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    const head = all.subarray(0, n);
    const rest = all.subarray(n);
    chunks = rest.length ? [rest] : [];
    have = rest.length;
    return head;
  };
  /** Drop `n` bytes without keeping them. */
  const skip = async (n: number) => {
    let left = n;
    while (left > 0) {
      const b = await take(Math.min(left, 1 << 20));
      if (!b) throw new Error("tar: 数据包不完整（文件被截断）");
      left -= b.length;
    }
  };
  try {
    for (;;) {
      const h = await take(BLOCK);
      if (!h || h.every((b) => b === 0)) return;
      if (h.toString("ascii", 257, 262) !== "ustar") throw new Error("tar: 不是有效的数据包");
      const name = h.toString("utf8", 0, 100).replace(/\0.*$/, "");
      const size = parseInt(h.toString("ascii", 124, 136).replace(/\0.*$/, "").trim() || "0", 8);
      const padded = Math.ceil(size / BLOCK) * BLOCK;
      let consumed = false;
      yield {
        name,
        size,
        async read() {
          if (consumed) throw new Error("tar: entry already read");
          consumed = true;
          const b = await take(padded);
          if (!b && size > 0) throw new Error("tar: 数据包不完整（文件被截断）");
          return Buffer.from((b ?? Buffer.alloc(0)).subarray(0, size));
        },
      };
      if (!consumed) await skip(padded);
    }
  } finally {
    src.destroy();
  }
}
