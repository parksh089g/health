// 서비스 워커에 더해지는 휴식 끝 알림 처리(vite.config.ts의 workbox.importScripts로 들어간다).
// 서버(worker/push.ts)가 보낸 푸시를 받아 알림을 띄우고, 알림을 누르면 앱을 앞으로 가져온다.
self.addEventListener('push', (event) => {
  let data = {}
  try {
    data = event.data ? event.data.json() : {}
  } catch {
    data = {}
  }
  const title = typeof data.title === 'string' ? data.title : '휴식 끝'
  const body = typeof data.body === 'string' ? data.body : '다음 세트를 시작하세요'
  event.waitUntil(
    self.registration.showNotification(title, {
      body,
      // 같은 자리에 하나만 남기고, 새로 오면 다시 울린다.
      tag: 'rest-timer',
      renotify: true,
      icon: 'pwa-192.png',
      badge: 'pwa-192.png',
      vibrate: [200, 100, 200],
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const open = list.find((c) => 'focus' in c)
      return open ? open.focus() : self.clients.openWindow('./')
    }),
  )
})
