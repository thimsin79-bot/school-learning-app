// Report cards, score lists and the load of each level on paper. The browser makes the PDF ("Save as PDF"),
// because it draws Khmer letters correctly.
import { apiGet } from '../api.js';
import { app, byId, day, el, nameOf, num, t } from '../ui/index.js';
import { rosterTable } from './roster.js';

// The name, logo and principal from the settings. Empty until the school fills them in.
let school = {};
async function loadSchool() { school = await apiGet('/settings/school'); }
const schoolName = () => (app.lang === 'en' && school.name_en) || school.name_km || school.name_en || '';
const logo = () => school.logo && el('img', { class: 'logo', src: school.logo, alt: '' });
// The top of a page. Nothing is printed for what is not filled in.
const letterhead = (full = false) => (schoolName() || school.logo) && el('div', { class: 'letterhead' }, logo(),
  el('div', {}, el('strong', {}, schoolName()),
    full && (school.address || school.phone) && el('small', {}, [school.address, school.phone && num(school.phone)].filter(Boolean).join(', '))));

const dots = (label) => el('p', { class: 'dots' }, el('span', {}, label), el('i', {}));
const sexOf = (s) => (s?.sex ? t(s.sex === 'M' ? 'male' : 'female') : '–');
const low = (node, isLow) => { if (isLow) node.classList.add('low'); return node; }; // below the pass mark

// Subjects one after the other that share the same hours, such as Physics and Chemistry
// under Science: [{ hours, subjects }].
function loads(subjects) {
  const groups = [];
  for (const s of subjects) {
    if (groups.at(-1)?.of !== s.hours_of) groups.push({ of: s.hours_of, hours: s.hours, subjects: [] });
    groups.at(-1).subjects.push(s);
  }
  return groups;
}
const hoursOf = (groups) => num(groups.reduce((sum, g) => sum + g.hours, 0));
const own = (report, what) => nameOf({ name_km: report[`${what}_km`], name_en: report[`${what}_en`] });
// "Primary, Grade 1" or "Upper Secondary, Grade 11 Science"
const levelOf = (report) => `${own(report, 'stage')}, ${own(report, 'level')}${report.track_code === 'COMMON' ? '' : ` ${own(report, 'track')}`}`;

// The report with lookups by student. total is on 10 for every subject, like the average.
async function fetchReport(klass, period) {
  const path = [period.term_id, period.month].filter(Boolean).map((x) => `/${x}`).join('');
  const report = await apiGet(`/classes/${klass.id}/report${path}`);
  // Kindergarten has no number scores yet: its sheets list the subjects of the level, empty.
  if (!report.subjects.length) {
    report.subjects = (await apiGet('/places')).filter((p) => p.level_id === klass.level_id && p.track_id === klass.track_id)
      .map((p) => ({ id: p.subject_id, name_km: p.subject_km, name_en: p.subject_en, max_score: 10, hours: 0, hours_of: p.subject_id }));
  }
  const scores = new Map(report.scores.map((s) => [`${s.student_id}|${s.subject_id}`, s]));
  const scoreOf = (student, subject) => scores.get(`${student.id}|${subject.id}`);
  const onTen = (student, subject) => {
    const s = scoreOf(student, subject);
    return s?.status === 'scored' ? s.score * 10 / subject.max_score : 0;
  };
  return {
    ...report,
    scoreOf,
    onTen,
    cell(student, subject, tag = 'td') {
      const s = scoreOf(student, subject);
      if (!s) return el(tag, {}, '');
      if (s.status !== 'scored') return low(el(tag, { class: 'word' }, t(`score_${s.status}`)), s.status === 'absent');
      return low(el(tag, {}, num(s.score.toFixed(2))), onTen(student, subject) < report.rules.pass_mark);
    },
    total: (student) => (report.subjects.some((x) => scoreOf(student, x))
      ? num(report.subjects.reduce((sum, x) => sum + onTen(student, x), 0).toFixed(2)) : ''),
    more: (student) => byId(report.students, student.id),
    days: (student) => report.attendance.find((a) => a.student_id === student.id) ?? { late: 0, permission: 0, absent: 0 },
  };
}

const subjectName = (s) => (s.max_score === 10 ? nameOf(s) : `${nameOf(s)} (${num(s.max_score)})`);
const draftMark = (status) => status === 'draft' && el('p', { class: 'draft' }, t('draft_paper'));
// Points of 20 and points of 10 cannot simply be added.
const totalHint = (report) => report.scores.length > 0 && report.subjects.some((s) => s.max_score !== 10) && el('p', { class: 'small' }, t('total_hint'));

// One landscape list for the class, in the layout the school uses. subjectCell(student, subject)
// replaces the scores of a monthly test, and gives a semester or year its subjects.
function listPage({ period, status, students, parts, ends, subjectCell }, report) {
  const isMonth = period.kind === 'month';
  const draw = subjectCell ? (s, x) => el('td', {}, subjectCell(s, x)) : report.cell;
  const hasSubjects = isMonth || subjectCell;
  const groups = loads(report.subjects);
  const side = (label) => el('th', { class: 'upright' }, el('span', {}, label));
  return el('section', { class: 'paper list' },
    letterhead(),
    el('header', {}, el('p', { class: 'box' }, `${t('class')} ${report.class_name}`),
      el('h1', {}, `${t('score_list')} ${period.label}`), draftMark(status) || el('p', {})),
    el('p', { class: 'center' }, `${levelOf(report)}, ${t('year')} ${num(report.year_name)}`, report.teacher_name && `, ${t('homeroom')} ${report.teacher_name}`),
    el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, t('number')), side(t('student_code')), el('th', { class: 'name' }, t('full_name')), side(t('sex')),
        hasSubjects && report.subjects.map((s) => side(isMonth ? subjectName(s) : nameOf(s))),
        isMonth ? side(t('total_score')) : parts.map(([label]) => side(label)),
        ends.map(([label]) => side(label)), side(t('days_absent')), el('th', { class: 'other' }, t('other'))),
      hasSubjects && el('tr', { class: 'load' }, el('th', { colspan: 4, class: 'name' }, t('load')),
        groups.map((g) => el('th', { colspan: g.subjects.length }, num(g.hours))), isMonth && el('th', {}, hoursOf(groups)), el('th', { colspan: (isMonth ? 0 : parts.length) + ends.length + 2 }))),
      el('tbody', {}, students.map((s, i) => el('tr', {},
        el('td', {}, num(i + 1)), el('td', {}, s.student_code), el('td', { class: 'name' }, nameOf(s)), el('td', {}, sexOf(report.more(s))),
        hasSubjects && report.subjects.map((x) => draw(s, x)),
        isMonth ? el('td', {}, report.total(s)) : parts.map(([, show]) => el('td', {}, show(s))),
        ends.map(([, show]) => el('td', { class: 'end' }, show(s))),
        el('td', {}, num(report.days(s).absent + report.days(s).permission)), el('td', {}))))),
    isMonth && totalHint(report));
}

// One portrait page for one student.
function cardPage({ period, status, students, parts, ends }, report, s) {
  const more = report.more(s) ?? {};
  const days = report.days(s);
  const facts = (rows, kind = null) => el('dl', { class: kind }, rows.filter(Boolean).map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, value))));
  const withScores = period.kind !== 'year';
  const groups = loads(report.subjects);
  // "2 / 10": the place among the students who have one.
  const rank = (draw) => {
    const hasOne = (x) => !draw(x).classList.contains('none');
    return hasOne(s) ? el('span', {}, draw(s), ` / ${num(students.filter(hasOne).length)}`) : draw(s);
  };
  return el('section', { class: 'paper card' },
    letterhead(true) || dots(t('school')),
    el('h1', {}, t('report_card')),
    el('p', { class: 'center' }, `${period.label}, ${t('year')} ${num(report.year_name)}`),
    draftMark(status),
    facts([
      [t('name_km'), s.full_name_km], [t('name_latin'), more.latin ?? '–'],
      [t('student_code'), s.student_code], [t('sex'), sexOf(more)],
      [t('birth_date'), more.birth_date ? day(more.birth_date) : '–'], [t('class'), report.class_name],
      [t('level'), levelOf(report)],
      [t('homeroom'), report.teacher_name ?? '–'],
    ]),
    withScores && el('h2', {}, t(period.kind === 'semester' ? 'semester_exam' : 'scores')),
    withScores && el('table', {},
      el('thead', {}, el('tr', {}, ['number', 'subject', 'load', 'max_score', 'score'].map((k) => el('th', { class: k === 'subject' ? 'name' : null }, t(k))))),
      el('tbody', {}, groups.flatMap((g) => g.subjects.map((x, i) => el('tr', {},
        el('td', {}, num(report.subjects.indexOf(x) + 1)), el('td', { class: 'name' }, nameOf(x)),
        i === 0 && el('td', { rowspan: g.subjects.length }, num(g.hours)), el('td', {}, num(x.max_score)), report.cell(s, x))))),
      el('tfoot', {}, el('tr', {}, el('th', { colspan: 2, class: 'name' }, t('total_score')), el('th', {}, hoursOf(groups)), el('th', {}, num(report.subjects.length * 10)), el('th', {}, report.total(s))))),
    withScores && totalHint(report),
    el('h2', {}, t('results')),
    facts([...parts, ...ends].map(([label, draw]) => [label, label === t('rank') ? rank(draw) : draw(s)]), 'three'),
    el('h2', {}, t('attendance')),
    facts(['permission', 'absent', 'late'].map((k) => [t(`att_${k}`), `${num(days[k])} ${t('days')}`]), 'three'),
    dots(t('teacher_comment')), dots(''),
    el('div', { class: 'signs' }, ['parents', 'homeroom', 'principal'].map((k) => el('p', {}, t(k), k === 'principal' && school.principal_name && el('span', {}, school.principal_name)))));
}

// kind: 'list' for the class, 'cards' for the students in "only".
export async function print(kind, list, only) {
  const [report] = await Promise.all([fetchReport(list.klass, list.period), loadSchool()]);
  const pages = kind === 'list' ? [listPage(list, report)] : only.map((s) => cardPage(list, report, s));
  const who = kind === 'cards' && only.length === 1 ? ` ${only[0].student_code}` : '';
  await toPaper(pages, `${t(kind === 'list' ? 'score_list' : 'report_card')} ${report.class_name} ${list.period.label}${who}`);
}

// A plain table of a class for one period, on a portrait page. heads: [label, isName];
// rows: lists of cells.
export const printTable = (title, klass, period, status, heads, rows) => toPaper(() => [el('section', { class: 'paper places' },
  letterhead(),
  el('h1', {}, `${title} ${period.label}`),
  el('p', { class: 'center' }, `${t('class')} ${klass.name}, ${t('year')} ${num(klass.year_name)}`),
  draftMark(status),
  el('table', {},
    el('thead', {}, el('tr', {}, heads.map(([label, isName]) => el('th', { class: isName ? 'name' : null }, label)))),
    el('tbody', {}, rows.map((cells) => el('tr', {}, cells.map((cell, i) => el('td', { class: heads[i][1] ? 'name' : null }, cell)))))))],
`${title} ${klass.name} ${period.label}`);

// The scores of one student for a month, semester or year, on one portrait page each.
// sheets: see studentSheet() in month-scores.js; every text is ready.
const scorePage = ({ klass, period, student, level, status, subjects, facts }) => el('section', { class: 'paper card score-page' },
  letterhead(true) || dots(t('school')),
  el('h1', {}, t('student_scores')),
  el('p', { class: 'center' }, `${period.label}, ${t('year')} ${num(klass.year_name)}`),
  draftMark(status),
  el('dl', {}, [[t('full_name'), nameOf(student)], [t('student_code'), student.student_code], [t('sex'), sexOf(student)], [t('class'), klass.name], [t('level'), level]]
    .map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, value)))),
  el('table', {},
    el('thead', {}, el('tr', {}, ['number', 'subject', 'max_score', 'score', 'grade', 'subject_rank'].map((k) => el('th', { class: k === 'subject' ? 'name' : null }, t(k))))),
    el('tbody', {}, subjects.map((x, i) => el('tr', {}, el('td', {}, num(i + 1)), el('td', { class: 'name' }, x.name),
      el('td', {}, x.max), el('td', { class: x.kind }, x.score), el('td', {}, x.grade), el('td', {}, x.rank))))),
  el('dl', { class: 'sums' }, facts.map(([name, value]) => el('div', {}, el('dt', {}, name), el('dd', {}, value)))),
  el('div', { class: 'signs' }, ['parents', 'homeroom', 'principal'].map((k) => el('p', {}, t(k), k === 'principal' && school.principal_name && el('span', {}, school.principal_name)))));
export const printStudentScores = (sheets, name) => toPaper(() => sheets.map(scorePage), `${t('student_scores')} ${name}`);

// --- Follow-up book -------------------------------------------------------------
// In the layout of the school: one month on each portrait sheet, each score written
// under its word. Months without scores stay empty, to fill in by hand.

// The bands of the grading rules, each [word, from, to].
function wordsOf({ word_good: good, word_fairly_good: fairly, word_medium: medium }) {
  const under = (from) => Number((from - 0.01).toFixed(2));
  return [['good', good, 10], ['fairly_good', fairly, under(good)], ['medium', medium, under(fairly)], ['weak', 0, under(medium)]];
}
// A value on a dotted line, or the empty line to write on.
const fill = (value) => el('b', { class: 'fill' }, value || '\u00a0');
const dateLine = () => el('p', { class: 'line date' }, t('date_day'), fill(), t('date_month'), fill(), t('date_year'), fill());
const colon = () => (app.lang === 'km' ? '៖' : ':');
const wordOf = (words, points) => words.find(([, from]) => points >= from)[0]; // points rounded to 2 decimals

// The test months of each semester, or all its months while none are chosen.
function bookMonths(klass, period) {
  return klass.terms.filter((x) => !period.term_id || x.id === period.term_id).flatMap((x) => {
    let months = x.test_months;
    if (!months.length) {
      const [from, to] = [x.start_date, x.end_date].map((d) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1);
      months = Array.from({ length: to - from + 1 }, (_, i) => ((from + i) % 12) + 1);
    }
    return months.filter((m) => !period.month || m === period.month).map((month) => ({ term_id: x.id, month }));
  });
}

function bookMonth({ month, term_id: term, report }, data, s) {
  const words = wordsOf(report.rules);
  const line = data.lines.find((l) => l.kind === 'month' && l.term_id === term && l.month === month && l.student_id === s.id);
  const locked = data.periods.some((p) => p.kind === 'month' && p.term_id === term && p.month === month);
  const days = report.attendance.find((a) => a.student_id === s.id);
  const scoreCells = (x) => {
    const score = report.scoreOf(s, x);
    if (!score) return words.map(() => el('td'));
    if (score.status !== 'scored') return [el('td', { colspan: 4 }, t(`score_${score.status}`))];
    const word = wordOf(words, Number(report.onTen(s, x).toFixed(2)));
    return words.map(([key]) => el('td', { class: key === word && key === 'weak' ? 'low' : null }, key === word ? num(score.score.toFixed(2)) : ''));
  };
  return el('section', { class: 'paper book month' },
    el('p', { class: 'owner' }, `${t('full_name')}${colon()} `, el('b', {}, nameOf(s)), `  ${t('student_code')}${colon()} ${s.student_code}  ${t('class')}${colon()} ${report.class_name}  ${t('year')} ${num(report.year_name)}`),
    el('h1', {}, `${t('month_study_results')} ${t(`month_${month}`)}`, !locked && report.subjects.some((x) => report.scoreOf(s, x)) && el('small', {}, ` (${t('draft_paper')})`)),
    el('table', { style: `--rows: ${report.subjects.length}` },
      el('thead', {}, el('tr', {}, el('th', { rowspan: 2, class: 'subject' }, t('subject')), el('th', { colspan: 4 }, t('grade_word')), el('th', { rowspan: 2, class: 'help' }, t('to_strengthen'))),
        el('tr', {}, words.map(([key, from, to]) => el('th', {}, t(`word_${key}`), el('small', {}, `${t('points_from')} ${num(from)}-${num(to)}`))))),
      el('tbody', {}, report.subjects.map((x) => el('tr', {}, el('th', {}, subjectName(x)), scoreCells(x), el('td'))))),
    el('p', { class: 'line' }, `${t('average')}${colon()}`, fill(line?.average && num(line.average)), `${t('class_rank')}${colon()}`, fill(line?.rank && num(line.rank)),
      `${t('grade_word')}${colon()}`, fill(line?.average && t(`word_${wordOf(words, Number(line.average))}`))),
    el('p', { class: 'line' }, `${t('absences')} ${t('with_permission')}`, fill(days && num(days.permission)), `${t('times')} ${t('without_permission')}`, fill(days && num(days.absent)), t('times')),
    el('p', { class: 'line' }, `${t('discipline')}${colon()}`, fill()),
    el('div', { class: 'dates' }, dateLine(), dateLine()),
    el('div', { class: 'seen' }, el('p', {}, t('seen_and_agreed'), el('strong', {}, t('school_principal'))), el('p', {}, t('parents_opinion')), el('p', {}, el('strong', {}, t('class_teacher')))));
}

export async function printBook(klass, period, data, only) {
  const months = await Promise.all(bookMonths(klass, period).map(async (m) => ({ ...m, report: await fetchReport(klass, m) })));
  const pages = only.flatMap((s) => months.map((m) => bookMonth(m, data, s)));
  await toPaper(pages, `${t('follow_up_book')} ${klass.name}${only.length === 1 ? ` ${only[0].student_code}` : ''}`);
}

// --- Student record book ----------------------------------------------------------
// One landscape sheet for each student and year, in the layout of the school. The
// decisions (going up, praise, opinions) are written by hand.

// 1, 2, 2, 4 among the students of the class, only when everybody has a score or is exempt.
function subjectRank(report, active, s, subject) {
  const all = active.map((id) => ({ id, score: report.scoreOf({ id }, subject) }));
  const mine = report.scoreOf(s, subject);
  const isOut = (score) => score.status === 'exempt' || (score.status === 'absent' && !report.rules.absent_counts);
  if (!mine || isOut(mine) || all.some((x) => !x.score)) return '';
  const points = (id) => report.onTen({ id }, subject);
  return num(1 + all.filter((x) => !isOut(x.score) && points(x.id) > points(s.id)).length);
}

function recordPage(klass, data, reports, count, s) {
  const { terms } = klass;
  const [{ subjects, year_name: year, class_name: name }] = reports;
  const line = (kind, term = null) => data.lines.find((l) => l.kind === kind && l.term_id === term && l.student_id === s.id);
  const isDraft = (kind, term = null) => line(kind, term)?.average && !data.periods.some((p) => p.kind === kind && p.term_id === term) && el('small', {}, ` (${t('draft')})`);
  const pair = (l) => [el('td', {}, l?.average ? num(l.average) : ''), el('td', {}, l?.rank ? num(l.rank) : '')];
  const active = terms.map((x) => data.lines.filter((l) => l.kind === 'exam' && l.term_id === x.id).map((l) => l.student_id));
  const days = reports.map((r) => r.attendance.find((a) => a.student_id === s.id));
  const sum = days.reduce((n, d) => n + (d ? d.permission + d.absent : 0), 0);
  const yearLine = line('year');
  const row = (label, cells) => el('tr', {}, el('th', { class: 'name' }, label), cells);
  const heading = (letter, key) => el('h2', {}, `${t(`part_${letter}`)}- ${t(key)}`);
  const lines = (n) => Array.from({ length: n }, () => el('p', { class: 'line' }, fill()));
  const sign = (key) => [dateLine(), el('p', { class: 'signer' }, t(key))];
  return el('section', { class: 'paper list book record' }, el('div', { class: 'two' },
    el('div', {},
      el('p', { class: 'line' }, `${t('full_name')}${colon()}`, fill(nameOf(s)), t('class'), fill(name), t('student_count'), fill(num(count)), app.lang === 'km' && t('person')),
      el('div', { class: 'frame-box' },
        heading(1, 'semester_exam_results'),
        el('table', { style: `--rows: ${subjects.length}` },
          el('thead', {}, el('tr', {}, el('th', { rowspan: 2, class: 'subject' }, t('subject')), terms.map((x) => el('th', { colspan: 2 }, t(`semester_${x.semester}`), isDraft('semester', x.id)))),
            el('tr', {}, terms.flatMap(() => [el('th', {}, t('score')), el('th', {}, t('class_rank'))]))),
          el('tbody', {},
            subjects.map((x) => row(subjectName(x), reports.flatMap((r, i) => [r.cell(s, x), el('td', {}, subjectRank(r, active[i], s, x))]))),
            row(t('total_score'), reports.flatMap((r) => [el('td', {}, r.total(s)), el('td')])),
            row(t('average'), terms.flatMap((x) => pair(line('exam', x.id)))),
            row(t('average_of_months'), terms.flatMap((x) => pair(line('monthly', x.id)))),
            row(t('average_of_semester'), terms.flatMap((x) => pair(line('semester', x.id)))))),
        el('p', { class: 'line year' }, `${t('year_end_result')}${colon()}`, fill(yearLine?.average && [num(yearLine.average), yearLine.rank && `${t('class_rank')} ${num(yearLine.rank)}`].filter(Boolean).join(' - ')), isDraft('year')),
        heading(2, 'absent_count'),
        el('table', { class: 'absent' },
          el('thead', {}, el('tr', {}, terms.map((x) => el('th', { colspan: 2 }, t(`semester_${x.semester}`))), el('th', { rowspan: 2 }, t('total'))),
            el('tr', {}, terms.flatMap(() => [el('th', {}, t('with_permission')), el('th', {}, t('without_permission'))]))),
          el('tbody', {}, el('tr', {}, days.flatMap((d) => [el('td', {}, d ? num(d.permission) : ''), el('td', {}, d ? num(d.absent) : '')]), el('td', {}, days.some(Boolean) ? num(sum) : '')))))),
    el('div', {},
      el('p', { class: 'line' }, t('school'), fill(schoolName()), t('year'), fill(num(year))),
      el('div', { class: 'frame-box' },
        el('div', { class: 'part' }, heading(3, 'study_evaluation'),
          el('div', { class: 'three-cols' }, [...terms.map((x) => t(`semester_${x.semester}`)), t('whole_year')].map((label) => el('div', {}, el('p', { class: 'mid' }, label), lines(3))))),
        el('div', { class: 'part' }, heading(4, 'year_decision'),
          el('p', { class: 'line' }, t('goes_up_to'), fill()),
          el('p', { class: 'line' }, `${t('must_retake')}${colon()}`, fill()), lines(1),
          el('p', { class: 'line' }, t('goes_up_to'), fill(), t('repeats_grade'), fill())),
        el('div', { class: 'part praise' }, heading(5, 'praise_and_improve'),
          el('div', { class: 'halves' }, el('p', { class: 'mid' }, t('praise')), el('p', { class: 'mid' }, t('improve'))), sign('class_teacher')),
        el('div', { class: 'part' }, heading(6, 'principal_opinion'), lines(2), sign('school_principal'))))));
}

export async function printRecord(klass, data, only) {
  const [reports] = await Promise.all([Promise.all(klass.terms.map((x) => fetchReport(klass, { term_id: x.id }))), loadSchool()]);
  const count = new Set(data.lines.filter((l) => l.kind === 'exam').map((l) => l.student_id)).size || data.students.length;
  await toPaper(only.map((s) => recordPage(klass, data, reports, count, s)), `${t('record_book')} ${klass.name}${only.length === 1 ? ` ${only[0].student_code}` : ''}`);
}

// The load of each level in one year, every level on a sheet of its own. Subjects are
// in the order of their hours. places: [{ stage, label, rows: [{ name, hours }] }]
export const printLoads = (yearName, places) => toPaper(() => places.map((p) => el('section', { class: 'paper loads' },
  letterhead(),
  el('h1', {}, t('load_table')),
  el('p', { class: 'center level' }, p.label),
  el('p', { class: 'center' }, `${nameOf(p.stage)}, ${t('year')} ${num(yearName)}`),
  el('table', {},
    el('thead', {}, el('tr', {}, el('th', {}, t('number')), el('th', { class: 'name' }, t('subject')), el('th', {}, t('hours_short')))),
    el('tbody', {}, p.rows.map((r, i) => el('tr', {}, el('td', {}, num(i + 1)), el('td', { class: 'name' }, r.name), el('td', {}, num(r.hours))))),
    el('tfoot', {}, el('tr', {}, el('th', { colspan: 2, class: 'name' }, t('total')), el('th', {}, num(p.rows.reduce((sum, r) => sum + r.hours, 0)))))),
  el('p', { class: 'small' }, t('load_note')))),
[t('load_table'), places.length === 1 && places[0].label, yearName].filter(Boolean).join(' '));

// The student list of each class, in the layout of the school. groups: [{ name, year, students }]
export const printRoster = (groups) => toPaper(() => groups.map((g) => el('section', { class: 'paper list students' },
  letterhead(),
  el('h1', {}, `${t('student_list')} ${g.name}`),
  el('p', { class: 'center' }, `${t('year')} ${num(g.year)}`),
  rosterTable(g.students))), `${t('student_list')} ${groups.map((g) => g.name).join(' ')}`.slice(0, 100));

// One week on a landscape sheet.
export const printWeek = (title, under, table) => toPaper(() => [el('section', { class: 'paper list week-paper' },
  letterhead(),
  el('h1', {}, title), el('p', { class: 'center' }, under), table)], title);

// Shows the pages only on paper, and opens the print window. pages: the pages, or a
// function that draws them when the school's name is there.
async function toPaper(pages, fileName) {
  if (typeof pages === 'function') {
    await loadSchool().catch(() => {}); // without an answer, the page only misses its top line
    pages = pages();
  }
  document.getElementById('print')?.remove();
  const paper = el('div', { id: 'print' }, pages);
  document.body.append(paper);
  // Hidden text does not load its fonts by itself.
  await Promise.all(['400 16px Moul', '400 16px "Noto Sans Khmer"', '700 16px "Noto Sans Khmer"'].map((f) => document.fonts.load(f, 'ក A')));
  // The browser offers the page title as the file name.
  const title = document.title;
  document.title = fileName.replace(/[\\/:*?"<>|]/g, '-');
  window.addEventListener('afterprint', () => { document.title = title; paper.remove(); }, { once: true });
  window.print();
}
