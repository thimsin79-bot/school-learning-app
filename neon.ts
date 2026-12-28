// Neon branch config. Declares the API Function and keeps Neon Auth on.
// `auth: true` must stay: deploying without it would turn Auth off on the branch.
import { defineConfig } from "@neon/config/v1";

export default defineConfig({
  auth: true,
  // Lesson pictures and audio. Private: read only through links the API signs.
  buckets: {
    lessons: {},
  },
  functions: {
    schoolapi: {
      name: "school api",
      source: "functions/api.js",
      env: {
        APP_DATABASE_URL: { value: process.env.APP_DATABASE_URL, required: true },
        ALLOWED_ORIGINS: { value: process.env.ALLOWED_ORIGINS ?? "http://localhost:8080", required: false },
      },
    },
  },
});
