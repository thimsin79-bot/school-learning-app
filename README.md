# School Learning App

A web app for a school from kindergarten to Grade 12: students, lessons, exercises,
homework, timetable, attendance, scores and report cards, in Khmer and English.

Plain HTML, CSS and JavaScript modules without a build step. The data is in Neon
Postgres, login is Neon Auth, the API is one Neon Function, and Vercel serves the pages.

## Commands

| Command | What it does |
|---|---|
| `npm install` | Installs the tools |
| `npm run dev` | Opens the site on this computer, with the `dev-data` database |
| `npm run lint` | Finds unknown or unused names and imports that break the layers |
| `npm test` | Runs all tests on a temporary database, without the internet |
| `npm run backup` | Saves the live database to a file |

## Parts

| Part | Where |
|---|---|
| Frontend | `public/` (HTML, CSS) and `src/` (JavaScript) |
| Backend | `functions/` |
| Database | `database/` |
| Configuration | `neon.ts` (API and storage), `vercel.json` (site), `eslint.config.js`, `src/config.js` (public addresses), `.env.*` (secrets, never committed) |

The tools look for their configuration files in the main folder, so these stay there.
`public/` and `src/` are part of the web addresses, so they keep their names.

## Folders

| Folder | Content |
|---|---|
| `public/` | HTML pages and CSS, one folder for each role |
| `src/ui/` | Building blocks: state and words, elements, forms, lists. Import from `ui/index.js` |
| `src/shared/` | Parts used by several pages: page frame, menu, printing, pickers |
| `src/pages/` | Whole pages that the admin and teachers both use |
| `src/admin/`, `src/teacher/` | Pages of one role; `main.js` lists the pages of that role |
| `src/learn/` | The area of students and parents |
| `src/*.js` | No page parts: API calls, login, languages, CSV, fields of a student |
| `functions/core/` | Building blocks of the API: database, checks, access, errors, files |
| `functions/modules/` | One file for each subject of the API, with its routes at the end |
| `database/` | Migrations, in order, and the curriculum seed |
| `tests/` | `*.test.mjs` run with `npm test`; `*.e2e.mjs` need a browser and test accounts; `helpers/` holds the shared setup |
| `scripts/` | Development server, backup, passwords |

## Layers

A folder may only import from the ones to its right. `npm run lint` checks it.

```text
admin, teacher  ->  pages  ->  shared  ->  ui
learn           ->  shared  ->  ui
```

All of them may use the files directly in `src/`.

In the API: `api.js` -> `routes.js` -> `modules/` -> `core/`.

[docs/CODE-LIBRARY.md](docs/CODE-LIBRARY.md) lists everything that can be reused.

## Rules for new code

- **Add an API route:** write the handler in its file in `functions/modules/` and add it to the `*_ROUTES`
  list at the end. Check every value with `validate.js`. Wrap admin routes in `admin(...)`.
- **Add a table or column:** a new file in `database/migrations/`. Never change an old one.
  Row Level Security is on for every table, with tests for each role.
- **Add a page:** a module with `render` (and `load`), listed in `main.js` of the role.
- **Add a text:** the same key in `src/i18n/km.json` and `en.json`. A new error code also goes
  in `src/ui/errors.js`.
- Use made-up students for testing. Never commit `.env` files or real student data.

Before a release: `npm run lint` and `npm test`. Deploy the API first, then push the pages.
