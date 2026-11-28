/**
 * Measure what a pack entry actually is, from its bytes.
 *
 * The page's table may not type a dimension: a lockup's height is a consequence of its width and
 * the wordmark's length, so a number copied into a table is a number that will be wrong after the
 * next wordmark change. Everything here reads the artefact:
 *
 *   PNG  — the IHDR width/height at bytes 16–24
 *   SVG  — the `width`/`height` attributes on the root element
 *   ICO  — the directory's per-image widths (0 means 256)
 *   PDF  — the first `/MediaBox [0 0 w h]`
 *
 * No dependency and no globals. `formatDimensions()` is the single formatter the manifest
 * generator and the check both use, so "same string" is decided in one place.
 */

const decoder = new TextDecoder();

/** @param {Uint8Array | Buffer} bytes */
function u16be(bytes, offset) {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

/** @param {Uint8Array | Buffer} bytes */
function u16le(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

/** @param {Uint8Array | Buffer} bytes */
function u32le(bytes, offset) {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0;
}

/**
 * @typedef {{ width: number, height: number } | { sizes: number[] } | null} Measurement
 */

/**
 * @param {Uint8Array | Buffer} bytes
 * @param {import("./brand-catalogue.mjs").PackFormat} format
 * @returns {Measurement}
 */
export function measureEntry(bytes, format) {
  if (!bytes || bytes.length === 0) throw new Error("brand-inspect: entry is empty");
  if (format === "png") {
    if (bytes[0] !== 0x89 || bytes[1] !== 0x50 || bytes[2] !== 0x4e || bytes[3] !== 0x47) {
      throw new Error("brand-inspect: PNG entry does not start with the PNG signature");
    }
    if (decoder.decode(bytes.subarray(12, 16)) !== "IHDR") {
      throw new Error("brand-inspect: PNG entry has no IHDR chunk");
    }
    return { width: (bytes[16] << 24) | (bytes[17] << 16) | (bytes[18] << 8) | bytes[19], height: (bytes[20] << 24) | (bytes[21] << 16) | (bytes[22] << 8) | bytes[23] };
  }
  if (format === "svg") {
    const text = decoder.decode(bytes);
    const root = text.match(/<svg\b[^>]*>/)?.[0] ?? "";
    const width = Number(/\bwidth="([\d.]+)"/.exec(root)?.[1]);
    const height = Number(/\bheight="([\d.]+)"/.exec(root)?.[1]);
    if (!(width > 0) || !(height > 0)) throw new Error("brand-inspect: SVG root has no numeric width and height");
    return { width, height };
  }
  if (format === "ico") {
    if (u16le(bytes, 0) !== 0 || u16le(bytes, 2) !== 1) throw new Error("brand-inspect: not an ICO container");
    const count = u16le(bytes, 4);
    const sizes = [];
    for (let index = 0; index < count; index += 1) {
      const width = bytes[6 + index * 16];
      sizes.push(width === 0 ? 256 : width);
    }
    return { sizes };
  }
  if (format === "pdf") {
    const text = decoder.decode(bytes);
    const box = /\/MediaBox\s*\[\s*0\s+0\s+([\d.]+)\s+([\d.]+)\s*\]/.exec(text);
    if (!box) throw new Error("brand-inspect: PDF has no /MediaBox [0 0 w h]");
    return { width: Number(box[1]), height: Number(box[2]) };
  }
  if (format === "json" || format === "text") return null;
  throw new Error(`brand-inspect: unknown format ${JSON.stringify(format)}`);
}

/**
 * The string the page renders in its Dimensions column.
 *
 * @param {Measurement} measurement
 * @param {import("./brand-catalogue.mjs").PackFormat} format
 */
export function formatDimensions(measurement, format) {
  if (measurement === null) return "—";
  if ("sizes" in measurement) return `${measurement.sizes.join(" / ")} px`;
  const unit = format === "pdf" ? "pt" : "px";
  return `${measurement.width} × ${measurement.height} ${unit}`;
}

/** The inverse of `formatDimensions`, for the check's "is this row true?" comparison. */
export function measureAndFormat(bytes, format) {
  return formatDimensions(measureEntry(bytes, format), format);
}
