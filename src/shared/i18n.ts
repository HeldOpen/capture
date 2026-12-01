/** "de-AT" -> "de": the primary subtag used by the widget catalogs. */
export function primaryLang(lang: string | null | undefined): string {
  return (lang ?? '').trim().toLowerCase().split(/[-_]/)[0] ?? '';
}
