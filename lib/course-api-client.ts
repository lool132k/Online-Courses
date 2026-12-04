import type { Material, StudentResults } from './learning-types';
import type { AdminAction, AdminResource, AdminQuery, ChoiceKind } from './admin-types';

export class CourseApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
  }
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  try {
    const response = await fetch(url, { cache: 'no-store', ...options });
    const result = await response.json();
    if (!response.ok) throw new CourseApiError(result.message ?? 'Не удалось выполнить запрос.', response.status);
    return result as T;
  } catch (error) {
    if (error instanceof CourseApiError) throw error;
    throw new CourseApiError('Не удалось связаться с сервером. Попробуйте ещё раз.', 0);
  }
}

export function courseAction<T>(
  area: 'learning' | 'studio', action: string, course?: string, lesson?: number, data?: object, signal?: AbortSignal,
) {
  if (['mine', 'list', 'get', 'course', 'lesson', 'choices'].includes(action)) {
    const query = new URLSearchParams({ action });
    if (course) query.set('course', course);
    if (lesson) query.set('lesson', String(lesson));
    return request<T>(`/api/${area}?${query}`, { signal });
  }
  return request<T>(`/api/${area}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, course, lesson, data }),
    signal,
  });
}

export function uploadMaterial(file: File, uploadId: string, onProgress: (percent: number) => void) {
  const body = new FormData();
  body.set('file', file);
  body.set('uploadId', uploadId);
  return new Promise<Material>((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.upload.addEventListener('progress', event => {
      if (event.lengthComputable && event.total > 0) onProgress(Math.floor(event.loaded / event.total * 100));
    });
    request.open('POST', '/api/studio/material');
    request.responseType = 'json';
    request.timeout = 300_000;
    request.onload = () => {
      const result = request.response;
      if (request.status === 201 && result && typeof result.path === 'string') resolve(result);
      else reject(new CourseApiError(result?.message ?? 'Не удалось сохранить файл.', request.status === 201 ? 0 : request.status));
    };
    request.ontimeout = () => reject(new CourseApiError('Сервер долго отвечает. Попробуйте ещё раз.', 0));
    request.onerror = () => reject(new CourseApiError('Связь прервалась. Попробуйте ещё раз.', 0));
    request.send(body);
  });
}
export function getStudentResults(page: number, signal: AbortSignal) {
  return request<StudentResults>(`/api/learning/results?page=${page}`, { signal });
}

export function getAdminData<T>(resource: AdminResource, query: AdminQuery, signal?: AbortSignal) {
  const params = new URLSearchParams({ action: resource, ...query });
  return request<T>(`/api/admin?${params}`, { signal });
}

export function applyAdminAction(action: AdminAction, id: string, reason: string, teacherId?: string) {
  return postAdmin({ action, id, reason, teacherId });
}

export function createAdminChoice(kind: ChoiceKind, name: string) {
  return postAdmin({ action: 'create_choice', kind, name });
}

function postAdmin(input: object) {
  return request<{ ok: boolean }>('/api/admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
}
