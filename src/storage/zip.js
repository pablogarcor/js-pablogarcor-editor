// @ts-check
/**
 * The smallest .zip that does the job: files stored without compression.
 * Any program can open what writeZip writes, and readZip reads it back.
 * Pure: no DOM, no storage, so the Node tests cover it.
 *
 * Images are already compressed, so storing them as they are costs little.
 */

/**
 * @typedef {{ name: string, bytes: Uint8Array<ArrayBuffer> }} ZipFile
 */

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END_SIZE = 22;
/** Names are UTF-8. */
const UTF8 = 0x0800;
/** 1980-01-01, the first date a .zip can hold: the files carry no real one. */
const NO_DATE = 0x0021;

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let bit = 0; bit < 8; bit++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1;
  return n;
});

/** @param {Uint8Array} bytes */
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * A header: [size in bytes, value] pairs, little endian.
 * @param {[2 | 4, number][]} fields
 */
function header(fields) {
  const view = new DataView(new ArrayBuffer(fields.reduce((sum, [size]) => sum + size, 0)));
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return new Uint8Array(view.buffer);
}

/**
 * @param {ZipFile[]} files
 * @returns {Uint8Array<ArrayBuffer>}
 */
export function writeZip(files) {
  /** @type {Uint8Array[]} */
  const body = [];
  /** @type {Uint8Array[]} */
  const directory = [];
  const sizeOf = (/** @type {Uint8Array[]} */ parts) => parts.reduce((sum, part) => sum + part.length, 0);
  let offset = 0;
  for (const { name, bytes } of files) {
    const path = new TextEncoder().encode(name);
    /** @type {[2 | 4, number][]} */
    const common = [[2, 20], [2, UTF8], [2, 0], [2, 0], [2, NO_DATE], [4, crc32(bytes)], [4, bytes.length], [4, bytes.length], [2, path.length], [2, 0]];
    const local = [header([[4, LOCAL], ...common]), path, bytes];
    body.push(...local);
    directory.push(header([[4, CENTRAL], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), path);
    offset += sizeOf(local);
  }
  const end = header([[4, END], [2, 0], [2, 0], [2, files.length], [2, files.length], [4, sizeOf(directory)], [4, offset], [2, 0]]);
  const parts = [...body, ...directory, end];
  const zip = new Uint8Array(sizeOf(parts));
  let at = 0;
  for (const part of parts) {
    zip.set(part, at);
    at += part.length;
  }
  return zip;
}

/**
 * Reads a .zip written by writeZip. Throws if it is not one, if it is damaged
 * or if its files are compressed (another program has written it again).
 * @param {Uint8Array<ArrayBuffer>} zip
 * @returns {ZipFile[]}
 */
export function readZip(zip) {
  try {
    return readEntries(zip);
  } catch (err) {
    // The headers point outside the file: it is cut or is something else.
    if (err instanceof RangeError || err instanceof TypeError) throw new Error('el .zip está dañado.');
    throw err;
  }
}

/** @param {Uint8Array<ArrayBuffer>} zip @returns {ZipFile[]} */
function readEntries(zip) {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  // The end record is last, unless the .zip has a comment (64 KB at most).
  let end = zip.length - END_SIZE;
  const first = Math.max(0, end - 0xffff);
  while (end >= first && view.getUint32(end, true) !== END) end--;
  if (end < first) throw new Error('no es un .zip, o está incompleto.');

  const decoder = new TextDecoder('utf-8', { fatal: true });
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  /** @type {ZipFile[]} */
  const files = [];
  for (let i = 0; i < count; i++) {
    if (view.getUint32(at, true) !== CENTRAL) throw new Error('el .zip está dañado.');
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 20, true);
    const nameSize = view.getUint16(at + 28, true);
    const local = view.getUint32(at + 42, true);
    const name = decoder.decode(zip.subarray(at + 46, at + 46 + nameSize));
    if (method !== 0) throw new Error('otro programa ha vuelto a comprimir el .zip: usa el que descargó el editor, sin modificar.');
    if (view.getUint32(local, true) !== LOCAL) throw new Error('el .zip está dañado.');
    const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
    const bytes = zip.slice(start, start + size);
    if (bytes.length !== size || crc32(bytes) !== crc) throw new Error(`el .zip está dañado (${name}).`);
    files.push({ name, bytes });
    at += 46 + nameSize + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return files;
}
