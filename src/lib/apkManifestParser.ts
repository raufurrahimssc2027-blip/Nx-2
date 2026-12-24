export const EXPECTED_NEXORA_PACKAGE = 'com.nexora.education';

export interface ParsedApkMetadata {
  packageName: string;
  versionCode: number;
  versionName: string;
  fileName: string;
  fileSizeBytes: number;
}

export interface ApkBlobSource {
  name: string;
  size: number;
  slice(start?: number, end?: number): { arrayBuffer(): Promise<ArrayBuffer> };
}

export class ApkParseError extends Error {
  readonly code:
    | 'INVALID_FILE'
    | 'MISSING_MANIFEST'
    | 'UNSUPPORTED_COMPRESSION'
    | 'CORRUPT_MANIFEST'
    | 'INVALID_PACKAGE'
    | 'MISSING_VERSION';

  constructor(
    code:
      | 'INVALID_FILE'
      | 'MISSING_MANIFEST'
      | 'UNSUPPORTED_COMPRESSION'
      | 'CORRUPT_MANIFEST'
      | 'INVALID_PACKAGE'
      | 'MISSING_VERSION',
    message: string
  ) {
    super(message);
    this.name = 'ApkParseError';
    this.code = code;
  }
}

const RES_XML_TYPE = 0x0003;
const RES_STRING_POOL_TYPE = 0x0001;
const RES_XML_RESOURCE_MAP_TYPE = 0x0180;
const RES_XML_START_ELEMENT_TYPE = 0x0102;

const ATTR_RES_ID_VERSION_CODE = 0x0101021b;
const ATTR_RES_ID_VERSION_NAME = 0x0101021c;
const ATTR_RES_ID_VERSION_CODE_MAJOR = 0x01010576;

const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;

function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function decodeUtf16Le(bytes: Uint8Array): string {
  return new TextDecoder('utf-16le', { fatal: false }).decode(bytes);
}

function readUint16LE(view: DataView, offset: number): number {
  return view.getUint16(offset, true);
}

function readUint32LE(view: DataView, offset: number): number {
  return view.getUint32(offset, true);
}

function readInt32LE(view: DataView, offset: number): number {
  return view.getInt32(offset, true);
}

/**
 * Pure TypeScript RFC 1951 DEFLATE decompressor fallback for environments
 * lacking DecompressionStream('deflate-raw').
 */
function inflateRawFallback(compressed: Uint8Array): Uint8Array {
  let bitPos = 0;
  const totalBits = compressed.length * 8;

  const readBits = (n: number): number => {
    if (bitPos + n > totalBits) {
      throw new ApkParseError('CORRUPT_MANIFEST', 'Unexpected end of compressed AndroidManifest.xml stream.');
    }
    let val = 0;
    for (let i = 0; i < n; i++) {
      const byteIdx = (bitPos + i) >>> 3;
      const bitIdx = (bitPos + i) & 7;
      val |= ((compressed[byteIdx] >>> bitIdx) & 1) << i;
    }
    bitPos += n;
    return val;
  };

  interface HuffTable {
    maxBits: number;
    counts: Int32Array;
    symbols: Int32Array;
  }

  const buildHuffman = (lengths: Int32Array, numSyms: number): HuffTable => {
    let maxBits = 0;
    for (let i = 0; i < numSyms; i++) {
      if (lengths[i] > maxBits) maxBits = lengths[i];
    }
    const counts = new Int32Array(Math.max(16, maxBits + 1));
    for (let i = 0; i < numSyms; i++) {
      if (lengths[i] > 0) counts[lengths[i]]++;
    }
    const offsets = new Int32Array(Math.max(16, maxBits + 1));
    let left = 1;
    for (let len = 1; len <= maxBits; len++) {
      left <<= 1;
      left -= counts[len];
      if (left < 0) {
        throw new ApkParseError('CORRUPT_MANIFEST', 'Invalid Huffman tree in APK manifest.');
      }
      offsets[len] = offsets[len - 1] + counts[len - 1];
    }
    const symbols = new Int32Array(numSyms);
    const workOffsets = offsets.slice();
    for (let sym = 0; sym < numSyms; sym++) {
      const len = lengths[sym];
      if (len !== 0) {
        symbols[workOffsets[len]++] = sym;
      }
    }
    return { maxBits, counts, symbols };
  };

  const decodeSymbol = (table: HuffTable): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len <= table.maxBits; len++) {
      code |= readBits(1);
      const count = table.counts[len];
      if (code - count < first) {
        return table.symbols[index + (code - first)];
      }
      index += count;
      first += count;
      first <<= 1;
      code <<= 1;
    }
    throw new ApkParseError('CORRUPT_MANIFEST', 'Failed to decode Huffman symbol in APK manifest.');
  };

  const FIXED_LIT_LENGTHS = new Int32Array(288);
  for (let i = 0; i <= 143; i++) FIXED_LIT_LENGTHS[i] = 8;
  for (let i = 144; i <= 255; i++) FIXED_LIT_LENGTHS[i] = 9;
  for (let i = 256; i <= 279; i++) FIXED_LIT_LENGTHS[i] = 7;
  for (let i = 280; i <= 287; i++) FIXED_LIT_LENGTHS[i] = 8;
  const fixedLitTable = buildHuffman(FIXED_LIT_LENGTHS, 288);

  const FIXED_DIST_LENGTHS = new Int32Array(32);
  FIXED_DIST_LENGTHS.fill(5);
  const fixedDistTable = buildHuffman(FIXED_DIST_LENGTHS, 32);

  const LEN_BASE = [
    3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31,
    35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258,
  ];
  const LEN_EXTRA = [
    0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2,
    3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0,
  ];
  const DIST_BASE = [
    1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193,
    257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577,
  ];
  const DIST_EXTRA = [
    0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6,
    7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13,
  ];
  const CL_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

  const out: number[] = [];
  let bfinal = 0;

  while (bfinal === 0) {
    bfinal = readBits(1);
    const btype = readBits(2);

    if (btype === 0) {
      bitPos = (bitPos + 7) & ~7;
      const bytePos = bitPos >>> 3;
      if (bytePos + 4 > compressed.length) {
        throw new ApkParseError('CORRUPT_MANIFEST', 'Corrupted stored block in APK manifest.');
      }
      const len = compressed[bytePos] | (compressed[bytePos + 1] << 8);
      const nlen = compressed[bytePos + 2] | (compressed[bytePos + 3] << 8);
      if ((len ^ 0xffff) !== nlen) {
        throw new ApkParseError('CORRUPT_MANIFEST', 'Stored block checksum mismatch.');
      }
      const start = bytePos + 4;
      if (start + len > compressed.length) {
        throw new ApkParseError('CORRUPT_MANIFEST', 'Truncated stored block.');
      }
      for (let i = 0; i < len; i++) {
        out.push(compressed[start + i]);
      }
      bitPos = (start + len) * 8;
    } else if (btype === 1 || btype === 2) {
      let litTable = fixedLitTable;
      let distTable = fixedDistTable;

      if (btype === 2) {
        const hlit = readBits(5) + 257;
        const hdist = readBits(5) + 1;
        const hclen = readBits(4) + 4;
        const clLengths = new Int32Array(19);
        for (let i = 0; i < hclen; i++) {
          clLengths[CL_ORDER[i]] = readBits(3);
        }
        const clTable = buildHuffman(clLengths, 19);
        const totalLens = hlit + hdist;
        const lengths = new Int32Array(totalLens);
        let idx = 0;
        while (idx < totalLens) {
          const sym = decodeSymbol(clTable);
          if (sym < 16) {
            lengths[idx++] = sym;
          } else if (sym === 16) {
            const rep = readBits(2) + 3;
            const prev = idx > 0 ? lengths[idx - 1] : 0;
            for (let k = 0; k < rep && idx < totalLens; k++) lengths[idx++] = prev;
          } else if (sym === 17) {
            const rep = readBits(3) + 3;
            for (let k = 0; k < rep && idx < totalLens; k++) lengths[idx++] = 0;
          } else if (sym === 18) {
            const rep = readBits(7) + 11;
            for (let k = 0; k < rep && idx < totalLens; k++) lengths[idx++] = 0;
          }
        }
        litTable = buildHuffman(lengths.subarray(0, hlit), hlit);
        distTable = buildHuffman(lengths.subarray(hlit), hdist);
      }

      while (true) {
        const sym = decodeSymbol(litTable);
        if (sym < 256) {
          out.push(sym);
        } else if (sym === 256) {
          break;
        } else {
          const lenIdx = sym - 257;
          if (lenIdx < 0 || lenIdx >= LEN_BASE.length) {
            throw new ApkParseError('CORRUPT_MANIFEST', 'Invalid DEFLATE length code.');
          }
          const length = LEN_BASE[lenIdx] + readBits(LEN_EXTRA[lenIdx]);
          const distSym = decodeSymbol(distTable);
          if (distSym >= DIST_BASE.length) {
            throw new ApkParseError('CORRUPT_MANIFEST', 'Invalid DEFLATE distance code.');
          }
          const dist = DIST_BASE[distSym] + readBits(DIST_EXTRA[distSym]);
          if (dist > out.length) {
            throw new ApkParseError('CORRUPT_MANIFEST', 'Invalid back-reference in DEFLATE stream.');
          }
          for (let i = 0; i < length; i++) {
            out.push(out[out.length - dist]);
          }
        }
      }
    } else {
      throw new ApkParseError('CORRUPT_MANIFEST', 'Invalid DEFLATE block type.');
    }
  }

  return new Uint8Array(out);
}

async function decompressDeflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream !== 'undefined') {
    try {
      const ds = new DecompressionStream('deflate-raw');
      const writer = ds.writable.getWriter();
      const copy = new Uint8Array(compressed.byteLength);
      copy.set(compressed);
      await writer.write(copy);
      await writer.close();
      const ab = await new Response(ds.readable).arrayBuffer();
      return new Uint8Array(ab);
    } catch {
      // Fallback to pure TypeScript inflate if browser DecompressionStream rejects
    }
  }
  return inflateRawFallback(compressed);
}

interface ZipEntryLocation {
  compressionMethod: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
}

async function findManifestZipEntry(file: ApkBlobSource): Promise<ZipEntryLocation> {
  if (!file || typeof file.size !== 'number' || file.size < 22) {
    throw new ApkParseError('INVALID_FILE', 'নির্বাচিত ফাইলটি একটি বৈধ Android APK ফাইল নয়।');
  }

  const headBytes = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (
    headBytes.length < 4 ||
    headBytes[0] !== 0x50 ||
    headBytes[1] !== 0x4b ||
    headBytes[2] !== 0x03 ||
    headBytes[3] !== 0x04
  ) {
    throw new ApkParseError(
      'INVALID_FILE',
      'ফাইলটি সঠিক APK/ZIP ফরম্যাটে নেই। শুধুমাত্র বিল্ড করা .apk ফাইল সিলেক্ট করুন।'
    );
  }

  const tailSize = Math.min(file.size, 65557);
  const tailOffset = file.size - tailSize;
  const tailBuffer = await file.slice(tailOffset, file.size).arrayBuffer();
  const tailView = new DataView(tailBuffer);

  let eocdPos = -1;
  for (let i = tailSize - 22; i >= 0; i--) {
    if (readUint32LE(tailView, i) === 0x06054b50) {
      const commentLen = readUint16LE(tailView, i + 20);
      if (i + 22 + commentLen === tailSize) {
        eocdPos = i;
        break;
      }
    }
  }

  if (eocdPos === -1) {
    throw new ApkParseError('INVALID_FILE', 'APK-এর ZIP ডিরেক্টরি (EOCD) পাওয়া যায়নি। ফাইলটি অসম্পূর্ণ হতে পারে।');
  }

  const cdSize = readUint32LE(tailView, eocdPos + 12);
  const cdOffset = readUint32LE(tailView, eocdPos + 16);

  if (cdSize === 0 || cdOffset + cdSize > file.size) {
    throw new ApkParseError('INVALID_FILE', 'APK Central Directory অসম্পূর্ণ বা ক্ষতিগ্রস্ত।');
  }

  const cdBuffer = await file.slice(cdOffset, cdOffset + cdSize).arrayBuffer();
  const cdView = new DataView(cdBuffer);
  const cdBytes = new Uint8Array(cdBuffer);

  let cursor = 0;
  while (cursor + 46 <= cdBytes.length) {
    const sig = readUint32LE(cdView, cursor);
    if (sig !== 0x02014b50) {
      break;
    }

    const compressionMethod = readUint16LE(cdView, cursor + 10);
    const compressedSize = readUint32LE(cdView, cursor + 20);
    const uncompressedSize = readUint32LE(cdView, cursor + 24);
    const nameLen = readUint16LE(cdView, cursor + 28);
    const extraLen = readUint16LE(cdView, cursor + 30);
    const commentLen = readUint16LE(cdView, cursor + 32);
    const localHeaderOffset = readUint32LE(cdView, cursor + 42);

    const nameStart = cursor + 46;
    if (nameStart + nameLen > cdBytes.length) break;
    const entryName = decodeUtf8(cdBytes.subarray(nameStart, nameStart + nameLen));

    if (entryName === 'AndroidManifest.xml') {
      return {
        compressionMethod,
        compressedSize,
        uncompressedSize,
        localHeaderOffset,
      };
    }

    cursor = nameStart + nameLen + extraLen + commentLen;
  }

  throw new ApkParseError(
    'MISSING_MANIFEST',
    'এই ফাইলের ভেতরে AndroidManifest.xml পাওয়া যায়নি। অনুগ্রহ করে আসল Android APK ফাইল সিলেক্ট করুন।'
  );
}

/**
 * Parses Android binary XML (AXML) buffer to extract manifest packageName,
 * versionCode, and versionName without external dependencies.
 */
export function parseAndroidBinaryManifestXml(axmlBytes: Uint8Array): {
  packageName: string;
  versionCode: number;
  versionName: string;
} {
  if (axmlBytes.length < 16) {
    throw new ApkParseError('CORRUPT_MANIFEST', 'AndroidManifest.xml আকার অত্যন্ত ছোট বা ক্ষতিগ্রস্ত।');
  }

  const view = new DataView(axmlBytes.buffer, axmlBytes.byteOffset, axmlBytes.byteLength);
  const rootType = readUint16LE(view, 0);
  const rootHeaderSize = readUint16LE(view, 2);
  if (rootType !== RES_XML_TYPE || rootHeaderSize < 8) {
    throw new ApkParseError('CORRUPT_MANIFEST', 'AndroidManifest.xml বাইনারি AXML ফরম্যাটে নেই।');
  }

  let strings: string[] = [];
  let resourceMap: number[] = [];

  let offset = rootHeaderSize;
  while (offset + 8 <= axmlBytes.length) {
    const chunkType = readUint16LE(view, offset);
    const chunkHeaderSize = readUint16LE(view, offset + 2);
    const chunkSize = readUint32LE(view, offset + 4);

    if (chunkSize < 8 || offset + chunkSize > axmlBytes.length) {
      break;
    }

    if (chunkType === RES_STRING_POOL_TYPE && chunkSize >= 28) {
      const stringCount = readUint32LE(view, offset + 8);
      const flags = readUint32LE(view, offset + 16);
      const stringsStart = readUint32LE(view, offset + 20);
      const isUtf8 = (flags & (1 << 8)) !== 0;

      const offsetsBase = offset + chunkHeaderSize;
      const poolDataBase = offset + stringsStart;
      strings = new Array<string>(stringCount);

      for (let i = 0; i < stringCount; i++) {
        const entryOffsetPos = offsetsBase + i * 4;
        if (entryOffsetPos + 4 > offset + chunkSize) break;
        const relOffset = readUint32LE(view, entryOffsetPos);
        let p = poolDataBase + relOffset;
        if (p >= offset + chunkSize) {
          strings[i] = '';
          continue;
        }

        if (isUtf8) {
          // UTF-8 length: 1 or 2 bytes for char count, then 1 or 2 bytes for encoded byte count
          const c1 = axmlBytes[p++];
          if ((c1 & 0x80) !== 0 && p < axmlBytes.length) p++;
          let byteLen = axmlBytes[p++];
          if ((byteLen & 0x80) !== 0 && p < axmlBytes.length) {
            byteLen = ((byteLen & 0x7f) << 8) | axmlBytes[p++];
          }
          const end = Math.min(axmlBytes.length, p + byteLen);
          strings[i] = decodeUtf8(axmlBytes.subarray(p, end));
        } else {
          if (p + 2 > axmlBytes.length) {
            strings[i] = '';
            continue;
          }
          let charLen = readUint16LE(view, p);
          p += 2;
          if ((charLen & 0x8000) !== 0 && p + 2 <= axmlBytes.length) {
            charLen = ((charLen & 0x7fff) << 16) | readUint16LE(view, p);
            p += 2;
          }
          const end = Math.min(axmlBytes.length, p + charLen * 2);
          strings[i] = decodeUtf16Le(axmlBytes.subarray(p, end));
        }
      }
    } else if (chunkType === RES_XML_RESOURCE_MAP_TYPE && chunkSize >= 8) {
      const count = Math.floor((chunkSize - chunkHeaderSize) / 4);
      resourceMap = new Array<number>(count);
      const mapBase = offset + chunkHeaderSize;
      for (let i = 0; i < count; i++) {
        resourceMap[i] = readUint32LE(view, mapBase + i * 4);
      }
    } else if (chunkType === RES_XML_START_ELEMENT_TYPE && chunkSize >= 36) {
      const nameIdx = readInt32LE(view, offset + 20);
      const elementName = nameIdx >= 0 && nameIdx < strings.length ? strings[nameIdx] : '';

      if (elementName === 'manifest') {
        const attrStart = readUint16LE(view, offset + 24);
        const attrSize = readUint16LE(view, offset + 26);
        const attrCount = readUint16LE(view, offset + 28);
        const attrsBase = offset + 16 + attrStart;

        let packageName = '';
        let versionName = '';
        let versionCodeMinor: number | null = null;
        let versionCodeMajor: number | null = null;

        for (let i = 0; i < attrCount; i++) {
          const aOff = attrsBase + i * attrSize;
          if (aOff + 20 > offset + chunkSize) break;

          const attrNameIdx = readInt32LE(view, aOff + 4);
          const rawValueIdx = readInt32LE(view, aOff + 8);
          const dataType = axmlBytes[aOff + 15];
          const dataVal = readUint32LE(view, aOff + 16);

          const attrName =
            attrNameIdx >= 0 && attrNameIdx < strings.length ? strings[attrNameIdx] : '';
          const attrResId =
            attrNameIdx >= 0 && attrNameIdx < resourceMap.length ? resourceMap[attrNameIdx] : 0;

          const readStringAttr = (): string => {
            if (rawValueIdx >= 0 && rawValueIdx < strings.length) {
              return strings[rawValueIdx];
            }
            if (dataType === TYPE_STRING && dataVal < strings.length) {
              return strings[dataVal];
            }
            if (dataType === TYPE_INT_DEC || dataType === TYPE_INT_HEX) {
              return String(readInt32LE(view, aOff + 16));
            }
            return '';
          };

          if (attrResId === ATTR_RES_ID_VERSION_CODE || attrName === 'versionCode') {
            if (dataType === TYPE_INT_DEC || dataType === TYPE_INT_HEX) {
              versionCodeMinor = dataVal >>> 0;
            } else {
              const parsed = Number.parseInt(readStringAttr(), 10);
              if (Number.isInteger(parsed) && parsed >= 1) {
                versionCodeMinor = parsed;
              }
            }
          } else if (attrResId === ATTR_RES_ID_VERSION_CODE_MAJOR || attrName === 'versionCodeMajor') {
            if (dataType === TYPE_INT_DEC || dataType === TYPE_INT_HEX) {
              versionCodeMajor = dataVal >>> 0;
            }
          } else if (attrResId === ATTR_RES_ID_VERSION_NAME || attrName === 'versionName') {
            versionName = readStringAttr().trim();
          } else if (attrName === 'package') {
            packageName = readStringAttr().trim();
          }
        }

        const finalVersionCode =
          versionCodeMinor !== null
            ? versionCodeMajor !== null && versionCodeMajor > 0
              ? versionCodeMajor * 4294967296 + versionCodeMinor
              : versionCodeMinor
            : 0;

        if (!packageName) {
          throw new ApkParseError('INVALID_PACKAGE', 'APK ম্যানিফেস্টে Package Name পাওয়া যায়নি।');
        }
        if (!Number.isInteger(finalVersionCode) || finalVersionCode < 1 || !versionName) {
          throw new ApkParseError(
            'MISSING_VERSION',
            'APK থেকে versionCode বা versionName পাওয়া যায়নি।'
          );
        }

        return {
          packageName,
          versionCode: finalVersionCode,
          versionName,
        };
      }
    }

    offset += chunkSize;
  }

  throw new ApkParseError(
    'CORRUPT_MANIFEST',
    'AndroidManifest.xml এর ভেতরে <manifest> ট্যাগ পাওয়া যায়নি।'
  );
}

/**
 * Parses an APK File or Blob-like source locally on the client without reading the whole archive
 * into memory (uses ZIP central directory + byte slicing for mobile reliability).
 */
export async function parseApkFile(
  file: ApkBlobSource,
  expectedPackageName: string = EXPECTED_NEXORA_PACKAGE
): Promise<ParsedApkMetadata> {
  const entry = await findManifestZipEntry(file);

  if (entry.compressionMethod !== 0 && entry.compressionMethod !== 8) {
    throw new ApkParseError(
      'UNSUPPORTED_COMPRESSION',
      `অসমর্থিত ZIP কম্প্রেশন মেথড (${entry.compressionMethod})।`
    );
  }

  if (entry.localHeaderOffset + 30 > file.size) {
    throw new ApkParseError('CORRUPT_MANIFEST', 'AndroidManifest.xml লোকাল হেডার অসম্পূর্ণ।');
  }

  const localHeaderBuf = await file
    .slice(entry.localHeaderOffset, entry.localHeaderOffset + 30)
    .arrayBuffer();
  const lhView = new DataView(localHeaderBuf);
  if (readUint32LE(lhView, 0) !== 0x04034b50) {
    throw new ApkParseError('CORRUPT_MANIFEST', 'অবৈধ APK লোকাল হেডার সিগনেচার।');
  }

  const lhNameLen = readUint16LE(lhView, 26);
  const lhExtraLen = readUint16LE(lhView, 28);
  const dataStart = entry.localHeaderOffset + 30 + lhNameLen + lhExtraLen;
  const dataEnd = dataStart + entry.compressedSize;

  if (dataEnd > file.size) {
    throw new ApkParseError('CORRUPT_MANIFEST', 'AndroidManifest.xml ডেটা ফাইলের বাইরে চলে গেছে।');
  }

  const payloadBuf = new Uint8Array(await file.slice(dataStart, dataEnd).arrayBuffer());
  const manifestBytes =
    entry.compressionMethod === 0 ? payloadBuf : await decompressDeflateRaw(payloadBuf);

  const parsed = parseAndroidBinaryManifestXml(manifestBytes);

  if (expectedPackageName && parsed.packageName !== expectedPackageName) {
    throw new ApkParseError(
      'INVALID_PACKAGE',
      `ভুল প্যাকেজ নাম (${parsed.packageName})। শুধুমাত্র ${expectedPackageName} APK গ্রহণযোগ্য।`
    );
  }

  return {
    packageName: parsed.packageName,
    versionCode: parsed.versionCode,
    versionName: parsed.versionName,
    fileName: file.name || `Nexora-v${parsed.versionName}-code${parsed.versionCode}.apk`,
    fileSizeBytes: file.size,
  };
}

/**
 * Pure numeric versionCode update comparison rule used across Student App & unit tests.
 */
export function shouldShowUpdatePopup(params: {
  enabled: boolean;
  publishedVersionCode: number;
  installedVersionCode: number;
  packageName?: string;
  apkUrl?: string;
}): boolean {
  if (!params.enabled) return false;
  if (
    params.packageName &&
    params.packageName.trim() !== '' &&
    params.packageName.trim() !== EXPECTED_NEXORA_PACKAGE
  ) {
    return false;
  }
  if (!params.apkUrl || !params.apkUrl.trim().startsWith('https://')) {
    return false;
  }
  if (!Number.isInteger(params.publishedVersionCode) || params.publishedVersionCode < 1) {
    return false;
  }
  if (!Number.isInteger(params.installedVersionCode) || params.installedVersionCode < 1) {
    return false;
  }
  return params.publishedVersionCode > params.installedVersionCode;
}
