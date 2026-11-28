/**
 * The two binary containers the brand kit needs that no dependency should provide.
 *
 * A `.ico` is a six-byte header, one sixteen-byte directory entry per image, and the images
 * themselves. Every browser since Vista accepts PNG payloads inside it, which is why the
 * favicon set the kit already renders can be dropped in without a converter.
 *
 * The print PDF wraps a one-channel (DeviceGray) raster of the one-colour ticket in a PDF 1.4
 * page whose size is the master grid in points. It is deliberately tiny: no fonts, no metadata,
 * no producer string and no timestamp, so the same pixels always produce the same bytes and the
 * ledger's hash means something.
 *
 * Everything here is `node:stdlib`; nothing renders and nothing reads the clock.
 */
import { deflateSync } from "node:zlib";

/**
 * Build a multi-size ICO with PNG payloads.
 *
 * @param {{ size: number, data: Uint8Array | Buffer }[]} images at least one, sizes 1–256
 * @returns {Buffer}
 */
export function buildIco(images) {
  if (!Array.isArray(images) || images.length === 0) {
    throw new TypeError("brand-binary: an ICO needs at least one image");
  }
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);

  const entries = [];
  let offset = 6 + images.length * 16;
  for (const { size, data } of images) {
    if (!(Number.isInteger(size) && size >= 1 && size <= 256)) {
      throw new TypeError(`brand-binary: ICO image size must be 1–256, got ${size}`);
    }
    if (!data || data.length < 8 || data[0] !== 0x89 || data[1] !== 0x50 || data[2] !== 0x4e || data[3] !== 0x47) {
      throw new TypeError(`brand-binary: ICO payload for ${size}px is not a PNG`);
    }
    const entry = Buffer.alloc(16);
    // 0 means 256 in the ICO directory; the kit never emits anything that large, but write it correctly.
    entry[0] = size === 256 ? 0 : size;
    entry[1] = size === 256 ? 0 : size;
    entry[2] = 0; // palette colours
    entry[3] = 0; // reserved
    entry.writeUInt16LE(1, 4); // colour planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8);
    entry.writeUInt32LE(offset, 12);
    entries.push(entry);
    offset += data.length;
  }
  return Buffer.concat([header, ...entries, ...images.map(({ data }) => Buffer.from(data))]);
}

/**
 * A one-page PDF that draws one grayscale raster at the full page.
 *
 * @param {{ width: number, height: number, data: Uint8Array | Buffer, pageWidth: number, pageHeight: number }} options
 *   `width`/`height` are the raster's pixels; `pageWidth`/`pageHeight` the page in points.
 * @returns {Buffer}
 */
export function buildImagePdf({ width, height, data, pageWidth, pageHeight }) {
  for (const [name, value] of Object.entries({ width, height, pageWidth, pageHeight })) {
    if (!(Number.isFinite(Number(value)) && Number(value) > 0)) {
      throw new TypeError(`brand-binary: PDF ${name} must be positive, got ${value}`);
    }
  }
  const expected = Number(width) * Number(height);
  if (!data || data.length !== expected) {
    throw new TypeError(`brand-binary: PDF raster is ${data?.length ?? 0} bytes, expected ${expected} for ${width}×${height} gray`);
  }

  const enc = (text) => Buffer.from(text, "latin1");
  const image = deflateSync(Buffer.from(data), { level: 9 });
  const content = enc(`q\n${pageWidth} 0 0 ${pageHeight} 0 0 cm\n/Im0 Do\nQ\n`);

  const objects = [
    enc("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n"),
    enc("2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n"),
    enc(
      `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${pageWidth} ${pageHeight}] ` +
        "/Resources << /XObject << /Im0 4 0 R >> >> /Contents 5 0 R >>\nendobj\n",
    ),
    Buffer.concat([
      enc(
        `4 0 obj\n<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
          `/ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode /Length ${image.length} >>\nstream\n`,
      ),
      image,
      enc("\nendstream\nendobj\n"),
    ]),
    Buffer.concat([enc(`5 0 obj\n<< /Length ${content.length} >>\nstream\n`), content, enc("endstream\nendobj\n")]),
  ];

  const parts = [enc("%PDF-1.4\n")];
  const offsets = [];
  let position = parts[0].length;
  for (const object of objects) {
    offsets.push(position);
    parts.push(object);
    position += object.length;
  }

  const startxref = position;
  const xref = [`xref\n0 ${objects.length + 1}\n`, "0000000000 65535 f \n"]
    .concat(offsets.map((offset) => `${String(offset).padStart(10, "0")} 00000 n \n`))
    .join("");
  parts.push(enc(xref));
  parts.push(enc(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${startxref}\n%%EOF\n`));

  return Buffer.concat(parts);
}
