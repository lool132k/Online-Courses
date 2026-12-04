'use client';

import { useState } from 'react';
import { CourseApiError, uploadMaterial } from '../../../lib/course-api-client';
import type { DraftLesson, QuizQuestion } from '../../../lib/learning-types';

type UploadState =
  | { status: 'uploading'; file: File; progress: number | null }
  | { status: 'error'; file: File; id: string; message: string; retry: boolean }
  | { status: 'ready' };

const megabyte = 1024 * 1024;
const sizeFormat = new Intl.NumberFormat('ru', { maximumFractionDigits: 1 });
function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} Б`;
  if (bytes < megabyte) return `${sizeFormat.format(bytes / 1024)} КБ`;
  return `${sizeFormat.format(bytes / megabyte)} МБ`;
}

export function LessonEditor({ lesson, index, readonly, canUp, canDown, canRemove, course, savedMaterials,
  onChange, onMove, onRemove, onUploading, onUploadError }: {
  lesson: DraftLesson; index: number; readonly: boolean; canUp: boolean; canDown: boolean; canRemove: boolean;
  course?: string; savedMaterials: ReadonlySet<string>; onChange: (value: DraftLesson) => void; onMove: (offset: number) => void;
  onRemove: () => void; onUploading: (busy: boolean) => void; onUploadError: (failed: boolean) => void;
}) {
  const [upload, setUpload] = useState<UploadState | null>(null);
  const uploading = upload?.status === 'uploading';
  const update = (field: keyof DraftLesson, value: DraftLesson[keyof DraftLesson]) => onChange({ ...lesson, [field]: value });
  const setQuestion = (position: number, question: QuizQuestion) => update('quiz', lesson.quiz.map((old, i) => i === position ? question : old));

  async function attach(file: File, id = crypto.randomUUID()) {
    const size = lesson.materials.reduce((total, item) => total + item.size, file.size);
    if (!file.size || file.size > 20 * megabyte || size > 100 * megabyte || lesson.materials.length >= 10) {
      const message = !file.size || file.size > 20 * megabyte
        ? 'Выберите файл размером от 1 байта до 20 МБ.'
        : 'В уроке можно хранить до 10 файлов общим размером до 100 МБ.';
      setUpload({ status: 'error', file, id, message, retry: false });
      onUploadError(true);
      return;
    }
    onUploadError(false);
    setUpload({ status: 'uploading', file, progress: null });
    onUploading(true);
    try {
      const material = await uploadMaterial(file, id, progress => setUpload(current =>
        current?.status === 'uploading' ? { ...current, progress } : current));
      if (!lesson.materials.some(item => item.path === material.path)) update('materials', [...lesson.materials, material]);
      setUpload({ status: 'ready' });
    } catch (error) {
      const status = error instanceof CourseApiError ? error.status : 0;
      setUpload({
        status: 'error', file, id, message: error instanceof Error ? error.message : 'Не удалось сохранить файл.',
        retry: status === 0 || status === 408 || status === 429 || status >= 500,
      });
      onUploadError(true);
    } finally {
      onUploading(false);
    }
  }

  return <fieldset className="editor-lesson" disabled={readonly || uploading}>
    <legend>Урок {index + 1}</legend>
    {!readonly && <div className="actions">
      <button type="button" className="secondary" disabled={!canUp} onClick={() => onMove(-1)}>Выше</button>
      <button type="button" className="secondary" disabled={!canDown} onClick={() => onMove(1)}>Ниже</button>
      <button type="button" className="secondary" disabled={!canRemove} onClick={onRemove}>Удалить урок</button>
    </div>}
    <label>Раздел<input required maxLength={120} value={lesson.section} onChange={event => update('section', event.target.value)}/></label>
    <label>Заголовок<input required maxLength={160} value={lesson.title} onChange={event => update('title', event.target.value)}/></label>
    <label>Текст урока<textarea required maxLength={50000} rows={6} value={lesson.body} onChange={event => update('body', event.target.value)}/></label>
    <label>Ссылка на видео YouTube или Vimeo<input type="url" maxLength={512} value={lesson.video} onChange={event => update('video', event.target.value)}/></label>
    {readonly && lesson.video && <a href={lesson.video} target="_blank" rel="noreferrer">Открыть видео</a>}
    <section>
      <h3>Материалы</h3>
      {lesson.materials.length > 0 && <ul>{lesson.materials.map(item => <li key={item.path}>
        <span>{course && savedMaterials.has(item.path)
          ? <a href={`/api/studio/material?${new URLSearchParams({ course, path: item.path })}`}>{item.name}</a>
          : item.name}</span> <small className="muted">{fileSize(item.size)}</small>
        {!readonly && <button type="button" className="secondary" onClick={() => update('materials', lesson.materials.filter(other => other.path !== item.path))}>Убрать</button>}
      </li>)}</ul>}
      {!readonly && lesson.materials.length < 10 && <label>Прикрепить материал · до 20 МБ
        <input type="file" accept=".pdf,.docx,.pptx,.xlsx,.txt,.png,.jpg,.jpeg,.webp,.zip" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void attach(file);
        }}/>
      </label>}
      {uploading && <div className="material-upload">
        <p><strong>{upload.file.name}</strong> <small className="muted">{fileSize(upload.file.size)}</small></p>
        <progress aria-label="Ход загрузки файла" max={100} value={upload.progress ?? undefined}/>
        <p role="status">{upload.progress === 100 ? 'Файл передан. Проверяем и сохраняем…' : 'Загружаем файл…'}</p>
      </div>}
      {upload?.status === 'error' && <div className="material-upload">
        <p><strong>{upload.file.name}</strong> <small className="muted">{fileSize(upload.file.size)}</small></p>
        <p role="alert">{upload.message}</p>
        {!readonly && <div className="actions">
          {upload.retry && <button type="button" className="secondary" onClick={() => void attach(upload.file, upload.id)}>Повторить загрузку</button>}
          <button type="button" className="secondary" onClick={() => { setUpload(null); onUploadError(false); }}>Убрать из загрузки</button>
        </div>}
      </div>}
      {upload?.status === 'ready' && <p role="status">Файл добавлен. Сохраните черновик.</p>}
    </section>
    <section>
      <h3>Квиз к уроку</h3>
      {lesson.quiz.map((question, position) => <fieldset key={position} className="editor-question">
        <legend>Вопрос {position + 1}</legend>
        <label>Вопрос<input required maxLength={1000} value={question.prompt}
          onChange={event => setQuestion(position, { ...question, prompt: event.target.value })}/></label>
        <label>Вес вопроса<input type="number" min={1} max={10} required value={question.weight}
          onChange={event => setQuestion(position, { ...question, weight: event.target.valueAsNumber || 0 })}/></label>
        {question.options.map((option, choice) => <div key={choice} className="option-edit">
          <label>Вариант {choice + 1}<input required maxLength={500} value={option} onChange={event => {
            const value = event.target.value;
            setQuestion(position, { ...question, options: question.options.map((text, i) => i === choice ? value : text) });
          }}/></label>
          <label className="choice"><input type="checkbox" checked={question.correct.includes(choice)} onChange={() => setQuestion(position, {
            ...question, correct: question.correct.includes(choice) ? question.correct.filter(i => i !== choice) : [...question.correct, choice],
          })}/> Правильный</label>
          {!readonly && question.options.length > 2 && <button type="button" className="secondary" onClick={() => setQuestion(position, {
            ...question, options: question.options.filter((_, i) => i !== choice),
            correct: question.correct.filter(i => i !== choice).map(i => i > choice ? i - 1 : i),
          })}>Убрать вариант</button>}
        </div>)}
        {!readonly && <div className="actions">
          {question.options.length < 6 && <button type="button" className="secondary" onClick={() => setQuestion(position, { ...question, options: [...question.options, ''] })}>Добавить вариант</button>}
          <button type="button" className="secondary" onClick={() => update('quiz', lesson.quiz.filter((_, i) => i !== position))}>Удалить вопрос</button>
        </div>}
      </fieldset>)}
      {!readonly && lesson.quiz.length < 30 && <button type="button" className="secondary" onClick={() => update('quiz', [
        ...lesson.quiz, { prompt: '', options: ['', ''], correct: [], weight: 1 },
      ])}>Добавить вопрос</button>}
    </section>
  </fieldset>;
}
