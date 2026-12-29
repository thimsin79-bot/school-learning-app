import { apiGet } from '../api.js';
import * as accounts from './accounts.js';
import * as classes from './classes.js';
import * as dashboard from './dashboard.js';
import * as home from './home.js';
import * as lessons from './lessons.js';
import * as quizzes from './quizzes.js';
import * as settings from './settings.js';
import { start } from './shell.js';
import * as students from './students.js';
import * as subjects from './subjects.js';
import * as assignments from '../teacher/assignments.js';
import * as attendance from '../teacher/attendance.js';
import * as results from '../teacher/results.js';
import * as scores from '../teacher/scores.js';
import * as timetable from '../teacher/timetable.js';
import * as teachers from './teachers.js';
import * as years from './years.js';

await start({
  role: 'admin',
  pages: { dashboard, home, students, teachers, classes, subjects, timetable, lessons, quizzes, assignments, scores, attendance, results, years, accounts, settings },
  menu: home,
  loadSetup: () => apiGet('/setup'),
});
