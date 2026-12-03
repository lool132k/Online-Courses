begin;

-- Add practice to the remaining starter courses. Existing enrollments keep their original lessons.
with question_sets(course_id,questions) as (
  values
    ('design','[
      {"prompt":"С чего начать проектирование интерфейса?","options":["С выбора градиента","С понимания цели пользователя","С анимации кнопок"],"correct":[1],"weight":1},
      {"prompt":"Какой факт описывает ограничение сценария?","options":["Пользователь заполняет форму на телефоне","У приложения есть логотип","В макете используются круглые кнопки"],"correct":[0],"weight":1},
      {"prompt":"Как сравнить два варианта записи на курс?","options":["Посчитать цвета на экране","Выбрать вариант с большей картинкой","Проверить, в каком варианте человеку проще записаться"],"correct":[2],"weight":1}
    ]'::jsonb),
    ('marketing','[
      {"prompt":"Какое описание аудитории помогает выбрать сообщение?","options":["Все пользователи интернета","Люди, которым нужно освоить дизайн для первой работы","Те, кому нравится яркий цвет"],"correct":[1],"weight":1},
      {"prompt":"Что стоит сделать с предположением о потребности аудитории?","options":["Проверить его в разговоре с представителями аудитории","Сразу запустить рекламу на весь бюджет","Заменить предположение красивым слоганом"],"correct":[0],"weight":1},
      {"prompt":"Какой вопрос помогает понять задачу аудитории?","options":["Какой логотип вам красивее?","Сколько ссылок разместить на странице?","Что вы хотите сделать и что сейчас мешает?"],"correct":[2],"weight":1}
    ]'::jsonb),
    ('data','[
      {"prompt":"Таблица содержит по одной строке на заказ. Что представляет строка?","options":["Один заказ","Способ сортировки","Все заказы за месяц"],"correct":[0],"weight":1},
      {"prompt":"В столбце суммы есть пустая ячейка. Что сделать перед расчётом среднего?","options":["Сразу заменить пропуск нулём","Выяснить причину пропуска и выбрать правило его обработки","Удалить соседний столбец"],"correct":[1],"weight":1},
      {"prompt":"Что проверить перед сравнением двух таблиц с ценами?","options":["Шрифт заголовков","Порядок листов","Единицы измерения и валюту в обоих наборах"],"correct":[2],"weight":1}
    ]'::jsonb)
), revised as materialized (
  select c.id as course_id,r.title,jsonb_set(r.lessons,'{0,quiz}',qs.questions) as lessons
  from public.courses c
  join question_sets qs on qs.course_id=c.id
  join private.course_workspaces w on w.course_id=c.id
  join private.course_revisions r on r.id=w.published_revision_id
  where c.status='published' and w.owner_id is null and w.draft is null
    and r.lessons->0->'quiz'='[]'::jsonb
  order by c.id for update of c,w
), created as (
  insert into private.course_revisions(course_id,title,lessons)
  select course_id,title,lessons from revised
  returning id,course_id,lessons
), published as (
  update private.course_workspaces w set published_revision_id=r.id
  from created r where w.course_id=r.course_id
  returning w.course_id,r.lessons
)
update public.courses c set program=private.lesson_program(p.lessons)
from published p where c.id=p.course_id;

commit;
