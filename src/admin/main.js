import { apiGet } from '../api.js';
import * as accounts from './accounts.js';
import * as classes from './classes.js';
import * as dashboard from './dashboard.js';
import * as graduates from './graduates.js';
import * as home from './home.js';
import * as lessons from '../pages/lessons.js';
import * as promotion from './promotion.js';
import * as quizzes from '../pages/quizzes.js';
import * as settings from './settings.js';
import { start } from '../shared/shell.js';
import * as students from './students.js';
import * as subjects from './subjects.js';
import * as assignments from '../pages/assignments.js';
import * as attendance from '../pages/attendance.js';
import * as monthScores from '../pages/month-scores.js';
import * as results from '../pages/results.js';
import * as scores from '../pages/scores.js';
import * as timetable from '../pages/timetable.js';
import * as teachers from './teachers.js';
import * as years from './years.js';

await start({
  role: 'admin',
  pages: { dashboard, home, students, teachers, classes, subjects, timetable, lessons, quizzes, assignments, month_scores: monthScores, scores, attendance, results, years, promotion, graduates, accounts, settings },
  menu: home,
  loadSetup: () => apiGet('/setup'),
});
