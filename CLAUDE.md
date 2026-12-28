# Project rules

- Read `BUILD-APP.md` first. It is the main plan. If a PDF in `docs/` differs from it, follow `BUILD-APP.md` and tell me.
- Work on one phase only. Stop when its checks pass and explain how I can test it.
- Explain steps to me in simple Khmer. Keep code and comments in English.
- Do not invent curriculum, hours, scores or exam rules. Ask me.
- Turn on Row Level Security for every table, with tests for each role.
- Browser code uses only the Supabase publishable key. The secret key stays in Edge Function secrets.
- Never commit `.env` files or real student data. Use made-up students for testing.

## Modules

| Module | Phase | Content |
|---|---|---|
| 1. Core | 1 | Database, login, roles, curriculum seed |
| 2. Admin | 2 | Years, classes, subjects, students, parents |
| 3. Lessons | 3 | Units, lessons, audio, progress |
| 4. Exercises | 4 | Question bank, quizzes, assignments |
| 5. Scores | 5 | Score entry, attendance, ranking, report cards |
| 6. Pilot | 6 | Trial with one class, backup test |
| 7. Exams | 7 | Tracks, diploma and Bac II mock exams |
