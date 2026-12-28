import { start } from '../admin/shell.js';
import * as lessons from '../admin/lessons.js';
import * as averages from './averages.js';
import * as scores from './scores.js';
import * as students from './students.js';

await start({ role: 'teacher', pages: { lessons, scores, averages, students }, loadSetup: async () => ({}) });
