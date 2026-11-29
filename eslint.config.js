import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

export default defineConfig(
  { ignores: ['release/**', 'dist-game/**', 'dist/**', 'node_modules/**', 'public/**', 'docs/**', 'asset-pipeline/blender/**', 'asset-pipeline/.work/**', 'test-results/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  // Plain Node scripts (e.g. runner/lib/util.mjs).
  { files: ['**/*.{js,mjs}'], languageOptions: { globals: { ...globals.node } } },
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser, ...globals.node } },
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
    },
  },
  {
    files: ['src/**/*.tsx', 'src/app/**/*.ts'],
    plugins: { 'react-hooks': reactHooks },
    rules: { ...reactHooks.configs.recommended.rules },
  },
  {
    // PERF8 (SPEC §45.8): no whole-document or entity-map selectors (they re-render on every change, one per frame
    // while dragging). Select by id, a string key (src/app/docKeys.ts) or useDocShallow.
    files: ['src/**/*.tsx'],
    rules: {
      'no-restricted-syntax': ['warn',
        {
          selector: "CallExpression[callee.name='useDoc'] > ArrowFunctionExpression > MemberExpression.body[object.type='Identifier'][property.name='doc']",
          message: 'useDoc((s) => s.doc) re-renders on every document change: select what you read (PERF8).',
        },
        {
          selector: "CallExpression[callee.name='useDoc'] > ArrowFunctionExpression > MemberExpression.body[property.name='entities'][object.property.name='doc']",
          message: 'useDoc((s) => s.doc.entities) re-renders on every entity change: select by id or a key (PERF8).',
        },
      ],
    },
  },
  {
    // SPEC §4.2: domain folders never import React.
    files: ['src/{character,animation,rooms,interaction,document,assets,import,export,persistence,particles,audio,cameras,stacking,blanket,quality,style,fx}/**/*.ts'],
    rules: {
      'no-restricted-imports': ['error', {
        // zustand/vanilla is React-free and allowed; the React-bound `zustand` entry is not.
        paths: [{ name: 'zustand', message: 'Use zustand/vanilla in domain folders (SPEC §4.2).' }],
        patterns: [{ group: ['react', 'react-dom', '@react-three/*', 'radix-ui', 'lucide-react'], message: 'Domain folders must not import React or UI libraries (SPEC §4.2).' }],
      }],
    },
  },
);
