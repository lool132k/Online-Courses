'use client';

import { useState } from 'react';
import type { DraftLesson, Material, RemovedMaterial } from '../../../lib/learning-types';

const dateFormat = new Intl.DateTimeFormat('ru', { dateStyle: 'medium', timeStyle: 'short' });

function RestoreMaterial({ entry, lessons, disabled, onRestore }: {
  entry: RemovedMaterial; lessons: DraftLesson[]; disabled: boolean; onRestore: (index: number, material: Material) => void;
}) {
  const [selected, setSelected] = useState('');
  const { material } = entry;
  const available = lessons.flatMap((lesson, index) => {
    const bytes = lesson.materials.reduce((total, item) => total + item.size, material.size);
    return lesson.materials.length < 10 && bytes <= 100 * 1024 * 1024
      ? [{ index, label: `${index + 1}. ${lesson.title.trim() || 'Урок без названия'}` }]
      : [];
  });
  const target = available.find(lesson => String(lesson.index) === selected) ?? available[0];

  return <li className="studio-trash-item">
    <div><strong>{material.name}</strong>
      <p className="muted">Можно восстановить до {dateFormat.format(new Date(entry.restoreUntil))}</p>
    </div>
    {target ? <div className="studio-trash-actions">
      <label>Урок для файла {material.name}
        <select disabled={disabled} value={target.index} onChange={event => setSelected(event.target.value)}>
          {available.map(lesson => <option key={lesson.index} value={lesson.index}>{lesson.label}</option>)}
        </select>
      </label>
      <button type="button" className="secondary" disabled={disabled} onClick={() => onRestore(target.index, material)}>Восстановить</button>
    </div> : <p className="muted">Освободите место в одном из уроков. В уроке можно хранить до 10 файлов общим размером до 100 МБ.</p>}
  </li>;
}

export function MaterialTrash({ entries, lessons, disabled, onRestore }: {
  entries: RemovedMaterial[]; lessons: DraftLesson[]; disabled: boolean; onRestore: (index: number, material: Material) => void;
}) {
  const attached = new Set(lessons.flatMap(lesson => lesson.materials.map(material => material.path)));
  const removed = entries.filter(entry => !attached.has(entry.material.path));
  if (!removed.length) return null;

  return <details className="studio-trash">
    <summary>Удалённые материалы ({removed.length})</summary>
    <p className="muted">Выберите урок, восстановите файл и сохраните черновик.</p>
    <ul className="studio-trash-list">{removed.map(entry => <RestoreMaterial key={entry.material.path}
      entry={entry} lessons={lessons} disabled={disabled} onRestore={onRestore}/>)}</ul>
  </details>;
}
