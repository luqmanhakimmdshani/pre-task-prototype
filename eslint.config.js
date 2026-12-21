// One flat config for every workspace (design §12.4). Sources:
// https://eslint.org/docs/latest/use/configure/configuration-files
// https://typescript-eslint.io/packages/typescript-eslint/
// https://eslint.vuejs.org/user-guide/
import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import eslintConfigPrettier from 'eslint-config-prettier/flat';
import pluginVue from 'eslint-plugin-vue';
import tseslint from 'typescript-eslint';
import vueParser from 'vue-eslint-parser';

export default defineConfig([
  // node_modules/ and .git/ are ignored by default.
  globalIgnores(['**/dist', '**/coverage', 'graft/', '.kiro/'], 'sudu/ignores'),
  js.configs.recommended,
  {
    // Plain Node scripts (scripts/dev.mjs, this file). no-undef stays on for them, so the Node
    // globals they may use are declared here rather than through an extra package.
    name: 'sudu/node-scripts',
    files: ['**/*.js', '**/*.mjs', '**/*.cjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        Buffer: 'readonly',
        URL: 'readonly',
        setTimeout: 'readonly',
        clearTimeout: 'readonly',
        setInterval: 'readonly',
        clearInterval: 'readonly',
      },
    },
  },
  {
    name: 'sudu/typescript',
    files: ['**/*.ts', '**/*.vue'],
    // defineConfig() intersects these files with each extended entry's own files, so the
    // typescript-eslint/eslint-recommended entry, declared for .ts files, skips .vue files.
    extends: [tseslint.configs.strict],
    rules: {
      // Requirement 21.3. strict sets it too; this keeps it if the preset changes.
      '@typescript-eslint/no-explicit-any': 'error',
      // TypeScript reports undefined names itself, so no-undef stays off for .ts and .vue.
      // https://typescript-eslint.io/troubleshooting/faqs/eslint/
      'no-undef': 'off',
    },
  },
  {
    name: 'sudu/vue',
    files: ['**/*.vue'],
    extends: [pluginVue.configs['flat/recommended']],
    // eslint-plugin-vue needs vue-eslint-parser as the parser; it hands <script lang="ts"> to
    // the TypeScript parser named in parserOptions.parser.
    languageOptions: {
      parser: vueParser,
      parserOptions: { parser: tseslint.parser },
    },
    rules: {
      // Requirement 16.11: text from the API is rendered as text, never as HTML.
      'vue/no-v-html': 'error',
    },
  },
  // Last, so it turns off every rule above that would conflict with Prettier.
  eslintConfigPrettier,
]);
