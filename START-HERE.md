# ចាប់ផ្ដើមនៅទីនេះ

1. ពន្លា zip រួចបើក folder `school-learning-app` ក្នុង VS Code (File > Open Folder)
2. ដំឡើង extension **Claude Code** ហើយ login
3. បើក Claude Code ក្នុង folder នេះ រួចវាយ៖

   ```text
   Read BUILD-APP.md and do Phase 1 only. Stop when the checks pass.
   ```

4. សាកល្បងតាម "Check" របស់ phase នោះ មុនបន្ត phase បន្ទាប់

## File ក្នុង folder

| File | សម្រាប់ |
|---|---|
| `BUILD-APP.md` | ផែនការសំខាន់ |
| `CLAUDE.md` | ច្បាប់ project ដែល Claude Code អានដោយស្វ័យប្រវត្តិ និងបញ្ជី 7 module |
| `docs/` | PDF កម្មវិធីសិក្សា និងបញ្ជីពិន្ទុ |
| `.env.example` | គំរូ setting របស់ Supabase |
| `.gitignore` | ការពារកុំឲ្យ `.env` ឡើង GitHub |

កុំដាក់ `sb_secret_` key ក្នុងកូដ frontend ហើយកុំប្រើទិន្នន័យសិស្សពិតពេលសាកល្បង។
