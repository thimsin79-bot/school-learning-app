// Browser settings. Public values only.
// NEON_AUTH_URL is the Neon Auth base URL for this branch (from `neon neon-auth status`).
// Never put any secret key in browser code.
export const NEON_AUTH_URL =
  'https://ep-falling-river-br5sa99d.neonauth.c-6.ap-southeast-1.aws.neon.tech/neondb/auth';

// Neon Auth signs in by email only. When someone types a plain user name, the app
// adds this domain: "dara" signs in as "dara@school.invalid". Create accounts with
// the same address. ".invalid" is reserved, so no mail can ever reach a stranger.
export const LOGIN_DOMAIN = 'school.invalid';

// School API (Neon Function `schoolapi`) on the same Neon branch as NEON_AUTH_URL.
export const API_URL =
  'https://br-lively-grass-br50t6ow-schoolapi.compute.c-6.ap-southeast-1.aws.neon.tech';
