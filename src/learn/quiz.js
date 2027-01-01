// Doing a quiz: a start page, the questions with a clock, then the marked work.
// Right answers arrive only in the reply to submitting; the server does the marking.
import { api } from '../api.js';
import { byId, el, errorKey, num, t } from '../ui/index.js';

let run = null; // { quizId, attempt, answers, ends, review, sending, error }
let clock = null;

// Called when the page changes. The attempt stays open on the server.
export function leaveQuiz() {
  clearInterval(clock);
  clock = null;
  run = null;
}

const time = (seconds) => num(`${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);
const mark = (m) => `${num(m.score)}/${num(m.max_score)}`;
const storeKey = (attempt) => `quiz:${attempt.id}`;
const secondsLeft = () => Math.max(0, Math.ceil((run.ends - Date.now()) / 1000));

// ctx: { learner, lesson, quiz, redraw, titleOf }
export function quizView(ctx) {
  const { quiz, lesson } = ctx;
  const page = run?.quizId === quiz.id ? run : null;
  const top = [el('a', { class: 'back', href: `#lesson/${lesson.id}` }, ctx.titleOf(lesson)), el('h2', {}, quiz.title)];
  if (page?.review) return [...top, ...reviewView(ctx)];
  if (page?.attempt) return [...top, workView(ctx)];
  return [...top,
    quiz.time_limit && el('p', {}, `${t('time_limit_is')} ${num(quiz.time_limit)} ${t('minutes')}`),
    quiz.best && el('p', {}, `${t('best_try')} ${mark(quiz.best)}`),
    el('div', { class: 'finish' }, el('button', { type: 'button', class: 'main', disabled: page?.sending, onclick: () => start(ctx) }, t(quiz.is_open ? 'continue_quiz' : 'start_quiz'))),
    el('p', { class: 'error', role: 'alert' }, page?.error ? t(page.error) : ''),
  ].filter(Boolean);
}

async function start(ctx) {
  const { quiz, learner, redraw } = ctx;
  clearInterval(clock);
  const mine = { quizId: quiz.id, answers: {}, sending: true };
  run = mine;
  redraw();
  try {
    const attempt = await api('POST', `/learners/${learner.id}/quizzes/${quiz.id}/attempts`, {});
    if (run !== mine) return;
    mine.attempt = attempt;
    quiz.is_open = true;
    try { mine.answers = JSON.parse(sessionStorage.getItem(storeKey(attempt))) ?? {}; } catch { mine.answers = {}; }
    if (attempt.seconds_left !== null) {
      mine.ends = Date.now() + attempt.seconds_left * 1000;
      clock = setInterval(() => tick(ctx), 500);
    }
  } catch (err) {
    if (run !== mine) return;
    mine.error = errorKey(err);
  }
  mine.sending = false;
  redraw();
  if (mine.attempt) window.scrollTo(0, 0);
}

function tick(ctx) {
  const left = secondsLeft();
  const node = document.getElementById('clock');
  if (node) node.textContent = time(left);
  node?.classList.toggle('soon', left <= 60);
  if (left > 0) return;
  clearInterval(clock);
  clock = null;
  send(ctx); // time is over: send what there is
}

function keep(id, value) {
  run.answers[id] = value;
  sessionStorage.setItem(storeKey(run.attempt), JSON.stringify(run.answers));
}
const answered = (q) => {
  const a = run.answers[q.id];
  return q.type === 'match' ? Boolean(a) && q.choices.left.every((_, i) => a[i]) : Boolean(a?.trim());
};

async function send(ctx, ask = false) {
  const mine = run;
  if (!mine?.attempt || mine.sending) return;
  const open = mine.attempt.questions.filter((q) => !answered(q)).length;
  // eslint-disable-next-line no-alert
  if (ask && open && !window.confirm(`${t('not_answered')} ${num(open)}. ${t('send_anyway')}`)) return;
  if (mine.sending || run !== mine) return; // the clock ran out while the question was open
  mine.sending = true;
  mine.error = null;
  ctx.redraw();
  try {
    const answers = Object.fromEntries(Object.entries(mine.answers).map(([id, a]) => [id, Array.isArray(a) ? Array.from(a, (x) => x ?? '') : a]));
    const result = await api('PUT', `/learners/${ctx.learner.id}/attempts/${mine.attempt.id}`, { answers });
    sessionStorage.removeItem(storeKey(mine.attempt));
    ctx.quiz.is_open = false;
    const { best } = ctx.quiz;
    if (!best || result.score * best.max_score > best.score * result.max_score) ctx.quiz.best = { score: result.score, max_score: result.max_score };
    if (run !== mine) return;
    clearInterval(clock);
    clock = null;
    mine.review = result;
  } catch (err) {
    if (run !== mine) return;
    mine.error = errorKey(err);
  }
  mine.sending = false;
  ctx.redraw();
  if (mine.review) window.scrollTo(0, 0);
}

// Big buttons that work as radio buttons, also with a keyboard.
const chips = (name, options, chosen, onpick) => el('div', { class: 'chips' }, options.map((option) => el('label', {},
  el('input', { type: 'radio', name, checked: option === chosen, onchange: () => onpick(option) }), el('span', {}, option))));

function answerBox(q) {
  const given = run.answers[q.id];
  if (q.type === 'choice') return chips(q.id, q.choices, given, (v) => keep(q.id, v));
  if (q.type === 'blank') {
    return el('input', { type: 'text', class: 'typed', autocomplete: 'off', maxlength: 200, 'aria-label': t('your_answer'), value: given ?? '', oninput: (e) => keep(q.id, e.target.value) });
  }
  return el('div', { class: 'pairs' }, q.choices.left.map((left, i) => el('fieldset', {}, el('legend', {}, left),
    chips(`${q.id}-${i}`, q.choices.right, given?.[i], (v) => {
      const next = [...(run.answers[q.id] ?? [])];
      next[i] = v;
      keep(q.id, next);
    }))));
}

function workView(ctx) {
  const { attempt, sending, error } = run;
  return el('form', { class: 'quiz', onsubmit: (e) => { e.preventDefault(); send(ctx, true); } },
    run.ends && el('p', { class: 'clock' }, `${t('time_left')} `, el('strong', { id: 'clock', role: 'timer' }, time(secondsLeft()))),
    el('ol', {}, attempt.questions.map((q) => el('li', {},
      el('p', { class: 'prompt' }, q.prompt, el('small', {}, ` (${num(q.points)} ${t('points_word')})`)), answerBox(q)))),
    el('div', { class: 'finish' }, el('button', { type: 'submit', class: 'main', disabled: sending }, t(sending ? 'sending' : 'send_quiz'))),
    el('p', { class: 'error', role: 'alert' }, error ? t(error) : ''));
}

const shown = (q, value) => {
  if (q.type !== 'match') return typeof value === 'string' && value ? value : t('no_answer');
  return q.choices.left.map((left, i) => `${left} – ${value?.[i] || t('no_answer')}`).join('\n');
};

function reviewView(ctx) {
  const { review, attempt } = run;
  return [
    el('p', { class: 'well-done', role: 'status' }, `${t('score')} ${mark(review)}`, review.is_late && ` (${t('late_work')})`),
    el('ol', { class: 'review' }, review.review.map((r) => {
      const q = byId(attempt.questions, r.id);
      if (!q) return null; // the teacher changed the quiz meanwhile
      return el('li', { class: r.correct ? 'right' : 'wrong' },
        el('p', { class: 'prompt' }, q.prompt),
        el('p', { class: 'mark' }, `${r.correct ? '✓' : '✗'} ${t(r.correct ? 'correct' : 'not_correct')}`),
        el('dl', {},
          el('div', {}, el('dt', {}, t('your_answer')), el('dd', {}, shown(q, r.given))),
          !r.correct && el('div', {}, el('dt', {}, t('right_answer')), el('dd', {}, shown(q, q.type === 'match' ? r.answer : r.answer[0])))),
        r.explanation && el('p', {}, r.explanation));
    })),
    el('div', { class: 'finish' },
      el('button', { type: 'button', class: 'plain', onclick: () => start(ctx) }, t('try_again')),
      el('a', { class: 'main', href: `#lesson/${ctx.lesson.id}` }, t('back_to_lesson'))),
  ];
}
