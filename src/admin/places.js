// The level and subject boxes above the lists of lessons and quizzes.
// A place is { level_id, track_id, subject_id, ... names }, from GET /places.
import { app, canLeave, levelTrackName, nameOf, select, t } from './ui.js';

const placeKey = (p) => `${p.level_id}|${p.track_id}`;

// The wanted place, or the first subject of its level, or the first place.
export function findPlace(places, wanted) {
  const here = wanted ? places.filter((p) => placeKey(p) === placeKey(wanted)) : [];
  return here.find((p) => p.subject_id === wanted.subject_id) ?? here[0] ?? places[0] ?? null;
}

export function placeTools(id, places, place, onChange) {
  const levels = [...new Map(places.map((p) => [placeKey(p), p])).values()];
  const levelName = (p) => levelTrackName({ name_km: p.level_km, name_en: p.level_en }, { code: p.track_code, name_km: p.track_km, name_en: p.track_en });
  const here = places.filter((p) => placeKey(p) === placeKey(place));
  const change = (next) => {
    if (canLeave()) onChange(next);
    else app.redraw();
  };
  return [
    select({ id: `${id}-level`, class: 'level', 'aria-label': t('level'), onchange: (e) => {
      const there = places.filter((p) => placeKey(p) === e.target.value);
      change(there.find((p) => p.subject_id === place.subject_id) ?? there[0]);
    } }, levels.map((p) => [placeKey(p), levelName(p)]), placeKey(place)),
    select({ id: `${id}-subject`, 'aria-label': t('subject'), onchange: (e) => change(here.find((p) => p.subject_id === e.target.value)) },
      here.map((p) => [p.subject_id, nameOf({ name_km: p.subject_km, name_en: p.subject_en })]), place.subject_id),
  ];
}
