// follow-ups-i18n.js
import { bootI18n } from './i18n-core.js';
import en from './locales/en/follow-ups.js';
import zhTW from './locales/zh-TW/follow-ups.js';

bootI18n({ en, "zh-TW": zhTW });

export { i18nReady, t, currentLanguage, applyI18n, setLanguage } from './i18n-core.js';
