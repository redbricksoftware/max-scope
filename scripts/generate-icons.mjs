#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(__dirname, '..');
const buildDir = join(repoRoot, 'build');
const sourcePng = join(buildDir, 'icon.png');
const icnsOut = join(buildDir, 'icon.icns');
const icoOut = join(buildDir, 'icon.ico');

if (!existsSync(sourcePng)) {
  console.error(`Missing source icon: ${sourcePng}`);
  process.exit(1);
}

const tempDir = mkdtempSync(join(tmpdir(), 'max-scope-icons-'));

function resizePngWithSips(input, output, size) {
  execFileSync('sips', ['-z', String(size), String(size), input, '--out', output], {
    stdio: 'pipe'
  });
}

function writeIcns(entries, outputPath) {
  // Apple ICNS container: 'icns' (4 bytes) + total BE uint32 length (4 bytes)
  // Followed by entries: ostype (4 bytes) + entry BE uint32 length (8 + payload.length) + PNG payload
  const chunks = [];
  let totalSize = 8;

  for (const { type, data } of entries) {
    const entryHeader = Buffer.alloc(8);
    entryHeader.write(type, 0, 4, 'ascii');
    entryHeader.writeUInt32BE(8 + data.length, 4);
    chunks.push(entryHeader, data);
    totalSize += 8 + data.length;
  }

  const fileHeader = Buffer.alloc(8);
  fileHeader.write('icns', 0, 4, 'ascii');
  fileHeader.writeUInt32BE(totalSize, 4);

  writeFileSync(outputPath, Buffer.concat([fileHeader, ...chunks]));
}

function writeIco(pngBuffers, sizes, outputPath) {
  // ICONDIR header (6 bytes) + ICONDIRENTRY array (16 bytes each) + PNG payloads
  const headerSize = 6;
  const entrySize = 16;
  const count = pngBuffers.length;
  let offset = headerSize + entrySize * count;

  const header = Buffer.alloc(headerSize);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // image type: 1 = icon
  header.writeUInt16LE(count, 4);

  const entries = [];
  for (let i = 0; i < count; i++) {
    const size = sizes[i];
    const data = pngBuffers[i];
    const entry = Buffer.alloc(entrySize);
    entry.writeUInt8(size >= 256 ? 0 : size, 0); // width (0 means 256)
    entry.writeUInt8(size >= 256 ? 0 : size, 1); // height (0 means 256)
    entry.writeUInt8(0, 2); // color palette count
    entry.writeUInt8(0, 3); // reserved
    entry.writeUInt16LE(1, 4); // color planes
    entry.writeUInt16LE(32, 6); // bits per pixel
    entry.writeUInt32LE(data.length, 8); // byte size
    entry.writeUInt32LE(offset, 12); // payload offset
    entries.push(entry);
    offset += data.length;
  }

  writeFileSync(outputPath, Buffer.concat([header, ...entries, ...pngBuffers]));
}

try {
  if (process.platform !== 'darwin') {
    console.error(
      'scripts/generate-icons.mjs requires macOS (sips) to regenerate icon.icns and icon.ico from icon.png.'
    );
    process.exitCode = 1;
  } else {
    const cache = new Map();
    const getPng = (size) => {
      if (!cache.has(size)) {
        const framePath = join(tempDir, `icon-${size}.png`);
        if (size === 1024) {
          cache.set(size, readFileSync(sourcePng));
        } else {
          resizePngWithSips(sourcePng, framePath, size);
          cache.set(size, readFileSync(framePath));
        }
      }
      return cache.get(size);
    };

    const icnsSpecs = [
      { type: 'icp4', size: 16 },   // 16x16
      { type: 'icp5', size: 32 },   // 32x32
      { type: 'icp6', size: 64 },   // 64x64
      { type: 'ic07', size: 128 },  // 128x128
      { type: 'ic08', size: 256 },  // 256x256
      { type: 'ic09', size: 512 },  // 512x512
      { type: 'ic10', size: 1024 }, // 512x512@2x
      { type: 'ic11', size: 32 },   // 16x16@2x
      { type: 'ic12', size: 64 },   // 32x32@2x
      { type: 'ic13', size: 256 },  // 128x128@2x
      { type: 'ic14', size: 512 }   // 256x256@2x
    ];
    writeIcns(
      icnsSpecs.map(({ type, size }) => ({ type, data: getPng(size) })),
      icnsOut
    );
    console.log(`Generated ${icnsOut}`);

    const icoSizes = [16, 24, 32, 48, 64, 128, 256];
    writeIco(icoSizes.map(getPng), icoSizes, icoOut);
    console.log(`Generated ${icoOut}`);
  }
} finally {
  rmSync(tempDir, { recursive: true, force: true });
}
