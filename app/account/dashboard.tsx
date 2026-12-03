'use client';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { SecurityActions } from './security-actions';
import { MyCourses } from './my-courses';
import { LearningResults } from './learning-results';
import { ProfilePhoto, useProfilePhoto } from './profile-photo';

export type Profile = { email: string; name: string; is_teacher: boolean; is_admin: boolean; request: null | { status: string; reason: string | null } };
type Section = 'courses' | 'results' | 'personal' | 'security' | 'teacher' | 'logout';
type Props = {
  profile: Profile; name: string; nameError: string; message: string; busy: boolean;
  onNameChange: (value: string) => void;
  onSave: (event: FormEvent<HTMLFormElement>) => void;
  onTeacher: () => void; onLogout: () => void;
};
const sections: { id: Section; title: string; description: string; icon: string }[] = [
  { id:'courses', title:'Мои курсы', description:'Записи и прогресс', icon:'◈' },
  { id:'results', title:'Результаты', description:'Баллы и история квизов', icon:'✓' },
  { id:'personal', title:'Личные данные', description:'Имя и адрес почты', icon:'01' },
  { id:'security', title:'Безопасность', description:'Вход и защита аккаунта', icon:'02' },
  { id:'teacher', title:'Стать преподавателем', description:'Заявка и её статус', icon:'03' },
  { id:'logout', title:'Выход', description:'Завершить сеанс', icon:'↗' },
];

export function AccountDashboard({profile,name,nameError,message,busy,onNameChange,onSave,onTeacher,onLogout}: Props) {
  const [section,setSection] = useState<Section>('personal');
  const { photo, refreshPhoto } = useProfilePhoto();
  const role = profile.is_admin ? 'Администратор' : profile.is_teacher ? 'Преподаватель' : 'Студент';
  return <section className="account-page">
    <div className="account-heading">
      <div><h1>Личный кабинет</h1><p className="muted">Управляй профилем и возвращайся к новым знаниям.</p></div>
      <div className="actions">
        {profile.is_admin && <Link className="button" href="/admin">Панель администратора</Link>}
        {profile.is_teacher && <Link className="button secondary" href="/studio">Студия преподавателя</Link>}
        <Link className="button secondary" href="/courses">В каталог ↗</Link>
      </div>
    </div>
    <div className="account-grid">
      <aside className="account-sidebar">
        <div className="account-identity">
          <span className="account-avatar" aria-hidden="true">
            {photo ? <img src={photo} alt="" width={46} height={46}/> : profile.name.trim().slice(0,1).toUpperCase()}
          </span>
          <div><strong>{profile.name}</strong><span className="account-role">{role}</span></div>
        </div>
        <nav className="account-menu" aria-label="Разделы личного кабинета">{sections.map(item=><button key={item.id} type="button" aria-pressed={section===item.id} aria-controls="account-content" disabled={busy} className={`account-menu-item ${section===item.id?'is-active':''} ${item.id==='logout'?'account-menu-exit':''}`} onClick={()=>setSection(item.id)}><span className="account-menu-icon" aria-hidden="true">{item.icon}</span><span><strong>{item.title}</strong><small>{item.description}</small></span></button>)}</nav>
      </aside>
      <div className="account-content" id="account-content">
        <p role="status" aria-live="polite" className="account-feedback">{message}</p>
        {section==='courses' && <MyCourses/>}
        {section==='results' && <LearningResults/>}
        {section==='personal' && <section aria-labelledby="personal-title">
          <h2 id="personal-title">Личные данные</h2>
          <form onSubmit={onSave}>
            <label>Имя
              <input name="name" autoComplete="name" value={name} onChange={event=>onNameChange(event.target.value)}
                minLength={2} maxLength={80} required disabled={busy} aria-invalid={Boolean(nameError)} aria-describedby="profile-name-error"/>
              <span className="error" id="profile-name-error">{nameError}</span>
            </label>
            <dl className="account-details">
              <div><dt>Email</dt><dd>{profile.email}<span className="verified-badge">Подтверждён</span></dd></div>
              <div><dt>Права на платформе</dt><dd>{role}</dd></div>
            </dl>
            <button disabled={busy || name.trim()===profile.name}>{busy?'Сохраняем…':'Сохранить изменения'}</button>
          </form>
          <ProfilePhoto src={photo} onChange={refreshPhoto}/>
        </section>}
        {section==='security' && <section aria-labelledby="security-title"><p className="eyebrow">ЗАЩИТА АККАУНТА</p><h2 id="security-title">Безопасность</h2><p className="muted">Информация о входе и подтверждении твоего аккаунта.</p><dl className="account-details"><div><dt>Адрес для входа</dt><dd>{profile.email}</dd></div><div><dt>Подтверждение почты</dt><dd><span className="verified-badge">Email подтверждён</span></dd></div><div><dt>Способ входа</dt><dd>Email и пароль</dd></div></dl><div className="account-tip"><strong>Береги доступ к аккаунту</strong><p>Используй уникальный пароль и не передавай другим ссылки подтверждения. На чужом устройстве заверши сеанс в разделе «Выход».</p></div><SecurityActions/></section>}
        {section==='teacher' && <section aria-labelledby="teacher-title">
          <h2 id="teacher-title">Стать преподавателем</h2>
          <p className="muted">Хочешь создавать свои курсы? Подай заявку на доступ к студии.</p>
          <div className="account-tip">
            <strong>{profile.is_teacher ? 'Доступ к студии открыт' : 'Статус доступа'}</strong>
            <p>{profile.is_teacher ? 'Создавай курсы и отправляй их на модерацию.'
              : profile.request?.status === 'pending' ? 'Заявка на рассмотрении.'
              : profile.request?.status === 'rejected' ? 'Заявка отклонена. Ты можешь подать новую заявку.'
              : profile.request?.status === 'approved' ? 'Сейчас у твоего аккаунта права студента. Ты можешь снова подать заявку.'
              : 'После одобрения заявки в кабинете появится ссылка на студию.'}</p>
            {profile.request?.reason && <p>Комментарий администратора: {profile.request.reason}</p>}
          </div>
          {profile.is_teacher ? <Link className="button" href="/studio">Открыть студию</Link>
            : <button disabled={busy || profile.request?.status==='pending'} onClick={onTeacher}>
              {profile.request?.status==='pending' ? 'На рассмотрении' : 'Отправить заявку'}
            </button>}
        </section>}
        {section==='logout' && <section aria-labelledby="logout-title"><p className="eyebrow">ТЕКУЩИЙ СЕАНС</p><h2 id="logout-title">Выйти из аккаунта</h2><p className="muted">Сеанс в этом браузере будет завершён. Чтобы снова открыть личный кабинет, потребуется войти.</p><div className="account-tip"><strong>{profile.email}</strong><p>Профиль и учебный прогресс сохранятся в аккаунте.</p></div><button className="danger-button" disabled={busy} onClick={onLogout}>{busy?'Выходим…':'Выйти из аккаунта'}</button></section>}
      </div>
    </div>
  </section>;
}
