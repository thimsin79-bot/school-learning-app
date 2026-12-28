// An error the browser may see: an HTTP status and a short code it can translate.
export class ApiError extends Error {
  constructor(status, code) {
    super(code);
    this.status = status;
    this.code = code;
  }
}

// Database errors that mean "bad request", not "server broken".
const DB_ERRORS = {
  23505: [409, 'duplicate'],
  23503: [409, 'in_use'],
  23514: [400, 'invalid'],
  '22P02': [400, 'invalid'],
  22007: [400, 'invalid'],
  22008: [400, 'invalid'],
  42501: [403, 'forbidden'],
};

export function toApiError(err) {
  if (err instanceof ApiError) return err;
  const known = DB_ERRORS[err?.code];
  return known ? new ApiError(...known) : null;
}
