import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import {
  ApkParseError,
  parseAndroidBinaryManifestXml,
  parseApkFile,
  shouldShowUpdatePopup,
  type ApkBlobSource,
} from './apkManifestParser';

function u16(val: number): number[] {
  return [val & 0xff, (val >>> 8) & 0xff];
}

function u32(val: number): number[] {
  return [
    val & 0xff,
    (val >>> 8) & 0xff,
    (val >>> 16) & 0xff,
    (val >>> 24) & 0xff,
  ];
}

function i32(val: number): number[] {
  return u32(val >>> 0);
}

/**
 * Builds a real Android Binary XML (AXML) buffer containing string pool,
 * resource map, and `<manifest>` attributes.
 */
function buildMockAxml(options: {
  packageName: string;
  versionCode: number;
  versionName: string;
  utf8Strings?: boolean;
}): Uint8Array {
  const strings = [
    'versionCode',
    'versionName',
    'package',
    'manifest',
    'http://schemas.android.com/apk/res/android',
    options.packageName,
    options.versionName,
  ];

  // String pool encoding
  const stringOffsets: number[] = [];
  const stringData: number[] = [];

  for (const s of strings) {
    stringOffsets.push(stringData.length);
    if (options.utf8Strings) {
      const utf8 = Buffer.from(s, 'utf8');
      stringData.push(s.length & 0x7f);
      stringData.push(utf8.length & 0x7f);
      for (const b of utf8) stringData.push(b);
      stringData.push(0);
    } else {
      const utf16 = Buffer.from(s, 'utf16le');
      stringData.push(...u16(s.length));
      for (const b of utf16) stringData.push(b);
      stringData.push(0, 0);
    }
  }
  while (stringData.length % 4 !== 0) stringData.push(0);

  const spHeaderSize = 28;
  const spStringsStart = spHeaderSize + strings.length * 4;
  const spChunkSize = spStringsStart + stringData.length;
  const spFlags = options.utf8Strings ? 1 << 8 : 0;

  const stringPoolChunk: number[] = [
    ...u16(0x0001),
    ...u16(spHeaderSize),
    ...u32(spChunkSize),
    ...u32(strings.length),
    ...u32(0), // styleCount
    ...u32(spFlags),
    ...u32(spStringsStart),
    ...u32(0), // stylesStart
    ...stringOffsets.flatMap((off) => u32(off)),
    ...stringData,
  ];

  // Resource map matching indices 0 ('versionCode'), 1 ('versionName')
  const resMapIds = [0x0101021b, 0x0101021c];
  const resMapChunk: number[] = [
    ...u16(0x0180),
    ...u16(8),
    ...u32(8 + resMapIds.length * 4),
    ...resMapIds.flatMap((id) => u32(id)),
  ];

  // <manifest> Start Element (type 0x0102, headerSize 16, chunkSize 36 + 3*20)
  const buildAttr = (
    nsIdx: number,
    nameIdx: number,
    rawValIdx: number,
    dataType: number,
    dataVal: number
  ): number[] => [
    ...i32(nsIdx),
    ...i32(nameIdx),
    ...i32(rawValIdx),
    ...u16(8), // size
    0, // res0
    dataType & 0xff,
    ...u32(dataVal),
  ];

  const attrs = [
    ...buildAttr(4, 0, -1, 0x10, options.versionCode), // android:versionCode
    ...buildAttr(4, 1, 6, 0x03, 6), // android:versionName
    ...buildAttr(-1, 2, 5, 0x03, 5), // package
  ];

  const startElemChunk: number[] = [
    ...u16(0x0102),
    ...u16(16),
    ...u32(36 + attrs.length),
    ...u32(1), // lineNumber
    ...i32(-1), // comment
    ...i32(-1), // ns
    ...u32(3), // name index ('manifest')
    ...u16(20), // attributeStart (relative to offset + 16)
    ...u16(20), // attributeSize
    ...u16(3), // attributeCount
    ...u16(0), // idIndex
    ...u16(0), // classIndex
    ...u16(0), // styleIndex
    ...attrs,
  ];

  const totalSize = 8 + stringPoolChunk.length + resMapChunk.length + startElemChunk.length;
  return new Uint8Array([
    ...u16(0x0003),
    ...u16(8),
    ...u32(totalSize),
    ...stringPoolChunk,
    ...resMapChunk,
    ...startElemChunk,
  ]);
}

function buildMockZip(entries: Array<{ name: string; data: Uint8Array; deflate?: boolean }>): Uint8Array {
  const fileParts: number[] = [];
  const cdParts: number[] = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = Buffer.from(entry.name, 'utf8');
    const method = entry.deflate ? 8 : 0;
    const payload = entry.deflate ? deflateRawSync(entry.data) : entry.data;
    const localHeaderOffset = offset;

    const localHeader = [
      ...u32(0x04034b50),
      ...u16(20),
      ...u16(0),
      ...u16(method),
      ...u16(0),
      ...u16(0),
      ...u32(0), // crc ignored by manifest parser
      ...u32(payload.length),
      ...u32(entry.data.length),
      ...u16(nameBytes.length),
      ...u16(0),
      ...nameBytes,
      ...payload,
    ];
    fileParts.push(...localHeader);
    offset += localHeader.length;

    const cdEntry = [
      ...u32(0x02014b50),
      ...u16(20),
      ...u16(20),
      ...u16(0),
      ...u16(method),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(payload.length),
      ...u32(entry.data.length),
      ...u16(nameBytes.length),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u16(0),
      ...u32(0),
      ...u32(localHeaderOffset),
      ...nameBytes,
    ];
    cdParts.push(...cdEntry);
  }

  const cdOffset = fileParts.length;
  const cdSize = cdParts.length;
  const eocd = [
    ...u32(0x06054b50),
    ...u16(0),
    ...u16(0),
    ...u16(entries.length),
    ...u16(entries.length),
    ...u32(cdSize),
    ...u32(cdOffset),
    ...u16(0),
  ];

  return new Uint8Array([...fileParts, ...cdParts, ...eocd]);
}

function toBlobSource(name: string, bytes: Uint8Array): ApkBlobSource {
  return {
    name,
    size: bytes.length,
    slice(start = 0, end = bytes.length) {
      const sub = bytes.subarray(start, end);
      return {
        async arrayBuffer() {
          return sub.buffer.slice(sub.byteOffset, sub.byteOffset + sub.byteLength);
        },
      };
    },
  };
}

describe('APK Manifest Parser & Update Comparison', () => {
  it('parses deflated AndroidManifest.xml with UTF-16 strings from a Nexora APK', async () => {
    const manifest = buildMockAxml({
      packageName: 'com.nexora.education',
      versionCode: 12,
      versionName: '1.0.12',
      utf8Strings: false,
    });
    const apkBytes = buildMockZip([
      { name: 'classes.dex', data: new Uint8Array([1, 2, 3, 4]), deflate: false },
      { name: 'AndroidManifest.xml', data: manifest, deflate: true },
    ]);

    const parsed = await parseApkFile(toBlobSource('Nexora-v1.0.12-code12.apk', apkBytes));
    assert.equal(parsed.packageName, 'com.nexora.education');
    assert.equal(parsed.versionCode, 12);
    assert.equal(parsed.versionName, '1.0.12');
    assert.equal(parsed.fileName, 'Nexora-v1.0.12-code12.apk');
    assert.equal(parsed.fileSizeBytes, apkBytes.length);
  });

  it('parses stored AndroidManifest.xml with UTF-8 string pool', async () => {
    const manifest = buildMockAxml({
      packageName: 'com.nexora.education',
      versionCode: 25,
      versionName: '1.0.25',
      utf8Strings: true,
    });
    const apkBytes = buildMockZip([
      { name: 'AndroidManifest.xml', data: manifest, deflate: false },
    ]);

    const parsed = await parseApkFile(toBlobSource('Nexora-v1.0.25-code25.apk', apkBytes));
    assert.equal(parsed.versionCode, 25);
    assert.equal(parsed.versionName, '1.0.25');
  });

  it('rejects APK with wrong package name', async () => {
    const manifest = buildMockAxml({
      packageName: 'com.other.app',
      versionCode: 14,
      versionName: '1.0.14',
    });
    const apkBytes = buildMockZip([
      { name: 'AndroidManifest.xml', data: manifest, deflate: true },
    ]);

    await assert.rejects(
      () => parseApkFile(toBlobSource('other.apk', apkBytes)),
      (err: unknown) => err instanceof ApkParseError && err.code === 'INVALID_PACKAGE'
    );
  });

  it('rejects non-APK files cleanly', async () => {
    const badBytes = Buffer.from('not-an-apk-binary', 'utf8');
    await assert.rejects(
      () => parseApkFile(toBlobSource('fake.apk', badBytes)),
      (err: unknown) => err instanceof ApkParseError && err.code === 'INVALID_FILE'
    );
  });

  it('rejects ZIP archives missing AndroidManifest.xml', async () => {
    const zipBytes = buildMockZip([{ name: 'README.txt', data: Buffer.from('hello'), deflate: false }]);
    await assert.rejects(
      () => parseApkFile(toBlobSource('archive.apk', zipBytes)),
      (err: unknown) => err instanceof ApkParseError && err.code === 'MISSING_MANIFEST'
    );
  });

  it('rejects corrupt binary XML directly', () => {
    assert.throws(
      () => parseAndroidBinaryManifestXml(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16])),
      (err: unknown) => err instanceof ApkParseError && err.code === 'CORRUPT_MANIFEST'
    );
  });

  it('compares numeric versionCode strictly and avoids popup on same/newer/disabled versions', () => {
    assert.equal(
      shouldShowUpdatePopup({
        enabled: true,
        publishedVersionCode: 12,
        installedVersionCode: 11,
        packageName: 'com.nexora.education',
        apkUrl: 'https://drive.google.com/file/d/abc1234567890/view',
      }),
      true
    );

    // Same version -> no popup
    assert.equal(
      shouldShowUpdatePopup({
        enabled: true,
        publishedVersionCode: 12,
        installedVersionCode: 12,
        packageName: 'com.nexora.education',
        apkUrl: 'https://drive.google.com/file/d/abc1234567890/view',
      }),
      false
    );

    // Installed newer than published -> no popup
    assert.equal(
      shouldShowUpdatePopup({
        enabled: true,
        publishedVersionCode: 12,
        installedVersionCode: 13,
        packageName: 'com.nexora.education',
        apkUrl: 'https://drive.google.com/file/d/abc1234567890/view',
      }),
      false
    );

    // Disabled -> no popup
    assert.equal(
      shouldShowUpdatePopup({
        enabled: false,
        publishedVersionCode: 15,
        installedVersionCode: 10,
        packageName: 'com.nexora.education',
        apkUrl: 'https://drive.google.com/file/d/abc1234567890/view',
      }),
      false
    );
  });
});
