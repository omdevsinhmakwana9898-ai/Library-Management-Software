/**
 * After admission, claim already-uploaded files for the new student once the
 * student row has been accepted by the sync queue (or after a wait timeout).
 * Never throws; failed files are returned for a Retry UI.
 */
export async function linkAdmissionDocuments({
  files,
  studentId,
  waitForSaved,
  update,
  attempts = 3,
  delayMs = 800,
} = {}) {
  const linked = [];
  const failed = [];
  const list = Array.isArray(files) ? files : [];

  try {
    if (typeof waitForSaved === 'function') {
      await waitForSaved(studentId);
    }
  } catch {
    // still try linking
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  for (const file of list) {
    const key = file?.storageKey;
    if (!key) {
      failed.push(file);
      continue;
    }
    let ok = false;
    for (let i = 0; i < attempts; i += 1) {
      try {
        await update(key, { studentId });
        ok = true;
        break;
      } catch {
        if (i < attempts - 1) await sleep(delayMs);
      }
    }
    if (ok) linked.push(key);
    else failed.push(file);
  }

  return { linked, failed };
}
