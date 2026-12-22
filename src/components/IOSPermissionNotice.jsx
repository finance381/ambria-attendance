import { useState, useEffect } from 'react'
import { useLanguage } from '../lib/i18n'
import { IS_IOS, IS_STANDALONE } from '../lib/platform'
import MiniIcon from './MiniIcon'

var DISMISS_KEY = 'ios-perm-notice-dismissed-v1'

// iOS doesn't persist camera/location permission the way Android or a plain
// Safari tab does for a Home Screen web app (WebKit bug 327237) — each
// relaunch after the app has been closed/backgrounded re-prompts for both.
// Nothing in JS can remove that prompt, so this just explains it once rather
// than leaving it looking like a bug.
export default function IOSPermissionNotice() {
  var [visible, setVisible] = useState(false)
  var { t } = useLanguage()

  useEffect(function () {
    if (!IS_IOS || !IS_STANDALONE) return
    if (localStorage.getItem(DISMISS_KEY)) return
    setVisible(true)
  }, [])

  function dismiss() {
    setVisible(false)
    localStorage.setItem(DISMISS_KEY, '1')
  }

  if (!visible) return null

  return (
    <div className="neu rounded-2xl px-4 py-3.5 mb-4">
      <div className="flex items-start justify-between gap-3 mb-1.5">
        <p className="text-sm font-semibold text-slate-800">{t('ios_perm_title')}</p>
        <button onClick={dismiss} aria-label={t('ios_perm_dismiss')}
          className="text-[11px] text-slate-500 hover:text-slate-700 transition-colors px-1 pt-0.5 shrink-0">
          <MiniIcon name="x" className="w-4 h-4" />
        </button>
      </div>
      <p className="text-[11px] text-slate-500 leading-relaxed mb-2.5">{t('ios_perm_desc')}</p>
      <div className="neu-inset rounded-xl px-3 py-2.5 mb-2.5">
        <p className="text-xs text-slate-600 leading-relaxed">{t('ios_perm_tip')}</p>
      </div>
      <button onClick={dismiss}
        className="w-full py-2 text-xs font-semibold text-slate-700 neu-press rounded-xl">
        {t('ios_perm_dismiss')}
      </button>
    </div>
  )
}
