// Fastest Top-10 Word Frequency Sprint in Node (make.fun program/v1, node22).
//
// Reads the single /input/<id>.in file (lowercase a-z words separated by
// spaces, tabs, LFs and CRs) and writes /output/<id>.out with the ten most
// frequent words, one "<word> <count>" per line, ordered by count
// descending and then by the word in ascending byte order.
//
// Counting avoids allocating a string per word occurrence:
//   * words of 1-4 letters index a direct base-26 counter array;
//   * words of 5-10 letters pack losslessly into two int32 keys
//     (5 bits per letter, a leading 1 bit marking the length) held in an
//     open-addressing table, so key equality is word equality;
//   * longer words go to a second open-addressing table keyed by a hash
//     seeded from the packed first ten letters and folded over the rest,
//     always confirmed by an exact byte comparison, so hash collisions
//     (including the FNV/djb2/sdbm pairs the tests plant) can never merge
//     two different words.
// The top ten are then picked in two passes over the distinct words: the
// first finds the tenth-highest count, the second keeps every word above
// it and the lexicographically smallest words tied at it. Lexicographic
// comparison is byte by byte (a word that begins another comes first),
// using Buffer.compare for long words.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

function solve(buf) {
  const n = buf.length;

  const shortCounts = new Int32Array(475254);
  const shortOffsets = new Int32Array(475254);
  const shortSeen = [];

  let pCap = 16384;
  while (pCap < 524288 && pCap * 4 < n) pCap <<= 1;
  let pMask = pCap - 1;
  let pLo = new Int32Array(pCap);
  let pHi = new Int32Array(pCap);
  let pCounts = new Int32Array(pCap);
  let pOffsets = new Int32Array(pCap);
  let pLens = new Uint8Array(pCap);
  let pSize = 0;
  const pSlots = [];

  let lCap = 8192;
  let lMask = lCap - 1;
  let lHash = new Int32Array(lCap);
  let lCounts = new Int32Array(lCap);
  let lOffsets = new Int32Array(lCap);
  let lLens = new Int32Array(lCap);
  let lSize = 0;
  const lSlots = [];

  function bucket(lo, hi) {
    let h = Math.imul(lo ^ Math.imul(hi, 2654435761), 2246822519);
    h ^= h >>> 13;
    h = Math.imul(h, 3266489917);
    h ^= h >>> 16;
    return h;
  }

  function growPacked() {
    const oLo = pLo, oHi = pHi, oC = pCounts, oO = pOffsets, oL = pLens;
    pCap <<= 1; pMask = pCap - 1;
    pLo = new Int32Array(pCap); pHi = new Int32Array(pCap); pCounts = new Int32Array(pCap);
    pOffsets = new Int32Array(pCap); pLens = new Uint8Array(pCap);
    pSlots.length = 0;
    for (let i = 0; i < oLo.length; i++) {
      const lo = oLo[i];
      if (lo === 0) continue;
      let idx = bucket(lo, oHi[i]) & pMask;
      while (pLo[idx] !== 0) idx = (idx + 1) & pMask;
      pLo[idx] = lo; pHi[idx] = oHi[i]; pCounts[idx] = oC[i]; pOffsets[idx] = oO[i]; pLens[idx] = oL[i];
      pSlots.push(idx);
    }
  }

  function growLong() {
    const oH = lHash, oC = lCounts, oO = lOffsets, oL = lLens;
    lCap <<= 1; lMask = lCap - 1;
    lHash = new Int32Array(lCap); lCounts = new Int32Array(lCap);
    lOffsets = new Int32Array(lCap); lLens = new Int32Array(lCap);
    lSlots.length = 0;
    for (let i = 0; i < oH.length; i++) {
      if (oC[i] === 0) continue;
      let idx = oH[i] & lMask;
      while (lCounts[idx] !== 0) idx = (idx + 1) & lMask;
      lHash[idx] = oH[i]; lCounts[idx] = oC[i]; lOffsets[idx] = oO[i]; lLens[idx] = oL[i];
      lSlots.push(idx);
    }
  }

  let i = 0;
  while (i < n) {
    let c = buf[i];
    if (c < 97 || c > 122) { i++; continue; }
    const start = i;
    let len = 0, lo = 1, hi = 1, code4 = 0;
    // first 6 letters -> lo (and code4 for first 4)
    while (len < 6) {
      c = buf[i];
      if (c < 97 || c > 122) break;
      lo = (lo << 5) | (c - 96);
      if (len < 4) code4 = code4 * 26 + (c - 97);
      len++; i++;
      if (i >= n) break;
    }
    if (len === 6 && i < n) {
      c = buf[i];
      if (c >= 97 && c <= 122) {
        // letters 7..10 -> hi
        while (len < 10) {
          c = buf[i];
          if (c < 97 || c > 122) break;
          hi = (hi << 5) | (c - 96);
          len++; i++;
          if (i >= n) break;
        }
        if (len === 10 && i < n) {
          c = buf[i];
          if (c >= 97 && c <= 122) {
            let h = bucket(lo, hi);
            while (i < n) {
              c = buf[i];
              if (c < 97 || c > 122) break;
              h = Math.imul(h ^ c, 16777619);
              len++; i++;
            }
            let hh = h ^ (h >>> 15);
            hh = Math.imul(hh, 2246822519); hh ^= hh >>> 13;
            let idx = hh & lMask;
            while (true) {
              if (lCounts[idx] === 0) {
                lHash[idx] = hh; lCounts[idx] = 1; lOffsets[idx] = start; lLens[idx] = len;
                lSlots.push(idx); lSize++;
                if (lSize * 10 > lCap * 7) growLong();
                break;
              }
              if (lHash[idx] === hh && lLens[idx] === len) {
                const o = lOffsets[idx];
                let eq;
                if (len > 24) eq = buf.compare(buf, o, o + len, start, start + len) === 0;
                else { eq = true; for (let j = 0; j < len; j++) if (buf[start + j] !== buf[o + j]) { eq = false; break; } }
                if (eq) { lCounts[idx]++; break; }
              }
              idx = (idx + 1) & lMask;
            }
            continue;
          }
        }
      }
    }
    if (len <= 4) {
      const idx = (len === 1 ? 0 : len === 2 ? 26 : len === 3 ? 702 : 18278) + code4;
      if (shortCounts[idx] === 0) { shortSeen.push(idx); shortOffsets[idx] = start; }
      shortCounts[idx]++;
    } else {
      let idx = bucket(lo, hi) & pMask;
      while (true) {
        const k = pLo[idx];
        if (k === 0) {
          pLo[idx] = lo; pHi[idx] = hi; pCounts[idx] = 1; pOffsets[idx] = start; pLens[idx] = len;
          pSlots.push(idx); pSize++;
          if (pSize * 10 > pCap * 7) growPacked();
          break;
        }
        if (k === lo && pHi[idx] === hi) { pCounts[idx]++; break; }
        idx = (idx + 1) & pMask;
      }
    }
  }

  // --- two-pass top-10
  function cmpWord(aOff, aLen, bOff, bLen) {
    const m = aLen < bLen ? aLen : bLen;
    if (m > 24) {
      const r = buf.compare(buf, bOff, bOff + m, aOff, aOff + m);
      if (r !== 0) return r;
    } else {
      for (let j = 0; j < m; j++) {
        const d = buf[aOff + j] - buf[bOff + j];
        if (d !== 0) return d;
      }
    }
    return aLen - bLen;
  }

  const distinct = shortSeen.length + pSlots.length + lSlots.length;
  // pass 1: threshold = 10th largest count (or 0 if fewer than 10 distinct... handle via takeAll)
  let threshold = 0;
  if (distinct > 10) {
    const topCounts = new Int32Array(10);
    let tcSize = 0, tcMin = 2147483647, tcMinIdx = 0;
    // inline feed over the three distinct lists
    for (let pass = 0; pass < 3; pass++) {
      const list = pass === 0 ? shortSeen : pass === 1 ? pSlots : lSlots;
      const cnts = pass === 0 ? shortCounts : pass === 1 ? pCounts : lCounts;
      for (let s = 0; s < list.length; s++) {
        const count = cnts[list[s]];
        if (tcSize < 10) {
          topCounts[tcSize] = count;
          if (count < tcMin) { tcMin = count; tcMinIdx = tcSize; }
          tcSize++;
        } else if (count > tcMin) {
          topCounts[tcMinIdx] = count;
          tcMin = topCounts[0]; tcMinIdx = 0;
          for (let q = 1; q < 10; q++) if (topCounts[q] < tcMin) { tcMin = topCounts[q]; tcMinIdx = q; }
        }
      }
    }
    threshold = tcMin;
  }

  // pass 2: collect count>threshold (<=9), and smallest-lex among count==threshold
  const above = []; // [count, off, len]
  const tie = [];   // [count, off, len], lex ascending, capped at 10
  let tieWorstOff = 0, tieWorstLen = 0; // cached tie[9] word once tie is full
  function consider(count, off, wlen) {
    if (distinct > 10) {
      if (count < threshold) return;
      if (count > threshold) { above.push([count, off, wlen]); return; }
      // count === threshold: keep the lexicographically smallest words
      // (capped at 10 here, trimmed to 10 - above.length later). Reject
      // against the cached worst kept word, then binary-search the
      // insertion point so each candidate costs O(log 10) word compares
      // instead of a linear scan — each compare can be a long Buffer.compare,
      // and tens of thousands of words can tie at the threshold count.
      if (tie.length === 10 && cmpWord(off, wlen, tieWorstOff, tieWorstLen) >= 0) return;
      let iLo = 0, iHi = tie.length;
      while (iLo < iHi) {
        const mid = (iLo + iHi) >> 1;
        if (cmpWord(off, wlen, tie[mid][1], tie[mid][2]) < 0) iHi = mid; else iLo = mid + 1;
      }
      const keep = tie.length < 10 ? tie.length : 9;
      for (let s = keep; s > iLo; s--) tie[s] = tie[s - 1];
      tie[iLo] = [count, off, wlen];
      if (tie.length === 10) { tieWorstOff = tie[9][1]; tieWorstLen = tie[9][2]; }
      return;
    }
    above.push([count, off, wlen]);
  }
  for (let s = 0; s < shortSeen.length; s++) {
    const idx = shortSeen[s];
    const count = shortCounts[idx];
    if (count >= threshold) consider(count, shortOffsets[idx], idx < 26 ? 1 : idx < 702 ? 2 : idx < 18278 ? 3 : 4);
  }
  for (let s = 0; s < pSlots.length; s++) { const slot = pSlots[s]; const count = pCounts[slot]; if (count >= threshold) consider(count, pOffsets[slot], pLens[slot]); }
  for (let s = 0; s < lSlots.length; s++) { const slot = lSlots[s]; const count = lCounts[slot]; if (count >= threshold) consider(count, lOffsets[slot], lLens[slot]); }

  const need = 10 - above.length;
  const final = above.concat(tie.slice(0, need < 0 ? 0 : need));
  final.sort((a, b) => (b[0] - a[0]) || cmpWord(a[1], a[2], b[1], b[2]));
  // Build the answer with one join over preallocated line slots instead of
  // repeated string concatenation, so very long winning words do not pay
  // cons-string flattening costs on every append.
  const lines = new Array(final.length);
  for (let s = 0; s < final.length; s++) {
    lines[s] = buf.toString('latin1', final[s][1], final[s][1] + final[s][2]) + ' ' + final[s][0] + '\n';
  }
  return lines.join('');
}

const inputDir = (process.env.MAKEFUN_INPUT_DIR ?? '/input').replace(/\/+$/, '');
const outputDir = (process.env.MAKEFUN_OUTPUT_DIR ?? '/output').replace(/\/+$/, '');
// Deterministic pick: readdir order is filesystem-dependent, so sort first
// and prefer a ".in" case file; fail with a clear message instead of a
// TypeError on undefined if the input directory is ever empty.
const names = readdirSync(inputDir).sort();
const inName = names.find((name) => name.endsWith('.in')) ?? names[0];
if (inName === undefined) throw new Error('no input file in ' + inputDir);
const outName = inName.endsWith('.in') ? inName.slice(0, -3) + '.out' : inName + '.out';
const buf = readFileSync(inputDir + '/' + inName);
mkdirSync(outputDir, { recursive: true });
writeFileSync(outputDir + '/' + outName, solve(buf));
