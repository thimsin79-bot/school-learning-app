import { many } from '../core/db.js';

// The subjects of a class, with the teacher of each. Lower secondary Science
// and Social Studies also list their child subjects (BUILD-APP.md section 5).
export const classSubjects = (db, { params }) => many(db,
  `with own as (
     select ls.subject_id, ls.hours_per_week, st.code as stage
     from public.classes c
     join public.levels l on l.id = c.level_id
     join public.stages st on st.id = l.stage_id
     join public.level_subjects ls
       on ls.academic_year_id = c.academic_year_id and ls.level_id = c.level_id and ls.track_id = c.track_id
     where c.id = $1 and ls.hours_per_week > 0
   ), listed as (
     select subject_id, hours_per_week from own
     union
     select s.id, null from own join public.subjects s on s.parent_id = own.subject_id
     where own.stage = 'LOWER_SEC' and s.id not in (select subject_id from own)
   )
   select s.id as subject_id, s.code, s.name_km, s.name_en, s.parent_id, listed.hours_per_week, ct.teacher_id
   from listed join public.subjects s on s.id = listed.subject_id
   left join public.subjects p on p.id = s.parent_id
   left join public.class_teachers ct on ct.class_id = $1 and ct.subject_id = s.id
   order by coalesce(case when listed.hours_per_week is null then p.code end, s.code),
            listed.hours_per_week is null, s.code`, [params.id]);
