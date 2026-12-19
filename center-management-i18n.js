// center-management-i18n.js
import { bootI18n } from './i18n-core.js';
import en from './locales/en/center-management.js';
import zhTW from './locales/zh-TW/center-management.js';

bootI18n({ en, 'zh-TW': zhTW });

export { i18nReady, t, currentLanguage, applyI18n, setLanguage } from './i18n-core.js';
