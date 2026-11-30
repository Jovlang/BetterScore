// Narrow binary plist reader for the 4SB page fields we project. Unrelated
// values (including NSKeyedArchiver blobs) are never traversed or instantiated.
export interface ImportedText {
  text: string;
  x: number;
  y: number;
  size: number; // relative to page width
  width: number; // relative to page width
  color: string;
  bold: boolean;
}

export interface ImportedCrop {
  x: number; // crop origin in nominal forScore canvas points
  y: number;
  width: number;
  height: number;
}

export interface ImportedPage {
  crop?: ImportedCrop;
  rotation?: number; // clockwise radians relative to the PDF's intrinsic orientation
  text?: ImportedText[];
}

const MAX_ITEMS = 100_000;
const MAX_TEXT_ITEMS = 2_000;
const MAX_STRING = 8192;

function invalid(): never { throw new Error("Invalid or unsupported 4SB metadata plist"); }

class PagePlist {
  private readonly view: DataView;
  private readonly table: number;
  private readonly offsetSize: number;
  private readonly refSize: number;
  private readonly count: number;
  readonly root: number;

  constructor(buffer: ArrayBuffer) {
    this.view = new DataView(buffer);
    const trailer = buffer.byteLength - 32;
    if (trailer < 8 || buffer.byteLength > 16 * 1024 ** 2 ||
        new TextDecoder().decode(new Uint8Array(buffer, 0, 8)) !== "bplist00") invalid();
    this.offsetSize = this.view.getUint8(trailer + 6);
    this.refSize = this.view.getUint8(trailer + 7);
    this.count = this.uint(trailer + 8, 8, buffer.byteLength);
    this.root = this.uint(trailer + 16, 8, buffer.byteLength);
    this.table = this.uint(trailer + 24, 8, buffer.byteLength);
    if (!this.count || this.count > MAX_ITEMS || this.root >= this.count ||
        !this.refSize || this.refSize > 8 || !this.offsetSize || this.offsetSize > 8 ||
        this.table < 8 || this.table + this.count * this.offsetSize > trailer) invalid();
  }

  private uint(at: number, bytes: number, end: number): number {
    if (bytes < 1 || bytes > 8 || at < 0 || at + bytes > end) invalid();
    let value = 0;
    for (let i = 0; i < bytes; i++) value = value * 256 + this.view.getUint8(at + i);
    if (!Number.isSafeInteger(value)) invalid();
    return value;
  }

  private object(ref: number) {
    if (ref >= this.count) invalid();
    const at = this.uint(this.table + ref * this.offsetSize, this.offsetSize, this.view.byteLength);
    if (at < 8 || at >= this.table) invalid();
    const tag = this.view.getUint8(at);
    return {kind: tag >> 4, info: tag & 15, start: at + 1};
  }

  private sized(start: number, info: number, stride: number, max: number) {
    let size = info;
    if (info === 15) {
      const tag = this.uint(start++, 1, this.table);
      if ((tag >> 4) !== 1 || (tag & 15) > 3) invalid();
      const bytes = 2 ** (tag & 15);
      size = this.uint(start, bytes, this.table);
      start += bytes;
    }
    if (size > max || start + size * stride > this.table) invalid();
    return {start, size};
  }

  *dict(ref: number, max = MAX_ITEMS): IterableIterator<[string, number]> {
    const obj = this.object(ref);
    if (obj.kind !== 13) invalid();
    const {start, size} = this.sized(obj.start, obj.info, 2 * this.refSize, max);
    for (let i = 0; i < size; i++) {
      const key = this.string(this.uint(start + i * this.refSize, this.refSize, this.table));
      if (key === undefined) invalid();
      yield [key, this.uint(start + (size + i) * this.refSize, this.refSize, this.table)];
    }
  }

  *array(ref: number): IterableIterator<number> {
    const obj = this.object(ref);
    if (obj.kind !== 10) invalid();
    const {start, size} = this.sized(obj.start, obj.info, this.refSize, MAX_TEXT_ITEMS);
    for (let i = 0; i < size; i++) yield this.uint(start + i * this.refSize, this.refSize, this.table);
  }

  string(ref: number): string | undefined {
    const {kind, info, start: offset} = this.object(ref);
    if (kind !== 5 && kind !== 6) return;
    const stride = kind === 6 ? 2 : 1;
    const {start, size} = this.sized(offset, info, stride, MAX_STRING);
    return new TextDecoder(kind === 6 ? "utf-16be" : "utf-8", {fatal: true, ignoreBOM: true})
      .decode(new Uint8Array(this.view.buffer, start, size * stride));
  }

  number(ref: number): number | undefined {
    const {kind, info, start} = this.object(ref);
    if (kind === 1 && info <= 3) return this.uint(start, 2 ** info, this.table);
    if (kind === 2 && (info === 2 || info === 3)) {
      if (start + 2 ** info > this.table) invalid();
      return info === 2 ? this.view.getFloat32(start) : this.view.getFloat64(start);
    }
  }

  hidden(ref: number): boolean {
    const {kind, info} = this.object(ref);
    return (kind === 0 && info === 8) || this.number(ref) === 0;
  }
}

export function validateImportedText(value: unknown): value is ImportedText {
  if (!value || typeof value !== "object") return false;
  const t = value as ImportedText;
  return typeof t.text === "string" && t.text.length > 0 && t.text.length <= MAX_STRING &&
    [t.x, t.y, t.size, t.width].every(Number.isFinite) &&
    t.x >= -1 && t.x <= 2 && t.y >= -1 && t.y <= 2 &&
    t.size > 0 && t.size <= 1 && t.width > 0 && t.width <= 2 &&
    typeof t.color === "string" && /^(#[0-9a-f]{6}|black|white|red|blue|green|yellow|orange|purple|gray)$/i.test(t.color) &&
    typeof t.bold === "boolean";
}

export function validRotation(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && Math.abs(value) <= 2 * Math.PI;
}

export function validImportedCrop(value: unknown): value is ImportedCrop {
  if (!value || typeof value !== "object") return false;
  const {x, y, width, height} = value as ImportedCrop;
  return [x, y, width, height].every(Number.isFinite) &&
    Math.abs(x) <= 768 && Math.abs(y) <= 1004 &&
    width >= 192 && width <= 768 && height >= 251 && height <= 1004 &&
    Math.abs(width / 768 - height / 1004) < 0.01;
}

export function parseImportedCrop(value: string | undefined): ImportedCrop | undefined {
  if (!value || value.length > 256) return;
  const bounds = /^\{\{([^,{}]+),\s*([^,{}]+)\},\s*\{([^,{}]+),\s*([^,{}]+)\}\}$/.exec(value);
  if (!bounds) return;
  const n = bounds.slice(1).map(s => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(s.trim()) ? Number(s) : NaN);
  const [x, y, width, height] = n;
  const crop = {x, y, width, height};
  if (validImportedCrop(crop)) return crop;
}

export function readPageMetadata(buffer: ArrayBuffer) {
  const plist = new PagePlist(buffer);
  const scores = new Map<string, Map<number, ImportedPage>>();
  const seen = new Set<string>();
  let textCount = 0;
  let skipped = 0;
  for (const [key, ref] of plist.dict(plist.root)) {
    const match = /^(.+\.pdf)\|(\d+)\|(rotation|textAnnotations|rect)$/i.exec(key);
    if (!match) continue;
    const [, path, suffix, kind] = match;
    const page = Number(suffix);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100_000) { skipped++; continue; }
    if (seen.has(key)) invalid();
    seen.add(key);
    const pages = scores.get(path!) ?? new Map<number, ImportedPage>();
    const result = pages.get(page) ?? {};
    if (kind === "rect") {
      const crop = parseImportedCrop(plist.string(ref));
      if (crop) result.crop = crop;
      else skipped++;
    } else if (kind === "rotation") {
      const angle = plist.number(ref);
      if (validRotation(angle)) result.rotation = angle;
      else skipped++;
    } else {
      const text: ImportedText[] = [];
      for (const item of plist.array(ref)) {
        if (++textCount > MAX_TEXT_ITEMS) invalid();
        const fields = new Map(plist.dict(item, 128));
        const field = (name: string) => fields.get(name);
        const number = (name: string) => { const id = field(name); return id === undefined ? undefined : plist.number(id); };
        const string = (name: string) => { const id = field(name); return id === undefined ? undefined : plist.string(id); };
        const visible = field("layerVisible");
        if (visible !== undefined && plist.hidden(visible)) continue;
        // The observed text origins are normalized; box and font sizes are
        // in points on the sample's nominal 768-point-wide annotation surface.
        const color = string("fontColor")?.toLowerCase() ?? "black";
        const itemText = {
          text: string("text"), x: number("origin.x"), y: number("origin.y"),
          size: (number("fontSize") ?? 16) / 768, width: (number("size.x") ?? 240) / 768,
          color: /^(#[0-9a-f]{6}|black|white|red|blue|green|yellow|orange|purple|gray)$/.test(color) ? color : "black",
          bold: (number("fontWeight") ?? 0) > 0,
        };
        if (validateImportedText(itemText)) text.push(itemText);
        else skipped++;
      }
      if (text.length) result.text = text;
    }
    if (result.rotation !== undefined || result.text || result.crop) {
      pages.set(page, result);
      scores.set(path!, pages);
    }
  }
  return {scores, skipped};
}
