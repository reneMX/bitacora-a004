import security from "eslint-plugin-security";
import nounsanitized from "eslint-plugin-no-unsanitized";
import globals from "globals";
export default [
  {
    files: ["**/*.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "script", globals: { ...globals.browser, ...globals.serviceworker, DB: "readonly", SyncCore: "readonly", jsQR: "readonly",
      SpreadsheetApp: "readonly", CacheService: "readonly", LockService: "readonly", ContentService: "readonly", Utilities: "readonly" } },
    plugins: { security, "no-unsanitized": nounsanitized },
    rules: {
      ...security.configs.recommended.rules,
      "no-unsanitized/method": "error",
      "no-unsanitized/property": "error",
      "no-eval": "error", "no-implied-eval": "error", "no-new-func": "error", "no-script-url": "error",
      "no-undef": "error"
    }
  }
];
