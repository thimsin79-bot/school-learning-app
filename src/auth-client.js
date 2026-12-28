// Neon Auth client for the browser (vanilla JavaScript, no build step).
// The client THROWS an AuthApiError for rejected requests (for example a wrong password).
import { createAuthClient, isAuthApiError } from 'https://esm.sh/@neon/auth@0.10.0';
import { NEON_AUTH_URL } from './config.js';

export const authClient = createAuthClient(NEON_AUTH_URL);
export { isAuthApiError };
