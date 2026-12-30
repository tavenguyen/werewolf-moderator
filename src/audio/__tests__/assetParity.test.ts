import { describe, expect, it } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import { AUDIO_MANIFEST } from '../audioManifest';
import { CUSTOM_EMOJI_MANIFEST } from '../customEmojiManifest';
import { MEME_SOUNDBOARD_ITEMS } from '../memeSoundboard';

const PUBLIC_DIR = path.resolve(import.meta.dir, '../../../public');
const CUSTOM_EMOJI_DIR = path.join(PUBLIC_DIR, 'images', 'custom-emojis');
const ROLE_IMAGE_DIR = path.join(PUBLIC_DIR, 'images', 'roles');

const MAX_CUSTOM_EMOJI_BYTES = 100 * 1024;
const MAX_ROLE_WEBP_BYTES = 150 * 1024;
const EMOJI_EXTENSIONS = new Set(['.png', '.webp', '.gif']);

function resolvePublicAsset(urlPath: string): string {
  const normalized = urlPath.replace(/^\/+/, '');
  return path.join(PUBLIC_DIR, normalized);
}

describe('Asset parity & media integrity gates', () => {
  it('mọi MEME_SOUNDBOARD_ITEMS đều có audioKey hợp lệ trong AUDIO_MANIFEST', () => {
    const missing = MEME_SOUNDBOARD_ITEMS.filter(
      (item) => !Object.prototype.hasOwnProperty.call(AUDIO_MANIFEST, item.audioKey)
    ).map((item) => `${item.id}:${item.audioKey}`);

    expect(missing).toEqual([]);
  });

  it('mọi đường dẫn trong AUDIO_MANIFEST đều tồn tại trên ổ đĩa trong public/', () => {
    const missing = Object.entries(AUDIO_MANIFEST)
      .filter(([, entry]) => !fs.existsSync(resolvePublicAsset(entry.path)))
      .map(([key, entry]) => `${key}:${entry.path}`);

    expect(missing).toEqual([]);
  });

  it('mọi file trong CUSTOM_EMOJI_MANIFEST tồn tại, 0 < size <= 100 KB', () => {
    const invalid: string[] = [];

    for (const item of CUSTOM_EMOJI_MANIFEST) {
      const fullPath = resolvePublicAsset(item.url);
      if (!fs.existsSync(fullPath)) {
        invalid.push(`missing:${item.url}`);
        continue;
      }
      const stat = fs.statSync(fullPath);
      if (stat.size <= 0 || stat.size > MAX_CUSTOM_EMOJI_BYTES) {
        invalid.push(`size(${stat.size}B):${item.url}`);
      }
    }

    expect(invalid).toEqual([]);
  });

  it('không có file .png/.webp/.gif mồ côi trong public/images/custom-emojis/', () => {
    const referenced = new Set(
      CUSTOM_EMOJI_MANIFEST.map((item) => path.basename(item.url).toLowerCase())
    );
    const orphans = fs
      .readdirSync(CUSTOM_EMOJI_DIR, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => entry.name)
      .filter((name) => EMOJI_EXTENSIONS.has(path.extname(name).toLowerCase()))
      .filter((name) => !referenced.has(name.toLowerCase()));

    expect(orphans).toEqual([]);
  });

  it('mọi public/images/roles/*.webp có magic bytes WebP thật (RIFF...WEBP) và <= 150 KB', () => {
    const files = fs
      .readdirSync(ROLE_IMAGE_DIR, { withFileTypes: true })
      .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.webp'))
      .map((entry) => entry.name)
      .sort();

    expect(files.length).toBeGreaterThan(0);

    const violations: string[] = [];
    for (const file of files) {
      const fullPath = path.join(ROLE_IMAGE_DIR, file);
      const stat = fs.statSync(fullPath);
      const buf = fs.readFileSync(fullPath);
      const riff = buf.length >= 4 ? buf.subarray(0, 4).toString('ascii') : '';
      const webp = buf.length >= 12 ? buf.subarray(8, 12).toString('ascii') : '';

      if (riff !== 'RIFF' || webp !== 'WEBP') {
        violations.push(`bad-magic(${riff}/${webp}):${file}`);
      }
      if (stat.size > MAX_ROLE_WEBP_BYTES) {
        violations.push(`oversize(${stat.size}B):${file}`);
      }
    }

    expect(violations).toEqual([]);
  });
});
