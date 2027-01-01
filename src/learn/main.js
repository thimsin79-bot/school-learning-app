// Student and parent pages: subjects, lessons and progress.
// A parent opens lessons for a child, as planned for K1 to Grade 2.
import { requireRole, signOut } from '../auth.js';
import { api, apiGet } from '../api.js';
import '../brand.js';
import { applyLang, currentLang } from '../i18n.js';
import { homeworkList, homeworkView, leaveHomework, waiting } from './homework.js';
import { leaveQuiz, quizView } from './quiz.js';
import { DAYS, dayName, entryAt, hoursOf, subjectBox, today } from '../shared/week.js';
import { app, byId, day, el, errorKey, nameOf, num, t } from '../ui/index.js';

const role = document.body.dataset.role;
const YOUNG = ['K1', 'K2', 'K3', 'G1', 'G2']; // big pictures and buttons, little text
const $ = (id) => document.getElementById(id);
let learners = [];
let learner = null;
let lessons = [];
let lesson = null;
let results = []; // published results of the learner, newest first
let tasks = []; // homework, what is not sent first
let task = null; // the open homework
let week = null; // timetable of the class, null without a class
let attendance = null; // { counts, days } of the learner this year
let state = 'loading'; // loading, ready, or an error key
let turn = 0;

// Rows grouped by a key, in order. (Map.groupBy is missing in older phones.)
function groupBy(rows, key) {
  const groups = new Map();
  for (const row of rows) groups.set(row[key], [...(groups.get(row[key]) ?? []), row]);
  return [...groups.values()];
}
const titleOf = (row) => nameOf({ name_km: row.title_km, name_en: row.title_en });
const subjectName = (row) => nameOf({ name_km: row.subject_km, name_en: row.subject_en });
const place = () => {
  const [view, id, quiz] = window.location.hash.slice(1).split('/');
  return { view, id, quiz };
};
const doneOf = (rows) => rows.filter((l) => l.progress === 'completed').length;
const progress = (rows) => el('span', { class: 'progress' },
  el('progress', { max: String(rows.length), value: String(doneOf(rows)), 'aria-label': t('lessons_done') }),
  el('span', {}, `${num(doneOf(rows))}/${num(rows.length)}`));
const back = (href, label) => el('a', { class: 'back', href }, label);

function draw() {
  const root = $('content');
  document.body.classList.toggle('young', YOUNG.includes(learner?.level_code));
  const { view, id, quiz: quizId } = place();
  const quiz = view === 'quiz' && byId(lesson?.quizzes ?? [], quizId);
  if (state === 'loading') root.replaceChildren(el('p', { class: 'note', role: 'status' }, t('loading')));
  else if (state !== 'ready') {
    root.replaceChildren(el('p', { class: 'note', role: 'status' }, t(state)),
      el('button', { type: 'button', class: 'plain', onclick: load }, t('retry')));
  } else if (!learners.length) root.replaceChildren(el('p', { class: 'note' }, t(`empty_${role}`)));
  else if (quiz) root.replaceChildren(...quizView({ learner, lesson, quiz, redraw: draw, titleOf }));
  else if (view === 'lesson' && lesson) root.replaceChildren(...lessonView());
  else if (view === 'subject' && lessons.some((l) => l.subject_id === id)) root.replaceChildren(...subjectView(id));
  else if (view === 'homework' && task) root.replaceChildren(...homeworkView({ learner, task, redraw: draw, onSent: (done) => Object.assign(byId(tasks, done.id) ?? {}, { is_sent: true, is_late: done.is_late }) }));
  else if (view === 'homework') root.replaceChildren(...homeworkList(tasks));
  else if (view === 'timetable') root.replaceChildren(...weekView());
  else if (view === 'results') root.replaceChildren(...resultsView());
  else if (view === 'attendance') root.replaceChildren(...attendanceView());
  else root.replaceChildren(...homeView());
}

function homeView() {
  const bySubject = groupBy(lessons, 'subject_id');
  return [
    learners.length > 1 && el('div', { class: 'children', role: 'group', 'aria-label': t('choose_child') }, learners.map((s) => el('button', {
      type: 'button', 'aria-pressed': String(s.id === learner.id), onclick: () => choose(s.id),
    }, el('strong', {}, nameOf(s)), el('span', {}, s.class_name ?? t('no_class'))))),
    el('h2', {}, nameOf(learner)),
    el('p', { class: 'note' }, learner.class_name
      ? `${t('class')} ${learner.class_name}${lessons.length ? `, ${t('lessons_done')} ${num(doneOf(lessons))}/${num(lessons.length)}` : ''}`
      : t('no_class_yet')),
    tasks.length > 0 && el('a', { class: `${waiting(tasks).length ? 'main' : 'plain'} results-link`, href: '#homework' }, `${t('assignments')}${waiting(tasks).length ? ` (${num(waiting(tasks).length)})` : ''}`),
    week?.entries.length > 0 && el('a', { class: 'plain results-link', href: '#timetable' }, t('timetable')),
    results.length > 0 && el('a', { class: 'plain results-link', href: '#results' }, t('results')),
    taken() > 0 && el('a', { class: 'plain results-link', href: '#attendance' }, t('attendance')),
    learner.class_name && !lessons.length && el('p', { class: 'note' }, t('no_lessons')),
    el('div', { class: 'subjects' }, bySubject.map((rows) => el('a', { href: `#subject/${rows[0].subject_id}` },
      el('span', { class: 'letter', 'aria-hidden': 'true' }, [...subjectName(rows[0])][0]),
      el('strong', {}, subjectName(rows[0])),
      progress(rows)))),
  ].filter(Boolean);
}

const periodName = (r) => {
  if (r.kind === 'year') return t('whole_year');
  return r.kind === 'month' ? `${t(`month_${r.month}`)}, ${t(`semester_${r.semester}`)}` : t(`semester_${r.semester}`);
};

function resultsView() {
  return [
    back('#', t('home')),
    el('h2', {}, `${t('results')}: ${nameOf(learner)}`),
    !results.length && el('p', { class: 'note' }, t('no_results')),
    ...groupBy(results, 'year_name').flatMap((rows) => [
      el('h3', {}, `${t('year')} ${rows[0].year_name}, ${t('class')} ${rows[0].class_name}`),
      el('ul', { class: 'results' }, rows.map((r) => el('li', {},
        el('strong', {}, periodName(r)),
        el('dl', {}, [
          [t('average'), r.average ? num(r.average) : '–'],
          [t('rank'), r.rank ? `${num(r.rank)}/${num(r.student_count)}` : '–'],
          [t('grade'), r.grade ?? '–'],
          r.pass !== null && [t('result'), t(r.pass ? 'pass' : 'fail')],
        ].filter(Boolean).map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, value))))))),
    ]),
  ].filter(Boolean);
}

const taken = () => Object.values(attendance.counts).reduce((sum, n) => sum + n, 0);

function attendanceView() {
  const { counts, days } = attendance;
  return [
    back('#', t('home')),
    el('h2', {}, `${t('attendance')}: ${nameOf(learner)}`),
    !taken() ? el('p', { class: 'note' }, t('no_attendance')) : el('ul', { class: 'results' }, el('li', {},
      el('strong', {}, t('this_year')),
      el('dl', {}, ['present', 'late', 'permission', 'absent'].map((s) => el('div', {}, el('dt', {}, t(`att_${s}`)), el('dd', {}, `${num(counts[s])} ${t('days')}`)))))),
    days.length > 0 && el('h3', {}, t('days_not_present')),
    days.length > 0 && el('ul', { class: 'results' }, days.map((d) => el('li', {},
      el('strong', {}, day(d.date)), el('p', {}, [t(`att_${d.status}`), d.note].filter(Boolean).join(', '))))),
  ].filter(Boolean);
}

// One list for each day, today first in view: a table does not fit a phone.
function weekView() {
  const days = (week?.weekdays ?? []).filter((d) => week.entries.some((e) => e.weekday === d));
  return [
    back('#', t('home')),
    el('h2', {}, `${t('timetable')}${week ? ` ${week.name}` : ''}`),
    !days.length && el('p', { class: 'note' }, t('no_timetable')),
    el('div', { class: 'week-days' }, DAYS.filter((d) => days.includes(d)).map((d) => el('section', { class: d === today() ? 'today' : null },
      el('h3', {}, dayName(d), d === today() && el('small', {}, ` (${t('today')})`)),
      el('ol', {}, week.periods.filter((p) => entryAt(week, d, p)).map((p) => el('li', {}, el('span', {}, hoursOf(p)), el('div', {}, subjectBox(entryAt(week, d, p)))))))),
    ),
  ].filter(Boolean);
}

function subjectView(id) {
  const rows = lessons.filter((l) => l.subject_id === id);
  return [
    back('#', t('home')),
    el('h2', {}, subjectName(rows[0])),
    ...groupBy(rows, 'unit_id').flatMap((unit) => [
      el('h3', {}, `${t('unit_no')}${num(unit[0].unit_number)} ${nameOf({ name_km: unit[0].unit_km, name_en: unit[0].unit_en })}`),
      el('ul', { class: 'lessons' }, unit.map((l) => el('li', {}, el('a', { href: `#lesson/${l.id}` },
        l.image_url ? el('img', { src: l.image_url, alt: '', loading: 'lazy' }) : el('span', { class: 'letter', 'aria-hidden': 'true' }, [...titleOf(l).replace(/^.*[:៖]\s*/, '')][0]),
        el('strong', {}, titleOf(l)),
        l.progress && el('span', { class: `tag ${l.progress === 'completed' ? 'new' : 'update'}` }, t(l.progress === 'completed' ? 'done' : 'started')))))),
    ]),
  ];
}

function listenButton(url) {
  const audio = el('audio', { src: url, preload: 'none' });
  const node = el('button', { type: 'button', class: 'listen', onclick: () => {
    if (audio.paused) audio.play().catch(() => { node.textContent = t('err_server'); });
    else audio.pause();
  } }, t('listen'));
  audio.addEventListener('play', () => { node.textContent = t('stop'); });
  audio.addEventListener('pause', () => { node.textContent = t('listen'); audio.currentTime = 0; });
  return el('div', {}, node, audio);
}

function lessonView() {
  const text = (app.lang === 'en' ? lesson.body_en || lesson.body_km : lesson.body_km || lesson.body_en).trim();
  const rows = lessons.filter((l) => l.subject_id === lesson.subject_id);
  const next = rows[rows.findIndex((l) => l.id === lesson.id) + 1];
  const done = lesson.progress === 'completed';
  const young = YOUNG.includes(learner.level_code);
  return [
    back(`#subject/${lesson.subject_id}`, subjectName(rows[0] ?? {})),
    el('article', {},
      lesson.is_sample && el('span', { class: 'tag' }, t('sample')),
      el('h2', {}, titleOf(lesson)),
      lesson.image_url && el('img', { src: lesson.image_url, alt: titleOf(lesson) }),
      lesson.audio_url && (young ? listenButton(lesson.audio_url) : el('audio', { src: lesson.audio_url, controls: true, preload: 'none' })),
      el('div', { class: 'text' }, text ? text.split(/\n\s*\n/).map((p) => el('p', {}, p)) : null),
      lesson.video_url && el('iframe', {
        src: `https://www.youtube-nocookie.com/embed/${lesson.video_url.slice(-11)}`, title: t('video'), loading: 'lazy',
        allow: 'fullscreen; picture-in-picture', allowfullscreen: true, referrerpolicy: 'strict-origin-when-cross-origin',
      })),
    lesson.quizzes?.length > 0 && el('section', { class: 'exercises' }, el('h3', {}, t('quizzes')),
      el('ul', { class: 'lessons' }, lesson.quizzes.map((z) => el('li', {}, el('a', { href: `#quiz/${lesson.id}/${z.id}` },
        el('span', { class: 'letter', 'aria-hidden': 'true' }, '?'),
        el('strong', {}, z.title, z.time_limit && el('small', {}, ` ${num(z.time_limit)} ${t('minutes')}`)),
        z.is_open ? el('span', { class: 'tag update' }, t('started')) : z.best && el('span', { class: 'tag new' }, `${num(z.best.score)}/${num(z.best.max_score)}`)))))),
    el('div', { class: 'finish' },
      done ? el('p', { class: 'well-done', role: 'status' }, t('well_done')) : el('button', { type: 'button', id: 'done-btn', class: 'main', onclick: finish }, t('done_button')),
      next && el('a', { class: done ? 'main' : 'plain', href: `#lesson/${next.id}` }, t('next_lesson'))),
    el('p', { id: 'finish-error', class: 'error', role: 'alert' }),
  ].filter(Boolean);
}

const record = (status) => api('PUT', `/learners/${learner.id}/lessons/${lesson.id}`, { status });
function remember(status) {
  lesson.progress = status;
  const row = byId(lessons, lesson.id);
  if (row) row.progress = status;
}

async function finish(event) {
  const node = event.currentTarget;
  node.disabled = true;
  try {
    await record('completed');
    remember('completed');
    draw();
    document.querySelector('.finish').scrollIntoView({ block: 'nearest' });
  } catch (err) {
    node.disabled = false;
    $('finish-error').textContent = t(errorKey(err));
  }
}

function choose(id) {
  learner = byId(learners, id);
  sessionStorage.setItem('learner', id);
  load();
}

async function load() {
  turn += 1;
  const mine = turn;
  state = 'loading';
  lesson = null;
  task = null;
  leaveQuiz();
  leaveHomework();
  draw();
  try {
    if (!learners.length) learners = await apiGet('/learners');
    learner ??= byId(learners, sessionStorage.getItem('learner')) ?? learners[0] ?? null;
    const { view, id } = place();
    if (learner) {
      const found = (err) => { // draft again, or deleted
        if (err.code === 'not_found') return null;
        throw err;
      };
      const [list, marks, register, homework, table, one, work] = await Promise.all([
        apiGet(`/learners/${learner.id}/lessons`),
        apiGet(`/learners/${learner.id}/results`),
        apiGet(`/learners/${learner.id}/attendance`),
        apiGet(`/learners/${learner.id}/assignments`),
        apiGet(`/learners/${learner.id}/timetable`),
        view === 'lesson' || view === 'quiz' ? apiGet(`/learners/${learner.id}/lessons/${id}`).catch(found) : null,
        view === 'homework' && id ? apiGet(`/learners/${learner.id}/assignments/${id}`).catch(found) : null,
      ]);
      if (mine !== turn) return;
      lessons = list;
      results = marks;
      attendance = register;
      lesson = one;
      tasks = homework;
      week = table;
      task = work;
    }
    state = 'ready';
  } catch (err) {
    if (mine !== turn) return;
    state = err.code === 'network' ? 'error_data' : errorKey(err);
  }
  draw();
  if (lesson && !lesson.progress) {
    record('started').then(() => { if (mine === turn && !lesson.progress) remember('started'); }, (err) => console.error(err));
  }
}

async function setLang(lang) {
  app.dict = await applyLang(lang);
  app.lang = lang;
  document.title = t(`role_${role}`);
  $('lang-km').classList.toggle('active', lang === 'km');
  $('lang-en').classList.toggle('active', lang === 'en');
}
for (const lang of ['km', 'en']) {
  $(`lang-${lang}`).addEventListener('click', async () => {
    await setLang(lang);
    draw();
    $(`lang-${lang === 'km' ? 'en' : 'km'}`).focus();
  });
}
$('logout-btn').addEventListener('click', () => { sessionStorage.removeItem('learner'); signOut(); });
window.addEventListener('hashchange', () => {
  window.scrollTo(0, 0);
  load().then(() => $('content').focus({ preventScroll: true }));
});

await setLang(currentLang());
const current = await requireRole(role);
if (current) {
  $('user-name').textContent = current.user.name || current.user.email;
  $('content').hidden = false;
  await load();
}
