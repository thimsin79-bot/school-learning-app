// An error the browser may see: an HTTP status and a short code it can translate.
// rows: ids of the rows that are wrong, when a request has many.
export class ApiError extends Error {
  constructor(status, code, rows) {
    super(code);
    this.status = status;
    this.code = code;
    this.rows = rows;
  }
}

// Database errors that mean "bad request", not "server broken".
const DB_ERRORS = {
  23505: [409, 'duplicate'],
  23503: [409, 'in_use'],
  23001: [409, 'in_use'],
  23514: [400, 'invalid'],
  '22P02': [400, 'invalid'],
  22007: [400, 'invalid'],
  22008: [400, 'invalid'],
  // Text the database cannot keep (a hidden zero character), or a number that is too big.
  22021: [400, 'invalid'],
  '22P05': [400, 'invalid'],
  22003: [400, 'invalid'],
  42501: [403, 'forbidden'],
  // Raised by the score rules in the database.
  SC001: [400, 'bad_score'],
  SC002: [400, 'not_in_class'],
  SC003: [409, 'score_locked'],
  SC004: [400, 'no_scores'],
  SC005: [400, 'no_test'],
  SC006: [409, 'month_locked'],
  SC007: [409, 'results_locked'],
  SC008: [400, 'reason_missing'],
  SC009: [409, 'status_changed'],
  SC010: [409, 'not_complete'],
  SC011: [400, 'score_needed'],
  // Raised by the attendance rules.
  AT001: [400, 'day_closed'],
  AT002: [400, 'day_closed'],
  // Raised by the quiz rules.
  QZ001: [409, 'no_questions'],
  QZ002: [409, 'already_sent'],
  // Raised by the homework rules.
  HW001: [409, 'work_marked'],
  // Raised by the timetable rules.
  TT001: [400, 'bad_timetable'],
  // Raised by the grading rules.
  GR001: [409, 'rules_locked'],
  // Raised by the rules for finishing school.
  GD001: [400, 'wrong_level'],
  // Raised by the teacher rules.
  TR001: [400, 'wrong_stage'],
  TR002: [409, 'stage_in_use'],
  TR003: [400, 'wrong_role'],
};

export function toApiError(err) {
  if (err instanceof ApiError) return err;
  const known = DB_ERRORS[err?.code];
  if (!known) return null;
  const error = new ApiError(...known);
  // Which table still holds rows of the thing to delete, so the page can say why.
  if (error.code === 'in_use' && /^update or delete/.test(err.message)) error.used_by = err.table;
  return error;
}
