import type { NextRequest } from 'next/server';
import { runCourseRequest } from '../../../lib/course-api';

export function GET(request: NextRequest) {
  return runCourseRequest(request, 'course_studio', ['list', 'get', 'stats', 'choices']);
}

export function POST(request: NextRequest) {
  return runCourseRequest(request, 'course_studio', [
    'create', 'save', 'submit', 'withdraw', 'publish', 'reject',
    'unpublish', 'archive', 'restore', 'delete_draft', 'approve_teacher', 'reject_teacher',
  ]);
}
