'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { courseAction } from '../../../lib/course-api-client';
import { parseVideo, statusLabels, videoLink, type CourseDraft, type DraftLesson, type StudioCourse, type StudioList } from '../../../lib/learning-types';
import type { CourseChoices } from '../../../lib/admin-types';
import { LessonEditor } from './lesson-editor';
import { MaterialTrash } from './material-trash';
import { CourseStats } from './course-stats';

type EditorLesson = DraftLesson & { editorId: string };
type EditorDraft = Omit<CourseDraft, 'lessons'> & { lessons: EditorLesson[] };

const blankLesson = (): EditorLesson => ({
  editorId: crypto.randomUUID(), section: 'Введение', title: '', body: '', video: '', materials: [], quiz: [],
});
const blankDraft = (): EditorDraft => ({ title: '', description: '', category: '', level: '', lessons: [blankLesson()] });

export function StudioEditor({ id }: { id?: string }) {
  const [record, setRecord] = useState<StudioCourse | null>(null);
  const [draft, setDraft] = useState(blankDraft);
  const [choices, setChoices] = useState<CourseChoices>({ categories: [], levels: [] });
  const [ready, setReady] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [uploads, setUploads] = useState(0);
  const [failedUploads, setFailedUploads] = useState<Set<string>>(new Set());
  const [message, setMessage] = useState('');
  const [reason, setReason] = useState('');

  async function load() {
    const options = await courseAction<CourseChoices>('studio', 'choices');
    setChoices(options);
    if (!id) {
      const list = await courseAction<StudioList>('studio', 'list');
      if (!list.teacher) throw new Error('Для создания курса нужны права преподавателя.');
      setDraft(previous => ({ ...previous, level: options.levels[0] ?? '' }));
    } else {
      const data = await courseAction<StudioCourse>('studio', 'get', id);
      setRecord(data);
      setDraft({ ...data.draft, lessons: data.draft.lessons.map(lesson => ({
        ...lesson, editorId: crypto.randomUUID(), video: videoLink(lesson.video),
      })) });
    }
    setFailedUploads(new Set());
    setDirty(false);
    setReady(true);
  }
  useEffect(() => {
    void load().catch(error => setMessage(error.message));
  }, [id]);

  function edit<K extends keyof EditorDraft>(field: K, value: EditorDraft[K]) {
    setDirty(true);
    setDraft(previous => ({ ...previous, [field]: value }));
  }

  function markFailedUpload(editorId: string, failed: boolean) {
    setFailedUploads(previous => {
      if (previous.has(editorId) === failed) return previous;
      const next = new Set(previous);
      if (failed) next.add(editorId);
      else next.delete(editorId);
      return next;
    });
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || uploads > 0 || failedUploads.size > 0) return;
    for (const [index, lesson] of draft.lessons.entries()) {
      if (parseVideo(lesson.video) === null) {
        setMessage(`Урок ${index + 1}: укажите корректную HTTPS-ссылку YouTube или Vimeo.`);
        return;
      }
      if (lesson.quiz.some(question => !question.correct.length)) {
        setMessage(`Урок ${index + 1}: выберите правильный вариант для каждого вопроса.`);
        return;
      }
    }
    const payload = {
      ...draft, editedAt: record?.editedAt, lessons: draft.lessons.map(({ editorId, ...lesson }) => ({
        ...lesson, video: parseVideo(lesson.video) ?? '',
      })),
    };
    setBusy(true);
    setMessage('');
    try {
      const result = await courseAction<{ id?: string }>('studio', id ? 'save' : 'create', id, undefined, payload);
      if (result.id) window.location.assign(`/studio/${result.id}`);
      else { await load(); setMessage('Черновик сохранён.'); }
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function transition(action: string, success: string) {
    setBusy(true);
    setMessage('');
    try {
      await courseAction('studio', action, id, undefined, { editedAt: record?.editedAt, reason });
      if (action === 'delete_draft') window.location.assign('/studio');
      else if (record?.owned) {
        await load();
        setReason('');
        setMessage(success);
      } else window.location.assign('/admin?section=courses');
    } catch (error) {
      setMessage((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!ready) return <section className="studio"><Link href="/studio">← Курсы и модерация</Link>
    <h1>Редактор курса</h1><p role="status">{message || 'Загружаем редактор…'}</p></section>;
  const editable = !record || (record.owned && ['draft', 'unpublished'].includes(record.status));
  const disabled = busy || uploads > 0;
  const missingChoices = !record && (!choices.categories.length || !choices.levels.length);
  const savedMaterials = new Set(record?.draft.lessons.flatMap(lesson => lesson.materials.map(material => material.path)));
  return <section className="studio">
    {record?.admin && !record.owned ? <Link href="/admin?section=courses">← Курсы в панели администратора</Link>
      : <Link href="/studio">← Студия преподавателя</Link>}
    <h1>{record ? draft.title : 'Новый курс'}</h1>
    {record && <p className="muted">{statusLabels[record.status]}</p>}
    {record?.reason && <p className="notice">Комментарий модератора: {record.reason}</p>}
    <p role="status">{message}</p>
    {editable && missingChoices && <p className="notice">Для нового курса нужны действующая категория и уровень. Попросите администратора заполнить справочники.</p>}
    <form onSubmit={save}>
      <fieldset disabled={!editable || disabled} className="studio-fields">
        <label>Название<input required minLength={5} maxLength={120} value={draft.title} onChange={event => edit('title', event.target.value)}/></label>
        <label>Описание<textarea required minLength={50} maxLength={5000} rows={4} value={draft.description} onChange={event => edit('description', event.target.value)}/></label>
        <div className="studio-fields-row">
          <label>Категория<select required value={draft.category} onChange={event => edit('category', event.target.value)}>
            <option value="">Выберите категорию</option>
            {draft.category && !choices.categories.includes(draft.category) && <option value={draft.category}>{draft.category} (из текущего курса)</option>}
            {choices.categories.map(category => <option key={category}>{category}</option>)}
          </select></label>
          <label>Уровень<select required value={draft.level} onChange={event => edit('level', event.target.value)}>
            <option value="">Выберите уровень</option>
            {draft.level && !choices.levels.includes(draft.level) && <option value={draft.level}>{draft.level} (из текущего курса)</option>}
            {choices.levels.map(level => <option key={level}>{level}</option>)}
          </select></label>
        </div>
      </fieldset>
      <h2>Уроки</h2>
      {draft.lessons.map((lesson, index) => <LessonEditor key={lesson.editorId} lesson={lesson} index={index} readonly={!editable || disabled}
        canUp={index > 0 && !disabled} canDown={index < draft.lessons.length - 1 && !disabled} canRemove={draft.lessons.length > 1 && !disabled} course={id}
        savedMaterials={savedMaterials}
        onChange={value => {
          setDirty(true);
          setDraft(previous => ({ ...previous, lessons: previous.lessons.map(item => item.editorId === lesson.editorId
            ? { ...value, editorId: item.editorId }
            : item) }));
        }}
        onMove={offset => {
          const lessons = [...draft.lessons];
          [lessons[index], lessons[index + offset]] = [lessons[index + offset], lessons[index]];
          edit('lessons', lessons);
        }}
        onRemove={() => {
          markFailedUpload(lesson.editorId, false);
          edit('lessons', draft.lessons.filter(item => item.editorId !== lesson.editorId));
        }}
        onUploading={status => setUploads(value => value + (status ? 1 : -1))}
        onUploadError={failed => markFailedUpload(lesson.editorId, failed)}/>)}
      {editable && record?.removedMaterials && <MaterialTrash entries={record.removedMaterials} lessons={draft.lessons}
        disabled={disabled} onRestore={(index, material) => {
          edit('lessons', draft.lessons.map((lesson, position) => position === index
            ? { ...lesson, materials: [...lesson.materials, material] }
            : lesson));
          setMessage(`Файл «${material.name}» возвращён в урок. Сохраните черновик.`);
        }}/>}
      {editable && failedUploads.size > 0 && <p className="notice">Повторите или уберите незавершённые загрузки, чтобы сохранить курс.</p>}
      {editable && <div className="actions">
        {draft.lessons.length < 100 && <button type="button" className="secondary" disabled={disabled}
          onClick={() => edit('lessons', [...draft.lessons, blankLesson()])}>Добавить урок</button>}
        <button disabled={disabled || failedUploads.size > 0 || missingChoices || Boolean(record && !dirty)}>Сохранить черновик</button>
      </div>}
    </form>
    {record?.owned && <section className="studio-section">
      <h2>Публикация</h2>
      <div className="actions">
        {editable && <button disabled={disabled || dirty || failedUploads.size > 0} onClick={() => void transition('submit', 'Курс отправлен на проверку.')}>Отправить на проверку</button>}
        {record.status === 'review' && <button className="secondary" disabled={busy} onClick={() => void transition('withdraw', 'Курс возвращён в черновики.')}>Отозвать с проверки</button>}
        {record.status === 'published' && <button className="secondary" disabled={busy} onClick={() => void transition('unpublish', 'Курс снят с публикации.')}>Снять с публикации</button>}
        {['draft', 'unpublished'].includes(record.status) && <button className="secondary" disabled={disabled || dirty || failedUploads.size > 0} onClick={() => void transition('archive', 'Курс перенесён в архив.')}>Архивировать</button>}
        {record.status === 'archived' && <button className="secondary" disabled={busy} onClick={() => void transition('restore', 'Курс восстановлен.')}>Восстановить</button>}
        {record.status === 'draft' && <button type="button" className="danger-button" disabled={disabled || dirty || failedUploads.size > 0} onClick={() => {
          if (window.confirm('Удалить черновик? В течение 30 дней администратор сможет восстановить курс.')) {
            void transition('delete_draft', 'Черновик удалён.');
          }
        }}>Удалить черновик</button>}
        {record.status === 'published' && <Link className="button secondary" href={`/courses/${record.id}`}>Карточка в каталоге</Link>}
      </div>
    </section>}
    {record?.admin && record.status === 'review' && <section className="studio-section">
      <h2>Решение модератора</h2>
      <label>Причина возврата<textarea maxLength={1000} value={reason} onChange={event => setReason(event.target.value)}/></label>
      <div className="actions">
        <button disabled={busy} onClick={() => void transition('publish', 'Курс опубликован.')}>Опубликовать</button>
        <button className="secondary" disabled={busy || !reason.trim()} onClick={() => void transition('reject', 'Курс возвращён автору.')}>Вернуть на доработку</button>
      </div>
    </section>}
    {record?.admin && !record.owned && record.status === 'published' && <section className="studio-section">
      <h2>Публикация</h2>
      <button className="secondary" disabled={busy} onClick={() => void transition('unpublish', 'Курс снят с публикации.')}>Снять с публикации</button>
    </section>}
    {record?.owned && <CourseStats id={record.id}/>}
  </section>;
}
