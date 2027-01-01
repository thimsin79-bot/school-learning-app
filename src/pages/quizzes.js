// Exercises: the question bank and the quizzes of a level and subject, for
// admins and for teachers (their own subjects only).
import { api, apiGet } from '../api.js';
import { findPlace, placeTools } from '../shared/place-picker.js';
import { app, button, byId, counted, el, form, nameOf, num, pick, register, remove, save, t, whole } from '../ui/index.js';

export const wide = 'form';
const TYPES = ['choice', 'blank', 'match'];
const SLOTS = [1, 2, 3, 4, 5, 6];
const EMPTY = { lessons: [], questions: [], quizzes: [] };
let places = [];
let place = null; // chosen above the list
let data = EMPTY;
let mode = { type: 'quiz' }; // quiz or question, with an id when editing; kind of a new question
let marks = null; // results of the open quiz
let loads = 0; // ignores answers for a choice the user has moved on from

// Used by the main menu. The first subject of the level is chosen.
export function showLevel(value) {
  const [level_id, track_id] = value.split('|');
  place = { level_id, track_id };
  mode = { type: 'quiz' };
}

export async function load() {
  loads += 1;
  const mine = loads;
  const wanted = mode;
  const allPlaces = await apiGet('/places');
  if (mine !== loads) return;
  places = allPlaces;
  place = findPlace(places, place);
  const found = place ? await apiGet(`/places/${place.level_id}/${place.track_id}/${place.subject_id}/quizzes`) : EMPTY;
  const open = wanted.type === 'quiz' && wanted.id && byId(found.quizzes, wanted.id);
  const results = open ? await apiGet(`/quizzes/${wanted.id}/results`) : null;
  if (mine !== loads) return;
  data = found;
  if (mode !== wanted) return; // another form was opened meanwhile
  marks = results;
  if (wanted.id && !byId(wanted.type === 'quiz' ? data.quizzes : data.questions, wanted.id)) mode = { type: 'quiz' };
}

const openNow = (next) => pick(() => {
  mode = next;
  marks = null;
  // The form opens at once; the results of the class follow. Typed text is kept.
  if (next.type === 'quiz' && next.id) {
    apiGet(`/quizzes/${next.id}/results`).then((rows) => {
      if (mode !== next) return;
      marks = rows;
      document.getElementById('quiz-results')?.replaceWith(resultList());
    }, (err) => console.error(err));
  }
});

const lessonName = (l) => `${num(l.unit_number)}. ${nameOf({ name_km: l.title_km, name_en: l.title_en })}`;
const short = (text) => (text.length > 90 ? `${text.slice(0, 90)}…` : text);

export function render(left, panel) {
  if (!place) {
    left.append(...register({ title: t('quizzes'), items: [], empty: t('no_places') }).filter(Boolean));
    panel.hidden = true;
    return;
  }
  const addQuiz = button('add_quiz', () => openNow({ type: 'quiz' }));
  addQuiz.disabled = !data.lessons.length || !data.questions.length; // the form says what to add first
  left.append(...register({
    title: t('quizzes'),
    unit: counted('quiz'),
    total: data.quizzes.length,
    tools: [
      ...placeTools('quiz', places, place, (next) => {
        place = next;
        mode = { type: 'quiz' };
        app.notice = null;
        app.refresh();
      }),
      addQuiz, button('add_question', () => openNow({ type: 'question', kind: 'choice' })),
    ],
    items: [
      { head: true, title: t('quizzes'), note: !data.quizzes.length && t('no_quizzes') },
      ...data.quizzes.map((z, i) => ({
        number: i + 1,
        title: z.title,
        note: [lessonName(byId(data.lessons, z.lesson_id)), `${t('questions')} ${num(z.questions.length)}`, z.time_limit && `${num(z.time_limit)} ${t('minutes')}`].filter(Boolean).join(', '),
        selected: mode.type === 'quiz' && mode.id === z.id,
        onPick: () => openNow({ type: 'quiz', id: z.id }),
        control: el('span', { class: `tag ${z.status === 'published' ? 'new' : ''}` }, t(z.status)),
      })),
      { head: true, title: t('question_bank'), note: !data.questions.length && t('no_questions_yet') },
      ...data.questions.map((q, i) => ({
        number: i + 1,
        title: short(q.prompt),
        note: `${t(`type_${q.type}`)}, ${t(`difficulty_${q.difficulty}`)}`,
        selected: mode.type === 'question' && mode.id === q.id,
        onPick: () => openNow({ type: 'question', id: q.id }),
      })),
    ],
  }).filter(Boolean));
  if (mode.type === 'question') questionForm(panel);
  else quizForm(panel);
}

// --- A question -----------------------------------------------------------------

// The boxes of each kind of question, filled from a saved one.
const PARTS = {
  choice(q) {
    const wrong = q ? q.choices.filter((c) => c !== q.answer[0]) : [];
    return [
      { name: 'right', label: t('right_answer'), required: true, value: q?.answer[0], attrs: { maxlength: 200 } },
      { type: 'group', label: t('wrong_answers'), fields: SLOTS.slice(0, 5).map((n) => (
        { name: `wrong_${n}`, label: num(n), required: n === 1, value: wrong[n - 1], attrs: { maxlength: 200 } })) },
    ];
  },
  blank: (q) => [{ name: 'answers', label: t('accepted_answers'), type: 'textarea', required: true, hint: t('accepted_hint'), value: q?.answer.join('\n'), attrs: { rows: 3 } }],
  match: (q) => SLOTS.map((n) => ({ type: 'group', label: `${t('pair')} ${num(n)}`, fields: [
    { name: `left_${n}`, label: t('left_side'), required: n < 3, value: q?.choices.left[n - 1], attrs: { maxlength: 200 },
      checkEmpty: true, check: (v, all) => (!v && all[`right_${n}`] ? 'err_required' : null) },
    { name: `right_${n}`, label: t('right_side'), required: n < 3, value: q?.answer[n - 1], attrs: { maxlength: 200 },
      checkEmpty: true, check: (v, all) => (!v && all[`left_${n}`] ? 'err_required' : null) },
  ] })),
};

function readParts(kind, v) {
  if (kind === 'choice') return { right: v.right, wrong: SLOTS.slice(0, 5).map((n) => v[`wrong_${n}`]).filter(Boolean) };
  if (kind === 'blank') return { answers: [...new Set(v.answers.split('\n').map((a) => a.trim()).filter(Boolean))] };
  return { pairs: SLOTS.map((n) => [v[`left_${n}`], v[`right_${n}`]]).filter(([l]) => l) };
}

function questionForm(panel) {
  const question = byId(data.questions, mode.id);
  const kind = question?.type ?? mode.kind;
  panel.append(form({
    key: `question:${question?.id ?? 'new'}`,
    title: t(question ? 'edit_question' : 'add_question'),
    fields: [
      // The kind of a saved question stays: its answers would not fit another one.
      { name: 'type', label: t('question_type'), type: 'select', options: (question ? [kind] : TYPES).map((k) => [k, t(`type_${k}`)]), value: kind,
        attrs: { onchange: (e) => { mode = { type: 'question', kind: e.target.value }; app.redraw(); } } },
      { name: 'prompt', label: t('question'), type: 'textarea', required: true, value: question?.prompt, hint: kind === 'blank' ? t('blank_hint') : null, attrs: { rows: 3, maxlength: 2000 } },
      ...PARTS[kind](question),
      { name: 'explanation', label: t('explanation'), type: 'textarea', value: question?.explanation, hint: t('explanation_hint'), attrs: { rows: 2, maxlength: 2000 } },
      { name: 'difficulty', label: t('difficulty'), type: 'select', options: [1, 2, 3].map((n) => [String(n), t(`difficulty_${n}`)]), value: String(question?.difficulty ?? 1) },
    ],
    onSubmit: (v) => save(async () => {
      const body = { type: kind, prompt: v.prompt, explanation: v.explanation, difficulty: Number(v.difficulty), ...readParts(kind, v),
        level_id: place.level_id, track_id: place.track_id, subject_id: place.subject_id };
      const { id } = await api(question ? 'PUT' : 'POST', question ? `/questions/${question.id}` : '/questions', body);
      mode = question ? { type: 'question', id } : { type: 'question', kind }; // ready for the next one
    }),
  }));
  if (question) {
    panel.append(button('delete_question', () => remove(`${t('delete_question')}: ${short(question.prompt)}?`, async () => {
      await api('DELETE', `/questions/${question.id}`);
      mode = { type: 'quiz' };
    }), 'danger'));
  }
}

// --- A quiz ---------------------------------------------------------------------

function quizForm(panel) {
  const quiz = byId(data.quizzes, mode.id);
  if (!data.lessons.length || (!quiz && !data.questions.length)) {
    panel.append(el('h2', {}, t('add_quiz')), el('p', { class: 'note' }, t(data.lessons.length ? 'question_first' : 'lesson_first')));
    return;
  }
  const points = new Map(quiz?.questions.map((q) => [q.id, q.points]));
  // The chosen questions first, in their order; new ones are added after them.
  const list = [...(quiz?.questions.map((q) => byId(data.questions, q.id)) ?? []), ...data.questions.filter((q) => !points.has(q.id))];
  panel.append(form({
    key: `quiz:${quiz?.id ?? 'new'}`,
    title: t(quiz ? 'edit_quiz' : 'add_quiz'),
    fields: [
      { name: 'lesson_id', label: t('lesson'), type: 'select', options: data.lessons.map((l) => [l.id, `${lessonName(l)}${l.status === 'draft' ? ` (${t('draft')})` : ''}`]), value: quiz?.lesson_id ?? data.lessons[0].id },
      { name: 'title', label: t('quiz_title'), required: true, value: quiz?.title },
      { name: 'time_limit', label: t('time_limit'), type: 'number', check: whole(1, 300, 'err_bad_minutes'), hint: t('time_limit_hint'), attrs: { min: 1, max: 300 }, value: quiz?.time_limit ? String(quiz.time_limit) : '' },
      { type: 'group', name: 'chosen', label: t('choose_questions'), fields: list.flatMap((q) => [
        { name: `use_${q.id}`, label: `${short(q.prompt)} (${t(`type_${q.type}`)})`, type: 'checkbox', value: points.has(q.id) },
        { name: `points_${q.id}`, label: t('points'), type: 'number', checkEmpty: true, // asked only for a chosen question
          check: (v, all) => (all?.[`use_${q.id}`] !== 'on' ? null : v ? whole(1, 100, 'err_bad_points')(v) : 'err_required'), attrs: { min: 1, max: 100 }, value: String(points.get(q.id) ?? 1) },
      ]) },
      { name: 'published', label: t('publish_quiz'), type: 'checkbox', value: quiz?.status === 'published' },
    ],
    onSubmit: (v) => save(async () => {
      const body = { lesson_id: v.lesson_id, title: v.title, time_limit: v.time_limit ? Number(v.time_limit) : null,
        status: v.published === 'on' ? 'published' : 'draft',
        questions: list.filter((q) => v[`use_${q.id}`] === 'on').map((q) => ({ id: q.id, points: Number(v[`points_${q.id}`]) })) };
      const { id } = await api(quiz ? 'PUT' : 'POST', quiz ? `/quizzes/${quiz.id}` : '/quizzes', body);
      mode = { type: 'quiz', id };
    }),
  }));
  if (!quiz) return;
  panel.append(resultList(), button('delete_quiz', () => remove(`${t('delete_quiz')}: ${quiz.title}?`, async () => {
    await api('DELETE', `/quizzes/${quiz.id}`);
    mode = { type: 'quiz' };
  }), 'danger'));
}

const mark = (m) => [`${num(m.score)}/${num(m.max_score)}`, m.is_late && el('small', {}, ` ${t('late_work')}`)];

function resultList() {
  return el('section', { id: 'quiz-results', class: 'quiz-results' }, el('h3', {}, t('quiz_results')),
    el('p', { class: 'hint' }, t('quiz_results_hint')),
    marks === null ? el('p', {}, t('loading')) : !marks.length ? el('p', {}, t('no_tries')) : el('div', { class: 'scroll' }, el('table', {},
      el('thead', {}, el('tr', {}, ['student', 'class', 'first_try', 'best_try', 'tries'].map((key) => el('th', { scope: 'col' }, t(key))))),
      el('tbody', {}, marks.map((m) => el('tr', {}, el('th', { scope: 'row' }, nameOf(m)), el('td', {}, m.class_name ?? ''),
        el('td', {}, mark(m.first)), el('td', {}, mark(m.best)), el('td', {}, num(m.tries))))))));
}
