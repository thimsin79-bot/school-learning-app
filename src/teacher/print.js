// Report cards, score lists and the load of each level on paper. The browser makes the PDF ("Save as PDF"),
// because it draws Khmer letters correctly.
import { apiGet } from '../api.js';
import { app, byId, day, el, nameOf, num, t } from '../admin/ui.js';
import { rosterTable } from './roster.js';

const dots = (label) => el('p', { class: 'dots' }, el('span', {}, label), el('i', {}));
const sexOf = (s) => (s?.sex ? t(s.sex === 'M' ? 'male' : 'female') : '–');
const low = (node, isLow) => { if (isLow) node.classList.add('low'); return node; }; // below 5 of 10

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
  const scores = new Map(report.scores.map((s) => [`${s.student_id}|${s.subject_id}`, s]));
  const scoreOf = (student, subject) => scores.get(`${student.id}|${subject.id}`);
  const onTen = (student, subject) => {
    const s = scoreOf(student, subject);
    return s?.status === 'scored' ? s.score * 10 / subject.max_score : 0;
  };
  return {
    ...report,
    cell(student, subject, tag = 'td') {
      const s = scoreOf(student, subject);
      if (!s) return el(tag, {}, '');
      if (s.status !== 'scored') return low(el(tag, { class: 'word' }, t(`score_${s.status}`)), s.status === 'absent');
      return low(el(tag, {}, num(s.score.toFixed(2))), onTen(student, subject) < 5);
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

// One landscape list for the class, in the layout the school uses.
function listPage({ period, status, students, parts, ends }, report) {
  const isMonth = period.kind === 'month';
  const groups = loads(report.subjects);
  const side = (label) => el('th', { class: 'side' }, el('span', {}, label));
  return el('section', { class: 'paper list' },
    el('header', {}, el('p', { class: 'box' }, `${t('class')} ${report.class_name}`),
      el('h1', {}, `${t('score_list')} ${period.label}`), draftMark(status) || el('p', {})),
    el('p', { class: 'center' }, `${levelOf(report)}, ${t('year')} ${num(report.year_name)}`, report.teacher_name && `, ${t('homeroom')} ${report.teacher_name}`),
    el('table', {},
      el('thead', {}, el('tr', {}, el('th', {}, t('number')), side(t('student_code')), el('th', { class: 'name' }, t('full_name')), side(t('sex')),
        isMonth ? [...report.subjects.map((s) => side(subjectName(s))), side(t('total_score'))] : parts.map(([label]) => side(label)),
        ends.map(([label]) => side(label)), side(t('days_absent')), el('th', { class: 'other' }, t('other'))),
      isMonth && el('tr', { class: 'load' }, el('th', { colspan: 4, class: 'name' }, t('load')),
        groups.map((g) => el('th', { colspan: g.subjects.length }, num(g.hours))), el('th', {}, hoursOf(groups)), el('th', { colspan: ends.length + 2 }))),
      el('tbody', {}, students.map((s, i) => el('tr', {},
        el('td', {}, num(i + 1)), el('td', {}, s.student_code), el('td', { class: 'name' }, nameOf(s)), el('td', {}, sexOf(report.more(s))),
        isMonth ? [...report.subjects.map((x) => report.cell(s, x)), el('td', {}, report.total(s))] : parts.map(([, draw]) => el('td', {}, draw(s))),
        ends.map(([, draw]) => el('td', { class: 'end' }, draw(s))),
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
    dots(t('school')),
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
    el('div', { class: 'signs' }, ['parents', 'homeroom', 'principal'].map((k) => el('p', {}, t(k)))));
}

// kind: 'list' for the class, 'cards' for the students in "only".
export async function print(kind, list, only) {
  const report = await fetchReport(list.klass, list.period);
  const pages = kind === 'list' ? [listPage(list, report)] : only.map((s) => cardPage(list, report, s));
  const who = kind === 'cards' && only.length === 1 ? ` ${only[0].student_code}` : '';
  await toPaper(pages, `${t(kind === 'list' ? 'score_list' : 'report_card')} ${report.class_name} ${list.period.label}${who}`);
}

// The load of every level in one year, a page for each stage. Each level has its own
// subjects, in the order of their hours.
// places: [{ stage, label, rows: [{ name, hours }] }]
export async function printLoads(yearName, places) {
  const stages = [...new Set(places.map((p) => p.stage))];
  await toPaper(stages.map((stage) => el('section', { class: 'paper loads' },
    el('h1', {}, t('load_table')),
    el('p', { class: 'center' }, `${nameOf(stage)}, ${t('year')} ${num(yearName)}`),
    el('div', { class: 'levels' }, places.filter((p) => p.stage === stage).map((p) => el('table', {},
      el('caption', {}, p.label),
      el('thead', {}, el('tr', {}, el('th', {}, t('number')), el('th', { class: 'name' }, t('subject')), el('th', {}, t('hours_short')))),
      el('tbody', {}, p.rows.map((r, i) => el('tr', {}, el('td', {}, num(i + 1)), el('td', { class: 'name' }, r.name), el('td', {}, num(r.hours))))),
      el('tfoot', {}, el('tr', {}, el('th', { colspan: 2, class: 'name' }, t('total')), el('th', {}, num(p.rows.reduce((sum, r) => sum + r.hours, 0)))))))),
    el('p', { class: 'small' }, t('load_note')))), `${t('load_table')} ${yearName}`);
}

// The student list of each class, in the layout of the school. groups: [{ name, year, students }]
export const printRoster = (groups) => toPaper(groups.map((g) => el('section', { class: 'paper list students' },
  el('h1', {}, `${t('student_list')} ${g.name}`),
  el('p', { class: 'center' }, `${t('year')} ${num(g.year)}`),
  rosterTable(g.students))), `${t('student_list')} ${groups.map((g) => g.name).join(' ')}`.slice(0, 100));

// Shows the pages only on paper, and opens the print window.
async function toPaper(pages, fileName) {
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
