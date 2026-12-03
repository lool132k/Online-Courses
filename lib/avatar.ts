import sharp from 'sharp';

export const avatarLimit = 2 * 1024 * 1024;
const formats: Record<string, (bytes: Buffer) => boolean> = {
  'image/jpeg': bytes => bytes.subarray(0, 3).toString('hex') === 'ffd8ff',
  'image/png': bytes => bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a',
  'image/webp': bytes => bytes.subarray(0, 4).toString() === 'RIFF' && bytes.subarray(8, 12).toString() === 'WEBP',
};

export async function encodeAvatar(bytes: Buffer, mime: string) {
  if (!bytes.length || bytes.length > avatarLimit) return null;
  const detected = Object.keys(formats).find(format => formats[format](bytes));
  if (!detected || (mime && mime !== 'application/octet-stream' && mime !== detected)) return null;
  try {
    return await sharp(bytes, { limitInputPixels: 16_000_000, failOn: 'error' })
      .autoOrient()
      .resize(384, 384, { fit: 'cover', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    return null;
  }
}
