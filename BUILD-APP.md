# School Learning App: K1 to Grade 12

> **សង្ខេប៖** Web app រៀន និងគ្រប់គ្រងពិន្ទុ សម្រាប់មត្តេយ្យ K1 ដល់ថ្នាក់ទី12 ជាភាសាខ្មែរ និងអង់គ្លេស អ្នកប្រើ 100 ទៅ 300 នាក់។
> **របៀបប្រើ៖** ដាក់ file នេះក្នុង project ហើយប្រាប់ AI៖ `Read BUILD-APP.md and do Phase 1 only. Stop when the checks pass.` ធ្វើម្ដងមួយ phase។

## 1. Instructions for the AI builder

- Build one phase at a time. Stop after each phase and show how to test it.
- Do not invent curriculum, hours, scores or exam rules. Use sections 5 to 7. If something is missing, ask.
- Items marked **PROPOSAL** need school approval. Store them as editable settings, never as constants in code.
- All interface text must exist in Khmer (default) and English.
- Never put a secret key in browser code.

## 2. Goal and scope

**In scope:** lessons, exercises, assignments, monthly/semester/yearly scores, rankings, report cards, timetable, attendance, Grade 9 and Grade 12 mock exams.

**Out of scope for version 1:** payments, chat, native mobile app, live video classes.

**Size:** 100 to 300 users. Must work well on phones.

## 3. Tech stack

| Part | Choice |
|---|---|
| Frontend | HTML, CSS, JavaScript (ES modules), `supabase-js` |
| Database | Supabase (PostgreSQL) |
| Login | Supabase Auth |
| Permissions | Row Level Security (RLS) on every table |
| Files | Supabase Storage for images and audio; YouTube (unlisted) for video |
| Server actions | Supabase Edge Functions (create users, reset PIN) |
| Hosting | Cloudflare Pages or Vercel |
| Khmer font | Noto Sans Khmer |

Notes:

- Prisma is not needed here: the browser talks to Supabase directly and RLS protects the data.
- Use the new Supabase keys: `sb_publishable_...` in the browser, `sb_secret_...` only in Edge Functions.
- The Free plan pauses a project after one week without activity and has no automatic backups. Use it for development. Before real use, move to a paid plan or set up scheduled backups. Check current pricing first.

### Suggested folders

```text
/public
  index.html            login
  /student  /parent  /teacher  /admin
/src
  supabase.js           client setup
  auth.js               session and role redirect
  i18n/km.json, en.json
  /components  /pages
  scoring.js            pure functions, unit tested
/supabase
  /migrations  /functions
  seed.sql
/tests
```

## 4. Roles and permissions

| Role | Can do |
|---|---|
| `admin` | Everything: users, classes, subjects, settings, locking scores |
| `teacher` | Lessons, assignments and scores for the classes and subjects assigned to them |
| `homeroom` | A teacher flag on a class: also sees all subjects, attendance and report cards of that class |
| `parent` | Reads published results, progress and attendance of their own children |
| `student` | Reads own lessons, assignments and published results; submits own work |

**Login by age**

- K1 to Grade 2: parent or teacher opens the app for the child. No password for the child.
- Grade 3 to 4: student code and PIN.
- Grade 5 to 12: own account.
- Admin creates accounts. There is no public sign-up.
- PIN login goes through an Edge Function with a limit on failed attempts. Store only a hash of the PIN.

## 5. Curriculum seed data

Source: MoEYS Curriculum Framework of General Education and Technical Education (2015), read from a copy on nepcambodia.org. Numbers are **study hours per week**.

### Kindergarten (1 study hour = 30 min, 5 days)

| Code | Khmer | English | K1 | K2 | K3 |
|---|---|---|---|---|---|
| PSY | ចលនាកាយ | Psychomotor | 6 | 6 | 6 |
| PMATH | បុរេគណិត | Pre-Math | 3 | 3 | 3 |
| KHM | ភាសាខ្មែរ | Khmer | 4 | 4 | 4 |
| SCI | វិទ្យាសាស្ត្រ | Science | 3 | 3 | 3 |
| SOC | សិក្សាសង្គម | Social Studies | 14 | 14 | 14 |
| | **សរុប** | **Total** | **30** | **30** | **30** |

School additions, hours not yet known: English (K1 to K3) and extra K3 subjects.

### Primary (1 study hour = 40 min)

| Code | Khmer | English | G1–G3 | G4–G6 |
|---|---|---|---|---|
| KHM | ភាសាខ្មែរ | Khmer | 11 | 9 |
| MATH | គណិតវិទ្យា | Mathematics | 7 | 6 |
| SCI | វិទ្យាសាស្ត្រ | Science | 3 | 3 |
| SOC | សិក្សាសង្គម | Social Studies | 3 | 3 |
| FL | ភាសាបរទេស | Foreign Language | 2 | 2 |
| PE | អប់រំកាយ និងកីឡា | Physical Education | 2 | 2 |
| ART | អប់រំសិល្បៈ | Arts | 1 | 1 |
| HEALTH | អប់រំសុខភាព | Health | 1 | 1 |
| ICT | កុំព្យូទ័រ | Computer | 0 | 1 |
| LIFE | បំណិនជីវិតមូលដ្ឋាន | Local Life Skills | 0 | 2 |
| | **សរុប** | **Total** | **30** | **30** |

Private schools: Thmey Thmey reported a ministry instruction of 13 Khmer hours for G1 to G3, 10 for G4, 8 for G5 and G6. Confirm which numbers apply.

### Lower secondary, G7 to G9 (1 study hour = 50 min)

| Code | Khmer | English | Hours |
|---|---|---|---|
| KHM | ភាសាខ្មែរ | Khmer | 7 |
| MATH | គណិតវិទ្យា | Mathematics | 7 |
| SOC | សិក្សាសង្គម | Social Studies | 7 |
| FL | ភាសាបរទេស | Foreign Languages (4 + 2) | 6 |
| SCI | វិទ្យាសាស្ត្រ | Science | 6 |
| ICT | ព័ត៌មានវិទ្យា | ICT | 2 |
| PE | អប់រំកាយ និងកីឡា | Physical Education | 2 |
| ART | អប់រំសិល្បៈ | Arts | 1 |
| HEALTH | អប់រំសុខភាព | Health | 1 |
| LIFE | បំណិនជីវិតមូលដ្ឋាន | Local Life Skills | 1 |
| | **សរុប** | **Total** | **40** |

Child subjects (hours per child subject not given in the source):

- SCI: PHY រូបវិទ្យា, CHEM គីមីវិទ្យា, BIO ជីវវិទ្យា, EARTH ផែនដី និងបរិស្ថានវិទ្យា
- SOC: HIST ប្រវត្តិវិទ្យា, GEO ភូមិវិទ្យា, CIVIC សីលធម៌-ពលរដ្ឋវិជ្ជា, HOME គេហវិជ្ជា

### Upper secondary, G10 to G12 (1 study hour = 50 min)

| Code | Khmer | Science track | Social track |
|---|---|---|---|
| KHM | អក្សរសាស្ត្រខ្មែរ | 5 | 6 |
| MATH | គណិតវិទ្យា | 6 | 5 |
| FL | ភាសាបរទេស | 6 | 6 |
| PHY | រូបវិទ្យា | 4 | 2 |
| CHEM | គីមីវិទ្យា | 3 | 2 |
| BIO | ជីវវិទ្យា | 3 | 2 |
| EARTH | ផែនដី និងបរិស្ថានវិទ្យា | 2 | 2 |
| HIST | ប្រវត្តិវិទ្យា | 2 | 4 |
| GEO | ភូមិវិទ្យា | 2 | 3 |
| CIVIC | សីលធម៌-ពលរដ្ឋវិជ្ជា | 2 | 3 |
| PE | អប់រំកាយ និងកីឡា | 2 | 2 |
| HOME | គេហវិជ្ជា | 1 | 1 |
| ICT | ព័ត៌មានវិទ្យា | 1 | 1 |
| HEALTH | អប់រំសុខភាព | 1 | 1 |
| | **សរុប** | **40** | **40** |

## 6. School scoring rules

Subject scores are 0 to 10. The formulas, coefficients and grade bands are a **PROPOSAL**.

```text
monthly  = sum(score × coefficient) / sum(coefficient)
semester = (average of monthly averages + semester exam average) / 2
yearly   = (semester 1 + semester 2) / 2
pass     = yearly >= 5
```

- Default coefficient is 1.
- The month of a semester exam has no monthly test.
- Grade bands: A 9 and up, B 8, C 7, D 6, E 5, F below 5.
- An empty score is not 0. Block publishing until the teacher enters a score or marks the student absent or exempt.
- `exempt` leaves the subject out of the average. What `absent` does is a school setting.
- Compare full-precision values with pass marks and bands. Round to 2 decimals only for display.
- Equal averages share the same rank: 1, 2, 2, 4.
- Kindergarten: allow descriptive levels (ល្អ, មធ្យម, ត្រូវជួយបន្ថែម) instead of scores and ranks.

**Test example:** monthly averages 7, 8, 7.5, 7.5 give 7.50. Exam 8.50 gives semester 8.00. With semester 2 at 7.00, the year is 7.50.

## 7. National exam settings

Store by exam session, because rules can change every year.

### Grade 9 diploma

- 11 papers: Khmer composition, chemistry, earth and environment, physics, geography, civics, mathematics, dictation, biology, history, foreign language.
- 2025 rules for regular candidates: exam 445 + school year score 100 = 545. Pass mark (545 − 25) / 2 = 260.
- 2025 bands: មធ្យម 260–337, ល្អបង្គួរ 338–415, ល្អ 416 and up.
- Maximum score per paper and 2026 scores: not found. Ask the school.

### Grade 12 Bac II

| Paper | Science | Social |
|---|---|---|
| Mathematics | 125 | 75 |
| Khmer | 75 | 125 |
| Physics | 75 | – |
| Chemistry | 75 | – |
| Biology | 75 | – |
| History | 50 | 75 |
| Geography | – | 75 |
| Civics | – | 75 |
| Earth and environment | – | 50 |
| **Base total** | **475** | **475** |
| Foreign language (only points above 25 are added) | 50 | 50 |

- 2026 grades: A 427 and up, B 380–426, C 332–379, D 285–331, E 237–284, fail below 237.
- Paper maximums come from a high school page and a calculator site, not from a ministry document. Confirm them.

## 8. Data model

Every table has `id uuid`, `created_at` and `updated_at`. Use foreign keys, unique constraints and indexes on foreign keys.

### People

| Table | Main fields |
|---|---|
| `profiles` | auth user id, full_name_km, full_name_en, role, language, active |
| `students` | student_code (unique), names, sex, birth_date, profile_id (nullable) |
| `student_guardians` | student_id, parent profile_id, relationship |

### School structure

| Table | Main fields |
|---|---|
| `academic_years` | name, start_date, end_date, is_current |
| `terms` | academic_year_id, semester (1 or 2), start_date, end_date |
| `stages` | code: KINDERGARTEN, PRIMARY, LOWER_SEC, UPPER_SEC; names |
| `levels` | stage_id, code (K1 to K3, G1 to G12), sort_order |
| `tracks` | code: COMMON, SCIENCE, SOCIAL, TECHNICAL |
| `subjects` | code, name_km, name_en, parent_id |
| `level_subjects` | academic_year_id, level_id, track_id, subject_id, hours_per_week, coefficient, is_school_extra |
| `classes` | academic_year_id, level_id, track_id, name, homeroom_teacher_id |
| `class_teachers` | class_id, subject_id, teacher_id |
| `enrollments` | student_id, class_id, start_date, end_date, status |
| `student_languages` | student_id, first_language, second_language |
| `timetable` | class_id, subject_id, teacher_id, weekday, start_time, end_time |
| `attendance` | student_id, class_id, date, status, note |

### Learning

| Table | Main fields |
|---|---|
| `units` | level_id, subject_id, track_id, number, title_km, title_en |
| `lessons` | unit_id, sort_order, title, body, image_path, audio_path, video_url, status |
| `questions` | subject_id, level_id, type, prompt, choices, difficulty |
| `question_answers` | question_id, answer, explanation. Not readable by students |
| `quizzes` | lesson_id, title, time_limit, max_score |
| `quiz_questions` | quiz_id, question_id, points, sort_order |
| `quiz_attempts` | quiz_id, student_id, answers, score, started_at, submitted_at |
| `assignments` | class_id, subject_id, lesson_id, title, due_at |
| `submissions` | assignment_id, student_id, answer, file_path, score, teacher_comment |
| `lesson_progress` | student_id, lesson_id, status, completed_at |

### Scores and exams

| Table | Main fields |
|---|---|
| `grading_rules` | academic_year_id, level_id, monthly_weight, exam_weight, pass_score, mode (score or descriptive), absent_rule |
| `grade_bands` | grading_rule_id or exam_session_id, label, min_score, max_score |
| `assessments` | class_id, subject_id, term_id, type (monthly or semester_exam), month, max_score |
| `scores` | assessment_id, student_id, score (nullable), status (scored, absent, exempt), entered_by |
| `result_periods` | class_id, type (month, semester, year), period, status (draft, locked, published) |
| `results` | result_period_id, student_id, average, rank, grade, pass, comment |
| `score_audit` | score_id, old_value, new_value, changed_by, reason, changed_at |
| `exam_sessions` | type (diploma, bac2, mock), year, pass_score, school_score_max |
| `exam_papers` | exam_session_id, track_id, subject_id, name, max_score, deduct_points |
| `exam_results` | exam_paper_id, student_id, score |

`exam_papers.name` is needed because Khmer has two diploma papers: composition and dictation.

## 9. Security rules

- Turn on RLS for every table. With no policy, access is denied.
- Students read only their own rows. Parents read only children linked in `student_guardians`.
- Teachers write scores only for a class and subject in `class_teachers`.
- Students and parents see results only when the period is `published`.
- After locking, only an admin can change a score, with a reason saved in `score_audit`.
- Correct quiz answers never reach the browser before submission. Score quizzes on the server.
- Users cannot change their own role.
- Children's photos and files stay in private storage buckets with short-lived signed URLs.
- Collect only the child data the school needs.

## 10. Pages

| Area | Pages |
|---|---|
| Common | Login, language switch, profile |
| Student | Home, subjects, lesson, quiz, assignments, timetable, results, mock exam |
| Parent | Choose child, progress, results, attendance |
| Teacher | My classes, lesson editor, question bank, assignments, score entry, attendance |
| Homeroom | Class overview, report cards |
| Admin | Users, students, classes, subjects and hours, timetable, grading rules, exams, lock and publish, reports |

**Interface by age**

- K1 to G2: big buttons, pictures, audio instructions, little text. Tap, match, trace.
- G3 to G4: short text, multiple choice, fill in the blank.
- G5 to G9: full lessons, homework, timed quizzes.
- G10 to G12: track subjects, past papers, mock exam with predicted grade.

**Print to PDF:** monthly, semester and yearly score lists, plus a report card for each student.

## 11. Build phases

### Phase 1: Database and login

- [ ] Migrations for people and school structure, with RLS
- [ ] Seed stages, levels, tracks, subjects and hours from section 5
- [ ] Login, logout, redirect by role

**Check:** hours add up to 30 for K1 to G6 and 40 for G7 to G12 (each track). A student account cannot read another student.

### Phase 2: Admin

- [ ] Manage years, terms, classes, subjects, teachers
- [ ] Import students from CSV with a preview and error list
- [ ] Link parents to children

**Check:** a 30-student class imports with Khmer names intact. Importing it twice creates no duplicates.

### Phase 3: Lessons

- [ ] Units, lessons, image and audio upload
- [ ] Student lesson page and progress
- [ ] Load sample lessons for K1 and G1, Khmer and English

**Check:** works on a phone 360 px wide. Draft lessons are hidden from students.

### Phase 4: Exercises and assignments

- [ ] Question bank, quizzes, server-side scoring
- [ ] Assignments and submissions

**Check:** correct answers do not appear in browser network responses before submission.

### Phase 5: Scores

- [ ] Score entry grid, attendance
- [ ] Calculation, ranking, lock, publish, audit
- [ ] Score lists and report cards as PDF

**Check:** the test example in section 6 passes. Ties, empty, absent and exempt scores are tested.

### Phase 6: Pilot

- [ ] Use with one class of 20 to 30 students for 2 to 4 weeks
- [ ] Test backup and restore
- [ ] Fix problems, then open more levels

### Phase 7: Secondary and exams

- [ ] Child subjects, coefficients, tracks
- [ ] Grade 9 and Grade 12 mock exams with yearly settings

**Check:** Bac II totals of 236, 237, 426 and 427 give fail, E, B and A.

## 12. Questions for the school

- [ ] Names and hours of the extra K3 subjects
- [ ] English hours in kindergarten
- [ ] Which Khmer hours apply in primary: framework or private school instruction
- [ ] Hours for each science and social studies child subject, G7 to G9
- [ ] Do tracks start in Grade 10 or Grade 11
- [ ] Coefficients, grade bands and semester formula
- [ ] Kindergarten: scores or descriptive levels
- [ ] How absence affects an average
- [ ] Months in each semester
- [ ] Current diploma and Bac II score rules
- [ ] Who may see class rankings

## 13. Sources

- Curriculum framework: <https://nepcambodia.org/wp-content/uploads/2024/09/Curriculum-Framework-of-General-Education-and-Teachnical-Education_january-2016.pdf>
- Khmer hours in private primary schools: <https://thmeythmey.com/detail/125621>
- Diploma 2025 scores: <https://www.kampucheathmey.com/local-news/951538>
- Bac II paper maximums: <https://bacii.online/guide>, <https://kp-tralach.org/reference.html>
