import { start } from '../shared/shell.js';
import * as assignments from '../pages/assignments.js';
import * as attendance from '../pages/attendance.js';
import * as dashboard from './dashboard.js';
import * as home from './home.js';
import * as lessons from '../pages/lessons.js';
import * as profile from './profile.js';
import * as quizzes from '../pages/quizzes.js';
import * as monthScores from '../pages/month-scores.js';
import * as results from '../pages/results.js';
import * as scores from '../pages/scores.js';
import * as students from './students.js';
import * as timetable from '../pages/timetable.js';

await start({ role: 'teacher', pages: { dashboard, home, timetable, lessons, quizzes, assignments, month_scores: monthScores, scores, attendance, results, students, profile }, menu: home, loadSetup: async () => ({}) });
