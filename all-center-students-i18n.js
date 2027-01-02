// all-center-students-i18n.js
import { bootI18n } from './i18n-core.js';
import en from './locales/en/all-center-students.js';
import zhTW from './locales/zh-TW/all-center-students.js';

bootI18n({ en, 'zh-TW': zhTW });

export { i18nReady, t, currentLanguage, applyI18n } from './i18n-core.js';
