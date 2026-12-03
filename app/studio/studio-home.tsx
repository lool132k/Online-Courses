'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { CourseApiError, courseAction } from '../../lib/course-api-client';
import { courseLogin } from '../../lib/course-routing';
import { statusLabels, type StudioList } from '../../lib/learning-types';

export function StudioHome() {
  const [studio, setStudio] = useState<StudioList | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    courseAction<StudioList>('studio', 'list', undefined, undefined, undefined, controller.signal).then(result => {
      if (!controller.signal.aborted) setStudio(result);
    }).catch(error => {
      if (controller.signal.aborted) return;
      setStatus(error instanceof CourseApiError ? error.status : 0);
      setMessage(error.message);
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, []);

  return <section className="studio">
    <Link href="/account">← Личный кабинет</Link>
    <h1>Студия преподавателя</h1>
    {loading && <p role="status">Загружаем…</p>}
    {status === 401 ? <><p>Войдите, чтобы создать курс или открыть черновики.</p><Link className="button" href={courseLogin('/studio')}>Войти</Link></>
      : status === 403 ? <><p>Чтобы создавать курсы, подайте заявку преподавателя в личном кабинете.</p><Link className="button" href="/account">Личный кабинет</Link></>
        : message && <p role="alert" className="error">{message}</p>}
    {studio && <>
      <div className="actions">
        {studio.teacher && <Link className="button" href="/studio/new">Создать курс</Link>}
        {studio.admin && <Link className="button secondary" href="/admin">Панель администратора</Link>}
      </div>
      {studio.teacher && <section className="studio-section">
        <h2>Мои курсы</h2>
        {studio.courses.some(course => course.owned) ? <ul className="studio-list">
          {studio.courses.filter(course => course.owned).map(course => <li key={course.id}>
            <Link href={`/studio/${course.id}`}>{course.title}</Link>
            <span>{statusLabels[course.status]}</span>
          </li>)}
        </ul> : <p>Здесь пока нет курсов.</p>}
      </section>}
    </>}
  </section>;
}
