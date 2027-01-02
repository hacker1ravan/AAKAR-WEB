import crypto from "crypto";

// OWASP Password Storage Cheat Sheet minimum recommendation for Argon2id:
// m = 19456 KiB (19 MiB), t = 2 iterations, p = 1 lane.
const DEFAULT_MEMORY_KIB = 19456;
const DEFAULT_ITERATIONS = 2;
const DEFAULT_PARALLELISM = 1;
const DEFAULT_SALT_BYTES = 16;
const DEFAULT_TAG_BYTES = 32;
const ARGON2_VERSION = 0x13; // 19
const ARGON2ID_TYPE = 2;
const BLOCK_BYTES = 1024;
const BLOCK_WORDS_32 = 256; // 128 x 64-bit words = 256 x 32-bit words
const SYNC_POINTS = 4;

// Bounded verification limits so a crafted PHC string cannot trigger memory/CPU DoS.
const MAX_VERIFY_MEMORY_KIB = 262_144; // 256 MiB
const MAX_VERIFY_ITERATIONS = 32;
const MAX_VERIFY_PARALLELISM = 16;

// --- Minimal RFC 7693 BLAKE2b (supports arbitrary digest sizes 1..64 bytes) ---
const B2B_IV = new Uint32Array([
  0xf3bcc908, 0x6a09e667, 0x84caa73b, 0xbb67ae85,
  0xfe94f82b, 0x3c6ef372, 0x5f1d36f1, 0xa54ff53a,
  0xade682d1, 0x510e527f, 0x2b3e6c1f, 0x9b05688c,
  0xfb41bd6b, 0x1f83d9ab, 0x137e2179, 0x5be0cd19,
]);

const B2B_SIGMA = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
  [11, 8, 12, 0, 5, 2, 15, 13, 10, 14, 3, 6, 7, 1, 9, 4],
  [7, 9, 3, 1, 13, 12, 11, 14, 2, 6, 5, 10, 4, 0, 15, 8],
  [9, 0, 5, 7, 2, 4, 10, 15, 14, 1, 11, 12, 6, 8, 3, 13],
  [2, 12, 6, 10, 0, 11, 8, 3, 4, 13, 7, 5, 15, 14, 1, 9],
  [12, 5, 1, 15, 14, 13, 4, 10, 0, 7, 6, 3, 9, 2, 8, 11],
  [13, 11, 7, 14, 12, 1, 3, 9, 5, 0, 15, 4, 8, 6, 2, 10],
  [6, 15, 14, 9, 11, 3, 0, 8, 12, 2, 13, 7, 1, 4, 10, 5],
  [10, 2, 8, 4, 7, 6, 1, 5, 15, 11, 9, 14, 3, 12, 13, 0],
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15],
  [14, 10, 4, 8, 9, 15, 13, 6, 1, 12, 0, 2, 11, 7, 5, 3],
];

function add64(v: Uint32Array, a: number, bl: number, bh: number) {
  const l = (v[a] >>> 0) + (bl >>> 0);
  v[a] = l >>> 0;
  v[a + 1] = (v[a + 1] + bh + (l > 0xffffffff ? 1 : 0)) >>> 0;
}

function rotr64(v: Uint32Array, d: number, s: number, rot: number) {
  const xl = (v[d] ^ v[s]) >>> 0;
  const xh = (v[d + 1] ^ v[s + 1]) >>> 0;
  if (rot === 32) {
    v[d] = xh;
    v[d + 1] = xl;
  } else if (rot === 24) {
    v[d] = ((xl >>> 24) | (xh << 8)) >>> 0;
    v[d + 1] = ((xh >>> 24) | (xl << 8)) >>> 0;
  } else if (rot === 16) {
    v[d] = ((xl >>> 16) | (xh << 16)) >>> 0;
    v[d + 1] = ((xh >>> 16) | (xl << 16)) >>> 0;
  } else {
    // rot === 63 -> right by 63 == left by 1
    v[d] = ((xl << 1) | (xh >>> 31)) >>> 0;
    v[d + 1] = ((xh << 1) | (xl >>> 31)) >>> 0;
  }
}

function blake2bG(v: Uint32Array, m: Uint32Array, a: number, b: number, c: number, d: number, xi: number, yi: number) {
  add64(v, a, v[b], v[b + 1]);
  add64(v, a, m[xi], m[xi + 1]);
  rotr64(v, d, a, 32);
  add64(v, c, v[d], v[d + 1]);
  rotr64(v, b, c, 24);
  add64(v, a, v[b], v[b + 1]);
  add64(v, a, m[yi], m[yi + 1]);
  rotr64(v, d, a, 16);
  add64(v, c, v[d], v[d + 1]);
  rotr64(v, b, c, 63);
}

function blake2bCompress(h: Uint32Array, block: Uint8Array, tLo: number, tHi: number, isLast: boolean) {
  const v = new Uint32Array(32);
  v.set(h, 0);
  v.set(B2B_IV, 16);
  v[24] ^= tLo;
  v[25] ^= tHi;
  if (isLast) {
    v[28] = ~v[28];
    v[29] = ~v[29];
  }
  const m = new Uint32Array(32);
  const dv = new DataView(block.buffer, block.byteOffset, 128);
  for (let i = 0; i < 32; i++) m[i] = dv.getUint32(i * 4, true);

  for (let r = 0; r < 12; r++) {
    const s = B2B_SIGMA[r];
    blake2bG(v, m, 0, 8, 16, 24, s[0] * 2, s[1] * 2);
    blake2bG(v, m, 2, 10, 18, 26, s[2] * 2, s[3] * 2);
    blake2bG(v, m, 4, 12, 20, 28, s[4] * 2, s[5] * 2);
    blake2bG(v, m, 6, 14, 22, 30, s[6] * 2, s[7] * 2);
    blake2bG(v, m, 0, 10, 20, 30, s[8] * 2, s[9] * 2);
    blake2bG(v, m, 2, 12, 22, 24, s[10] * 2, s[11] * 2);
    blake2bG(v, m, 4, 14, 16, 26, s[12] * 2, s[13] * 2);
    blake2bG(v, m, 6, 8, 18, 28, s[14] * 2, s[15] * 2);
  }
  for (let i = 0; i < 16; i++) h[i] ^= v[i] ^ v[i + 16];
}

function blake2b(input: Uint8Array, outLen: number): Buffer {
  if (outLen === 64) {
    return crypto.createHash("blake2b512").update(input).digest();
  }
  const h = new Uint32Array(B2B_IV);
  h[0] ^= 0x01010000 ^ outLen;
  const block = new Uint8Array(128);
  let pos = 0;
  let totalLo = 0;
  let totalHi = 0;

  while (input.length - pos > 128) {
    block.set(input.subarray(pos, pos + 128));
    pos += 128;
    totalLo += 128;
    if (totalLo > 0xffffffff) {
      totalLo -= 0x100000000;
      totalHi += 1;
    }
    blake2bCompress(h, block, totalLo >>> 0, totalHi >>> 0, false);
  }

  block.fill(0);
  const rem = input.length - pos;
  if (rem > 0) block.set(input.subarray(pos));
  totalLo += rem;
  if (totalLo > 0xffffffff) {
    totalLo -= 0x100000000;
    totalHi += 1;
  }
  blake2bCompress(h, block, totalLo >>> 0, totalHi >>> 0, true);

  const out = Buffer.allocUnsafe(64);
  for (let i = 0; i < 16; i++) out.writeUInt32LE(h[i], i * 4);
  return out.subarray(0, outLen);
}

// RFC 9106 Section 3.3 variable-length hash H'
function hashPrime(input: Uint8Array, tau: number): Buffer {
  const buf = Buffer.allocUnsafe(4 + input.length);
  buf.writeUInt32LE(tau, 0);
  buf.set(input, 4);

  if (tau <= 64) return blake2b(buf, tau);

  const out = Buffer.allocUnsafe(tau);
  let v = blake2b(buf, 64);
  v.copy(out, 0, 0, 32);
  let offset = 32;
  let remaining = tau - 32;
  while (remaining > 64) {
    v = blake2b(v, 64);
    v.copy(out, offset, 0, 32);
    offset += 32;
    remaining -= 32;
  }
  const last = blake2b(v, remaining);
  last.copy(out, offset, 0, remaining);
  return out;
}

// Explicit unrolled fBlaMka G(a, b, c, d) for exact RFC 9106 rotations (32, 24, 16, 63)
function argon2G(v: Uint32Array, a: number, b: number, c: number, d: number) {
  let al = v[a], ah = v[a + 1];
  let bl = v[b], bh = v[b + 1];
  let cl = v[c], ch = v[c + 1];
  let dl = v[d], dh = v[d + 1];

  // Step 1: a = a + b + 2*lo(a)*lo(b), d = rotr32(d ^ a)
  let lo = Math.imul(al & 0xffff, bl & 0xffff);
  let m1 = Math.imul(al >>> 16, bl & 0xffff);
  let m2 = Math.imul(al & 0xffff, bl >>> 16);
  let hi = Math.imul(al >>> 16, bl >>> 16);
  let cy = (lo >>> 16) + (m1 & 0xffff) + (m2 & 0xffff);
  let mlo = ((lo & 0xffff) | ((cy & 0xffff) << 16)) >>> 0;
  let mhi = (hi + (m1 >>> 16) + (m2 >>> 16) + (cy >>> 16)) >>> 0;
  mhi = ((mhi << 1) | (mlo >>> 31)) >>> 0;
  mlo = (mlo << 1) >>> 0;
  let s1 = (al >>> 0) + (bl >>> 0);
  let s2 = (s1 >>> 0) + mlo;
  al = s2 >>> 0;
  ah = (ah + bh + mhi + (s1 > 0xffffffff ? 1 : 0) + (s2 > 0xffffffff ? 1 : 0)) >>> 0;
  let tl = (dl ^ al) >>> 0, th = (dh ^ ah) >>> 0;
  dl = th; dh = tl;

  // Step 2: c = c + d + 2*lo(c)*lo(d), b = rotr24(b ^ c)
  lo = Math.imul(cl & 0xffff, dl & 0xffff);
  m1 = Math.imul(cl >>> 16, dl & 0xffff);
  m2 = Math.imul(cl & 0xffff, dl >>> 16);
  hi = Math.imul(cl >>> 16, dl >>> 16);
  cy = (lo >>> 16) + (m1 & 0xffff) + (m2 & 0xffff);
  mlo = ((lo & 0xffff) | ((cy & 0xffff) << 16)) >>> 0;
  mhi = (hi + (m1 >>> 16) + (m2 >>> 16) + (cy >>> 16)) >>> 0;
  mhi = ((mhi << 1) | (mlo >>> 31)) >>> 0;
  mlo = (mlo << 1) >>> 0;
  s1 = (cl >>> 0) + (dl >>> 0);
  s2 = (s1 >>> 0) + mlo;
  cl = s2 >>> 0;
  ch = (ch + dh + mhi + (s1 > 0xffffffff ? 1 : 0) + (s2 > 0xffffffff ? 1 : 0)) >>> 0;
  tl = (bl ^ cl) >>> 0; th = (bh ^ ch) >>> 0;
  bl = ((tl >>> 24) | (th << 8)) >>> 0;
  bh = ((th >>> 24) | (tl << 8)) >>> 0;

  // Step 3: a = a + b + 2*lo(a)*lo(b), d = rotr16(d ^ a)
  lo = Math.imul(al & 0xffff, bl & 0xffff);
  m1 = Math.imul(al >>> 16, bl & 0xffff);
  m2 = Math.imul(al & 0xffff, bl >>> 16);
  hi = Math.imul(al >>> 16, bl >>> 16);
  cy = (lo >>> 16) + (m1 & 0xffff) + (m2 & 0xffff);
  mlo = ((lo & 0xffff) | ((cy & 0xffff) << 16)) >>> 0;
  mhi = (hi + (m1 >>> 16) + (m2 >>> 16) + (cy >>> 16)) >>> 0;
  mhi = ((mhi << 1) | (mlo >>> 31)) >>> 0;
  mlo = (mlo << 1) >>> 0;
  s1 = (al >>> 0) + (bl >>> 0);
  s2 = (s1 >>> 0) + mlo;
  al = s2 >>> 0;
  ah = (ah + bh + mhi + (s1 > 0xffffffff ? 1 : 0) + (s2 > 0xffffffff ? 1 : 0)) >>> 0;
  tl = (dl ^ al) >>> 0; th = (dh ^ ah) >>> 0;
  dl = ((tl >>> 16) | (th << 16)) >>> 0;
  dh = ((th >>> 16) | (tl << 16)) >>> 0;

  // Step 4: c = c + d + 2*lo(c)*lo(d), b = rotr63(b ^ c)
  lo = Math.imul(cl & 0xffff, dl & 0xffff);
  m1 = Math.imul(cl >>> 16, dl & 0xffff);
  m2 = Math.imul(cl & 0xffff, dl >>> 16);
  hi = Math.imul(cl >>> 16, dl >>> 16);
  cy = (lo >>> 16) + (m1 & 0xffff) + (m2 & 0xffff);
  mlo = ((lo & 0xffff) | ((cy & 0xffff) << 16)) >>> 0;
  mhi = (hi + (m1 >>> 16) + (m2 >>> 16) + (cy >>> 16)) >>> 0;
  mhi = ((mhi << 1) | (mlo >>> 31)) >>> 0;
  mlo = (mlo << 1) >>> 0;
  s1 = (cl >>> 0) + (dl >>> 0);
  s2 = (s1 >>> 0) + mlo;
  cl = s2 >>> 0;
  ch = (ch + dh + mhi + (s1 > 0xffffffff ? 1 : 0) + (s2 > 0xffffffff ? 1 : 0)) >>> 0;
  tl = (bl ^ cl) >>> 0; th = (bh ^ ch) >>> 0;
  bl = ((tl << 1) | (th >>> 31)) >>> 0;
  bh = ((th << 1) | (tl >>> 31)) >>> 0;

  v[a] = al; v[a + 1] = ah;
  v[b] = bl; v[b + 1] = bh;
  v[c] = cl; v[c + 1] = ch;
  v[d] = dl; v[d + 1] = dh;
}

function permuteP(S: Uint32Array) {
  // 8 rows of 16 bytes (each row = 4 64-bit words = 8 uint32s; step=2, rowStride=32)
  for (let row = 0; row < 8; row++) {
    const o = row * 32;
    argon2G(S, o + 0, o + 8, o + 16, o + 24);
    argon2G(S, o + 2, o + 10, o + 18, o + 26);
    argon2G(S, o + 4, o + 12, o + 20, o + 28);
    argon2G(S, o + 6, o + 14, o + 22, o + 30);
    argon2G(S, o + 0, o + 10, o + 20, o + 30);
    argon2G(S, o + 2, o + 12, o + 22, o + 24);
    argon2G(S, o + 4, o + 14, o + 16, o + 26);
    argon2G(S, o + 6, o + 8, o + 18, o + 28);
  }
  // 8 columns of 16 bytes (col group c=0..7, each group has 2 64-bit columns across 8 rows, stride=32)
  for (let col = 0; col < 8; col++) {
    const o = col * 4;
    argon2G(S, o + 0, o + 64, o + 128, o + 192);
    argon2G(S, o + 2, o + 66, o + 130, o + 194);
    argon2G(S, o + 32, o + 96, o + 160, o + 224);
    argon2G(S, o + 34, o + 98, o + 162, o + 226);
    argon2G(S, o + 0, o + 66, o + 160, o + 226);
    argon2G(S, o + 2, o + 96, o + 162, o + 192);
    argon2G(S, o + 32, o + 98, o + 128, o + 194);
    argon2G(S, o + 34, o + 64, o + 130, o + 224);
  }
}

function compressBlock(
  mem: Uint32Array,
  xOff: number,
  yOff: number,
  outOff: number,
  xorOut: boolean,
  R: Uint32Array,
  Z: Uint32Array
) {
  for (let i = 0; i < BLOCK_WORDS_32; i++) {
    const val = (mem[xOff + i] ^ mem[yOff + i]) >>> 0;
    R[i] = val;
    Z[i] = val;
  }
  permuteP(Z);
  if (xorOut) {
    for (let i = 0; i < BLOCK_WORDS_32; i++) {
      mem[outOff + i] = (mem[outOff + i] ^ R[i] ^ Z[i]) >>> 0;
    }
  } else {
    for (let i = 0; i < BLOCK_WORDS_32; i++) {
      mem[outOff + i] = (R[i] ^ Z[i]) >>> 0;
    }
  }
}

function fillAddressBlock(
  addrInput: Uint32Array,
  addrOut: Uint32Array,
  Z: Uint32Array,
  pass: number,
  lane: number,
  slice: number,
  mPrime: number,
  iterations: number,
  type: number,
  counter: number
) {
  addrInput.fill(0);
  addrInput[0] = pass;
  addrInput[2] = lane;
  addrInput[4] = slice;
  addrInput[6] = mPrime;
  addrInput[8] = iterations;
  addrInput[10] = type;
  addrInput[12] = counter;

  // Z = P(addrInput) ^ addrInput (since X = 0, R = addrInput)
  Z.set(addrInput);
  permuteP(Z);
  for (let i = 0; i < BLOCK_WORDS_32; i++) Z[i] = (Z[i] ^ addrInput[i]) >>> 0;

  // addrOut = P(Z) ^ Z
  addrOut.set(Z);
  permuteP(addrOut);
  for (let i = 0; i < BLOCK_WORDS_32; i++) addrOut[i] = (addrOut[i] ^ Z[i]) >>> 0;
}

function mulHi32(a: number, b: number): number {
  const al = a & 0xffff;
  const ah = a >>> 16;
  const bl = b & 0xffff;
  const bh = b >>> 16;
  const ll = Math.imul(al, bl);
  const lh = Math.imul(al, bh);
  const hl = Math.imul(ah, bl);
  const hh = Math.imul(ah, bh);
  const mid = (ll >>> 16) + (lh & 0xffff) + (hl & 0xffff);
  return (hh + (lh >>> 16) + (hl >>> 16) + (mid >>> 16)) >>> 0;
}

function indexAlpha(
  pass: number,
  slice: number,
  index: number,
  segmentLength: number,
  q: number,
  sameLane: boolean,
  pseudoRand: number
): number {
  let refAreaSize: number;
  if (pass === 0) {
    if (slice === 0) {
      refAreaSize = index - 1;
    } else if (sameLane) {
      refAreaSize = slice * segmentLength + index - 1;
    } else {
      refAreaSize = slice * segmentLength + (index === 0 ? -1 : 0);
    }
  } else if (sameLane) {
    refAreaSize = q - segmentLength + index - 1;
  } else {
    refAreaSize = q - segmentLength + (index === 0 ? -1 : 0);
  }

  const pr = pseudoRand >>> 0;
  const x = mulHi32(pr, pr);
  const y = mulHi32(refAreaSize >>> 0, x);
  const relPos = refAreaSize - 1 - y;
  const startPos = pass === 0 ? 0 : ((slice + 1) % SYNC_POINTS) * segmentLength;
  return (startPos + relPos) % q;
}

export type Argon2idOptions = {
  memoryCost?: number;
  timeCost?: number;
  parallelism?: number;
  hashLength?: number;
  secret?: Uint8Array;
  associatedData?: Uint8Array;
};

export async function argon2idRaw(
  password: string | Uint8Array,
  salt: Uint8Array,
  opts: Argon2idOptions = {}
): Promise<Buffer> {
  const pwd = typeof password === "string" ? Buffer.from(password, "utf8") : Buffer.from(password);
  const m = opts.memoryCost ?? DEFAULT_MEMORY_KIB;
  const t = opts.timeCost ?? DEFAULT_ITERATIONS;
  const p = opts.parallelism ?? DEFAULT_PARALLELISM;
  const tagLen = opts.hashLength ?? DEFAULT_TAG_BYTES;
  const secret = opts.secret ?? Buffer.alloc(0);
  const ad = opts.associatedData ?? Buffer.alloc(0);

  // Use native OpenSSL Argon2id when running on Node.js >= 24.7
  const nativeArgon2 = (crypto as unknown as {
    argon2?: (
      alg: string,
      params: { message: Uint8Array; nonce: Uint8Array; parallelism: number; tagLength: number; memory: number; passes: number; secret?: Uint8Array; associatedData?: Uint8Array },
      cb: (err: Error | null, derivedKey: Buffer) => void
    ) => void;
  }).argon2;

  if (typeof nativeArgon2 === "function") {
    return new Promise<Buffer>((resolve, reject) => {
      nativeArgon2(
        "argon2id",
        {
          message: pwd,
          nonce: salt,
          parallelism: p,
          tagLength: tagLen,
          memory: m,
          passes: t,
          ...(secret.length ? { secret } : {}),
          ...(ad.length ? { associatedData: ad } : {}),
        },
        (err, key) => (err ? reject(err) : resolve(key))
      );
    });
  }

  // RFC 9106 Section 3.2: initial H0
  const initLen = 40 + pwd.length + salt.length + secret.length + ad.length;
  const init = Buffer.allocUnsafe(initLen);
  let pos = 0;
  init.writeUInt32LE(p, pos); pos += 4;
  init.writeUInt32LE(tagLen, pos); pos += 4;
  init.writeUInt32LE(m, pos); pos += 4;
  init.writeUInt32LE(t, pos); pos += 4;
  init.writeUInt32LE(ARGON2_VERSION, pos); pos += 4;
  init.writeUInt32LE(ARGON2ID_TYPE, pos); pos += 4;
  init.writeUInt32LE(pwd.length, pos); pos += 4;
  pwd.copy(init, pos); pos += pwd.length;
  init.writeUInt32LE(salt.length, pos); pos += 4;
  Buffer.from(salt).copy(init, pos); pos += salt.length;
  init.writeUInt32LE(secret.length, pos); pos += 4;
  if (secret.length) Buffer.from(secret).copy(init, pos); pos += secret.length;
  init.writeUInt32LE(ad.length, pos); pos += 4;
  if (ad.length) Buffer.from(ad).copy(init, pos);

  const h0 = blake2b(init, 64);

  const segmentLength = Math.floor(m / (SYNC_POINTS * p));
  const q = segmentLength * SYNC_POINTS;
  const mPrime = q * p;
  const mem = new Uint32Array(mPrime * BLOCK_WORDS_32);

  // Fill first two blocks of every lane
  const seed = Buffer.allocUnsafe(72);
  h0.copy(seed, 0);
  for (let lane = 0; lane < p; lane++) {
    for (let idx = 0; idx < 2; idx++) {
      seed.writeUInt32LE(idx, 64);
      seed.writeUInt32LE(lane, 68);
      const blk = hashPrime(seed, BLOCK_BYTES);
      const dv = new DataView(blk.buffer, blk.byteOffset, BLOCK_BYTES);
      const base = (lane * q + idx) * BLOCK_WORDS_32;
      for (let w = 0; w < BLOCK_WORDS_32; w++) mem[base + w] = dv.getUint32(w * 4, true);
    }
  }

  const R = new Uint32Array(BLOCK_WORDS_32);
  const Z = new Uint32Array(BLOCK_WORDS_32);
  const addrInput = new Uint32Array(BLOCK_WORDS_32);
  const addrOut = new Uint32Array(BLOCK_WORDS_32);
  const addrZ = new Uint32Array(BLOCK_WORDS_32);

  let steps = 0;
  for (let pass = 0; pass < t; pass++) {
    for (let slice = 0; slice < SYNC_POINTS; slice++) {
      for (let lane = 0; lane < p; lane++) {
        const dataIndependent = pass === 0 && slice < 2;
        const startIdx = pass === 0 && slice === 0 ? 2 : 0;
        let addrCounter = 0;

        if (dataIndependent && startIdx === 2) {
          addrCounter = 1;
          fillAddressBlock(addrInput, addrOut, addrZ, pass, lane, slice, mPrime, t, ARGON2ID_TYPE, addrCounter);
        }

        for (let index = startIdx; index < segmentLength; index++) {
          const curIdx = slice * segmentLength + index;
          const prevIdx = curIdx === 0 ? q - 1 : curIdx - 1;
          const curOff = (lane * q + curIdx) * BLOCK_WORDS_32;
          const prevOff = (lane * q + prevIdx) * BLOCK_WORDS_32;

          let j1: number;
          let j2: number;
          if (dataIndependent) {
            const addrPos = index % 128;
            if (addrPos === 0) {
              addrCounter += 1;
              fillAddressBlock(addrInput, addrOut, addrZ, pass, lane, slice, mPrime, t, ARGON2ID_TYPE, addrCounter);
            }
            j1 = addrOut[addrPos * 2];
            j2 = addrOut[addrPos * 2 + 1];
          } else {
            j1 = mem[prevOff];
            j2 = mem[prevOff + 1];
          }

          const refLane = pass === 0 && slice === 0 ? lane : j2 % p;
          const refIdx = indexAlpha(pass, slice, index, segmentLength, q, refLane === lane, j1);
          const refOff = (refLane * q + refIdx) * BLOCK_WORDS_32;

          compressBlock(mem, prevOff, refOff, curOff, pass > 0, R, Z);

          steps++;
          if ((steps & 2047) === 0) {
            await new Promise<void>((res) => setImmediate(res));
          }
        }
      }
    }
  }

  // Finalize: XOR last block of every lane, then H'(C, tagLen)
  const finalWords = new Uint32Array(BLOCK_WORDS_32);
  for (let lane = 0; lane < p; lane++) {
    const off = (lane * q + q - 1) * BLOCK_WORDS_32;
    for (let w = 0; w < BLOCK_WORDS_32; w++) finalWords[w] ^= mem[off + w];
  }
  const finalBlock = Buffer.allocUnsafe(BLOCK_BYTES);
  for (let w = 0; w < BLOCK_WORDS_32; w++) finalBlock.writeUInt32LE(finalWords[w], w * 4);
  return hashPrime(finalBlock, tagLen);
}

const b64NoPad = (buf: Uint8Array) => Buffer.from(buf).toString("base64").replace(/=+$/, "");

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(DEFAULT_SALT_BYTES);
  const tag = await argon2idRaw(password, salt, {
    memoryCost: DEFAULT_MEMORY_KIB,
    timeCost: DEFAULT_ITERATIONS,
    parallelism: DEFAULT_PARALLELISM,
    hashLength: DEFAULT_TAG_BYTES,
  });
  return `$argon2id$v=19$m=${DEFAULT_MEMORY_KIB},t=${DEFAULT_ITERATIONS},p=${DEFAULT_PARALLELISM}$${b64NoPad(salt)}$${b64NoPad(tag)}`;
}

function parseArgon2idPhc(storedHash: string) {
  const parts = storedHash.split("$");
  // ["", "argon2id", "v=19", "m=...,t=...,p=...", "<salt>", "<hash>"]
  if (parts.length !== 6 || parts[1] !== "argon2id") return null;
  if (parts[2] !== "v=19") return null;
  const params = Object.fromEntries(parts[3].split(",").map((kv) => kv.split("=")));
  const m = Number(params.m);
  const t = Number(params.t);
  const p = Number(params.p);
  if (
    !Number.isInteger(m) || !Number.isInteger(t) || !Number.isInteger(p) ||
    p < 1 || p > MAX_VERIFY_PARALLELISM ||
    m < 8 * p || m > MAX_VERIFY_MEMORY_KIB ||
    t < 1 || t > MAX_VERIFY_ITERATIONS
  ) {
    return null;
  }
  const salt = Buffer.from(parts[4], "base64");
  const tag = Buffer.from(parts[5], "base64");
  if (salt.length < 8 || tag.length < 16 || tag.length > 64) return null;
  return { m, t, p, salt, tag };
}

export async function verifyPassword(password: string, storedHash: string): Promise<boolean> {
  if (!password || !storedHash) return false;
  if (storedHash.startsWith("$argon2id$")) {
    const parsed = parseArgon2idPhc(storedHash);
    if (!parsed) return false;
    const computed = await argon2idRaw(password, parsed.salt, {
      memoryCost: parsed.m,
      timeCost: parsed.t,
      parallelism: parsed.p,
      hashLength: parsed.tag.length,
    });
    return computed.length === parsed.tag.length && crypto.timingSafeEqual(computed, parsed.tag);
  }
  if (/^\$2[aby]\$/.test(storedHash)) {
    const { default: bcrypt } = await import("bcryptjs");
    return bcrypt.compare(password, storedHash);
  }
  return false;
}

export function needsPasswordRehash(storedHash: string): boolean {
  if (!storedHash.startsWith("$argon2id$")) return true;
  const parsed = parseArgon2idPhc(storedHash);
  if (!parsed) return true;
  return parsed.m < DEFAULT_MEMORY_KIB || parsed.t < DEFAULT_ITERATIONS || parsed.p < DEFAULT_PARALLELISM;
}
