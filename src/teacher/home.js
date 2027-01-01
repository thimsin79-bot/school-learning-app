// Main menu of a teacher: the classes of this year by stage, each with only the
// functions this teacher may use there. The API decides; this only shows it.
import { apiGet } from '../api.js';
import * as lessons from '../pages/lessons.js';
import * as quizzes from '../pages/quizzes.js';
import { drawPage } from '../shared/menu.js';
import { byId, levelTrackName, nameOf } from '../ui/index.js';
import * as assignments from '../pages/assignments.js';
import * as attendance from '../pages/attendance.js';
import * as monthScores from '../pages/month-scores.js';
import * as results from '../pages/results.js';
import * as scores from '../pages/scores.js';
import * as students from './students.js';
import * as timetable from '../pages/timetable.js';

export const wide = true;
let classes = [];
let given = []; // classes where this teacher gives homework
let daily = []; // classes where this teacher takes attendance
let places = new Set(); // "levelId|trackId" where this teacher writes lessons

export const changedBy = ['home'];
export async function loadMenu() {
  const [all, open, own, work] = await Promise.all([apiGet('/scores/classes'), apiGet('/attendance/classes'), apiGet('/places'), apiGet('/assignments/classes')]);
  return () => {
    classes = all;
    daily = open;
    given = work;
    places = new Set(own.map((p) => `${p.level_id}|${p.track_id}`));
  };
}

function classRow(c) {
  const level = `${c.level_id}|${c.track_id}`;
  return {
    id: c.id,
    name: c.name,
    note: levelTrackName({ name_km: c.level_km, name_en: c.level_en }, { code: c.track_code, name_km: c.track_km, name_en: c.track_en }),
    links: [
      { page: 'students', open: () => students.showClass(c.id) },
      { page: 'timetable', open: () => timetable.showClass(c.id) },
      { page: 'lessons', open: places.has(level) && (() => lessons.showLevel(level)) },
      { page: 'quizzes', open: places.has(level) && (() => quizzes.showLevel(level)) },
      { page: 'assignments', open: byId(given, c.id) && (() => assignments.showClass(c.id)) },
      { page: 'attendance', open: byId(daily, c.id) && (() => attendance.showClass(c.id)) },
      { page: 'month_scores', open: c.subjects.length > 0 && (() => monthScores.showClass(c.id)) },
      { page: 'scores', open: c.subjects.length > 0 && (() => scores.showClass(c.id)) },
      { page: 'results', open: c.has_results && (() => results.showClass(c.id)) },
    ].filter((l) => l.open),
  };
}

export function sections() {
  const stages = [...new Set(classes.map((c) => c.stage_code))];
  return stages.map((code) => {
    const own = classes.filter((c) => c.stage_code === code);
    return { name: nameOf({ name_km: own[0].stage_km, name_en: own[0].stage_en }), rows: own.map(classRow) };
  });
}

export const render = (left, panel) => drawPage(left, panel, sections());
