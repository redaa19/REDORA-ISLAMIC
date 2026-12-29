// Validated JSON backup import/export helpers (local-first, no cloud dependency).

import type { WorkspaceState } from '../types/redora';

export function isValidUuid(id: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
}

export interface BackupPayload {
  version?: number;
  exportedAt?: string;
  workspace?: Partial<WorkspaceState>;
  settings?: Record<string, unknown>;
  adhkarCounts?: Record<string, number>;
  customDhikr?: Array<{ id: string; arabic: string; target: number }>;
  favReciters?: string[];
  recentlyPlayed?: Array<{ reciterId: string; surahNumber: number; timestamp: string }>;
  readingHistory?: Array<{ surahNumber: number; page: number; timestamp: string }>;
  duaFavs?: string[];
  adhkarFavs?: string[];
  islamicLibFavs?: string[];
  notificationPrefs?: Record<string, unknown>;
}

export function parseRedoraBackupJson(
  rawText: string
): { ok: true; data: BackupPayload } | { ok: false; reason: string } {
  try {
    const parsed = JSON.parse(rawText) as BackupPayload;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, reason: 'Invalid JSON object' };
    }
    const hasRecognizedKey = Boolean(
      parsed.workspace ||
        parsed.settings ||
        parsed.customDhikr ||
        parsed.adhkarCounts ||
        parsed.adhkarFavs ||
        parsed.duaFavs ||
        parsed.favReciters ||
        parsed.islamicLibFavs ||
        parsed.recentlyPlayed ||
        parsed.readingHistory ||
        parsed.notificationPrefs
    );
    if (!hasRecognizedKey) {
      return { ok: false, reason: 'Not a recognized REDORA backup file' };
    }
    return { ok: true, data: parsed };
  } catch {
    return { ok: false, reason: 'Unable to parse JSON backup file' };
  }
}
