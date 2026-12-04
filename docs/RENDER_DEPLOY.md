# Развёртывание на Render

Сервис: Node.js Web Service на тарифе Free; база и Auth — в существующем Supabase.

- Node.js: `.node-version`.
- Build: `npm ci && npm run build` (prebuild копирует HTML-каталог в public/demo).
- Start: `npm start -- --hostname 0.0.0.0 --port $PORT`.
- Health check: `/`.
- Переменные Render: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`, `APP_URL` (точный HTTPS origin сервиса без завершающего слеша).
- В Supabase Authentication / URL Configuration: Site URL = APP_URL; разрешить APP_URL + `/auth/confirm`. Старые localhost redirect URLs можно сохранить для разработки.
- `.env.local`, сервисные ключи, скриншоты и файлы презентации в ветку развёртывания не включаются.

Каталог: `/courses`, вход: `/auth`, кабинет: `/account`.

Для проверки доступности приложения и БД измерять ответы `/api/courses` и `/api/health`. Успешная проверка — оба запроса возвращают 2xx за 5 секунд. При ошибке подключения к БД `/api/health` возвращает 503. В отчёте о доступности указывать фактический период замеров.

## Обновление с панелью администратора

1. Применить в Supabase `202612040001_admin_console.sql`, `202612040002_course_dictionaries.sql` и `202612040003_learning_maintenance.sql` в указанном порядке.
2. Развернуть сборку приложения с этими изменениями. Ссылка «Панель администратора» появится в кабинете пользователя с действующим флагом `is_admin`.
3. До приёмки выполнить `tests/admin-console.sql` на отдельной тестовой базе и вручную проверить с тестовыми аккаунтами заявку, выдачу доступа к студии, блокировку курса и журнал. Открыть `/admin` под обычным студентом и убедиться, что он не видит данные панели.

Если активного администратора ещё нет, оператор Supabase проверяет ID подтверждённого аккаунта владельца и выставляет `is_admin` для этой строки `public.profiles`. После этого назначать дополнительных администраторов можно из раздела «Пользователи». После блокировки и последующей разблокировки аккаунту потребуется новый вход.

Если Supabase Cron включён, миграция зарегистрирует `bmbcourses-expire-quizzes` и `bmbcourses-prune-audit`. Если Cron включили после применения миграции, добавить задания через [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart) с командами `select private.expire_quiz_attempts()` раз в минуту и `select private.prune_admin_audit()` раз в час. Проверить последние запуски на странице Jobs.

Для фото профиля применить `202612040004_profile_avatars.sql` и `202612040006_profile_avatar_versions.sql` в порядке миграций. Политики закрытого хранилища проверяются через `tests/profile-avatars.sql` на отдельной базе. Ручной сценарий в кабинете — загрузить, заменить и удалить фото. Проверить, что после выхода фото недоступно.

`202612040005_starter_course_quizzes.sql` добавляет квизы в первые уроки исходных курсов по дизайну, маркетингу и аналитике. Записи студентов продолжают использовать закреплённые версии.

## Хранение материалов уроков

Применить `202612040007_course_material_trash.sql` и `202612040008_course_material_maintenance.sql`. Первый скрипт добавляет корзину, второй защищает черновики и сохранённые версии во время очистки. В `tests/learning.sql` проверяются восстановление, истечение срока и отбор объектов для очистки.

Физическую очистку выполняет Edge Function `course-material-cleanup` через Storage API. Развернуть функцию из `supabase/functions/course-material-cleanup/index.js` с `verify_jwt=false`. Она проверяет собственный токен из Vault через RPC, доступную только сервисной роли. Ключ Storage остаётся в окружении Edge Function.

На хостинге включить Supabase Cron, Vault и расширение `http` в схеме `extensions`, затем применить `202612040009_dispatch_material_cleanup.sql`. В SQL Editor проекта создать один токен, если его ещё нет, и зарегистрировать часовой запуск. Подставить URL проекта Supabase в команду.

```sql
do $$
begin
  if not exists (select 1 from vault.secrets where name='bmbcourses_material_cleanup_token') then
    perform vault.create_secret(
      replace(gen_random_uuid()::text||gen_random_uuid()::text,'-',''),
      'bmbcourses_material_cleanup_token'
    );
  end if;
  perform cron.schedule(
    'bmbcourses-cleanup-materials','41 * * * *',
    format('select private.request_course_material_cleanup(%L)','https://YOUR-PROJECT-REF.supabase.co')
  );
end;
$$;
```

Для проверки вызвать `private.request_course_material_cleanup` с URL проекта. Успешный запуск возвращает код 200. Если запрос завершился с ошибкой, следующий запуск повторит удаление зарезервированных объектов. [Supabase Cron](https://supabase.com/docs/guides/cron/quickstart)

## Переход с версии от 20 ноября

1. В Supabase применить по порядку `202611240001_learning.sql`, `202611240002_course_studio.sql`, `202611260001_learning_results.sql` и `202611260002_python_quiz.sql`.
2. Развернуть ветку `codex/render-deploy` на Render и убедиться, что `/courses/python` показывает программу с квизом, а `/api/learning/results` доступен только после входа.
3. Применить `202611260003_retire_legacy_lessons.sql`. После этого тексты уроков доступны через учебный API с проверкой записи, а гостевой каталог показывает программу.

Free-сервис засыпает после 15 минут без входящих запросов; первый запрос ожидает запуска. SMTP-ограничения Supabase сохраняются до настройки собственного провайдера. Данные хранятся в Supabase; локальная файловая система Render для них не используется.

Источники: https://render.com/docs/deploy-nextjs-app, https://render.com/docs/node-version, https://render.com/docs/free.
