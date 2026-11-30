/**
 * Issue #3: admission/student documents are grouped by document type and each
 * group keeps an additive `files[]` list. Legacy records (one file described by
 * top-level storageKey/fileName fields) are still read correctly, and the first
 * file is mirrored to those old fields when saving so older screens keep working.
 */

const META_FIELDS = ['storageKey', 'fileName', 'fileType', 'fileSize', 'uploadedAt', 'status'];

export const docGroupKey = (doc) => String(doc?.docTypeId || doc?.name || doc?.docType || 'Document').trim().toLowerCase();

export function fileFromLegacy(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const storageKey = doc.storageKey || doc.fileKey || null;
  if (!storageKey && !doc.fileName) return null;
  return {
    id: doc.fileId || storageKey || `${doc.name || 'doc'}_${doc.fileName || 'file'}`,
    storageKey,
    fileName: doc.fileName || doc.name || 'Document',
    fileType: doc.fileType || doc.type || '',
    fileSize: doc.fileSize ?? doc.size ?? null,
    uploadedAt: doc.uploadedAt || null,
    status: doc.status || 'Submitted',
  };
}

export function normalizeDocGroup(doc) {
  if (!doc) return null;
  if (typeof doc === 'string') {
    return { name: doc, docTypeId: doc, files: [] };
  }
  const name = doc.name || doc.docType || 'Document';
  const docTypeId = doc.docTypeId || doc.typeId || name;
  let files = Array.isArray(doc.files) ? doc.files.filter(Boolean).map((f, i) => ({
    ...f,
    id: f.id || f.storageKey || `${docTypeId}_${i}`,
    storageKey: f.storageKey || f.id || null,
    fileName: f.fileName || f.name || 'Document',
    fileType: f.fileType || f.type || '',
    fileSize: f.fileSize ?? f.size ?? null,
  })) : [];
  // A row may have both `files[]` and an older top-level file. Keep the older
  // file too unless it is the same physical file, so migration never loses one.
  const legacy = fileFromLegacy(doc);
  if (legacy) {
    const seenKeys = new Set(files.map((f) => f.storageKey || f.id).filter(Boolean));
    const sameFile = legacy.storageKey
      ? seenKeys.has(legacy.storageKey)
      : files.some((f) => f.fileName === legacy.fileName && (f.fileSize ?? null) === (legacy.fileSize ?? null));
    if (!sameFile) files = [...files, legacy];
  }
  return { ...doc, name, docTypeId, files };
}

const lower = (v) => String(v ?? '').trim().toLowerCase();
const groupAliases = (group) => [...new Set([group?.name, group?.docTypeId, group?.typeId].map(lower).filter(Boolean))];
const groupMatches = (group, docKey) => groupAliases(group).includes(lower(docKey));

/**
 * Merge legacy per-file doc rows into one group per document type, preserving order.
 * Rows match when either their stable id or their display name agrees, so a legacy
 * `name` row still joins a newer `docTypeId` row (and vice versa).
 */
export function groupStudentDocuments(docs) {
  const groups = [];
  const byAlias = new Map();
  for (const raw of Array.isArray(docs) ? docs : []) {
    const group = normalizeDocGroup(raw);
    if (!group) continue;
    const existing = groupAliases(group).map((key) => byAlias.get(key)).find(Boolean);
    if (!existing) {
      groups.push(group);
      for (const key of groupAliases(group)) byAlias.set(key, group);
      continue;
    }
    // Same type: append files instead of replacing siblings.
    const seen = new Set(existing.files.map((f) => f.id || f.storageKey).filter(Boolean));
    for (const f of group.files) {
      const fid = f.id || f.storageKey;
      if (!fid || !seen.has(fid)) { existing.files.push(f); if (fid) seen.add(fid); }
    }
    if (!existing.name && group.name) existing.name = group.name;
    // Prefer a real id over the old "id was the display name" convention so
    // later calls by either the name or the id still find the same type.
    if (group.docTypeId && group.docTypeId !== group.name && (!existing.docTypeId || existing.docTypeId === existing.name)) {
      existing.docTypeId = group.docTypeId;
    }
    if (!existing.docTypeId && group.docTypeId) existing.docTypeId = group.docTypeId;
    for (const field of META_FIELDS) if (existing[field] == null && group[field] != null) existing[field] = group[field];
    for (const key of [...groupAliases(existing), ...groupAliases(group)]) byAlias.set(key, existing);
  }
  return groups;
}

/** Idempotent legacy -> `files[]` migration. Existing groups are returned unchanged apart from merging. */
export const migrateLegacyDocuments = (docs) => groupStudentDocuments(docs);

/** Mirror the first file to the legacy top-level fields while keeping files[]. */
export function withLegacyMirror(group) {
  const first = group?.files?.[0];
  if (!first) return { ...group, files: group?.files || [] };
  return {
    ...group,
    files: group.files,
    storageKey: first.storageKey || null,
    fileName: first.fileName || first.name || null,
    fileType: first.fileType || first.type || '',
    fileSize: first.fileSize ?? first.size ?? null,
    uploadedAt: first.uploadedAt || null,
    status: first.status || group.status || 'Submitted',
  };
}

export function findDocumentGroup(docs, docKey) {
  return groupStudentDocuments(docs).find((g) => groupMatches(g, docKey)) || null;
}

/** Append files to a document type without touching any other file/type. */
export function addFilesToDocuments(docs, { name, docTypeId, files = [] }) {
  const groups = groupStudentDocuments(docs);
  const wanted = docTypeId || name || 'Document';
  let group = groups.find((g) => groupMatches(g, wanted) || (name && groupMatches(g, name)));
  if (!group) {
    group = { name: name || docTypeId || 'Document', docTypeId: docTypeId || name || 'Document', files: [] };
    groups.push(group);
  }
  // Record a real stable id when the existing group only knew the display name.
  if (docTypeId && docTypeId !== group.docTypeId && (!group.docTypeId || group.docTypeId === group.name || group.docTypeId === name)) {
    group.docTypeId = docTypeId;
  }
  group.files = [...group.files, ...files];
  return groups.map((g) => (g === group ? withLegacyMirror(g) : withLegacyMirror(g)));
}

/** Replace exactly one file inside one type; sibling files and other types are untouched. */
export function replaceDocumentFile(docs, docKey, fileId, nextFile) {
  const targetId = String(fileId || '');
  return groupStudentDocuments(docs).map((group) => {
    if (!groupMatches(group, docKey)) return withLegacyMirror(group);
    return withLegacyMirror({
      ...group,
      files: group.files.map((f) => (String(f.id || f.storageKey) === targetId ? { ...nextFile } : f)),
    });
  });
}

/** Remove exactly one file; the group is dropped only when it has no files left. */
export function removeDocumentFile(docs, docKey, fileId) {
  const targetId = String(fileId || '');
  return groupStudentDocuments(docs)
    .map((group) => {
      if (!groupMatches(group, docKey)) return withLegacyMirror(group);
      return withLegacyMirror({ ...group, files: group.files.filter((f) => String(f.id || f.storageKey) !== targetId) });
    })
    .filter((group) => group.files.length > 0);
}

/** Rename only the document-type label, never files. */
export function renameDocumentGroup(docs, docKey, name) {
  return groupStudentDocuments(docs).map((group) => (
    groupMatches(group, docKey) ? withLegacyMirror({ ...group, name: name || group.name }) : withLegacyMirror(group)
  ));
}

export function allDocumentFiles(docs) {
  return groupStudentDocuments(docs).flatMap((g) => g.files.map((f) => ({ ...f, name: g.name, docTypeId: g.docTypeId })));
}

const OTHER_NAMES = new Set(['other document', 'other documents', 'other']);
const OTHER_IDS = new Set(['doc-other', 'other']);
const OTHER_FALLBACK = { id: 'doc-other', name: 'Other Document', requirement: 'Not Required', active: true };

/** True for the shared "Other Document" type, matched by name or id. */
export function isOtherDocumentType(typeOrName) {
  if (typeOrName == null) return false;
  if (typeof typeOrName === 'string') {
    const v = lower(typeOrName);
    return OTHER_NAMES.has(v) || OTHER_IDS.has(v);
  }
  const name = lower(typeOrName.name || typeOrName.docType);
  const id = lower(typeOrName.id || typeOrName.docTypeId || typeOrName.typeId);
  return OTHER_NAMES.has(name) || OTHER_IDS.has(id);
}

/** Requirement label, defaulting to Required when missing. */
export function documentRequirementOf(type) {
  return String(type?.requirement || 'Required').trim();
}

/** "Required at Admission" — Other Document is never treated as required. */
export function isRequiredDocumentType(type) {
  return documentRequirementOf(type) === 'Required' && !isOtherDocumentType(type);
}

/** Configured as "Can Be Submitted Later". */
export function isLaterDocumentType(type) {
  return documentRequirementOf(type) === 'Can Be Submitted Later' && !isOtherDocumentType(type);
}

function typeAliases(type) {
  return [...new Set([type?.name, type?.id, type?.docTypeId, type?.typeId].map(lower).filter(Boolean))];
}

/** True when the student already has at least one file for this document type. */
export function documentTypeIsSubmitted(type, docs) {
  if (!type) return false;
  const aliases = new Set(typeAliases(type));
  return groupStudentDocuments(docs).some((group) => (
    (group.files || []).length > 0 && groupAliases(group).some((alias) => aliases.has(alias))
  ));
}

/** Configured library document types, falling back to allowedDocuments names. */
export function configuredDocumentTypes(settings) {
  if (Array.isArray(settings?.documentTypes) && settings.documentTypes.length > 0) {
    return settings.documentTypes;
  }
  const names = Array.isArray(settings?.allowedDocuments) ? settings.allowedDocuments : [];
  return names.map((name) => ({
    id: name,
    name,
    requirement: isOtherDocumentType(name) ? 'Not Required' : 'Required',
    active: true,
  }));
}

/**
 * Document types shown on the admission form and the student detail page.
 * Active Required types first, then active Can Be Submitted Later types,
 * then Other Document. Optional ("Not Required") types are never listed
 * as their own types, even if a file was already uploaded.
 * `purpose` is accepted for callers but does not change the type list.
 */
export function visibleDocumentTypes(settings, submittedDocs = [], { purpose: _purpose } = {}) {
  const configured = configuredDocumentTypes(settings);
  const visible = [];
  const seen = new Set();

  const push = (type) => {
    if (!type) return;
    const keys = typeAliases(type);
    if (keys.some((key) => seen.has(key))) return;
    for (const key of keys) seen.add(key);
    visible.push(type);
  };

  const required = [];
  const later = [];

  for (const type of configured) {
    if (isOtherDocumentType(type)) continue;
    if (type.active === false) continue;
    if (isRequiredDocumentType(type)) required.push(type);
    else if (isLaterDocumentType(type)) later.push(type);
  }

  for (const type of required) push(type);
  for (const type of later) push(type);
  push(configured.find(isOtherDocumentType) || OTHER_FALLBACK);

  return visible;
}

/**
 * Uploaded groups that must not appear as their own types (optional /
 * not-required, inactive, or unconfigured). Shown inside the Other Document
 * area, labelled with the original type name, so existing files stay viewable.
 * Other Document's own files are not included — they already belong there.
 */
export function otherDocumentAreaGroups(settings, submittedDocs = []) {
  const configured = configuredDocumentTypes(settings);
  const visibleKeys = new Set(
    visibleDocumentTypes(settings, submittedDocs).flatMap((type) => typeAliases(type)),
  );
  return groupStudentDocuments(submittedDocs).filter((group) => (
    (group.files || []).length > 0
    && !isOtherDocumentType(group)
    && !groupAliases(group).some((alias) => visibleKeys.has(alias))
  )).map((group) => {
    const aliases = new Set(groupAliases(group));
    const configuredType = configured.find((type) => typeAliases(type).some((alias) => aliases.has(alias)));
    return configuredType?.name && configuredType.name !== group.name
      ? { ...group, name: configuredType.name }
      : group;
  });
}
