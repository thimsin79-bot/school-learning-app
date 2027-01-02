// The table of all API routes. Each file keeps its own routes next to its handlers.
// A handler gets a database client that already runs as the signed-in user, so
// Row Level Security applies to every query.
import { ACCOUNT_ROUTES } from './modules/accounts.js';
import { ASSIGNMENT_ROUTES } from './modules/assignments.js';
import { ATTENDANCE_ROUTES } from './modules/attendance.js';
import { CLASS_ROUTES } from './modules/classes.js';
import { DASHBOARD_ROUTES } from './modules/dashboard.js';
import { GRADUATE_ROUTES } from './modules/graduates.js';
import { LESSON_ROUTES } from './modules/lessons.js';
import { MONTH_SCORE_ROUTES } from './modules/month-scores.js';
import { PROMOTION_ROUTES } from './modules/promotion.js';
import { QUIZ_ROUTES } from './modules/quizzes.js';
import { REPORT_ROUTES } from './modules/reports.js';
import { RESULT_ROUTES } from './modules/results.js';
import { SCORE_ROUTES } from './modules/scores.js';
import { brand, SETTINGS_ROUTES } from './modules/settings.js';
import { STUDENT_ROUTES } from './modules/students.js';
import { SUBJECT_ROUTES } from './modules/subjects.js';
import { TEACHER_ROUTES } from './modules/teachers.js';
import { TIMETABLE_ROUTES } from './modules/timetable.js';
import { isDate, isUuid } from './core/validate.js';
import { YEAR_ROUTES } from './modules/years.js';

const ROUTES = [
  ...ACCOUNT_ROUTES,
  ...YEAR_ROUTES,
  ...SUBJECT_ROUTES,
  ...CLASS_ROUTES,
  ...STUDENT_ROUTES,
  ...PROMOTION_ROUTES,
  ...GRADUATE_ROUTES,
  ...DASHBOARD_ROUTES,
  ...LESSON_ROUTES,
  ...QUIZ_ROUTES,
  ...ASSIGNMENT_ROUTES,
  ...TIMETABLE_ROUTES,
  ...SETTINGS_ROUTES,
  ...TEACHER_ROUTES,
  ...SCORE_ROUTES,
  ...MONTH_SCORE_ROUTES,
  ...RESULT_ROUTES,
  ...ATTENDANCE_ROUTES,
  ...REPORT_ROUTES,
];

// Answered without an account. Nothing about a person may ever be listed here.
const PUBLIC_ROUTES = { '/brand': brand };
export const findPublic = (method, pathname) => (method === 'GET' && Object.hasOwn(PUBLIC_ROUTES, pathname) ? PUBLIC_ROUTES[pathname] : null);

// Returns { handler, params } or null. ":month" matches 1 to 12, ":date" a real day, other names only a uuid.
export function findRoute(method, pathname) {
  const parts = pathname.split('/').filter(Boolean);
  for (const [routeMethod, pattern, handler] of ROUTES) {
    if (routeMethod !== method) continue;
    const wanted = pattern.split('/').filter(Boolean);
    if (wanted.length !== parts.length) continue;
    const params = {};
    const fits = wanted.every((part, i) => {
      if (!part.startsWith(':')) return part === parts[i];
      params[part.slice(1)] = parts[i];
      if (part === ':date') return isDate(parts[i]);
      return part === ':month' ? /^([1-9]|1[0-2])$/.test(parts[i]) : isUuid(parts[i]);
    });
    if (fits) return { handler, params };
  }
  return null;
}
