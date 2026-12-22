// iPhone/iPad (iPadOS reports itself as a Mac with touch)
export var IS_IOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)

// "Add to Home Screen" launch. In this mode iOS Safari does not persist
// camera/location permission grants the way it does for a normal Safari tab
// (WebKit bug 327237) — see the shared stream in src/lib/camera.js, which
// exists to work around that.
export var IS_STANDALONE = (typeof window !== 'undefined') && (
  window.navigator.standalone === true ||
  (!!window.matchMedia && window.matchMedia('(display-mode: standalone)').matches)
)
