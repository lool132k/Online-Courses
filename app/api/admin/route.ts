import type { NextRequest } from 'next/server';
import { adminActions, adminResources } from '../../../lib/admin-types';
import { courseError, courseReply, courseSession, validCourseOrigin } from '../../../lib/course-api';

async function adminRequest(action: string, input: object) {
  try {
    const session = await courseSession();
    if (!session) return courseError('unauthorized');
    const { data, error } = await session.client.rpc('admin_console', { p_action: action, p_data: input });
    if (error) return courseError('service');
    return data?.error ? courseError(data.error) : courseReply(data);
  } catch {
    return courseError('service');
  }
}

export function GET(request: NextRequest) {
  const query = request.nextUrl.searchParams;
  const action = adminResources.find(resource => resource === query.get('action'));
  if (!action) return courseError('invalid');
  return adminRequest(action, {
    q: query.get('q'),
    filter: query.get('filter'),
    page: query.get('page'),
    since: query.get('since'),
    event: query.get('event'),
  });
}

export async function POST(request: NextRequest) {
  if (!validCourseOrigin(request)) return courseError('forbidden');
  if (Number(request.headers.get('content-length')) > 6000) return courseReply({ message: 'Слишком большой запрос.' }, 413);
  let input: { action?: unknown; id?: unknown; reason?: unknown; kind?: unknown; name?: unknown; teacherId?: unknown };
  try {
    const body = await request.text();
    if (Buffer.byteLength(body) > 6000) return courseReply({ message: 'Слишком большой запрос.' }, 413);
    input = JSON.parse(body);
  } catch {
    return courseError('invalid');
  }
  if (!input || typeof input !== 'object' || Array.isArray(input)) return courseError('invalid');
  const action = adminActions.find(candidate => candidate === input.action);
  if (!action) return courseError('invalid');
  if (action === 'create_choice') {
    if ((input.kind !== 'category' && input.kind !== 'level') || typeof input.name !== 'string' || input.name.length > 80) {
      return courseError('invalid');
    }
    return adminRequest(action, { kind: input.kind, name: input.name });
  }
  if (typeof input.id !== 'string' || !input.id || input.id.length > 64 ||
    (input.reason !== undefined && (typeof input.reason !== 'string' || input.reason.length > 1000))) {
    return courseError('invalid');
  }
  if (action === 'assign_course_author' && (typeof input.teacherId !== 'string' || input.teacherId.length !== 36)) {
    return courseError('invalid');
  }
  return adminRequest(action, { id: input.id, reason: input.reason, teacherId: input.teacherId });
}
