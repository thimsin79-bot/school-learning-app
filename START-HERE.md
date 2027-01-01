# ចាប់ផ្ដើមនៅទីនេះ

1. បើក folder `school-learning-app` ក្នុង VS Code (File > Open Folder)
2. ដំឡើង **Node.js** និង extension **Claude Code** ហើយ login
3. បើក Terminal ក្នុង folder នេះ រួចវាយ៖

   ```text
   npm install
   npm run dev
   ```

4. បើក link ដែល Terminal បង្ហាញ ដើម្បីមើល app លើកុំព្យូទ័រនេះ (ប្រើ database សាកល្បង មិនប៉ះ live)
5. មុនដាក់ live សូម run `npm run lint` និង `npm test`។ ត្រូវឆ្លងទាំងអស់

## File ក្នុង folder

| File | សម្រាប់ |
|---|---|
| `README.md` | រចនាសម្ព័ន្ធកូដ និងច្បាប់សរសេរកូដថ្មី |
| `docs/CODE-LIBRARY.md` | បញ្ជីមុខងារដែលប្រើឡើងវិញបាន |
| `BUILD-APP.md` | ផែនការសំខាន់ដើម |
| `CLAUDE.md` | ច្បាប់ project ដែល Claude Code អានដោយស្វ័យប្រវត្តិ និងបញ្ជី 7 module |
| `docs/` | PDF កម្មវិធីសិក្សា និងបញ្ជីពិន្ទុ |
| `.env.example` | គំរូ setting របស់ API |
| `.gitignore` | ការពារកុំឲ្យ `.env` ឡើង GitHub |

ផែនការដើមសរសេរថា Supabase ប៉ុន្តែ app ពិតប្រើ **Neon** (database, login, API) និង **Vercel** (ទំព័រ)។

កុំដាក់ password ឬ key ក្នុងកូដ ហើយកុំប្រើទិន្នន័យសិស្សពិតពេលសាកល្បង។
