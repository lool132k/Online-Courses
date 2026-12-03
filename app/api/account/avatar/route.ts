import type { NextRequest } from 'next/server';
import { avatarLimit, encodeAvatar } from '../../../../lib/avatar';
import { courseError, courseReply, courseSession, privateHeaders, validCourseOrigin } from '../../../../lib/course-api';

export const runtime = 'nodejs';
const requestLimit = avatarLimit + 16384;

async function avatarStorage() {
  const session = await courseSession();
  if (!session) return null;
  const { data: active, error } = await session.client.rpc('session_is_active');
  if (error) throw error;
  return active ? {
    client: session.client, bucket: session.client.storage.from('profile-avatars'), userId: session.user.id,
    legacyPath: `${session.user.id}/avatar.webp`,
  } : null;
}

async function readUpload(request: NextRequest, contentType: string) {
  const reader = request.body?.getReader();
  if (!reader) return { error: 'invalid' } as const;
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    for (let part = await reader.read(); !part.done; part = await reader.read()) {
      length += part.value.byteLength;
      if (length > requestLimit) {
        await reader.cancel().catch(() => undefined);
        return { error: 'size' } as const;
      }
      chunks.push(part.value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    const form = await new Response(bytes, { headers: { 'Content-Type': contentType } }).formData();
    return { form };
  } catch {
    return { error: 'invalid' } as const;
  } finally {
    reader.releaseLock();
  }
}

export async function GET() {
  try {
    const storage = await avatarStorage();
    if (!storage) return courseError('unauthorized');
    const profile = await storage.client.from('profiles').select('avatar_path').eq('id', storage.userId).maybeSingle();
    if (profile.error) throw profile.error;
    if (!profile.data) return courseError('unauthorized');
    const path = profile.data.avatar_path ?? storage.legacyPath;
    if (!path) return new Response(null, { status: 404, headers: privateHeaders });
    const { data, error } = await storage.bucket.download(path);
    if (error) {
      if (error.message.startsWith('Object not found') || ('statusCode' in error && Number(error.statusCode) === 404)) {
        return new Response(null, { status: 404, headers: privateHeaders });
      }
      throw error;
    }
    return new Response(data, { headers: {
      ...privateHeaders,
      'Content-Type': 'image/webp',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch {
    return courseReply({ message: 'Не удалось загрузить фото профиля.' }, 503);
  }
}

export async function POST(request: NextRequest) {
  if (!validCourseOrigin(request)) return courseError('forbidden');
  const type = request.headers.get('content-type');
  if (!type || !/^multipart\/form-data\s*;/i.test(type)) return courseError('invalid');
  if (Number(request.headers.get('content-length')) > requestLimit) {
    return courseReply({ message: 'Максимальный размер фото — 2 МБ.' }, 413);
  }
  try {
    const storage = await avatarStorage();
    if (!storage) return courseError('unauthorized');
    const upload = await readUpload(request, type);
    if (upload.error === 'size') return courseReply({ message: 'Максимальный размер фото — 2 МБ.' }, 413);
    if (!upload.form) return courseError('invalid');
    const file = upload.form.get('avatar');
    if (!(file instanceof File) || upload.form.getAll('avatar').length !== 1) return courseError('invalid');
    if (!file.size || file.size > avatarLimit) return courseReply({ message: 'Выберите фото размером до 2 МБ.' }, 413);
    const image = await encodeAvatar(Buffer.from(await file.arrayBuffer()), file.type);
    if (!image) return courseReply({ message: 'Не удалось прочитать фото. Выберите JPEG, PNG или WebP.' }, 400);
    const path = `${storage.userId}/${crypto.randomUUID()}.webp`;
    const saved = await storage.bucket.upload(path, image, { contentType: 'image/webp', cacheControl: '0' });
    if (saved.error) throw saved.error;
    const changed = await storage.client.rpc('set_profile_avatar', { p_path: path });
    if (changed.error) {
      // Storage policy protects the current file if the database committed before the response was lost.
      await storage.bucket.remove([path]);
      throw changed.error;
    }
    if (changed.data && changed.data !== path) await storage.bucket.remove([changed.data]);
    return courseReply({ message: 'Фото профиля сохранено.' }, 201);
  } catch {
    return courseReply({ message: 'Не удалось сохранить фото. Попробуйте ещё раз.' }, 503);
  }
}

export async function DELETE(request: NextRequest) {
  if (!validCourseOrigin(request)) return courseError('forbidden');
  try {
    const storage = await avatarStorage();
    if (!storage) return courseError('unauthorized');
    const changed = await storage.client.rpc('set_profile_avatar', { p_path: null });
    if (changed.error) throw changed.error;
    if (changed.data) {
      const { error } = await storage.bucket.remove([changed.data]);
      if (error) throw error;
    }
    return courseReply({ message: 'Фото удалено.' });
  } catch {
    return courseReply({ message: 'Не удалось удалить фото. Попробуйте ещё раз.' }, 503);
  }
}
