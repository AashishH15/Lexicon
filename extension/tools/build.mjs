// Shared build helpers for both platform build scripts.
// Files resolve from the platform dir first, then from shared/ and any
// additional source directories supplied by the platform build.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { deflateRawSync } from "node:zlib";

export function readManifest(platformDir, requiredFields) {
  const manifest = JSON.parse(
    readFileSync(join(platformDir, "manifest.json"), "utf-8"),
  );
  for (const field of requiredFields) {
    if (!(field in manifest)) {
      throw new Error(`manifest.json is missing required field: ${field}`);
    }
  }
  if (manifest.manifest_version !== 3) {
    throw new Error(
      `manifest_version must be 3, got ${manifest.manifest_version}`,
    );
  }
  if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) {
    throw new Error(
      `version must be semver like 0.1.0, got "${manifest.version}"`,
    );
  }
  return manifest;
}

export function stageDist({
  platformDir,
  sharedDir,
  distDir,
  files,
  additionalDirs = [],
}) {
  rmSync(distDir, { recursive: true, force: true });
  mkdirSync(distDir, { recursive: true });
  const sourceDirs = [platformDir, sharedDir, ...additionalDirs];
  for (const file of files) {
    const candidates = sourceDirs.map((sourceDir) => join(sourceDir, file));
    const src = candidates.find((c) => existsSync(c));
    if (!src) {
      throw new Error(
        `ship file not found in ${sourceDirs.join(", ")}: ${file}`,
      );
    }
    const dest = join(distDir, file);
    mkdirSync(dirname(dest), { recursive: true });
    cpSync(src, dest);
  }
}

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let bit = 0; bit < 8; bit++) {
    c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC32_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function dosTimestamp(date) {
  const year = Math.max(1980, date.getUTCFullYear());
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  return {
    time: ((hours & 0x1f) << 11) | ((minutes & 0x3f) << 5) | (seconds & 0x1f),
    date: (((year - 1980) & 0x7f) << 9) | ((month & 0x0f) << 5) | (day & 0x1f),
  };
}

function collectFiles(rootDir, currentDir = rootDir) {
  const files = [];
  for (const entry of readdirSync(currentDir, { withFileTypes: true })) {
    const fullPath = join(currentDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectFiles(rootDir, fullPath));
    } else if (entry.isFile()) {
      // Force POSIX "/" separators on every platform (Windows .NET ZipFile emits "\").
      const name = relative(rootDir, fullPath).split("\\").join("/");
      files.push({ name, fullPath });
    }
  }
  return files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function packArchive(distDir, outPath, { overrides = new Map() } = {}) {
  mkdirSync(dirname(outPath), { recursive: true });
  rmSync(outPath, { force: true });

  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  const entries = collectFiles(distDir);

  for (const { name, fullPath } of entries) {
    const nameBytes = Buffer.from(name, "utf-8");
    const raw = overrides.has(name) ? overrides.get(name) : readFileSync(fullPath);
    const deflated = deflateRawSync(raw, { level: 9 });
    const useDeflate = deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const checksum = crc32(raw);
    const { time, date } = dosTimestamp(statSync(fullPath).mtime);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0x0800, 6);
    localHeader.writeUInt16LE(method, 8);
    localHeader.writeUInt16LE(time, 10);
    localHeader.writeUInt16LE(date, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(body.length, 18);
    localHeader.writeUInt32LE(raw.length, 22);
    localHeader.writeUInt16LE(nameBytes.length, 26);
    localHeader.writeUInt16LE(0, 28);
    localChunks.push(localHeader, nameBytes, body);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(0x0314, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0x0800, 8);
    centralHeader.writeUInt16LE(method, 10);
    centralHeader.writeUInt16LE(time, 12);
    centralHeader.writeUInt16LE(date, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(body.length, 20);
    centralHeader.writeUInt32LE(raw.length, 24);
    centralHeader.writeUInt16LE(nameBytes.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE((0o100644 << 16) >>> 0, 38);
    centralHeader.writeUInt32LE(offset, 42);
    centralChunks.push(centralHeader, nameBytes);

    offset += localHeader.length + nameBytes.length + body.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  writeFileSync(outPath, Buffer.concat([...localChunks, centralDir, eocd]));
  return outPath;
}
