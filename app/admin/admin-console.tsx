'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { applyAdminAction, CourseApiError, createAdminChoice, getAdminData } from '../../lib/course-api-client';
import { courseLogin } from '../../lib/course-routing';
import type { AdminAction, AdminAudit, AdminChoice, AdminCourse, AdminOverview, AdminPage, AdminRequest, AdminResource, AdminUser } from '../../lib/admin-types';
import { statusLabels } from '../../lib/learning-types';

type DirectoryName = Exclude<AdminResource, 'overview'>;
type Filter = { value: string; label: string };
type Decision = { action: AdminAction; id: string; subject: string };
type Decide = (action: AdminAction, id: string, subject: string) => void;

const minskDate = new Intl.DateTimeFormat('ru-BY', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Europe/Minsk' });
const tabs: { value: DirectoryName; label: string }[] = [
  { value: 'requests', label: 'Заявки преподавателей' },
  { value: 'users', label: 'Пользователи' },
  { value: 'courses', label: 'Курсы' },
  { value: 'choices', label: 'Категории и уровни' },
  { value: 'audit', label: 'Журнал' },
];
const requestStatuses = { pending: 'На рассмотрении', approved: 'Одобрена', rejected: 'Отклонена' };
const accounts: Filter[] = [
  { value: 'teacher', label: 'Преподаватели' }, { value: 'admin', label: 'Администраторы' },
  { value: 'student', label: 'Студенты' }, { value: 'blocked', label: 'Заблокированы' },
];
const objects: Filter[] = [
  { value: 'user', label: 'Права и блокировки' }, { value: 'request', label: 'Заявки преподавателей' },
  { value: 'course', label: 'Курсы' }, { value: 'enrollment', label: 'Записи и уроки' },
  { value: 'attempt', label: 'Попытки квизов' },
  { value: 'choice', label: 'Категории и уровни' },
];
const choiceLabels = { category: 'Категория', level: 'Уровень' };
const decisionLabels: Record<AdminAction, string> = {
  approve_teacher: 'Одобрить заявку', reject_teacher: 'Отклонить заявку',
  grant_teacher: 'Выдать права преподавателя', revoke_teacher: 'Отозвать права преподавателя',
  grant_admin: 'Выдать права администратора', revoke_admin: 'Отозвать права администратора',
  block_user: 'Заблокировать аккаунт', unblock_user: 'Разблокировать аккаунт',
  unpublish_course: 'Снять с публикации', archive_course: 'Архивировать курс', block_course: 'Заблокировать курс',
  unblock_course: 'Разблокировать курс', delete_course: 'Удалить курс', restore_course: 'Восстановить курс',
  create_choice: 'Добавить в справочник', enable_choice: 'Активировать', disable_choice: 'Деактивировать',
  assign_course_author: 'Назначить автора',
};
const decisionDetails: Partial<Record<AdminAction, string>> = {
  approve_teacher: 'Пользователь сможет создавать курсы сразу после одобрения.',
  reject_teacher: 'Пользователь увидит причину в личном кабинете и сможет подать заявку снова.',
  revoke_teacher: 'Курсы будут сняты с публикации и из очереди модерации. Записанные студенты продолжат обучение.',
  block_user: 'Защищённые разделы станут недоступны. После разблокировки пользователю потребуется заново войти.',
  unblock_user: 'Учебная история сохранена. Пользователю потребуется заново войти.',
  grant_admin: 'Пользователь получит доступ к управлению ролями, курсами и журналу.',
  unpublish_course: 'Курс исчезнет из каталога, записанные студенты смогут продолжить обучение.',
  archive_course: 'Записанные студенты смогут читать уроки. Активные попытки квизов будут отменены.',
  block_course: 'Курс станет недоступен даже записанным студентам. История обучения сохранится.',
  unblock_course: 'Курс будет снят с публикации. Для возврата в каталог потребуется модерация.',
  delete_course: 'Курс можно восстановить из панели в течение 30 дней. Записи и результаты сохранятся.',
  restore_course: 'Курс будет восстановлен со статусом «Снят с публикации».',
  disable_choice: 'Значение останется в существующих курсах. Авторы больше не смогут выбирать его для новых курсов.',
  assign_course_author: 'Преподаватель получит курс в студии. Опубликованная версия и прогресс студентов сохранятся.',
};
const requiresReason = (action: AdminAction) => !['approve_teacher', 'restore_course', 'enable_choice', 'disable_choice'].includes(action);
const risk = (action: AdminAction) => /^(revoke_|block_|delete_|reject_)/.test(action);
const filters = (labels: Record<string, string>) => Object.entries(labels).map(([value, label]) => ({ value, label }));

function AssigneeField({ busy }: { busy: boolean }) {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<AdminPage<AdminUser> | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      getAdminData<AdminPage<AdminUser>>('users', { filter: 'eligible_teacher', q: query.trim() }, controller.signal).then(data => {
        if (!controller.signal.aborted) setResult(data);
      }).catch(error => {
        if (!controller.signal.aborted) setError(error.message);
      });
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [query]);
  return <>
    <label>Найти преподавателя
      <input value={query} onChange={event => {
        setResult(null);
        setError('');
        setQuery(event.target.value);
      }} maxLength={120} disabled={busy} placeholder="Имя или email"/>
    </label>
    <label>Автор курса
      <select name="teacherId" key={query} required defaultValue="" disabled={busy} aria-describedby="assignee-feedback">
        <option value="">{result || error ? 'Выберите преподавателя' : 'Загружаем преподавателей…'}</option>
        {result?.items.map(user => <option key={user.id} value={user.id}>{user.name}{user.email && ` · ${user.email}`}</option>)}
      </select>
    </label>
    <p id="assignee-feedback" role={error ? 'alert' : 'status'}>{error ||
      (result && (result.total === 0 ? 'Активные преподаватели не найдены.' : result.pages > 1 ? 'Уточните поиск, чтобы увидеть нужного преподавателя.' : ''))}</p>
  </>;
}

function DecisionDialog({ decision, onDismiss, onApplied }: { decision: Decision; onDismiss: () => void; onApplied: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => { if (element?.open) element.close(); };
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const reason = String(data.get('reason') ?? '').trim();
    if (requiresReason(decision.action) && !reason) {
      setError('Укажите причину этого решения.');
      return;
    }
    const teacherId = String(data.get('teacherId') ?? '');
    if (decision.action === 'assign_course_author' && !teacherId) {
      setError('Выберите преподавателя.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await applyAdminAction(decision.action, decision.id, reason, teacherId || undefined);
      onApplied();
    } catch (error) {
      setError((error as Error).message);
      setBusy(false);
    }
  }

  return <dialog ref={dialog} className="admin-dialog" aria-labelledby="admin-decision-title"
    onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}>
    <h2 id="admin-decision-title">{decisionLabels[decision.action]}</h2>
    <p className="admin-subject">{decision.subject}</p>
    {decisionDetails[decision.action] && <p>{decisionDetails[decision.action]}</p>}
    <form onSubmit={submit}>
      {decision.action === 'assign_course_author' && <AssigneeField busy={busy}/>}
      {requiresReason(decision.action) && <label>Причина
        <textarea name="reason" maxLength={1000} rows={3} required disabled={busy}/>
      </label>}
      {error && <p role="alert" className="error">{error}</p>}
      <div className="actions">
        <button type="button" className="secondary" disabled={busy} onClick={onDismiss}>Отмена</button>
        <button className={risk(decision.action) ? 'danger-button' : undefined} disabled={busy}>
          {busy ? 'Сохраняем…' : decisionLabels[decision.action]}
        </button>
      </div>
    </form>
  </dialog>;
}

function Directory<T extends { id: string | number }>({ section, options, initialFilter = '', revision, render, children }: {
  section: DirectoryName; options: Filter[]; initialFilter?: string; revision: number; render: (item: T) => ReactNode; children?: ReactNode;
}) {
  const [query, setQuery] = useState({ q: '', filter: initialFilter, since: '', event: '' });
  const [page, setPage] = useState(1);
  const [list, setList] = useState<AdminPage<T> | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setLoading(true);
    getAdminData<AdminPage<T>>(section, { ...query, page: String(page) }, controller.signal).then(result => {
      if (controller.signal.aborted) return;
      if (page > result.pages) setPage(result.pages);
      setList(result);
    }).catch(error => {
      if (!controller.signal.aborted) setError(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [page, query, retry, revision, section]);

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setList(null);
    setPage(1);
    setQuery({
      q: String(form.get('q') ?? '').trim(),
      filter: String(form.get('filter') ?? ''),
      since: String(form.get('since') ?? ''),
      event: String(form.get('event') ?? ''),
    });
  }
  const isAudit = section === 'audit';
  return <section className="admin-directory" aria-label={tabs.find(tab => tab.value === section)?.label}>
    {children}
    <form className="admin-filter" onSubmit={search}>
      <label>Поиск
        <input name="q" maxLength={120} placeholder={section === 'courses' ? 'Название, автор или категория'
          : section === 'choices' ? 'Название категории или уровня' : isAudit ? 'Действие, имя или ID' : 'Имя или email'}/>
      </label>
      <label>{isAudit ? 'Тип объекта' : 'Фильтр'}
        <select name="filter" defaultValue={initialFilter}>
          <option value="">Все</option>
          {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </label>
      {isAudit && <>
        <label>Действие<select name="event">
          <option value="">Все действия</option>
          {Object.entries(auditActions).map(([value, name]) => <option value={value} key={value}>{name}</option>)}
          {Object.entries(statusLabels).map(([value, name]) => <option value={'course_' + value} key={value}>Курс · {name}</option>)}
        </select></label>
        <label>Начиная с <input name="since" type="date"/></label>
      </>}
      <button type="submit">Применить</button>
    </form>
    <div aria-busy={loading}>
      {loading && <p role="status">Обновляем список…</p>}
      {error && <p role="alert" className="error">{error} <button type="button" className="secondary" onClick={() => setRetry(value => value + 1)}>Повторить</button></p>}
      {!loading && !error && list && <>
        <p className="admin-result-count" role="status">{list.total ? `Найдено: ${list.total}` : 'По этим условиям ничего нет.'}</p>
        {!!list.items.length && <ul className="admin-list">{list.items.map(item => <li key={item.id}>{render(item)}</li>)}</ul>}
        {list.pages > 1 && <nav className="admin-pagination" aria-label="Страницы списка">
          <button type="button" className="secondary" disabled={list.page === 1} onClick={() => setPage(value => value - 1)}>Назад</button>
          <span>Страница {list.page} из {list.pages}</span>
          <button type="button" className="secondary" disabled={list.page === list.pages} onClick={() => setPage(value => value + 1)}>Дальше</button>
        </nav>}
      </>}
    </div>
  </section>;
}

function ActionButton({ action, id, subject, decide, disabled = false }: Decision & { decide: Decide; disabled?: boolean }) {
  return <button type="button" disabled={disabled} className={action === 'approve_teacher' ? undefined : 'secondary'}
    onClick={() => decide(action, id, subject)}>{decisionLabels[action]}</button>;
}

function RequestEntry({ item, decide }: { item: AdminRequest; decide: Decide }) {
  const canApprove = item.confirmed && !item.blocked;
  return <article className="admin-entry">
    <div>
      <h3>{item.name}</h3>
      <p className="admin-entry-meta">{item.email} · {minskDate.format(new Date(item.createdAt))}</p>
      {item.reason && <p>{item.reason}</p>}
      {item.status === 'pending' && !canApprove && <p className="muted">Одобрение доступно после подтверждения почты и снятия блокировки.</p>}
    </div>
    <div className="admin-entry-side">
      <span className="admin-status" data-status={item.status}>{requestStatuses[item.status]}</span>
      {item.status === 'pending' && <div className="actions">
        <ActionButton action="approve_teacher" id={item.id} subject={item.name} decide={decide} disabled={!canApprove}/>
        <ActionButton action="reject_teacher" id={item.id} subject={item.name} decide={decide}/>
      </div>}
    </div>
  </article>;
}

function UserEntry({ item, decide }: { item: AdminUser; decide: Decide }) {
  const allowed = item.confirmed && !item.blocked;
  return <article className="admin-entry">
    <div>
      <h3>{item.name}{item.self && <small> · Вы</small>}</h3>
      <p className="admin-entry-meta">{item.email ?? 'Почта не указана'} · {item.confirmed ? 'Почта подтверждена' : 'Почта не подтверждена'}</p>
      <p className="admin-entry-meta">{[item.teacher ? 'Преподаватель' : 'Студент', item.admin && 'Администратор'].filter(Boolean).join(' · ')}</p>
    </div>
    <div className="admin-entry-side">
      <span className="admin-status" data-status={item.blocked ? 'blocked' : item.confirmed ? 'approved' : 'pending'}>
        {item.blocked ? 'Заблокирован' : item.confirmed ? 'Активен' : 'Ожидает подтверждения'}
      </span>
      <details className="admin-entry-actions">
        <summary>Управление доступом</summary>
        <div className="actions">
          <ActionButton action={item.teacher ? 'revoke_teacher' : 'grant_teacher'} id={item.id} subject={item.name} decide={decide} disabled={!item.teacher && !allowed}/>
          <ActionButton action={item.admin ? 'revoke_admin' : 'grant_admin'} id={item.id} subject={item.name} decide={decide} disabled={item.self || (!item.admin && !allowed)}/>
          <ActionButton action={item.blocked ? 'unblock_user' : 'block_user'} id={item.id} subject={item.name} decide={decide} disabled={item.self}/>
        </div>
      </details>
    </div>
  </article>;
}

function CourseEntry({ item, decide }: { item: AdminCourse; decide: Decide }) {
  const actions: AdminAction[] = [];
  if (item.canAssignAuthor) actions.push('assign_course_author');
  if (item.status === 'published') actions.push('unpublish_course', 'archive_course');
  if (['draft', 'unpublished'].includes(item.status)) actions.push('archive_course');
  if (item.status === 'blocked') actions.push('unblock_course');
  else if (item.status !== 'deleted') actions.push('block_course');
  if (['draft', 'unpublished', 'blocked', 'archived'].includes(item.status)) actions.push('delete_course');
  if (item.status === 'archived' || (item.status === 'deleted' && item.deletedAt &&
    Date.now() - new Date(item.deletedAt).getTime() < 30 * 24 * 60 * 60 * 1000)) actions.push('restore_course');
  return <article className="admin-entry">
    <div>
      <h3>{item.title}</h3>
      <p className="admin-entry-meta">{item.author} · {item.category} · {item.level}</p>
      {item.reason && <p>{item.reason}</p>}
      {item.deletedAt && <p className="admin-entry-meta">Удалён {minskDate.format(new Date(item.deletedAt))}</p>}
    </div>
    <div className="admin-entry-side">
      <span className="admin-status" data-status={item.status}>{statusLabels[item.status] ?? item.status}</span>
      {item.status === 'review' && item.hasDraft && <Link className="button" href={`/studio/${item.id}`}>Открыть на проверку</Link>}
      {item.status === 'published' && <Link href={`/courses/${item.id}`}>Открыть в каталоге ↗</Link>}
      {!!actions.length && <details className="admin-entry-actions">
        <summary>Управление курсом</summary>
        <div className="actions">{actions.map(action => <ActionButton key={action} action={action} id={item.id} subject={item.title} decide={decide}/>)}</div>
      </details>}
    </div>
  </article>;
}

const auditActions: Record<string, string> = {
  change_roles: 'Изменены права', block_user: 'Аккаунт заблокирован', unblock_user: 'Аккаунт разблокирован',
  request_teacher: 'Получена заявка', approve_teacher: 'Заявка одобрена', reject_teacher: 'Заявка отклонена',
  enroll: 'Запись на курс', leave: 'Отписка от курса', complete_lesson: 'Урок завершён',
  attempt_active: 'Начата попытка', attempt_pass: 'Квиз пройден', attempt_fail: 'Квиз не пройден',
  attempt_expired: 'Истёк лимит времени', attempt_abandoned: 'Попытка прервана', attempt_cancelled_system: 'Попытка отменена',
  create_choice: 'Добавлено значение справочника', enable_choice: 'Значение активировано', disable_choice: 'Значение деактивировано',
  assign_course_author: 'Назначен автор курса',
};

function ChoiceForm({ onApplied }: { onApplied: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError('');
    try {
      await createAdminChoice(data.get('kind') === 'level' ? 'level' : 'category', String(data.get('name') ?? '').trim());
      form.reset();
      onApplied();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return <section className="admin-choice-form">
    <h2>Добавить в справочник</h2>
    <form className="admin-filter" onSubmit={add}>
      <label>Название<input name="name" minLength={2} maxLength={80} required disabled={busy}/></label>
      <label>Справочник<select name="kind" disabled={busy}>
        {Object.entries(choiceLabels).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
      </select></label>
      <button disabled={busy}>{busy ? 'Добавляем…' : 'Добавить'}</button>
    </form>
    {error && <p role="alert" className="error">{error}</p>}
  </section>;
}

function ChoiceEntry({ item, decide }: { item: AdminChoice; decide: Decide }) {
  return <article className="admin-entry">
    <div><h3>{item.name}</h3><p className="admin-entry-meta">{choiceLabels[item.kind]}</p></div>
    <div className="admin-entry-side">
      <span className="admin-status" data-status={item.active ? 'approved' : 'unpublished'}>{item.active ? 'Активно' : 'Неактивно'}</span>
      <ActionButton action={item.active ? 'disable_choice' : 'enable_choice'} id={item.id} subject={item.name} decide={decide}/>
    </div>
  </article>;
}

function AuditEntry({ item }: { item: AdminAudit }) {
  const action = auditActions[item.action] ?? (item.action.startsWith('course_')
    ? `Курс · ${statusLabels[item.action.slice(7)] ?? item.action}` : item.action);
  return <article className="admin-entry">
    <div>
      <h3>{action}</h3>
      <p className="admin-entry-meta">{minskDate.format(new Date(item.occurredAt))} · {item.actor ?? item.actorId ?? 'Система'}</p>
      {item.reason && <p>{item.reason}</p>}
    </div>
    <details className="admin-entry-actions">
      <summary>Детали события</summary>
      <p className="admin-entry-meta">{item.objectId}</p>
      {item.before && <pre>До {JSON.stringify(item.before, null, 2)}</pre>}
      {item.after && <pre>После {JSON.stringify(item.after, null, 2)}</pre>}
    </details>
  </article>;
}

export function AdminConsole({ initialSection }: { initialSection: DirectoryName }) {
  const [tab, setTab] = useState<DirectoryName>(initialSection);
  const [view, setView] = useState(0);
  const [initialFilter, setInitialFilter] = useState('');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [error, setError] = useState<CourseApiError | null>(null);
  const [decision, setDecision] = useState<Decision | null>(null);
  const [message, setMessage] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getAdminData<AdminOverview>('overview', {}, controller.signal).then(data => {
      if (controller.signal.aborted) return;
      setOverview(data);
      setError(null);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setOverview(null);
      setError(error);
    });
    return () => controller.abort();
  }, [revision]);

  function visit(section: DirectoryName, filter = '') {
    setTab(section);
    setInitialFilter(filter);
    setView(value => value + 1);
    setMessage('');
  }
  const decide: Decide = (action, id, subject) => setDecision({ action, id, subject });
  function showSaved() {
    setDecision(null);
    setMessage('Изменения сохранены.');
    setRevision(value => value + 1);
  }

  return <section className="admin-console">
    <header className="admin-hero">
      <div><Link href="/account">← Личный кабинет</Link><h1>Панель администратора</h1>
        <p>Права преподавателей, модерация курсов и журнал изменений.</p></div>
    </header>
    {!overview && !error && <p role="status">Проверяем права доступа…</p>}
    {error && <section className="admin-directory">
      <p role="alert">{error.status === 403 ? 'Эта панель доступна администраторам BMBCourses.' : error.message}</p>
      {error.status === 401 ? <Link className="button" href={courseLogin('/admin')}>Войти</Link>
        : error.status === 403 ? <Link className="button secondary" href="/account">Личный кабинет</Link>
          : <button onClick={() => setRevision(value => value + 1)}>Повторить</button>}
    </section>}
    {overview && <>
      <div className="admin-overview" aria-label="Состояние платформы">
        <button onClick={() => visit('requests')}><strong>{overview.requests}</strong>Заявки в очереди</button>
        <button onClick={() => visit('courses', 'review')}><strong>{overview.reviews}</strong>Курсы на проверке</button>
        <button onClick={() => visit('courses', 'published')}><strong>{overview.published}</strong>Опубликовано</button>
        <button onClick={() => visit('users', 'teacher')}><strong>{overview.teachers}</strong>Активные преподаватели</button>
      </div>
      <nav className="admin-nav" aria-label="Разделы панели">
        {tabs.map(({ value, label }) => <button key={value} type="button" aria-pressed={tab === value} onClick={() => visit(value)}>{label}</button>)}
      </nav>
      {message && <p className="admin-feedback" role="status">{message}</p>}
      {tab === 'requests' && <Directory<AdminRequest> key={'requests' + view} section="requests" options={filters(requestStatuses)}
        initialFilter="pending" revision={revision} render={item => <RequestEntry item={item} decide={decide}/>}/>}
      {tab === 'users' && <Directory<AdminUser> key={'users' + view} section="users" options={accounts}
        initialFilter={initialFilter} revision={revision} render={item => <UserEntry item={item} decide={decide}/>}/>}
      {tab === 'courses' && <Directory<AdminCourse> key={'courses' + view} section="courses" options={filters(statusLabels)}
        initialFilter={initialFilter} revision={revision} render={item => <CourseEntry item={item} decide={decide}/>}/>}
      {tab === 'choices' && <Directory<AdminChoice> key={'choices' + view} section="choices" options={filters(choiceLabels)}
        revision={revision} render={item => <ChoiceEntry item={item} decide={decide}/>}>
        <ChoiceForm onApplied={showSaved}/>
      </Directory>}
      {tab === 'audit' && <Directory<AdminAudit> key={'audit' + view} section="audit" options={objects}
        revision={revision} render={item => <AuditEntry item={item}/>}/>}
    </>}
    {decision && <DecisionDialog decision={decision} onDismiss={() => setDecision(null)} onApplied={showSaved}/>}
  </section>;
}
