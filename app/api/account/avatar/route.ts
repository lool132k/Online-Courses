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
  return active ? { bucket: session.client.storage.from('profile-avatars'), path: `${session.user.id}/avatar.webp` } : null;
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
    const { data, error } = await storage.bucket.download(storage.path);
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
    const { error } = await storage.bucket.upload(storage.path, image, { contentType: 'image/webp', cacheControl: '0', upsert: true });
    if (error) throw error;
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
    const { error } = await storage.bucket.remove([storage.path]);
    if (error) throw error;
    return courseReply({ message: 'Фото удалено.' });
  } catch {
    return courseReply({ message: 'Не удалось удалить фото. Попробуйте ещё раз.' }, 503);
  }
}
