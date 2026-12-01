import dotenv from 'dotenv';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  generateSupabaseUpsertSql,
  mapFirestoreCollectionsToSupabase,
  type FirestoreCollectionsDataset,
  type SupabaseTableBatch,
} from '../src/services/supabaseMapper.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

interface CliOptions {
  dryRun: boolean;
  filePath?: string;
  sqlOutPath?: string;
  chunkSize: number;
}

function parseCliArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    dryRun: false,
    chunkSize: 200,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      opts.dryRun = true;
    } else if (arg === '--file' && argv[i + 1]) {
      opts.filePath = path.resolve(process.cwd(), argv[++i]);
    } else if (arg === '--sql-out' && argv[i + 1]) {
      opts.sqlOutPath = path.resolve(process.cwd(), argv[++i]);
    } else if (arg === '--chunk-size' && argv[i + 1]) {
      const n = Number(argv[++i]);
      if (Number.isFinite(n) && n >= 1 && n <= 1000) {
        opts.chunkSize = Math.floor(n);
      }
    }
  }
  return opts;
}

function decodeFirestoreValue(val: unknown): unknown {
  if (!val || typeof val !== 'object') return val;
  const v = val as Record<string, unknown>;
  if ('nullValue' in v) return null;
  if ('booleanValue' in v) return Boolean(v.booleanValue);
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return Number(v.doubleValue);
  if ('timestampValue' in v) return String(v.timestampValue);
  if ('stringValue' in v) return String(v.stringValue);
  if ('arrayValue' in v) {
    const arr = (v.arrayValue as { values?: unknown[] } | undefined)?.values || [];
    return arr.map(decodeFirestoreValue);
  }
  if ('mapValue' in v) {
    const fields = (v.mapValue as { fields?: Record<string, unknown> } | undefined)?.fields || {};
    const out: Record<string, unknown> = {};
    for (const [k, fv] of Object.entries(fields)) {
      out[k] = decodeFirestoreValue(fv);
    }
    return out;
  }
  return val;
}

function decodeFirestoreDoc(doc: { name: string; fields?: Record<string, unknown> }): Record<string, unknown> {
  const id = doc.name.split('/').pop() || '';
  const out: Record<string, unknown> = { id };
  if (doc.fields) {
    for (const [k, v] of Object.entries(doc.fields)) {
      out[k] = decodeFirestoreValue(v);
    }
  }
  return out;
}

async function fetchFirestoreCollection(
  projectId: string,
  databaseId: string,
  collectionName: string,
  idToken?: string
): Promise<Record<string, unknown>[]> {
  const docs: Record<string, unknown>[] = [];
  let pageToken = '';

  do {
    const qs = new URLSearchParams({ pageSize: '300' });
    if (pageToken) qs.set('pageToken', pageToken);
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      projectId
    )}/databases/${encodeURIComponent(databaseId)}/documents/${encodeURIComponent(
      collectionName
    )}?${qs.toString()}`;

    const headers: Record<string, string> = {};
    if (idToken) {
      headers.Authorization = `Bearer ${idToken}`;
    }

    const res = await fetch(url, { headers });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      throw new Error(
        `Firestore REST read failed for '${collectionName}' (HTTP ${res.status}): ${errBody.slice(0, 300)}`
      );
    }
    const payload = (await res.json()) as {
      documents?: Array<{ name: string; fields?: Record<string, unknown> }>;
      nextPageToken?: string;
    };
    for (const doc of payload.documents || []) {
      docs.push(decodeFirestoreDoc(doc));
    }
    pageToken = payload.nextPageToken || '';
  } while (pageToken);

  return docs;
}

async function loadDatasetFromFirestoreRest(): Promise<FirestoreCollectionsDataset> {
  const configPath = path.join(ROOT_DIR, 'firebase-applet-config.json');
  if (!fs.existsSync(configPath)) {
    throw new Error('firebase-applet-config.json not found. Pass --file <export.json> instead.');
  }
  const fbConfig = JSON.parse(fs.readFileSync(configPath, 'utf8')) as {
    projectId: string;
    firestoreDatabaseId?: string;
  };
  const databaseId = fbConfig.firestoreDatabaseId || '(default)';
  const idToken = process.env.FIREBASE_ID_TOKEN?.trim();

  const collections = [
    'users',
    'timetableEntries',
    'announcements',
    'assignments',
    'exams',
    'campusEvents',
    'leaveRequests',
    'helpTickets',
    'attendanceRecords',
    'campusModules',
    'campusSettings',
  ] as const;

  const dataset: FirestoreCollectionsDataset = {};
  for (const col of collections) {
    try {
      const docs = await fetchFirestoreCollection(fbConfig.projectId, databaseId, col, idToken);
      if (col === 'users') {
        dataset.users = docs.map((d) => ({ ...d, uid: String(d.uid || d.id) })) as FirestoreCollectionsDataset['users'];
      } else {
        (dataset as Record<string, unknown>)[col] = docs;
      }
      console.log(`[Firestore] Loaded ${docs.length} document(s) from '${col}'.`);
    } catch (err) {
      console.warn(
        `[Firestore] Skipped '${col}': ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  return dataset;
}

function isValidSupabaseUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host.startsWith('10.') ||
      host.startsWith('192.168.') ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

async function upsertBatchToSupabase(
  supabaseUrl: string,
  serviceRoleKey: string,
  batch: SupabaseTableBatch,
  chunkSize: number
): Promise<number> {
  if (batch.rows.length === 0) return 0;
  let pushed = 0;

  for (let i = 0; i < batch.rows.length; i += chunkSize) {
    const slice = batch.rows.slice(i, i + chunkSize);
    const endpoint = `${supabaseUrl.replace(/\/$/, '')}/rest/v1/${batch.table}?on_conflict=${batch.conflictKey}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        apikey: serviceRoleKey,
        Authorization: `Bearer ${serviceRoleKey}`,
        'Content-Type': 'application/json',
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: JSON.stringify(slice),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(
        `Supabase upsert failed on '${batch.table}' (HTTP ${res.status}): ${text.slice(0, 400)}`
      );
    }
    pushed += slice.length;
  }

  return pushed;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  console.log('=== Firestore -> Supabase One-Way Migration ===');

  let dataset: FirestoreCollectionsDataset;
  if (opts.filePath) {
    if (!fs.existsSync(opts.filePath)) {
      throw new Error(`Snapshot file not found: ${opts.filePath}`);
    }
    const raw = JSON.parse(fs.readFileSync(opts.filePath, 'utf8')) as Record<string, unknown>;
    dataset = {
      users: (raw.users as FirestoreCollectionsDataset['users']) || [],
      userPrivateProfiles:
        (raw.userPrivateProfiles as FirestoreCollectionsDataset['userPrivateProfiles']) || [],
      timetableEntries:
        (raw.timetableEntries as FirestoreCollectionsDataset['timetableEntries']) ||
        (raw.timetable as FirestoreCollectionsDataset['timetableEntries']) ||
        [],
      announcements: (raw.announcements as FirestoreCollectionsDataset['announcements']) || [],
      assignments: (raw.assignments as FirestoreCollectionsDataset['assignments']) || [],
      exams: (raw.exams as FirestoreCollectionsDataset['exams']) || [],
      campusEvents:
        (raw.campusEvents as FirestoreCollectionsDataset['campusEvents']) ||
        (raw.events as FirestoreCollectionsDataset['campusEvents']) ||
        [],
      leaveRequests: (raw.leaveRequests as FirestoreCollectionsDataset['leaveRequests']) || [],
      helpTickets: (raw.helpTickets as FirestoreCollectionsDataset['helpTickets']) || [],
      attendanceRecords:
        (raw.attendanceRecords as FirestoreCollectionsDataset['attendanceRecords']) || [],
      campusModules: (raw.campusModules as FirestoreCollectionsDataset['campusModules']) || [],
      campusSettings:
        (raw.campusSettings as FirestoreCollectionsDataset['campusSettings']) ||
        (raw.campusConfig ? [raw.campusConfig as NonNullable<FirestoreCollectionsDataset['campusSettings']>[number]] : []),
    };
    console.log(`[Source] Loaded snapshot file: ${opts.filePath}`);
  } else {
    dataset = await loadDatasetFromFirestoreRest();
  }

  const mapped = mapFirestoreCollectionsToSupabase(dataset);
  console.log(`[Mapper] Mapped ${mapped.totalRecords} total record(s) across 12 tables:`);
  for (const batch of mapped.batches) {
    if (batch.rows.length > 0) {
      console.log(`  - ${batch.table}: ${batch.rows.length} row(s)`);
    }
  }

  if (opts.sqlOutPath) {
    const sqlText = generateSupabaseUpsertSql(dataset);
    fs.mkdirSync(path.dirname(opts.sqlOutPath), { recursive: true });
    fs.writeFileSync(opts.sqlOutPath, sqlText, 'utf8');
    console.log(`[SQL] Generated idempotent upsert migration at: ${opts.sqlOutPath}`);
  }

  if (opts.dryRun) {
    console.log('[Dry Run] Skipping live HTTP push to Supabase.');
    return;
  }

  const supabaseUrl = process.env.SUPABASE_URL?.trim() || '';
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!isValidSupabaseUrl(supabaseUrl) || !serviceRoleKey) {
    throw new Error(
      'Missing or invalid SUPABASE_URL (HTTPS required) or SUPABASE_SERVICE_ROLE_KEY in environment (.env). ' +
        'Run with --dry-run or --sql-out <file.sql> to generate SQL offline.'
    );
  }

  let totalPushed = 0;
  for (const batch of mapped.batches) {
    if (batch.rows.length === 0) continue;
    const count = await upsertBatchToSupabase(supabaseUrl, serviceRoleKey, batch, opts.chunkSize);
    totalPushed += count;
    console.log(`[Supabase] Upserted ${count} row(s) into public.${batch.table}`);
  }

  console.log(`=== Migration complete: pushed ${totalPushed} relational rows to Supabase ===`);
}

main().catch((err) => {
  console.error('[Migration Error]', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
