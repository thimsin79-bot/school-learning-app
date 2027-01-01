// Main menu of the admin: every function of the school, by grade level.
import { apiGet } from '../api.js';
import * as assignments from '../pages/assignments.js';
import * as attendance from '../pages/attendance.js';
import * as monthScores from '../pages/month-scores.js';
import * as results from '../pages/results.js';
import * as scores from '../pages/scores.js';
import * as timetable from '../pages/timetable.js';
import * as classPage from './classes.js';
import * as lessons from '../pages/lessons.js';
import * as quizzes from '../pages/quizzes.js';
import * as promotion from './promotion.js';
import { drawPage } from '../shared/menu.js';
import * as students from './students.js';
import * as subjects from './subjects.js';
import { app, byId, levelTracks, nameOf, num, people, t } from '../ui/index.js';

export const needsYear = true;
export const wide = true;
let classes = [];
let current = []; // classes of the current year; those with subjects have number scores

// Pages where the classes, their students or their subjects may change.
export const changedBy = ['home', 'students', 'classes', 'subjects', 'years', 'promotion'];
export async function loadMenu() {
  const [all, found] = app.yearId
    ? await Promise.all([apiGet(`/years/${app.yearId}/classes`), apiGet('/scores/classes')]) : [[], []];
  return () => { classes = all; current = found; };
}

function levelRow({ value, label, level }) {
  const own = classes.filter((c) => `${c.level_id}|${c.track_id}` === value);
  const first = (list) => own.find((c) => byId(list, c.id))?.id;
  const thisYear = byId(app.setup.years, app.yearId).is_current;
  const count = own.reduce((sum, c) => sum + Number(c.students), 0);
  const withClass = (page, id) => id && (() => page.showClass(id));
  return {
    id: value,
    name: label,
    hint: (!own.length && 'hint_add_class') || (!thisYear && 'current_year_only') || 'hint_no_subjects',
    note: own.length ? `${t('classes')} ${num(own.length)}, ${people(count)}` : t('level_no_class'),
    links: [
      { page: 'students', open: own.length > 0 && (() => students.showLevel(value)) },
      { page: 'classes', open: () => classPage.showLevel(value) },
      { page: 'subjects', open: () => subjects.showLevel(value) },
      { page: 'timetable', open: withClass(timetable, thisYear && own[0]?.id) },
      { page: 'lessons', open: () => lessons.showLevel(value) },
      { page: 'quizzes', open: () => quizzes.showLevel(value) },
      { page: 'assignments', open: withClass(assignments, thisYear && own[0]?.id) },
      { page: 'attendance', open: withClass(attendance, thisYear && own[0]?.id) },
      // Kindergarten has no number scores yet.
      ...(level.code.startsWith('K') ? [] : [{ page: 'month_scores', open: withClass(monthScores, first(current.filter((c) => c.subjects.length))) },
        { page: 'scores', open: withClass(scores, first(current.filter((c) => c.subjects.length))) }]),
      { page: 'results', open: withClass(results, first(current.filter((c) => c.has_results))) },
      { page: 'promotion', open: own.length > 0 && (() => promotion.showLevel(value)) },
    ],
  };
}

export function sections() {
  if (!app.yearId) return [];
  const places = levelTracks();
  return [
    ...app.setup.stages.map((stage) => ({ name: nameOf(stage), rows: places.filter((p) => p.level.stage_id === stage.id).map(levelRow) })),
    { name: t('whole_school'), rows: [{ id: 'school', links: [{ page: 'teachers', open: () => {} }, { page: 'years', open: () => {} }, { page: 'accounts', open: () => {} }] }] },
  ];
}

export const render = (left, panel) => drawPage(left, panel, sections());
