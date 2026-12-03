export const adminResources = ['overview', 'requests', 'users', 'courses', 'choices', 'audit'] as const;
export type AdminResource = typeof adminResources[number];

export const adminActions = [
  'approve_teacher', 'reject_teacher', 'grant_teacher', 'revoke_teacher',
  'grant_admin', 'revoke_admin', 'block_user', 'unblock_user',
  'unpublish_course', 'archive_course', 'block_course', 'unblock_course', 'delete_course', 'restore_course',
  'create_choice', 'enable_choice', 'disable_choice',
  'assign_course_author',
] as const;
export type AdminAction = typeof adminActions[number];

export type AdminQuery = { q?: string; filter?: string; page?: string; since?: string; event?: string };
export type AdminOverview = { requests: number; reviews: number; published: number; teachers: number };
export type AdminPage<T> = { items: T[]; total: number; page: number; pages: number };
export type AdminRequest = {
  id: string;
  name: string;
  email: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reason: string | null;
  createdAt: string;
  blocked: boolean;
  confirmed: boolean;
};
export type AdminUser = {
  id: string;
  name: string;
  email: string | null;
  teacher: boolean;
  admin: boolean;
  blocked: boolean;
  confirmed: boolean;
  self: boolean;
};
export type AdminCourse = {
  id: string;
  title: string;
  status: string;
  author: string;
  category: string;
  level: string;
  deletedAt: string | null;
  hasDraft: boolean;
  canAssignAuthor: boolean;
  reason: string | null;
};
export type ChoiceKind = 'category' | 'level';
export type AdminChoice = { id: string; kind: ChoiceKind; name: string; active: boolean };
export type CourseChoices = { categories: string[]; levels: string[] };
export type AdminAudit = {
  id: number;
  occurredAt: string;
  actorId: string | null;
  actor: string | null;
  objectType: string;
  objectId: string;
  action: string;
  before: Record<string, string | boolean | number | null> | null;
  after: Record<string, string | boolean | number | null> | null;
  reason: string | null;
};
