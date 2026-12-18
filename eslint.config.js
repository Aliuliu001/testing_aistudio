import firebaseRulesPlugin from '@firebase/eslint-plugin-security-rules';

export default [
  {
    ignores: ['dist/**/*', 'node_modules/**/*', 'lib/**/*', 'public/**/*', 'exports/**/*'],
  },
  firebaseRulesPlugin.configs['flat/recommended'],
];
