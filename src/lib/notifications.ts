export const NOTIFICATIONS_REFRESH_EVENT = 'aniyaman:notifications-refresh';

export function refreshNotifications(): void {
  window.dispatchEvent(new Event(NOTIFICATIONS_REFRESH_EVENT));
}
