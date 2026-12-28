// Neon Auth client for the browser (vanilla JavaScript, no build step).
// The library is one file in this project, made by `npm run vendor`, so signing in
// does not depend on another website.
// The client THROWS an AuthApiError for rejected requests (for example a wrong password).
import { createAuthClient, isAuthApiError } from './vendor/neon-auth.js';
import { NEON_AUTH_URL } from './config.js';

export const authClient = createAuthClient(NEON_AUTH_URL);
export { isAuthApiError };
