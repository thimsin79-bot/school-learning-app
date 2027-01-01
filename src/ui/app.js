// The shared state of a page, and the words and names it shows.
export const app = {
  dict: {},
  lang: 'km',
  setup: null, // years, levels, tracks, subjects, users
  yearId: null, // the year chosen in the menu
  notice: null, // { key, error, detail } shown under the form
  refresh: async () => {}, // load the data again, then draw
  redraw: () => {}, // draw again with the same data
};

export const t = (key) => app.dict[key] ?? key;
export const nameOf = (row) => (app.lang === 'en' && (row.name_en || row.full_name_en)) || row.name_km || row.full_name_km || row.name;
export const people = (n) => `${num(n)} ${t(Number(n) === 1 ? 'person' : 'people')}`; // 1 student, 2 students
export const num = (value) => (app.lang === 'km' ? String(value).replace(/\d/g, (d) => '០១២៣៤៥៦៧៨៩'[d]) : String(value));
// For the total above a list: counted('lesson')(7) is "7 lessons".
export const counted = (word) => (n) => `${num(n)} ${t(Number(n) === 1 ? `count_${word}` : `count_${word}_many`)}`;
export const day = (iso) => num(iso.split('-').reverse().join('/'));
export const byId = (list, id) => list.find((item) => item.id === id);
export const loginName = (email) => email.replace(/@school\.invalid$/, '');
export const usersWithRole = (role) => app.setup.users.filter((u) => u.role === role);
export const userOption = (u) => [u.id, `${u.name} (${loginName(u.email)})`];

// Check boxes for the stages of a teacher, and reading them back.
export const stageFields = (chosen = []) => ({ type: 'group', name: 'stages', label: t('teacher_stages'),
  fields: app.setup.stages.map((s) => ({ name: `stage_${s.code}`, label: nameOf(s), type: 'checkbox', value: chosen.includes(s.id) })) });
export function readStages(values) {
  const ids = app.setup.stages.filter((s) => values[`stage_${s.code}`] === 'on').map((s) => s.id);
  if (!ids.length) throw Object.assign(new Error('no stage'), { code: 'stage_missing' });
  return ids;
}
export const stageNames = (user) => app.setup.stages.filter((s) => user.stage_ids.includes(s.id)).map(nameOf).join(', ');

// "Grade 11 Science": every level and track pair the curriculum has.
export function levelTracks() {
  const { levels, tracks, level_tracks: pairs } = app.setup;
  return levels.flatMap((level) => tracks
    .filter((track) => pairs.some((p) => p.level_id === level.id && p.track_id === track.id))
    .map((track) => ({ value: `${level.id}|${track.id}`, level, track, label: levelTrackName(level, track) })));
}
export const levelTrackName = (level, track) => (track.code === 'COMMON' ? nameOf(level) : `${nameOf(level)} ${nameOf(track)}`);
// The same for a row of the API that carries the names of its level and track.
export const levelOfRow = (row) => levelTrackName(
  { name_km: row.level_km, name_en: row.level_en }, { code: row.track_code, name_km: row.track_km, name_en: row.track_en });
