// The details on the school's student list, in the order of its columns.
// Used by the form, the list, the CSV import and the API. Data only.
// label: a key of src/i18n. title: the heading in the CSV template.
const place = (kind, words) => ['village', 'commune', 'district', 'province'].map((label, i) => (
  { name: `${kind}_${label}`, label, title: `${['ភូមិ', 'ឃុំ', 'ស្រុក', 'ខេត្ត'][i]}${words}` }));

export const DETAIL_GROUPS = [
  { label: 'birth_place', fields: place('birth', 'កំណើត') },
  { label: 'father', fields: [{ name: 'father_name', label: 'full_name', title: 'ឈ្មោះឪពុក' }, { name: 'father_job', label: 'job', title: 'មុខរបរឪពុក' }] },
  { label: 'mother', fields: [{ name: 'mother_name', label: 'full_name', title: 'ឈ្មោះម្ដាយ' }, { name: 'mother_job', label: 'job', title: 'មុខរបរម្ដាយ' }] },
  { label: 'home_place', name: 'home', fields: place('home', 'បច្ចុប្បន្ន') },
  { fields: [
    { name: 'came_from', label: 'came_from', title: 'សិស្សមកពី' },
    { name: 'lep', label: 'lep', title: 'រៀន LEP' },
    { name: 'joined_on', label: 'joined_on', title: 'កាលបរិច្ឆេទចូលរៀន', type: 'date' },
    { name: 'left_on', label: 'left_on', title: 'កាលបរិច្ឆេទផ្អាក/ឈប់', type: 'date' },
    { name: 'guardian_phone', label: 'guardian_phone', title: 'លេខទូរស័ព្ទអាណាព្យាបាល', type: 'tel' },
    { name: 'remarks', label: 'remarks', title: 'លក្ខណៈពិសេសឬអាកប្បកិរិយាសិស្ស', type: 'textarea', max: 500 },
  ] },
];
export const DETAILS = DETAIL_GROUPS.flatMap((g) => g.fields);

// One or more numbers, such as "012 345 678 / 098 765 432".
export const isPhone = (value) => /^[\d+() /.,-]{8,60}$/.test(value) && value.replace(/\D/g, '').length >= 8;
