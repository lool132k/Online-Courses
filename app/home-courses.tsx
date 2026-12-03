'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { CatalogCourse } from '../lib/catalog';

export function HomeCourses() {
  const [courses, setCourses] = useState<CatalogCourse[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();

    async function load() {
      try {
        const response = await fetch('/api/courses', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error('Каталог временно недоступен');
        const data: { courses: CatalogCourse[] } = await response.json();
        const beginnerFirst = data.courses.sort((left, right) => Number(right.level === 'Начальный') - Number(left.level === 'Начальный'));
        if (!controller.signal.aborted) setCourses(beginnerFirst);
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    }

    void load();
    return () => controller.abort();
  }, [retry]);

  if (failed) return <div className="home-courses-feedback">
    <p role="status">Не удалось загрузить курсы.</p>
    <button className="secondary" onClick={() => { setFailed(false); setRetry(value => value + 1); }}>Повторить</button>
  </div>;
  if (!courses) return <div className="home-courses-feedback"><p role="status">Загружаем курсы…</p></div>;
  if (!courses.length) return <p>Опубликованные курсы появятся здесь после модерации.</p>;

  const categories = [...new Set(courses.map(course => course.category))].slice(0, 6);
  return <>
    <nav className="home-topics" aria-label="Направления обучения">
      {categories.map(category => <Link key={category} href={{ pathname: '/courses', query: { category } }}>{category}</Link>)}
    </nav>
    <ul className="home-course-list">
      {courses.slice(0, 4).map(course => <li key={course.id}>
        <Link href={`/courses/${course.id}`} className="home-course">
          <div className="home-course-cover" style={{ backgroundColor: course.color, color: course.ink }} aria-hidden="true">
            {course.cover}
          </div>
          <div className="home-course-copy">
            <p className="home-course-meta">{course.category} <span aria-hidden="true">·</span> {course.level}</p>
            <h3>{course.title}</h3>
            <p className="home-course-description">{course.description}</p>
          </div>
        </Link>
      </li>)}
    </ul>
  </>;
}
