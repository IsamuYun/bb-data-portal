import type { RecordListing, RecordManual } from "@bb/db";

/**
 * Incremental data package: donors (record + photos + reports + translation) that one installation has and another
 * lacks, as one .tar.gz. Records are matched by source slug + donor ID, files by SHA-256 — never by database IDs,
 * which differ between installations.
 *
 *   manifest.json   what is inside (always the first entry, so a preview reads only the start of the file)
 *   records.jsonl   one PackageRecord per line
 *   media/<sha256>  file bytes, each once
 */
export const PACKAGE_FORMAT = 1;

export type PackageMedia = {
  sha256: string;
  kind: "photo" | "audio" | "doc" | "screenshot";
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  originalUrl: string | null;
  fieldKey: string | null;
  position: number;
  /** Extracted report text (full-text search), so the receiver need not read the PDF again. */
  text: string | null;
  /** File name on the sender, for its extension. */
  fileName: string;
};

export type PackageTranslation = { lang: string; sourceHash: string; data: Record<string, unknown>; model: string | null; pending: boolean };

export type PackageRecord = {
  slug: string;
  externalId: string;
  data: Record<string, unknown>;
  manual: RecordManual;
  looks: number | null;
  delistedAt: string | null;
  sourceUrl: string;
  capturedAt: string;
  listing: RecordListing | null;
  media: PackageMedia[];
  translations: PackageTranslation[];
};

export type PackageManifest = {
  format: number;
  createdAt: string;
  /** How the content was chosen: against the receiver's state, or everything changed since a time. */
  basis: { kind: "remote" } | { kind: "since"; since: string | null };
  records: number;
  bySource: Record<string, number>;
  /** Files whose bytes are in the package (sha256 → size). */
  files: Record<string, number>;
  bytes: number;
};

/** What an installation holds, per donor: enough for the other side to work out what is missing. */
export type RemoteRecordState = { capturedAt: string; sha: string[]; manualKeys: string[]; looks: boolean; langs: string[] };
export type RemoteState = { format: number; generatedAt: string; records: Record<string, RemoteRecordState> };

/** Leading zeros are kept: IDs are matched exactly, as the unique index does. */
export const recordKey = (slug: string, externalId: string) => `${slug}/${externalId}`;
