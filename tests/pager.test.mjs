// Long lists are shown in pages; the search looks through the whole list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { useFakePage } from './helpers/page.mjs';

const fake = useFakePage();
const { pageNumbers } = await import('../src/ui/pager.js');
const { register } = await import('../src/ui/register.js');
const { drawStudents } = await import('../src/shared/roster.js');

const students = Array.from({ length: 60 }, (_, i) => ({ id: i, student_code: `T-${String(i + 1).padStart(2, '0')}`, full_name_km: 'ក' }));
function list(scope, rows = students) {
  const left = fake.node('div');
  drawStudents(left, { title: 'x', students: rows, withFamily: true, scope, search: { value: '', onChange() {} }, tools: [], empty: '', onPick() {} });
  const find = (ok) => fake.all(left).filter(ok);
  return {
    shown: () => find((n) => n.tag === 'tr' && n.children[0]?.className === 'number' && !n.hidden).map((n) => `${n.children[0].textContent} ${n.children[1].textContent}`),
    press: (text) => find((n) => n.tag === 'button' && n.textContent === text)[0].events.click(),
    type: (value) => find((n) => n.props.type === 'search')[0].fire('input', value),
    size: (value) => find((n) => n.tag === 'select')[0].fire('change', value),
    hasPager: () => find((n) => n.className === 'pager' && !n.hidden).length === 1,
  };
}

test('the page numbers keep the first, the last and the neighbours', () => {
  assert.deepEqual([pageNumbers(1, 1), pageNumbers(1, 3), pageNumbers(5, 9), pageNumbers(9, 9)], [[1], [1, 2, 3], [1, 0, 4, 5, 6, 0, 9], [1, 0, 8, 9]]);
});

test('the student list: pages, numbers that go on, search and filter', () => {
  let page = list('all');
  assert.deepEqual([page.shown().length, page.shown()[0], page.shown().at(-1)], [25, '០១ T-01', '២៥ T-25']);
  page.press('page_next');
  assert.equal(page.shown()[0], '២៦ T-26');
  page.press('៣');
  assert.deepEqual([page.shown().length, page.shown().at(-1)], [10, '៦០ T-60']);
  page = list('all'); // drawn again, after a save
  assert.equal(page.shown()[0], '៥១ T-51');
  page.type('T-0'); // finds rows of another page, from 01
  assert.deepEqual([page.shown().length, page.shown()[0], page.hasPager()], [9, '០១ T-01', false]);
  page.type('');
  page.press('៣');
  assert.equal(list('class 2').shown()[0], '០១ T-01', 'another class starts at page 1');
  list('all').press('៣');
  assert.equal(list('all', students.slice(0, 30)).shown().length, 5, 'fewer rows: the last page there is');
});

test('more rows on a page', () => {
  const page = list('size');
  page.press('page_next');
  page.size('50');
  assert.deepEqual([page.shown().length, page.shown()[0]], [50, '០១ T-01']);
  page.size('25');
});

test('a register shows the page of the open row, and has pages only with a search box', () => {
  const items = (selected) => students.map((s) => ({ title: s.student_code, selected: s.id === selected }));
  const shown = (nodes) => nodes.filter((n) => n?.tag).flatMap(fake.all).filter((n) => n.tag === 'li' && !n.hidden).map((n) => n.textContent);
  const search = { value: '', onChange() {} };
  assert.equal(shown(register({ title: 'a', items: items(), search }))[0], 'T-01');
  assert.equal(shown(register({ title: 'a', items: items(40), search }))[0], 'T-26');
  assert.equal(shown(register({ title: 'b', items: items() })).length, 60);
});
