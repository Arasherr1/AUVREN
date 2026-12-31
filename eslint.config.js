import globals from 'globals'
import js from '@eslint/js'
import ts from 'typescript-eslint'
import reactHooks from 'eslint-plugin-react-hooks'
export default ts.config(
  {
    ignores: [
      'dist-telegram/**',
      'tgcloud/lib/auvren.js',
      'dist/**',
      'node_modules/**',
      '.wrangler/**',
      'test-results/**',
      'playwright-report/**',
    ],
  },
  js.configs.recommended,
  { files: ['scripts/*.mjs'], languageOptions: { globals: globals.node } },
  ...ts.configs.recommended,
  {
    files: ['src/**/*.ts*'],
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
)
