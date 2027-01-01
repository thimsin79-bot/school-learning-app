// npm run lint: finds unknown and unused names, and imports that break the layers of README.md.
import js from '@eslint/js';
import globals from 'globals';

const layers = (files, closed) => ({
  files,
  rules: {
    'no-restricted-imports': ['error', {
      patterns: [{ group: closed.map((name) => `**/${name}/**`), message: 'This layer may not use that folder. See "Layers" in README.md.' }],
    }],
  },
});

export default [
  { ignores: ['src/vendor/**', 'node_modules/**'] },
  js.configs.recommended,
  {
    files: ['**/*.js', '**/*.mjs'],
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      'no-undef': 'error',
      'no-unused-vars': ['error', { argsIgnorePattern: '^_', ignoreRestSiblings: true, caughtErrors: 'none' }],
      'no-duplicate-imports': 'error',
      'prefer-const': 'error',
      'no-shadow': 'error',
      'preserve-caught-error': 'off', // the cause may hold a database address with its password
      // Limits for new code: split a function before it gets this big.
      complexity: ['error', 22],
      'max-depth': ['error', 5],
      'no-var': 'error',
      eqeqeq: ['error', 'always', { null: 'ignore' }],
    },
  },
  { files: ['src/**'], languageOptions: { globals: globals.browser } },
  { files: ['functions/**', 'scripts/**', '*.js'], languageOptions: { globals: globals.node } },
  { files: ['tests/**'], languageOptions: { globals: { ...globals.node, ...globals.browser } }, rules: { 'no-shadow': 'off' } },
  layers(['src/ui/**'], ['shared', 'pages', 'admin', 'teacher', 'learn']),
  layers(['src/shared/**'], ['pages', 'admin', 'teacher', 'learn']),
  layers(['src/pages/**'], ['admin', 'teacher', 'learn']),
  layers(['src/admin/**'], ['teacher', 'learn']),
  layers(['src/teacher/**'], ['admin', 'learn']),
  layers(['functions/core/**'], ['modules']),
  layers(['src/learn/**'], ['admin', 'teacher', 'pages']),
];
