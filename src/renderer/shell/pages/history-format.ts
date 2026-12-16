/**
 * A saved time as the person's own locale writes it: a medium date and a short time. A date is data,
 * not copy, so the format is not a COPY string. An invalid date gives an empty string.
 */
export function formatSavedAt(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}
