import { relations, sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Recipe } from "@bb/shared";

const id = () => uuid("id").primaryKey().defaultRandom();
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () =>
  timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date());

export const userRole = pgEnum("user_role", ["admin", "operator", "viewer"]);
export const deviceStatus = pgEnum("device_status", ["active", "paused", "revoked"]);
export const jobStatus = pgEnum("job_status", [
  "pending",
  "leased",
  "running",
  "done",
  "failed",
  "auth_required",
  "skipped",
  "cancelled",
]);
export const runStatus = pgEnum("run_status", ["running", "done", "failed", "auth_required", "skipped"]);
export const mediaKind = pgEnum("media_kind", ["photo", "audio", "doc", "screenshot"]);
export const exportType = pgEnum("export_type", ["xlsx", "pdf"]);
export const exportStatus = pgEnum("export_status", ["pending", "running", "done", "failed"]);

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull(),
  passwordHash: text("password_hash").notNull(),
  role: userRole("role").notNull().default("admin"),
  createdAt: createdAt(),
});

/** A field template tells the UI/exports which columns a platform produces. */
/** How a field is translated: `dict` = fixed vocabulary via the dictionary, `llm` = free text via the model, `none` = kept as is. */
export type TranslateMode = "none" | "dict" | "llm";
/** `json`: structured value (e.g. an array of objects) shown as a small table; never translated, not a list column. */
export type FieldSchema = { key: string; label: string; type: "string" | "number" | "string[]" | "text" | "url" | "json"; translate?: TranslateMode }[];

export const platforms = pgTable("platforms", {
  id: id(),
  slug: text("slug").notNull().unique(),
  name: text("name").notNull(),
  baseUrl: text("base_url").notNull(),
  fieldSchema: jsonb("field_schema").$type<FieldSchema>().notNull().default([]),
  enabled: boolean("enabled").notNull().default(true),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});

export const recipes = pgTable(
  "recipes",
  {
    id: id(),
    platformId: uuid("platform_id").notNull().references(() => platforms.id, { onDelete: "cascade" }),
    version: integer("version").notNull(),
    json: jsonb("json").$type<Recipe>().notNull(),
    isActive: boolean("is_active").notNull().default(false),
    note: text("note"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("recipes_platform_version_uq").on(t.platformId, t.version)],
);

export const devices = pgTable("devices", {
  id: id(),
  name: text("name").notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  status: deviceStatus("status").notNull().default("active"),
  chromeVersion: text("chrome_version"),
  extVersion: text("ext_version"),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  currentJobId: uuid("current_job_id"),
  createdAt: createdAt(),
});

export const pairingCodes = pgTable("pairing_codes", {
  id: id(),
  code: text("code").notNull().unique(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
  usedByDeviceId: uuid("used_by_device_id").references(() => devices.id, { onDelete: "set null" }),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const datasets = pgTable("datasets", {
  id: id(),
  platformId: uuid("platform_id").notNull().references(() => platforms.id, { onDelete: "cascade" }),
  name: text("name").notNull(),
  sourceFile: text("source_file"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
});

export const jobs = pgTable(
  "jobs",
  {
    id: id(),
    datasetId: uuid("dataset_id").references(() => datasets.id, { onDelete: "cascade" }),
    platformId: uuid("platform_id").notNull().references(() => platforms.id, { onDelete: "cascade" }),
    url: text("url").notNull(),
    externalId: text("external_id"),
    /** Columns from the import file that are not the URL/ID (kept as provenance). */
    seed: jsonb("seed").$type<Record<string, unknown>>(),
    status: jobStatus("status").notNull().default("pending"),
    priority: integer("priority").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(3),
    leasedBy: uuid("leased_by").references(() => devices.id, { onDelete: "set null" }),
    leaseUntil: timestamp("lease_until", { withTimezone: true }),
    lastError: text("last_error"),
    /** Recipe dry run from the admin UI: executed like any job, but the result is not stored as a record. */
    dryRun: boolean("dry_run").notNull().default(false),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    index("jobs_status_priority_idx").on(t.status, t.priority, t.createdAt),
    index("jobs_platform_external_idx").on(t.platformId, t.externalId),
  ],
);

export const jobRuns = pgTable("job_runs", {
  id: id(),
  jobId: uuid("job_id").notNull().references(() => jobs.id, { onDelete: "cascade" }),
  deviceId: uuid("device_id").references(() => devices.id, { onDelete: "set null" }),
  recipeVersion: integer("recipe_version"),
  status: runStatus("status").notNull().default("running"),
  error: text("error"),
  output: jsonb("output").$type<Record<string, unknown>>(),
  logs: jsonb("logs").$type<{ t: number; level: string; msg: string }[]>(),
  screenshotPath: text("screenshot_path"),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

/**
 * One captured donor profile. `seq` is the portal's own auto-increment donor number (stable across sources);
 * the data source is `platformId` (e.g. cryobank) and `externalId` is the donor's ID within that source.
 */
/** One carrier row as it is printed (Chinese disease name, optional English name). */
export type ManualCarrier = { gene: string; disease: string; diseaseEn?: string; status?: string };
/** Hand-curated carrier screening: `none` = no carriers found, `carrier` = the listed rows. */
export type ManualCarriers = { kind: "none" | "carrier"; panel: string; items: ManualCarrier[]; updatedAt: string };
export type RecordManual = {
  carriers?: ManualCarriers;
  /** Chinese wording of the profile's 职业 row for this donor, replacing the translated `occupation` (must stay true to the source's occupation / past jobs). */
  occupation?: string;
  /** Chinese title line next to the donor number on the profile, replacing the translated title / occupation. */
  title?: string;
  /** Chinese introduction (paragraphs separated by a blank line) replacing the translated `about` on the profile. */
  about?: string;
  /** Leave the 学历 / 专业 row off this donor's profile. */
  hideEducation?: boolean;
  /** Hand-written family-history lines by relative as the profile names them ("外祖父"), replacing the generated wording. */
  family?: Record<string, string>;
};

/**
 * Carrier screening outcome per record, same rule as the profile export (lib/profile/model.ts): the hand-curated
 * result wins, then the parsed `gtsCarriers` list; a report whose result was not extracted is `pending`.
 */
export const CARRIER_STATUSES = ["none", "carrier", "pending", "untested"] as const;
export type CarrierStatus = (typeof CARRIER_STATUSES)[number];
const carrierStatusSql = sql`case
  when manual ? 'carriers' then
    case when manual->'carriers'->>'kind' = 'none' or coalesce(jsonb_array_length(case when jsonb_typeof(manual->'carriers'->'items') = 'array' then manual->'carriers'->'items' end), 0) = 0 then 'none' else 'carrier' end
  when jsonb_typeof(data->'gtsCarriers') = 'array' then
    case when jsonb_array_length(data->'gtsCarriers') = 0 then 'none' else 'carrier' end
  when coalesce(data->>'gtsPanel', '') <> '' or (jsonb_typeof(data->'geneticTests') = 'array' and jsonb_array_length(data->'geneticTests') > 0) then 'pending'
  else 'untested'
end`;

/**
 * Whether the donor can still be bought, per record: `delisted` = the source page is gone (404 on re-collection; the
 * record is kept, see `delistedAt`), `sold_out` = Purchase vials shows no stock, `available` = at least one vial type
 * in stock, `unknown` = not determinable (no vial data captured yet, or the vial panel is hidden behind a form).
 * `vialStock` is written by the capture normalizer (apps/web/src/lib/cryobank/vials.ts) and by the catalogue sync;
 * older captures fall back to the single `availableVials` value. A donor the last sync no longer found in the
 * catalogue counts as sold out unless its page still shows stock (e.g. a stock panel hidden behind a form).
 */
/**
 * A source sync's view of one donor: `listed` = in the source's public catalogue (with its vial stock), `missing` =
 * no longer in it (a re-collection then decides between sold out and delisted).
 */
export type RecordListing = {
  status: "listed" | "missing";
  syncId: string;
  syncedAt: string;
  distributionType?: string;
  vialQuantity?: number;
  /** The source's own "new donor" flag and first release date. */
  isNew?: boolean;
  firstReleasedDate?: string | null;
};

export const AVAILABILITIES = ["available", "sold_out", "delisted", "unknown"] as const;
export type Availability = (typeof AVAILABILITIES)[number];
const availabilitySql = sql`case
  when delisted_at is not null then 'delisted'
  when data->>'vialStock' = 'in_stock' then 'available'
  when data->>'vialStock' = 'sold_out' then 'sold_out'
  when listing->>'status' = 'missing' then 'sold_out'
  when data->>'vialStock' = 'unknown' then 'unknown'
  when coalesce(data->>'availableVials', '') ~ '[1-9]' then 'available'
  when btrim(coalesce(data->>'availableVials', '')) = '0' then 'sold_out'
  else 'unknown'
end`;

export const records = pgTable(
  "records",
  {
    id: id(),
    seq: integer("seq").notNull().generatedByDefaultAsIdentity(),
    /** Data source the donor comes from. */
    platformId: uuid("platform_id").notNull().references(() => platforms.id, { onDelete: "cascade" }),
    /** The donor's ID inside the source (cryobank donor number for cryobank). */
    externalId: text("external_id").notNull(),
    version: integer("version").notNull().default(1),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    /**
     * Hand-curated corrections (record edit page). Kept out of `data`, which a re-collection replaces and the report
     * parsers rewrite; the profile export prefers these over the parsed values.
     */
    manual: jsonb("manual").$type<RecordManual>().notNull().default({}),
    /** Derived by Postgres from `data` + `manual`, so it stays right whatever writes them. "none" = screened, no carrier found. */
    carrierStatus: text("carrier_status").$type<CarrierStatus>().generatedAlwaysAs(carrierStatusSql).notNull(),
    /** Hand-given looks score (颜值), 1–10; null = not rated. */
    looks: smallint("looks"),
    /** First time a re-collection found the source page gone (404); cleared when a later capture succeeds. */
    delistedAt: timestamp("delisted_at", { withTimezone: true }),
    availability: text("availability").$type<Availability>().generatedAlwaysAs(availabilitySql).notNull(),
    sourceUrl: text("source_url").notNull(),
    jobId: uuid("job_id").references(() => jobs.id, { onDelete: "set null" }),
    capturedAt: timestamp("captured_at", { withTimezone: true }).notNull().defaultNow(),
    /** When the record was first stored (a re-collection keeps it). Newer than the platform's last sync = "New". */
    firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
    /** What the last source sync saw for this donor (see `sync_runs`); null = never synced. */
    listing: jsonb("listing").$type<RecordListing>(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("records_platform_external_uq").on(t.platformId, t.externalId),
    uniqueIndex("records_seq_uq").on(t.seq),
    index("records_carrier_status_idx").on(t.carrierStatus),
    index("records_availability_idx").on(t.availability),
    check("records_looks_range", sql`${t.looks} between 1 and 10`),
  ],
);

export const media = pgTable(
  "media",
  {
    id: id(),
    recordId: uuid("record_id").notNull().references(() => records.id, { onDelete: "cascade" }),
    kind: mediaKind("kind").notNull().default("photo"),
    /** Path relative to MEDIA_DIR. */
    path: text("path").notNull(),
    sha256: text("sha256").notNull(),
    mime: text("mime").notNull(),
    size: integer("size").notNull(),
    width: integer("width"),
    height: integer("height"),
    originalUrl: text("original_url"),
    fieldKey: text("field_key"),
    position: integer("position").notNull().default(0),
    /**
     * Plain text of a report PDF (whitespace collapsed) for full-text search of the reports (lib/media/text.ts):
     * null = not extracted yet, "" = no text layer (scanned) or unreadable.
     */
    text: text("text"),
    createdAt: createdAt(),
  },
  (t) => [
    index("media_sha_idx").on(t.sha256),
    index("media_record_idx").on(t.recordId),
    // Substring search over report text (records list "PDF 报告全文"): trigram index serves ILIKE '%…%'.
    index("media_text_trgm_idx").using("gin", t.text.op("gin_trgm_ops")),
  ],
);

/** Cached machine translation of a record's data (keyed by record + language; sourceHash detects re-captures). */
export const recordTranslations = pgTable(
  "record_translations",
  {
    id: id(),
    recordId: uuid("record_id").notNull().references(() => records.id, { onDelete: "cascade" }),
    lang: text("lang").notNull(),
    sourceHash: text("source_hash").notNull(),
    data: jsonb("data").$type<Record<string, unknown>>().notNull(),
    model: text("model"),
    /** True when some fields are still untranslated (dictionary gaps or no model credentials); retried later. */
    pending: boolean("pending").notNull().default(false),
    createdAt: createdAt(),
  },
  (t) => [uniqueIndex("record_translations_record_lang_uq").on(t.recordId, t.lang)],
);

/**
 * Translation dictionary for fixed vocabularies (colors, ethnicity, education...). `fieldKey` scopes an entry to one
 * field ("English" is 英格兰 as ancestry but 英语 as area of study); an empty fieldKey is a global fallback.
 * `target` null = seen in data but not translated yet.
 */
export const dictionaryEntries = pgTable(
  "dictionary_entries",
  {
    id: id(),
    lang: text("lang").notNull().default("zh"),
    fieldKey: text("field_key").notNull().default(""),
    source: text("source").notNull(),
    target: text("target"),
    /** "seed" | "manual" | "llm" | "scan" */
    origin: text("origin").notNull().default("manual"),
    createdAt: createdAt(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("dictionary_entries_uq").on(t.lang, t.fieldKey, t.source)],
);

/**
 * One run of "同步数据源": the source's public catalogue is compared with the records. New donors get collection jobs,
 * donors that left the catalogue get a re-collection (sold out vs delisted), listed donors get their vial stock.
 */
export const syncRuns = pgTable(
  "sync_runs",
  {
    id: id(),
    platformId: uuid("platform_id").notNull().references(() => platforms.id, { onDelete: "cascade" }),
    /** running | done | failed */
    status: text("status").$type<"running" | "done" | "failed">().notNull().default("running"),
    options: jsonb("options").$type<SyncOptions>().notNull().default({}),
    stats: jsonb("stats").$type<SyncStats>(),
    error: text("error"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [index("sync_runs_platform_started_idx").on(t.platformId, t.startedAt)],
);
/** `limit` caps each kind of change (new jobs, re-checks, stock updates) for a trial run; null = no cap. */
export type SyncOptions = {
  limit?: number | null;
  includeBatch?: boolean;
  /** "latest" = a latest-batch run (collect / re-collect the source's newest donors); absent = a full catalogue sync. */
  kind?: "latest";
};
export type SyncStats = {
  /** Donors in the catalogue (individual sale) / batch-only donors. */
  listed: number;
  batch: number;
  /** Not in the records yet: found / jobs queued (capped by `limit`). */
  newFound: number;
  newQueued: number;
  /** Records no longer in the catalogue: found / re-collections queued / already marked unavailable. */
  missingFound: number;
  missingQueued: number;
  missingKnown: number;
  /** Listed records whose vial stock was written. */
  stockUpdated: number;
  newIds: string[];
  missingIds: string[];
  /** Latest-batch runs: records of the batch queued for a re-collection, and the batch's release date. */
  refreshQueued?: number;
  refreshIds?: string[];
  releasedAt?: string | null;
};

export const exports = pgTable("exports", {
  id: id(),
  type: exportType("type").notNull(),
  platformId: uuid("platform_id").references(() => platforms.id, { onDelete: "set null" }),
  filters: jsonb("filters").$type<Record<string, unknown>>().notNull().default({}),
  status: exportStatus("status").notNull().default("pending"),
  filePath: text("file_path"),
  rowCount: integer("row_count"),
  error: text("error"),
  createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: createdAt(),
  finishedAt: timestamp("finished_at", { withTimezone: true }),
});

export const platformsRelations = relations(platforms, ({ many }) => ({
  recipes: many(recipes),
  jobs: many(jobs),
  records: many(records),
}));
export const recipesRelations = relations(recipes, ({ one }) => ({
  platform: one(platforms, { fields: [recipes.platformId], references: [platforms.id] }),
}));
export const jobsRelations = relations(jobs, ({ one, many }) => ({
  platform: one(platforms, { fields: [jobs.platformId], references: [platforms.id] }),
  dataset: one(datasets, { fields: [jobs.datasetId], references: [datasets.id] }),
  device: one(devices, { fields: [jobs.leasedBy], references: [devices.id] }),
  runs: many(jobRuns),
}));
export const jobRunsRelations = relations(jobRuns, ({ one }) => ({
  job: one(jobs, { fields: [jobRuns.jobId], references: [jobs.id] }),
}));
export const recordsRelations = relations(records, ({ one, many }) => ({
  platform: one(platforms, { fields: [records.platformId], references: [platforms.id] }),
  media: many(media),
}));
export const mediaRelations = relations(media, ({ one }) => ({
  record: one(records, { fields: [media.recordId], references: [records.id] }),
}));

export const now = sql`now()`;
