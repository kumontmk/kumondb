// teacher-profiles-i18n.js
import { bootI18n } from './i18n-core.js';
import en from './locales/en/teacher-profiles.js';
import zhTW from './locales/zh-TW/teacher-profiles.js';

bootI18n({ en, 'zh-TW': zhTW });

export { i18nReady, t, currentLanguage, applyI18n } from './i18n-core.js';
