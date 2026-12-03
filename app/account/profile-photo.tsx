'use client';

import { useEffect, useState, type FormEvent } from 'react';

const endpoint = '/api/account/avatar';

export function useProfilePhoto() {
  const [photo, setPhoto] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const request = new AbortController();
    let url: string | undefined;
    setPhoto(null);
    async function load() {
      try {
        const response = await fetch(endpoint, { cache: 'no-store', signal: request.signal });
        if (!response.ok) return;
        const blob = await response.blob();
        if (request.signal.aborted) return;
        url = URL.createObjectURL(blob);
        setPhoto(url);
      } catch {
        // Keep the profile initials when the photo could not be loaded.
      }
    }
    void load();
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [revision]);
  return { photo, refreshPhoto: () => setRevision(value => value + 1) };
}

export function ProfilePhoto({ src, onChange }: { src: string | null; onChange: () => void }) {
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; message: string } | null>(null);

  async function send(method: 'POST' | 'DELETE', body?: FormData) {
    setSaving(true);
    setFeedback(null);
    try {
      const response = await fetch(endpoint, { method, body });
      const result = await response.json();
      setFeedback({ ok: response.ok, message: result.message });
      if (response.ok) onChange();
      return response.ok;
    } catch {
      setFeedback({ ok: false, message: 'Связь прервалась. Попробуйте ещё раз.' });
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const file = data.get('avatar');
    if (!(file instanceof File) || !file.size || file.size > 2 * 1024 * 1024) {
      setFeedback({ ok: false, message: 'Выберите фото размером до 2 МБ.' });
      return;
    }
    if (await send('POST', data)) form.reset();
  }

  return <section className="account-photo" aria-labelledby="account-photo-title">
    <h3 id="account-photo-title">Фото профиля</h3>
    <div className="account-photo-layout">
      {src && <img src={src} width={96} height={96} alt="Текущее фото профиля" className="account-photo-preview"/>}
      <form onSubmit={upload}>
        <label>Выбрать фото
          <input type="file" name="avatar" accept="image/jpeg,image/png,image/webp" disabled={saving}
            aria-describedby="account-photo-format" required onChange={() => setFeedback(null)}/>
        </label>
        <p id="account-photo-format" className="muted">JPEG, PNG или WebP до 2 МБ.</p>
        <div className="actions">
          <button type="submit" className="secondary" disabled={saving}>{saving ? 'Обновляем…' : 'Сохранить фото'}</button>
          {src && <button className="secondary" type="button" disabled={saving} onClick={() => void send('DELETE')}>Удалить фото</button>}
        </div>
      </form>
    </div>
    {feedback && <p role={feedback.ok ? 'status' : 'alert'} className={feedback.ok ? 'muted' : 'error'}>{feedback.message}</p>}
  </section>;
}
