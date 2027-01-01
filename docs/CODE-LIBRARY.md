# Code library

What can be reused, and where it is. Look here before writing a new helper.

```text
src/                     the pages (browser)
  ui/                    building blocks: state, elements, forms, lists
  shared/                larger parts: page frame, menu, pickers, printing
  pages/                 whole pages used by the admin and by teachers
  admin/ teacher/ learn/ pages of one role
  *.js                   services: API, login, languages, CSV
functions/               the API (server)
  api.js                 entry: checks the login, opens the transaction
  routes.js              the table of all routes
  core/                  building blocks: database, checks, access, errors, files
  modules/               one file for each subject, with its routes at the end
```

## Browser: `src/ui/index.js`

| Need | Use |
|---|---|
| Words, names, numbers, dates in the chosen language | `t`, `nameOf`, `num`, `day`, `people`, `counted` |
| State of the page (language, year, lists) | `app` |
| Name of a level and track | `levelTrackName`, `levelOfRow`, `levelTracks` |
| Find in a list, accounts of a role | `byId`, `usersWithRole`, `userOption`, `loginName` |
| Stages of a teacher | `stageFields`, `readStages`, `stageNames` |
| Elements | `el`, `select`, `button` |
| A form with required boxes and checks | `form`, `whole` |
| Save or delete with a message | `save`, `remove` |
| Ask before typed text is lost | `canLeave`, `isDirty`, `pick`, `goToPanel` |
| A list with a title, total and search | `register` |
| The text for an error code | `errorKey` |

`beforeDraw` and `afterDraw` are only for the page frame.

```js
form({
  key: 'room', // names the form, so typed text survives a redraw
  title: t('add_room'),
  fields: [{ name: 'name', label: t('name'), required: true, attrs: { maxlength: 40 } }],
  onSubmit: (v) => save(() => api('POST', '/rooms', { name: v.name })),
});
```

## Browser: `src/shared/`

| File | Content |
|---|---|
| `shell.js`, `menu.js` | Frame of the admin and teacher areas, side menu |
| `place-picker.js` | Level and subject boxes above a list |
| `address-lists.js` | Province, district, commune and village |
| `picture.js` | A picture box that makes the picture small |
| `roster.js` | Boxes of a student (`codeField`, `personFields`, `detailFields`), the table on screen (`drawStudents`) and on paper (`rosterTable`) |
| `profile-form.js` | Profile of a teacher |
| `dashboard-parts.js` | Tiles and the attendance chart |
| `week.js` | A week of the timetable |
| `print.js` | Score lists, report cards, books, student lists, loads, weeks |

## Browser: services in `src/`

| File | Content |
|---|---|
| `api.js` | `api(method, path, body)`, `apiGet(path)`; errors have a `code` |
| `auth.js` | Sign in and out, roles, creating and changing accounts |
| `i18n.js` | Loads and applies a language |
| `csv.js` | Reads a class list |
| `student-fields.js` | Fields of a student, also used by the API |
| `brand.js`, `config.js` | School name and logo, addresses of the API |

## API: `functions/core/`

| File | Use |
|---|---|
| `db.js` | `many` for rows, `one` for a row that must exist (else 404) |
| `validate.js` | `text`, `optionalText`, `uuid`, `optionalUuid`, `date`, `birthDate`, `whole`, `sex`, `studentCode`, `optionalPicture`, `isDate`, `isUuid` |
| `access.js` | `admin(handler)`, `needAdmin`, `needRole`, `needAccountRole` |
| `errors.js` | `new ApiError(status, code)`; `toApiError` turns database errors into codes |
| `storage.js` | Pictures and audio: `signUpload`, `signRead`, `checkUploaded`, `deleteFiles`, `fileKind` |

```js
// functions/modules/rooms.js, then add ...ROOM_ROUTES to routes.js
const createRoom = (db, { body }) => one(db,
  'insert into public.rooms (name) values ($1) returning id', [text(body.name, 40)]);

export const ROOM_ROUTES = [
  ['POST', '/rooms', admin(createRoom)],
];
```

## Tests: `tests/helpers/database.mjs`

| Use | For |
|---|---|
| `createDb()` | A temporary database with all migrations and the seed |
| `users(() => db)` | `call(userId, method, path, body)`, `sql(userId, text)`, `as(userId, work)` |
| `refuses(promise, ...codes)` | The request must fail with one of these codes |
| `refusesRows(promise, code, rows)` | The same, naming the wrong rows |

## Where does new code go?

1. Used by one page only: keep it in that page.
2. Used by two pages: move it to `src/shared/`. For the API, export it from its module.
3. Knows nothing about the school (an element, a check): `src/ui/` or `functions/core/`.

Name files after what they hold. One file does one job; split it when it gets a second one.
Lower layers never import higher ones: `npm run lint` checks this.
