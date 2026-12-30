import { start } from '../admin/shell.js';
import * as assignments from './assignments.js';
import * as attendance from './attendance.js';
import * as dashboard from './dashboard.js';
import * as home from './home.js';
import * as lessons from '../admin/lessons.js';
import * as profile from './profile.js';
import * as quizzes from '../admin/quizzes.js';
import * as results from './results.js';
import * as scores from './scores.js';
import * as students from './students.js';
import * as timetable from './timetable.js';

await start({ role: 'teacher', pages: { dashboard, home, timetable, lessons, quizzes, assignments, scores, attendance, results, students, profile }, menu: home, loadSetup: async () => ({}) });
