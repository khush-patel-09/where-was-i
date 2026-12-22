export interface Place {
  project: string;
  branch: string;
  note: string;
  savedAt: string;
  source?: 'manual' | 'auto';
  locationKind?: 'cursor' | 'edit';
  location?: { path: string; line: number; character: number };
  changedFiles: string[];
}

export function allowedPath(value: string): boolean {
  const parts = value.replace(/\\/g, '/').split('/');
  return value.length > 0 && !value.startsWith('/') && !value.includes(':') &&
    !parts.some(part => part === '..' || /^(?:\.env(?:\..*)?|\.git|\.ssh|\.aws|node_modules|credentials(?:\..*)?|secrets?(?:\..*)?|id_rsa|id_ed25519)$/i.test(part)) &&
    !/\.(pem|key|p12|pfx)$/i.test(value);
}

export function replacePlace(places: Place[], place: Place): Place[] {
  return [...places.filter(p => p.project !== place.project || p.branch !== place.branch), place];
}

export function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export function shouldShowOnReturn(savedAt: string, lastActive: number | undefined, now: number, breakMinutes: number): boolean {
  const previous = lastActive ?? Date.parse(savedAt);
  return Number.isFinite(previous) && Number.isFinite(breakMinutes) && breakMinutes >= 0 &&
    now >= previous && now - previous >= breakMinutes * 60_000;
}

export function isPlace(value: unknown): value is Place {
  if (!value || typeof value !== 'object') return false;
  const p = value as Place;
  return typeof p.project === 'string' && typeof p.branch === 'string' && typeof p.note === 'string' &&
    typeof p.savedAt === 'string' && Number.isFinite(Date.parse(p.savedAt)) &&
    (p.source === undefined || p.source === 'manual' || p.source === 'auto') &&
    (p.locationKind === undefined || p.locationKind === 'cursor' || p.locationKind === 'edit') &&
    Array.isArray(p.changedFiles) && p.changedFiles.every(f => typeof f === 'string' && allowedPath(f)) &&
    (p.location === undefined || (!!p.location && typeof p.location.path === 'string' && allowedPath(p.location.path) &&
      Number.isSafeInteger(p.location.line) && p.location.line >= 0 &&
      Number.isSafeInteger(p.location.character) && p.location.character >= 0));
}
