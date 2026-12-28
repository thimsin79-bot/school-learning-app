import { start } from '../admin/shell.js';
import * as lessons from '../admin/lessons.js';
import * as students from './students.js';

await start({ role: 'teacher', pages: { lessons, students }, loadSetup: async () => ({}) });
