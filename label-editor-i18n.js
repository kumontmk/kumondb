// label-editor-i18n.js
import { bootI18n } from './i18n-core.js';
import en from './locales/en/label-editor.js';
import zhTW from './locales/zh-TW/label-editor.js';

bootI18n({ en, 'zh-TW': zhTW });

export { i18nReady, t, currentLanguage, applyI18n, setLanguage } from './i18n-core.js';
