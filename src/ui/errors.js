// The text key for an error of the API. A new error code goes here and in src/i18n.
const ERROR_KEYS = new Set(['duplicate', 'in_use', 'missing', 'too_long', 'too_large', 'invalid', 'bad_date', 'date_order',
  'term_outside_year', 'terms_overlap', 'bad_code', 'bad_hours', 'bad_track', 'wrong_role', 'network',
  'unauthorized', 'forbidden', 'not_found', 'no_rows', 'too_many_rows', 'encoding', 'columns', 'exists',
  'bad_score', 'score_conflict', 'score_locked', 'not_in_class', 'no_scores', 'bad_max', 'no_test', 'bad_month', 'month_locked', 'results_locked', 'reason_missing',
  'status_changed', 'not_complete', 'score_needed', 'wrong_stage', 'stage_in_use', 'stage_missing', 'sessions_open', 'day_closed', 'attendance_conflict',
  'bad_phone', 'bad_username', 'bad_password', 'bad_number', 'bad_video', 'file_type', 'file_missing', 'file_big', 'upload', 'same_choice', 'no_questions', 'already_sent', 'work_marked', 'empty_work', 'max_too_low', 'too_many_photos', 'bad_timetable', 'time_in_use', 'rules_locked', 'bad_rules', 'bad_picture', 'has_teacher', 'account_linked', 'nothing_marked', 'periods_overlap', 'bad_time', 'year_not_later', 'wrong_level', 'already_placed', 'nothing_decided', 'start_before_birth', 'due_outside_year', 'already_finished', 'finish_date']);
// Why something cannot be deleted: the database table that still uses it -> the text key.
const USED_BY = {
  enrollments: 'students', classes: 'classes', assessments: 'scores', scores: 'scores', score_audit: 'scores',
  attendance: 'attendance', result_periods: 'results', results: 'results', assignments: 'homework',
  submissions: 'work', quiz_attempts: 'work', units: 'lessons', lessons: 'lessons', quizzes: 'quizzes',
  quiz_questions: 'quizzes', questions: 'questions', class_teachers: 'teachers', level_subjects: 'hours',
  timetable_entries: 'timetable', graduates: 'graduates',
};
export function errorKey(err) {
  if (err.code === 'in_use' && Object.hasOwn(USED_BY, err.used_by ?? '')) return `err_in_use_${USED_BY[err.used_by]}`;
  if (!ERROR_KEYS.has(err.code)) console.error(err);
  return ERROR_KEYS.has(err.code) ? `err_${err.code}` : 'err_server';
}
