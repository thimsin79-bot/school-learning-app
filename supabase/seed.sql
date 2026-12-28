-- Phase 1 seed: stages, levels, tracks, subjects and study hours from BUILD-APP.md section 5.
-- Safe to run more than once (uses upserts). Hours are per week.
-- Not seeded on purpose: school extras (English K1-K3, extra K3 subjects) and
-- private-school Khmer hours. Those need school confirmation first.

-- Stages
insert into public.stages (code, name_km, name_en, sort_order) values
  ('KINDERGARTEN', 'មត្តេយ្យ',        'Kindergarten',     1),
  ('PRIMARY',      'បឋមសិក្សា',       'Primary',          2),
  ('LOWER_SEC',    'អនុវិទ្យាល័យ',    'Lower Secondary',  3),
  ('UPPER_SEC',    'វិទ្យាល័យ',       'Upper Secondary',  4)
on conflict (code) do update set
  name_km = excluded.name_km,
  name_en = excluded.name_en,
  sort_order = excluded.sort_order;

-- Levels
insert into public.levels (stage_id, code, name_km, name_en, sort_order)
select s.id, v.code, v.name_km, v.name_en, v.sort_order
from (values
  ('KINDERGARTEN', 'K1',  'មត្តេយ្យ ថ្នាក់ទី១', 'Kindergarten 1', 1),
  ('KINDERGARTEN', 'K2',  'មត្តេយ្យ ថ្នាក់ទី២', 'Kindergarten 2', 2),
  ('KINDERGARTEN', 'K3',  'មត្តេយ្យ ថ្នាក់ទី៣', 'Kindergarten 3', 3),
  ('PRIMARY',      'G1',  'ថ្នាក់ទី១',          'Grade 1',        4),
  ('PRIMARY',      'G2',  'ថ្នាក់ទី២',          'Grade 2',        5),
  ('PRIMARY',      'G3',  'ថ្នាក់ទី៣',          'Grade 3',        6),
  ('PRIMARY',      'G4',  'ថ្នាក់ទី៤',          'Grade 4',        7),
  ('PRIMARY',      'G5',  'ថ្នាក់ទី៥',          'Grade 5',        8),
  ('PRIMARY',      'G6',  'ថ្នាក់ទី៦',          'Grade 6',        9),
  ('LOWER_SEC',    'G7',  'ថ្នាក់ទី៧',          'Grade 7',        10),
  ('LOWER_SEC',    'G8',  'ថ្នាក់ទី៨',          'Grade 8',        11),
  ('LOWER_SEC',    'G9',  'ថ្នាក់ទី៩',          'Grade 9',        12),
  ('UPPER_SEC',    'G10', 'ថ្នាក់ទី១០',         'Grade 10',       13),
  ('UPPER_SEC',    'G11', 'ថ្នាក់ទី១១',         'Grade 11',       14),
  ('UPPER_SEC',    'G12', 'ថ្នាក់ទី១២',         'Grade 12',       15)
) as v(stage_code, code, name_km, name_en, sort_order)
join public.stages s on s.code = v.stage_code
on conflict (code) do update set
  stage_id = excluded.stage_id,
  name_km = excluded.name_km,
  name_en = excluded.name_en,
  sort_order = excluded.sort_order;

-- Tracks
insert into public.tracks (code, name_km, name_en) values
  ('COMMON',    'ទូទៅ',        'Common'),
  ('SCIENCE',   'វិទ្យាសាស្ត្រ', 'Science'),
  ('SOCIAL',    'សង្គមវិទ្យា',  'Social'),
  ('TECHNICAL', 'បច្ចេកទេស',    'Technical')
on conflict (code) do update set
  name_km = excluded.name_km,
  name_en = excluded.name_en;

-- Subjects. Parent subjects first, then child subjects that point to SCI or SOC.
insert into public.subjects (code, name_km, name_en) values
  ('PSY',    'ចលនាកាយ',                  'Psychomotor'),
  ('PMATH',  'បុរេគណិត',                 'Pre-Math'),
  ('KHM',    'ភាសាខ្មែរ',                'Khmer'),
  ('KHM_LIT','អក្សរសាស្ត្រខ្មែរ',         'Khmer Literature'),
  ('SCI',    'វិទ្យាសាស្ត្រ',            'Science'),
  ('SOC',    'សិក្សាសង្គម',             'Social Studies'),
  ('MATH',   'គណិតវិទ្យា',              'Mathematics'),
  ('FL',     'ភាសាបរទេស',               'Foreign Language'),
  ('PE',     'អប់រំកាយ និងកីឡា',        'Physical Education'),
  ('ART',    'អប់រំសិល្បៈ',              'Arts'),
  ('HEALTH', 'អប់រំសុខភាព',             'Health'),
  ('ICT',    'ព័ត៌មានវិទ្យា',           'ICT'),
  ('LIFE',   'បំណិនជីវិតមូលដ្ឋាន',       'Local Life Skills')
on conflict (code) do update set
  name_km = excluded.name_km,
  name_en = excluded.name_en;

insert into public.subjects (code, name_km, name_en, parent_id)
select v.code, v.name_km, v.name_en, p.id
from (values
  ('PHY',    'រូបវិទ្យា',               'Physics',              'SCI'),
  ('CHEM',   'គីមីវិទ្យា',              'Chemistry',            'SCI'),
  ('BIO',    'ជីវវិទ្យា',               'Biology',              'SCI'),
  ('EARTH',  'ផែនដី និងបរិស្ថានវិទ្យា',   'Earth and Environment','SCI'),
  ('HIST',   'ប្រវត្តិវិទ្យា',           'History',              'SOC'),
  ('GEO',    'ភូមិវិទ្យា',              'Geography',            'SOC'),
  ('CIVIC',  'សីលធម៌-ពលរដ្ឋវិជ្ជា',      'Civics',               'SOC'),
  ('HOME',   'គេហវិជ្ជា',               'Home Economics',       'SOC')
) as v(code, name_km, name_en, parent_code)
join public.subjects p on p.code = v.parent_code
on conflict (code) do update set
  name_km = excluded.name_km,
  name_en = excluded.name_en,
  parent_id = excluded.parent_id;

-- Study hours per week (section 5). Zero-hour rows are left out.
-- Upper secondary hours are the same for G10, G11 and G12.
insert into public.level_subjects (level_id, track_id, subject_id, hours_per_week)
select l.id, t.id, s.id, v.hours
from (values
  -- Kindergarten: K1 to K3, 30 hours each
  ('K1', 'COMMON', 'PSY', 6), ('K1', 'COMMON', 'PMATH', 3), ('K1', 'COMMON', 'KHM', 4), ('K1', 'COMMON', 'SCI', 3), ('K1', 'COMMON', 'SOC', 14),
  ('K2', 'COMMON', 'PSY', 6), ('K2', 'COMMON', 'PMATH', 3), ('K2', 'COMMON', 'KHM', 4), ('K2', 'COMMON', 'SCI', 3), ('K2', 'COMMON', 'SOC', 14),
  ('K3', 'COMMON', 'PSY', 6), ('K3', 'COMMON', 'PMATH', 3), ('K3', 'COMMON', 'KHM', 4), ('K3', 'COMMON', 'SCI', 3), ('K3', 'COMMON', 'SOC', 14),
  -- Primary G1 to G3, 30 hours each
  ('G1', 'COMMON', 'KHM', 11), ('G1', 'COMMON', 'MATH', 7), ('G1', 'COMMON', 'SCI', 3), ('G1', 'COMMON', 'SOC', 3),
  ('G1', 'COMMON', 'FL', 2), ('G1', 'COMMON', 'PE', 2), ('G1', 'COMMON', 'ART', 1), ('G1', 'COMMON', 'HEALTH', 1),
  ('G2', 'COMMON', 'KHM', 11), ('G2', 'COMMON', 'MATH', 7), ('G2', 'COMMON', 'SCI', 3), ('G2', 'COMMON', 'SOC', 3),
  ('G2', 'COMMON', 'FL', 2), ('G2', 'COMMON', 'PE', 2), ('G2', 'COMMON', 'ART', 1), ('G2', 'COMMON', 'HEALTH', 1),
  ('G3', 'COMMON', 'KHM', 11), ('G3', 'COMMON', 'MATH', 7), ('G3', 'COMMON', 'SCI', 3), ('G3', 'COMMON', 'SOC', 3),
  ('G3', 'COMMON', 'FL', 2), ('G3', 'COMMON', 'PE', 2), ('G3', 'COMMON', 'ART', 1), ('G3', 'COMMON', 'HEALTH', 1),
  -- Primary G4 to G6, 30 hours each
  ('G4', 'COMMON', 'KHM', 9), ('G4', 'COMMON', 'MATH', 6), ('G4', 'COMMON', 'SCI', 3), ('G4', 'COMMON', 'SOC', 3),
  ('G4', 'COMMON', 'FL', 2), ('G4', 'COMMON', 'PE', 2), ('G4', 'COMMON', 'ART', 1), ('G4', 'COMMON', 'HEALTH', 1),
  ('G4', 'COMMON', 'ICT', 1), ('G4', 'COMMON', 'LIFE', 2),
  ('G5', 'COMMON', 'KHM', 9), ('G5', 'COMMON', 'MATH', 6), ('G5', 'COMMON', 'SCI', 3), ('G5', 'COMMON', 'SOC', 3),
  ('G5', 'COMMON', 'FL', 2), ('G5', 'COMMON', 'PE', 2), ('G5', 'COMMON', 'ART', 1), ('G5', 'COMMON', 'HEALTH', 1),
  ('G5', 'COMMON', 'ICT', 1), ('G5', 'COMMON', 'LIFE', 2),
  ('G6', 'COMMON', 'KHM', 9), ('G6', 'COMMON', 'MATH', 6), ('G6', 'COMMON', 'SCI', 3), ('G6', 'COMMON', 'SOC', 3),
  ('G6', 'COMMON', 'FL', 2), ('G6', 'COMMON', 'PE', 2), ('G6', 'COMMON', 'ART', 1), ('G6', 'COMMON', 'HEALTH', 1),
  ('G6', 'COMMON', 'ICT', 1), ('G6', 'COMMON', 'LIFE', 2),
  -- Lower secondary G7 to G9, 40 hours each (child subjects have no hours in the source)
  ('G7', 'COMMON', 'KHM', 7), ('G7', 'COMMON', 'MATH', 7), ('G7', 'COMMON', 'SOC', 7), ('G7', 'COMMON', 'FL', 6),
  ('G7', 'COMMON', 'SCI', 6), ('G7', 'COMMON', 'ICT', 2), ('G7', 'COMMON', 'PE', 2), ('G7', 'COMMON', 'ART', 1),
  ('G7', 'COMMON', 'HEALTH', 1), ('G7', 'COMMON', 'LIFE', 1),
  ('G8', 'COMMON', 'KHM', 7), ('G8', 'COMMON', 'MATH', 7), ('G8', 'COMMON', 'SOC', 7), ('G8', 'COMMON', 'FL', 6),
  ('G8', 'COMMON', 'SCI', 6), ('G8', 'COMMON', 'ICT', 2), ('G8', 'COMMON', 'PE', 2), ('G8', 'COMMON', 'ART', 1),
  ('G8', 'COMMON', 'HEALTH', 1), ('G8', 'COMMON', 'LIFE', 1),
  ('G9', 'COMMON', 'KHM', 7), ('G9', 'COMMON', 'MATH', 7), ('G9', 'COMMON', 'SOC', 7), ('G9', 'COMMON', 'FL', 6),
  ('G9', 'COMMON', 'SCI', 6), ('G9', 'COMMON', 'ICT', 2), ('G9', 'COMMON', 'PE', 2), ('G9', 'COMMON', 'ART', 1),
  ('G9', 'COMMON', 'HEALTH', 1), ('G9', 'COMMON', 'LIFE', 1),
  -- Upper secondary, science track, 40 hours each
  ('G10', 'SCIENCE', 'KHM_LIT', 5), ('G10', 'SCIENCE', 'MATH', 6), ('G10', 'SCIENCE', 'FL', 6), ('G10', 'SCIENCE', 'PHY', 4),
  ('G10', 'SCIENCE', 'CHEM', 3), ('G10', 'SCIENCE', 'BIO', 3), ('G10', 'SCIENCE', 'EARTH', 2), ('G10', 'SCIENCE', 'HIST', 2),
  ('G10', 'SCIENCE', 'GEO', 2), ('G10', 'SCIENCE', 'CIVIC', 2), ('G10', 'SCIENCE', 'PE', 2), ('G10', 'SCIENCE', 'HOME', 1),
  ('G10', 'SCIENCE', 'ICT', 1), ('G10', 'SCIENCE', 'HEALTH', 1),
  ('G11', 'SCIENCE', 'KHM_LIT', 5), ('G11', 'SCIENCE', 'MATH', 6), ('G11', 'SCIENCE', 'FL', 6), ('G11', 'SCIENCE', 'PHY', 4),
  ('G11', 'SCIENCE', 'CHEM', 3), ('G11', 'SCIENCE', 'BIO', 3), ('G11', 'SCIENCE', 'EARTH', 2), ('G11', 'SCIENCE', 'HIST', 2),
  ('G11', 'SCIENCE', 'GEO', 2), ('G11', 'SCIENCE', 'CIVIC', 2), ('G11', 'SCIENCE', 'PE', 2), ('G11', 'SCIENCE', 'HOME', 1),
  ('G11', 'SCIENCE', 'ICT', 1), ('G11', 'SCIENCE', 'HEALTH', 1),
  ('G12', 'SCIENCE', 'KHM_LIT', 5), ('G12', 'SCIENCE', 'MATH', 6), ('G12', 'SCIENCE', 'FL', 6), ('G12', 'SCIENCE', 'PHY', 4),
  ('G12', 'SCIENCE', 'CHEM', 3), ('G12', 'SCIENCE', 'BIO', 3), ('G12', 'SCIENCE', 'EARTH', 2), ('G12', 'SCIENCE', 'HIST', 2),
  ('G12', 'SCIENCE', 'GEO', 2), ('G12', 'SCIENCE', 'CIVIC', 2), ('G12', 'SCIENCE', 'PE', 2), ('G12', 'SCIENCE', 'HOME', 1),
  ('G12', 'SCIENCE', 'ICT', 1), ('G12', 'SCIENCE', 'HEALTH', 1),
  -- Upper secondary, social track, 40 hours each
  ('G10', 'SOCIAL', 'KHM_LIT', 6), ('G10', 'SOCIAL', 'MATH', 5), ('G10', 'SOCIAL', 'FL', 6), ('G10', 'SOCIAL', 'PHY', 2),
  ('G10', 'SOCIAL', 'CHEM', 2), ('G10', 'SOCIAL', 'BIO', 2), ('G10', 'SOCIAL', 'EARTH', 2), ('G10', 'SOCIAL', 'HIST', 4),
  ('G10', 'SOCIAL', 'GEO', 3), ('G10', 'SOCIAL', 'CIVIC', 3), ('G10', 'SOCIAL', 'PE', 2), ('G10', 'SOCIAL', 'HOME', 1),
  ('G10', 'SOCIAL', 'ICT', 1), ('G10', 'SOCIAL', 'HEALTH', 1),
  ('G11', 'SOCIAL', 'KHM_LIT', 6), ('G11', 'SOCIAL', 'MATH', 5), ('G11', 'SOCIAL', 'FL', 6), ('G11', 'SOCIAL', 'PHY', 2),
  ('G11', 'SOCIAL', 'CHEM', 2), ('G11', 'SOCIAL', 'BIO', 2), ('G11', 'SOCIAL', 'EARTH', 2), ('G11', 'SOCIAL', 'HIST', 4),
  ('G11', 'SOCIAL', 'GEO', 3), ('G11', 'SOCIAL', 'CIVIC', 3), ('G11', 'SOCIAL', 'PE', 2), ('G11', 'SOCIAL', 'HOME', 1),
  ('G11', 'SOCIAL', 'ICT', 1), ('G11', 'SOCIAL', 'HEALTH', 1),
  ('G12', 'SOCIAL', 'KHM_LIT', 6), ('G12', 'SOCIAL', 'MATH', 5), ('G12', 'SOCIAL', 'FL', 6), ('G12', 'SOCIAL', 'PHY', 2),
  ('G12', 'SOCIAL', 'CHEM', 2), ('G12', 'SOCIAL', 'BIO', 2), ('G12', 'SOCIAL', 'EARTH', 2), ('G12', 'SOCIAL', 'HIST', 4),
  ('G12', 'SOCIAL', 'GEO', 3), ('G12', 'SOCIAL', 'CIVIC', 3), ('G12', 'SOCIAL', 'PE', 2), ('G12', 'SOCIAL', 'HOME', 1),
  ('G12', 'SOCIAL', 'ICT', 1), ('G12', 'SOCIAL', 'HEALTH', 1)
) as v(level_code, track_code, subject_code, hours)
join public.levels l on l.code = v.level_code
join public.tracks t on t.code = v.track_code
join public.subjects s on s.code = v.subject_code
on conflict (academic_year_id, level_id, track_id, subject_id) do update set
  hours_per_week = excluded.hours_per_week;
