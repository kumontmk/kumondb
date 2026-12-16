// todo-i18n.js
import { bootI18n } from './i18n-core.js';
import en from './locales/en/todo.js';
import zhTW from './locales/zh-TW/todo.js';

// This page has no visible language switch — it follows the site's saved language.
// Provide an inert binding target so i18n-core can initialise without a header control.
if (!document.querySelector('.language-switch')) {
  const bound = document.createElement('select');
  bound.className = 'language-switch';
  bound.hidden = true;
  bound.tabIndex = -1;
  bound.setAttribute('aria-hidden', 'true');
  bound.innerHTML = '<option value="en">English</option><option value="zh-TW">繁體中文</option>';
  document.body.appendChild(bound);
}

bootI18n({ en, "zh-TW": zhTW });
export { i18nReady, t, currentLanguage, applyI18n } from './i18n-core.js';