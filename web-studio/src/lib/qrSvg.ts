/**
 * Pure TypeScript ISO/IEC 18004 QR Code encoder (Byte mode, ECC Level M, Versions 1..10)
 * and zero-dependency monochrome SVG renderer + quick-login URL/query helpers.
 */

interface VersionSpecM {
  readonly version: number;
  readonly totalCodewords: number;
  readonly eccPerBlock: number;
  readonly g1Blocks: number;
  readonly g1DataCW: number;
  readonly g2Blocks: number;
  readonly g2DataCW: number;
  readonly alignmentCenters: readonly number[];
}

// ISO/IEC 18004 Table 7 & Table 9 — ECC Level M, Versions 1..10 (up to 213 UTF-8 bytes)
const VERSION_SPECS_M: readonly VersionSpecM[] = [
  { version: 1, totalCodewords: 26, eccPerBlock: 10, g1Blocks: 1, g1DataCW: 16, g2Blocks: 0, g2DataCW: 0, alignmentCenters: [] },
  { version: 2, totalCodewords: 44, eccPerBlock: 16, g1Blocks: 1, g1DataCW: 28, g2Blocks: 0, g2DataCW: 0, alignmentCenters: [6, 18] },
  { version: 3, totalCodewords: 70, eccPerBlock: 26, g1Blocks: 1, g1DataCW: 44, g2Blocks: 0, g2DataCW: 0, alignmentCenters: [6, 22] },
  { version: 4, totalCodewords: 100, eccPerBlock: 18, g1Blocks: 2, g1DataCW: 32, g2Blocks: 0, g2DataCW: 0, alignmentCenters: [6, 26] },
  { version: 5, totalCodewords: 134, eccPerBlock: 24, g1Blocks: 2, g1DataCW: 43, g2Blocks: 0, g2DataCW: 0, alignmentCenters: [6, 30] },
  { version: 6, totalCodewords: 172, eccPerBlock: 16, g1Blocks: 4, g1DataCW: 27, g2Blocks: 0, g2DataCW: 0, alignmentCenters: [6, 34] },
  { version: 7, totalCodewords: 196, eccPerBlock: 18, g1Blocks: 4, g1DataCW: 31, g2Blocks: 0, g2DataCW: 0, alignmentCenters: [6, 22, 38] },
  { version: 8, totalCodewords: 242, eccPerBlock: 22, g1Blocks: 2, g1DataCW: 38, g2Blocks: 2, g2DataCW: 39, alignmentCenters: [6, 24, 42] },
  { version: 9, totalCodewords: 292, eccPerBlock: 22, g1Blocks: 3, g1DataCW: 36, g2Blocks: 2, g2DataCW: 37, alignmentCenters: [6, 26, 46] },
  { version: 10, totalCodewords: 346, eccPerBlock: 26, g1Blocks: 4, g1DataCW: 43, g2Blocks: 1, g2DataCW: 44, alignmentCenters: [6, 28, 50] },
];

// GF(256) tables with primitive polynomial x^8 + x^4 + x^3 + x^2 + 1 (0x11D)
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
(() => {
  let x = 1;
  for (let i = 0; i < 255; i++) {
    GF_EXP[i] = x;
    GF_LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
  }
  for (let i = 255; i < 512; i++) {
    GF_EXP[i] = GF_EXP[i - 255];
  }
})();

function gfMul(a: number, b: number): number {
  if (a === 0 || b === 0) return 0;
  return GF_EXP[GF_LOG[a] + GF_LOG[b]];
}

function rsGeneratorPoly(degree: number): Uint8Array {
  let poly = new Uint8Array([1]);
  for (let i = 0; i < degree; i++) {
    const next = new Uint8Array(poly.length + 1);
    const root = GF_EXP[i];
    for (let j = 0; j < poly.length; j++) {
      next[j] ^= poly[j];
      next[j + 1] ^= gfMul(poly[j], root);
    }
    poly = next;
  }
  return poly;
}

function rsComputeRemainder(data: Uint8Array, eccLen: number): Uint8Array {
  const gen = rsGeneratorPoly(eccLen);
  const rem = new Uint8Array(eccLen);
  for (let i = 0; i < data.length; i++) {
    const factor = data[i] ^ rem[0];
    for (let j = 0; j < eccLen - 1; j++) {
      rem[j] = rem[j + 1];
    }
    rem[eccLen - 1] = 0;
    if (factor !== 0) {
      for (let j = 0; j < eccLen; j++) {
        rem[j] ^= gfMul(gen[j + 1], factor);
      }
    }
  }
  return rem;
}

function selectVersionM(byteLen: number): VersionSpecM {
  for (const spec of VERSION_SPECS_M) {
    const totalDataCW = spec.g1Blocks * spec.g1DataCW + spec.g2Blocks * spec.g2DataCW;
    const countBits = spec.version <= 9 ? 8 : 16;
    const requiredBits = 4 + countBits + byteLen * 8;
    if (requiredBits <= totalDataCW * 8) {
      return spec;
    }
  }
  throw new RangeError(`QR payload exceeds Version 10 Level M capacity (max 213 UTF-8 bytes, got ${byteLen})`);
}

function buildDataCodewords(bytes: Uint8Array, spec: VersionSpecM): Uint8Array {
  const totalDataCW = spec.g1Blocks * spec.g1DataCW + spec.g2Blocks * spec.g2DataCW;
  const capacityBits = totalDataCW * 8;
  const bits: number[] = [];

  const pushBits = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) {
      bits.push((val >>> i) & 1);
    }
  };

  // Byte mode indicator (0100)
  pushBits(0b0100, 4);
  // Character count indicator (8 bits for V1..V9, 16 bits for V10)
  pushBits(bytes.length, spec.version <= 9 ? 8 : 16);
  // Payload bytes
  for (let i = 0; i < bytes.length; i++) {
    pushBits(bytes[i], 8);
  }
  // Terminator (up to 4 zero bits)
  const terminatorLen = Math.min(4, capacityBits - bits.length);
  for (let i = 0; i < terminatorLen; i++) {
    bits.push(0);
  }
  // Pad to byte boundary
  while (bits.length % 8 !== 0) {
    bits.push(0);
  }

  const out = new Uint8Array(totalDataCW);
  let byteIdx = 0;
  for (let i = 0; i < bits.length; i += 8) {
    let b = 0;
    for (let k = 0; k < 8; k++) {
      b = (b << 1) | bits[i + k];
    }
    out[byteIdx++] = b;
  }

  // Alternating pad codewords 0xEC, 0x11
  let padToggle = 0;
  while (byteIdx < totalDataCW) {
    out[byteIdx++] = padToggle === 0 ? 0xec : 0x11;
    padToggle ^= 1;
  }
  return out;
}

function buildInterleavedCodewords(dataCW: Uint8Array, spec: VersionSpecM): Uint8Array {
  const dataBlocks: Uint8Array[] = [];
  const eccBlocks: Uint8Array[] = [];
  let offset = 0;

  for (let i = 0; i < spec.g1Blocks; i++) {
    const block = dataCW.subarray(offset, offset + spec.g1DataCW);
    offset += spec.g1DataCW;
    dataBlocks.push(block);
    eccBlocks.push(rsComputeRemainder(block, spec.eccPerBlock));
  }
  for (let i = 0; i < spec.g2Blocks; i++) {
    const block = dataCW.subarray(offset, offset + spec.g2DataCW);
    offset += spec.g2DataCW;
    dataBlocks.push(block);
    eccBlocks.push(rsComputeRemainder(block, spec.eccPerBlock));
  }

  const out = new Uint8Array(spec.totalCodewords);
  let outIdx = 0;
  const maxDataLen = Math.max(spec.g1DataCW, spec.g2DataCW);

  for (let i = 0; i < maxDataLen; i++) {
    for (let b = 0; b < dataBlocks.length; b++) {
      if (i < dataBlocks[b].length) {
        out[outIdx++] = dataBlocks[b][i];
      }
    }
  }
  for (let i = 0; i < spec.eccPerBlock; i++) {
    for (let b = 0; b < eccBlocks.length; b++) {
      out[outIdx++] = eccBlocks[b][i];
    }
  }
  return out;
}

function createGrid(n: number): boolean[][] {
  return Array.from({ length: n }, () => new Array<boolean>(n).fill(false));
}

function drawFinderPattern(modules: boolean[][], isFunction: boolean[][], centerR: number, centerC: number): void {
  const n = modules.length;
  for (let dr = -4; dr <= 4; dr++) {
    const r = centerR + dr;
    if (r < 0 || r >= n) continue;
    for (let dc = -4; dc <= 4; dc++) {
      const c = centerC + dc;
      if (c < 0 || c >= n) continue;
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[r][c] = dist !== 2 && dist !== 4;
      isFunction[r][c] = true;
    }
  }
}

function drawAlignmentPattern(modules: boolean[][], isFunction: boolean[][], centerR: number, centerC: number): void {
  for (let dr = -2; dr <= 2; dr++) {
    for (let dc = -2; dc <= 2; dc++) {
      const dist = Math.max(Math.abs(dr), Math.abs(dc));
      modules[centerR + dr][centerC + dc] = dist !== 1;
      isFunction[centerR + dr][centerC + dc] = true;
    }
  }
}

function drawFormatBits(modules: boolean[][], isFunction: boolean[][], mask: number): void {
  const n = modules.length;
  // ECC Level M format indicator = 00
  const data = (0b00 << 3) | (mask & 7);
  let rem = data;
  for (let i = 0; i < 10; i++) {
    rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  }
  const bits = ((data << 10) | rem) ^ 0x5412;

  // Copy 1 (around top-left finder)
  for (let i = 0; i <= 5; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    modules[i][8] = dark;
    isFunction[i][8] = true;
  }
  modules[7][8] = ((bits >>> 6) & 1) !== 0;
  isFunction[7][8] = true;
  modules[8][8] = ((bits >>> 7) & 1) !== 0;
  isFunction[8][8] = true;
  modules[8][7] = ((bits >>> 8) & 1) !== 0;
  isFunction[8][7] = true;
  for (let i = 9; i < 15; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    modules[8][14 - i] = dark;
    isFunction[8][14 - i] = true;
  }

  // Copy 2 (top-right & bottom-left)
  for (let i = 0; i < 8; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    modules[8][n - 1 - i] = dark;
    isFunction[8][n - 1 - i] = true;
  }
  for (let i = 8; i < 15; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    modules[n - 15 + i][8] = dark;
    isFunction[n - 15 + i][8] = true;
  }
  // Fixed dark module at (4*V + 9, 8) === (n - 8, 8)
  modules[n - 8][8] = true;
  isFunction[n - 8][8] = true;
}

function drawVersionBits(modules: boolean[][], isFunction: boolean[][], version: number): void {
  if (version < 7) return;
  const n = modules.length;
  let rem = version;
  for (let i = 0; i < 12; i++) {
    rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
  }
  const bits = (version << 12) | rem;

  for (let i = 0; i < 18; i++) {
    const dark = ((bits >>> i) & 1) !== 0;
    const a = Math.floor(i / 3);
    const b = n - 11 + (i % 3);
    // Top-right 6x3 block
    modules[a][b] = dark;
    isFunction[a][b] = true;
    // Bottom-left 3x6 block
    modules[b][a] = dark;
    isFunction[b][a] = true;
  }
}

function drawFunctionPatterns(modules: boolean[][], isFunction: boolean[][], spec: VersionSpecM): void {
  const n = modules.length;

  // Timing patterns
  for (let i = 0; i < n; i++) {
    modules[6][i] = i % 2 === 0;
    isFunction[6][i] = true;
    modules[i][6] = i % 2 === 0;
    isFunction[i][6] = true;
  }

  // Three finder patterns + white separators
  drawFinderPattern(modules, isFunction, 3, 3);
  drawFinderPattern(modules, isFunction, 3, n - 4);
  drawFinderPattern(modules, isFunction, n - 4, 3);

  // Alignment patterns (V2..V10)
  const centers = spec.alignmentCenters;
  const last = centers.length - 1;
  for (let i = 0; i < centers.length; i++) {
    for (let j = 0; j < centers.length; j++) {
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) {
        continue;
      }
      drawAlignmentPattern(modules, isFunction, centers[i], centers[j]);
    }
  }

  // Reserve format info & dark module (mask bits finalized after mask selection)
  drawFormatBits(modules, isFunction, 0);
  // Version information (V7..V10)
  drawVersionBits(modules, isFunction, spec.version);
}

function placeCodewords(modules: boolean[][], isFunction: boolean[][], codewords: Uint8Array): void {
  const n = modules.length;
  const totalBits = codewords.length * 8;
  let bitIdx = 0;
  let upward = true;

  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5; // skip vertical timing column
    for (let step = 0; step < n; step++) {
      const r = upward ? n - 1 - step : step;
      for (let dx = 0; dx < 2; dx++) {
        const c = right - dx;
        if (!isFunction[r][c]) {
          let dark = false;
          if (bitIdx < totalBits) {
            dark = ((codewords[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1) !== 0;
          }
          modules[r][c] = dark;
          bitIdx++;
        }
      }
    }
    upward = !upward;
  }
}

function shouldInvertMask(mask: number, r: number, c: number): boolean {
  switch (mask) {
    case 0:
      return (r + c) % 2 === 0;
    case 1:
      return r % 2 === 0;
    case 2:
      return c % 3 === 0;
    case 3:
      return (r + c) % 3 === 0;
    case 4:
      return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
    case 5:
      return ((r * c) % 2) + ((r * c) % 3) === 0;
    case 6:
      return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
    case 7:
      return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    default:
      return false;
  }
}

function applyMask(modules: boolean[][], isFunction: boolean[][], mask: number): void {
  const n = modules.length;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!isFunction[r][c] && shouldInvertMask(mask, r, c)) {
        modules[r][c] = !modules[r][c];
      }
    }
  }
}

function countFinderLikePatterns(line: boolean[]): number {
  let count = 0;
  const len = line.length;
  for (let i = 0; i <= len - 11; i++) {
    // 10111010000
    if (
      line[i] &&
      !line[i + 1] &&
      line[i + 2] &&
      line[i + 3] &&
      line[i + 4] &&
      !line[i + 5] &&
      line[i + 6] &&
      !line[i + 7] &&
      !line[i + 8] &&
      !line[i + 9] &&
      !line[i + 10]
    ) {
      count++;
    }
    // 00001011101
    if (
      !line[i] &&
      !line[i + 1] &&
      !line[i + 2] &&
      !line[i + 3] &&
      line[i + 4] &&
      !line[i + 5] &&
      line[i + 6] &&
      line[i + 7] &&
      line[i + 8] &&
      !line[i + 9] &&
      line[i + 10]
    ) {
      count++;
    }
  }
  return count;
}

function computePenalty(modules: boolean[][]): number {
  const n = modules.length;
  let penalty = 0;

  // Rule 1: Adjacent modules in row/column of same color (5+ => 3 + (run - 5))
  // Rule 3: Finder-like 1:1:3:1:1 patterns with 4 light modules on either side
  const colLine = new Array<boolean>(n);
  for (let r = 0; r < n; r++) {
    const row = modules[r];
    let runColor = row[0];
    let runLen = 1;
    for (let c = 1; c < n; c++) {
      if (row[c] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = row[c];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
    penalty += countFinderLikePatterns(row) * 40;
  }

  for (let c = 0; c < n; c++) {
    for (let r = 0; r < n; r++) {
      colLine[r] = modules[r][c];
    }
    let runColor = colLine[0];
    let runLen = 1;
    for (let r = 1; r < n; r++) {
      if (colLine[r] === runColor) {
        runLen++;
      } else {
        if (runLen >= 5) penalty += 3 + (runLen - 5);
        runColor = colLine[r];
        runLen = 1;
      }
    }
    if (runLen >= 5) penalty += 3 + (runLen - 5);
    penalty += countFinderLikePatterns(colLine) * 40;
  }

  // Rule 2: 2x2 blocks of same color
  for (let r = 0; r < n - 1; r++) {
    const row0 = modules[r];
    const row1 = modules[r + 1];
    for (let c = 0; c < n - 1; c++) {
      const color = row0[c];
      if (color === row0[c + 1] && color === row1[c] && color === row1[c + 1]) {
        penalty += 3;
      }
    }
  }

  // Rule 4: Dark/light module ratio balance
  let dark = 0;
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (modules[r][c]) dark++;
    }
  }
  const total = n * n;
  const k = Math.floor(Math.abs(dark * 20 - total * 10) / total);
  penalty += k * 10;

  return penalty;
}

/**
 * Encode UTF-8 string into an ISO/IEC 18004 QR Code matrix (Byte mode, ECC Level M, Versions 1..10).
 */
export function encodeQrMatrix(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const spec = selectVersionM(bytes.length);
  const dataCW = buildDataCodewords(bytes, spec);
  const codewords = buildInterleavedCodewords(dataCW, spec);

  const n = 4 * spec.version + 17;
  const modules = createGrid(n);
  const isFunction = createGrid(n);

  drawFunctionPatterns(modules, isFunction, spec);
  placeCodewords(modules, isFunction, codewords);

  let bestMask = 0;
  let bestPenalty = Number.POSITIVE_INFINITY;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(modules, isFunction, mask);
    drawFormatBits(modules, isFunction, mask);
    const penalty = computePenalty(modules);
    if (penalty < bestPenalty) {
      bestPenalty = penalty;
      bestMask = mask;
    }
    applyMask(modules, isFunction, mask); // undo XOR mask
  }

  applyMask(modules, isFunction, bestMask);
  drawFormatBits(modules, isFunction, bestMask);
  return modules;
}

/**
 * Render a monochrome crisp SVG string for the given payload with zero external calls.
 */
export function renderQrSvg(text: string, opts?: { margin?: number; size?: number }): string {
  const matrix = encodeQrMatrix(text);
  const n = matrix.length;
  const margin =
    opts?.margin !== undefined && Number.isFinite(opts.margin)
      ? Math.max(0, Math.floor(opts.margin))
      : 4;
  const size =
    opts?.size !== undefined && Number.isFinite(opts.size) && opts.size > 0
      ? Math.round(opts.size)
      : 200;
  const viewSize = n + margin * 2;

  const pathParts: string[] = [];
  for (let r = 0; r < n; r++) {
    const row = matrix[r];
    let c = 0;
    while (c < n) {
      if (!row[c]) {
        c++;
        continue;
      }
      const start = c;
      while (c < n && row[c]) c++;
      const run = c - start;
      pathParts.push(`M${start + margin} ${r + margin}h${run}v1h-${run}z`);
    }
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewSize} ${viewSize}" width="${size}" height="${size}" role="img" aria-label="QR Code" shape-rendering="crispEdges"><rect width="100%" height="100%" fill="#ffffff"/><path d="${pathParts.join('')}" fill="#000000"/></svg>`;
}

const MAX_QUICK_CODE_RAW_LENGTH = 128;
const MAX_QUICK_CODE_TRIMMED_LENGTH = 64;

/**
 * Normalize a 16-character quick-login code into uppercase XXXX-XXXX-XXXX-XXXX form (or "" if invalid).
 */
export function normalizeQuickLoginCode(raw: string): string {
  if (typeof raw !== 'string' || raw.length > MAX_QUICK_CODE_RAW_LENGTH) return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_QUICK_CODE_TRIMMED_LENGTH || !/^[A-Za-z0-9\s-]+$/.test(trimmed)) {
    return '';
  }
  const compact = trimmed.replace(/[\s-]+/g, '').toUpperCase();
  if (compact.length !== 16) return '';
  return `${compact.slice(0, 4)}-${compact.slice(4, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}`;
}

/**
 * Build a validated http(s) quick-login URL: `<cleanOrigin>/?ql=<encoded_code>`.
 */
export function buildQuickLoginUrl(baseOrigin: string, code: string): string {
  const trimmedOrigin = typeof baseOrigin === 'string' ? baseOrigin.trim() : '';
  if (!trimmedOrigin) {
    throw new Error('Base origin is required');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmedOrigin);
  } catch {
    throw new Error('Invalid base origin URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// origins are supported');
  }
  if (!parsed.hostname || parsed.username || parsed.password) {
    throw new Error('Invalid origin host');
  }
  const normalizedCode = normalizeQuickLoginCode(code);
  if (!normalizedCode) {
    throw new Error('Invalid quick-login code');
  }
  const cleanBase = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
  return `${cleanBase}/?ql=${encodeURIComponent(normalizedCode)}`;
}

/**
 * Extract and normalize the `ql` query parameter from a URL search string (returns "" if absent/invalid).
 */
export function extractQuickLoginCodeFromSearch(search: string): string {
  if (typeof search !== 'string' || !search.trim()) return '';
  const query = search.startsWith('?') ? search.slice(1) : search;
  const raw = new URLSearchParams(query).get('ql');
  if (!raw) return '';
  return normalizeQuickLoginCode(raw);
}
