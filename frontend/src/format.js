// 'YYYY-MM-DD HH:MM' -> Date (local time)
export const parseSlot = (value) => new Date(value.replace(' ', 'T'))

export const formatDay = (value) =>
  parseSlot(value).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })

export const formatTime = (value) =>
  parseSlot(value).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })

export const formatDateTime = (value) => `${formatDay(value)}, ${formatTime(value)}`
