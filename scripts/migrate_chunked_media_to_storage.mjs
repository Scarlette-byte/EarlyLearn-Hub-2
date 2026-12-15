/**
 * Migrates legacy [MEDIA_CHUNK] rows from `public.materials` into Supabase Storage
 * (`teacher-materials` bucket) and rewrites any matching `sbchunk://<key>` `content_url`
 * references to `storage://teacher-materials/<path>`.
 * Dry-run by default; pass `--apply` to upload & update `materials` (pass `--delete-chunks`
 * with `--apply` to also delete migrated `[MEDIA_CHUNK]` rows).
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/migrate_chunked_media_to_storage.mjs [--apply] [--delete-chunks]
 */
import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const APPLY = process.argv.includes('--apply');
const DELETE_CHUNKS = process.argv.includes('--delete-chunks');

if (!SUPABASE_URL || !SERVICE_KEY) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const supabase = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const { data: rows, error } = await supabase
  .from('materials')
  .select('id, title, content_url, content_text, description, created_by, teacher_id')
  .ilike('title', '[MEDIA_CHUNK]%')
  .order('title', { ascending: true });

if (error) {
  console.error('Failed to query legacy [MEDIA_CHUNK] rows:', error.message);
  process.exit(1);
}

// Group chunks by `[MEDIA_CHUNK]::<key>::<index>`
const groups = new Map();
for (const row of rows || []) {
  const parts = String(row.title || '').split('::');
  const key = parts[1] || row.id;
  const idx = Number.parseInt(parts[2] || '0', 10) || 0;
  if (!groups.has(key)) groups.set(key, []);
  groups.get(key).push({ ...row, chunkIndex: idx });
}

console.log(
  `Found ${rows?.length || 0} [MEDIA_CHUNK] rows across ${groups.size} file(s). Mode: ${APPLY ? 'APPLY' : 'DRY-RUN'}`
);

function guessMime(key) {
  const lower = String(key).toLowerCase();
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.pdf')) return 'application/pdf';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  return 'application/octet-stream';
}

for (const [key, chunkRows] of groups.entries()) {
  chunkRows.sort((a, b) => a.chunkIndex - b.chunkIndex);
  const first = chunkRows[0];
  const ownerId = first.teacher_id || first.created_by || 'legacy';
  const safeName = key.replace(/[^a-zA-Z0-9._-]/g, '_');
  const objectPath = `${ownerId}/migrated/${safeName}`;
  const storageRef = `storage://teacher-materials/${objectPath}`;
  const combinedText = chunkRows.map((r) => String(r.content_text ?? r.description ?? '')).join('');
  const base64Payload = combinedText.includes(';base64,')
    ? combinedText.split(';base64,').slice(1).join(';base64,')
    : combinedText;

  const sbUrl = `sbchunk://${key}`;
  const { data: linkedMats } = await supabase
    .from('materials')
    .select('id, title, content_url, file_url')
    .or(`content_url.eq.${sbUrl},file_url.eq.${sbUrl}`);

  if (!APPLY) {
    console.log(
      `[DRY-RUN] ${key} (${chunkRows.length} chunks, ${base64Payload.length} b64 chars) -> ${storageRef}; linked materials: ${linkedMats?.length || 0}`
    );
    continue;
  }

  if (!linkedMats || linkedMats.length === 0) {
    console.log(`[SKIP-ORPHAN] ${key} has no referencing sbchunk:// material row.`);
  } else {
    const buffer = Buffer.from(base64Payload, 'base64');
    const mime = guessMime(key);
    const { error: upErr } = await supabase.storage
      .from('teacher-materials')
      .upload(objectPath, buffer, { contentType: mime, upsert: true });

    if (upErr) {
      console.error(`[ERROR] upload ${key}: ${upErr.message}`);
      continue;
    }

    for (const mat of linkedMats) {
      const { error: updErr } = await supabase
        .from('materials')
        .update({
          content_url: storageRef,
          file_url: storageRef,
          mime_type: mime,
          file_size_bytes: buffer.length,
        })
        .eq('id', mat.id);
      if (updErr) {
        console.error(`[ERROR] update material ${mat.id}: ${updErr.message}`);
      } else {
        console.log(`[MIGRATED] material ${mat.id} ("${mat.title}") -> ${storageRef}`);
      }
    }
  }

  if (DELETE_CHUNKS) {
    const chunkIds = chunkRows.map((c) => c.id);
    const { error: delErr } = await supabase.from('materials').delete().in('id', chunkIds);
    if (delErr) {
      console.error(`[ERROR] delete chunks for ${key}: ${delErr.message}`);
    } else {
      console.log(`[DELETED] ${chunkIds.length} [MEDIA_CHUNK] row(s) for ${key}`);
    }
  }
}
