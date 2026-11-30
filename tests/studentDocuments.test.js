import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  groupStudentDocuments, addFilesToDocuments, replaceDocumentFile,
  removeDocumentFile, findDocumentGroup, allDocumentFiles, migrateLegacyDocuments,
  visibleDocumentTypes, isOtherDocumentType, documentTypeIsSubmitted,
  otherDocumentAreaGroups,
} from '../src/utils/studentDocuments.js';
import { findPhotoDoc } from '../src/utils/studentPhoto.js';

const f = (key, name, type = 'image/png') => ({ id: key, storageKey: key, fileName: name, fileType: type, fileSize: 10, uploadedAt: '2026-11-06' });

test('#3: legacy single-file documents still read as a group', () => {
  const docs = [{ name: 'Aadhaar Card', storageKey: 'k1', fileName: 'front.png', fileType: 'image/png' }];
  const groups = groupStudentDocuments(docs);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].files.length, 1);
  assert.equal(groups[0].files[0].storageKey, 'k1');
});

test('#3: multiple files per type are additive, other types remain', () => {
  let docs = addFilesToDocuments([], { name: 'Aadhaar Card', docTypeId: 'aadhaar', files: [f('k1', 'front.png')] });
  docs = addFilesToDocuments(docs, { name: 'Aadhaar Card', docTypeId: 'aadhaar', files: [f('k2', 'back.png')] });
  docs = addFilesToDocuments(docs, { name: 'PAN Card', docTypeId: 'pan', files: [f('k3', 'pan.pdf', 'application/pdf')] });
  const aadhaar = findDocumentGroup(docs, 'aadhaar');
  assert.deepEqual(aadhaar.files.map(x => x.storageKey), ['k1', 'k2']);
  assert.equal(findDocumentGroup(docs, 'pan').files[0].storageKey, 'k3');
  assert.equal(allDocumentFiles(docs).length, 3);
  // legacy fields mirror the first file
  assert.equal(aadhaar.storageKey, 'k1');
});

test('#3: replacing one file does not delete siblings or other categories', () => {
  let docs = addFilesToDocuments([], { name: 'Aadhaar', docTypeId: 'aadhaar', files: [f('k1', 'front.png'), f('k2', 'back.png')] });
  docs = addFilesToDocuments(docs, { name: 'PAN', docTypeId: 'pan', files: [f('k3', 'pan.pdf')] });
  const next = replaceDocumentFile(docs, 'aadhaar', 'k2', f('k4', 'back-new.png'));
  assert.deepEqual(findDocumentGroup(next, 'aadhaar').files.map(x => x.storageKey), ['k1', 'k4']);
  assert.equal(findDocumentGroup(next, 'pan').files[0].storageKey, 'k3');
});

test('#3: removing one file never removes collateral files', () => {
  let docs = addFilesToDocuments([], { name: 'Aadhaar', docTypeId: 'aadhaar', files: [f('k1', 'front.png'), f('k2', 'back.png')] });
  docs = addFilesToDocuments(docs, { name: 'PAN', docTypeId: 'pan', files: [f('k3', 'pan.pdf')] });
  const next = removeDocumentFile(docs, 'aadhaar', 'k2');
  assert.deepEqual(findDocumentGroup(next, 'aadhaar').files.map(x => x.storageKey), ['k1']);
  assert.equal(findDocumentGroup(next, 'pan').files[0].storageKey, 'k3');
  assert.equal(removeDocumentFile(docs, 'aadhaar', 'missing').length, 2);
});

test('#12/#3: photo lookup works inside files[] and legacy records', () => {
  const docs = [{
    name: 'Photograph', docTypeId: 'photo',
    files: [f('p1', 'me.jpg', 'image/jpeg'), f('p2', 'id.pdf', 'application/pdf')],
  }];
  assert.equal(findPhotoDoc({ documents: docs }).storageKey, 'p1');
  assert.equal(findPhotoDoc({ documents: [{ name: 'Photograph', storageKey: 'old', fileName: 'me.JPG' }] }).storageKey, 'old');
  assert.equal(findPhotoDoc({ documents: [{ name: 'Photograph', storageKey: 'pdf', fileName: 'a.pdf', fileType: 'application/pdf' }] }), null);
});

test('#3: legacy migration is idempotent and never loses a distinct top-level file', () => {
  const legacyWithFiles = {
    name: 'Aadhaar Card',
    docTypeId: 'dt-aadhaar',
    files: [f('k1', 'front.png')],
    storageKey: 'k-old-back',
    fileName: 'back-old.png',
    fileType: 'image/png',
  };
  const first = migrateLegacyDocuments([legacyWithFiles]);
  assert.deepEqual(first[0].files.map(x => x.storageKey), ['k1', 'k-old-back'], 'both files kept');
  const second = migrateLegacyDocuments(first);
  assert.deepEqual(second, first, 'second migration is a no-op');
});

test('#3: legacy name rows and new id rows are one type; other types are untouched', () => {
  const migrated = migrateLegacyDocuments([
    { name: 'Aadhaar Card', storageKey: 'legacy-a', fileName: 'a.png' },
    { name: 'PAN Card', storageKey: 'legacy-pan', fileName: 'pan.png' },
  ]);
  const afterAdd = addFilesToDocuments(migrated, { name: 'Aadhaar Card', docTypeId: 'dt-aadhaar', files: [f('new-a', 'new.png')] });
  const aadhaar = findDocumentGroup(afterAdd, 'dt-aadhaar');
  assert.deepEqual(aadhaar.files.map(x => x.storageKey), ['legacy-a', 'new-a']);
  assert.equal(findDocumentGroup(afterAdd, 'PAN Card').files[0].storageKey, 'legacy-pan');
  const removedOne = removeDocumentFile(afterAdd, 'dt-aadhaar', 'new-a');
  assert.deepEqual(findDocumentGroup(removedOne, 'Aadhaar Card').files.map(x => x.storageKey), ['legacy-a']);
  assert.equal(findDocumentGroup(removedOne, 'PAN Card').files[0].storageKey, 'legacy-pan');
});

const defaultSettings = {
  documentTypes: [
    { id: 'doc-aadhaar', name: 'Aadhaar Card', requirement: 'Required', active: true },
    { id: 'doc-student-id', name: 'Student ID', requirement: 'Can Be Submitted Later', active: true },
    { id: 'doc-address', name: 'Address Proof', requirement: 'Can Be Submitted Later', active: true },
    { id: 'doc-photo', name: 'Photograph', requirement: 'Required', active: true },
    { id: 'doc-pan', name: 'PAN Card', requirement: 'Not Required', active: true },
    { id: 'doc-other', name: 'Other Document', requirement: 'Not Required', active: true },
  ],
};

const namesOf = (settings, docs, purpose = 'detail') => visibleDocumentTypes(settings, docs, { purpose }).map((t) => t.name);

test('admission lists required types first, then can-submit-later, then Other Document', () => {
  const listed = namesOf(defaultSettings, [], 'admission');
  assert.deepEqual(listed, ['Aadhaar Card', 'Photograph', 'Student ID', 'Address Proof', 'Other Document']);
  assert.equal(listed.includes('PAN Card'), false, 'not-required types are hidden on admission');

  const stillHidden = namesOf(defaultSettings, [
    { name: 'PAN Card', files: [f('pan-1', 'pan.pdf', 'application/pdf')] },
  ], 'admission');
  assert.equal(stillHidden.includes('PAN Card'), false, 'submitted optional types stay off the admission list');
});

test('student detail lists required, can-submit-later, then Other Document — never optional types', () => {
  const empty = namesOf(defaultSettings, [], 'detail');
  assert.deepEqual(empty, ['Aadhaar Card', 'Photograph', 'Student ID', 'Address Proof', 'Other Document']);
  assert.equal(empty.includes('PAN Card'), false, 'unsubmitted optional type is hidden');

  const panDocs = [{ name: 'PAN Card', docTypeId: 'doc-pan', files: [f('pan-1', 'pan.pdf', 'application/pdf')] }];
  const withPan = namesOf(defaultSettings, panDocs, 'detail');
  assert.deepEqual(withPan, ['Aadhaar Card', 'Photograph', 'Student ID', 'Address Proof', 'Other Document']);
  assert.equal(withPan.includes('PAN Card'), false, 'submitted optional type is not its own row');

  const tucked = otherDocumentAreaGroups(defaultSettings, panDocs);
  assert.equal(tucked.length, 1);
  assert.equal(tucked[0].name, 'PAN Card');
  assert.deepEqual(tucked[0].files.map((x) => x.storageKey), ['pan-1']);

  const byId = otherDocumentAreaGroups(defaultSettings, [
    { docTypeId: 'doc-pan', files: [f('pan-2', 'pan.png')] },
  ]);
  assert.equal(byId[0].name, 'PAN Card');

  const custom = otherDocumentAreaGroups(defaultSettings, [
    { name: 'College ID', files: [f('c1', 'college.pdf', 'application/pdf')] },
  ]);
  assert.equal(custom[0].name, 'College ID');

  assert.deepEqual(otherDocumentAreaGroups(defaultSettings, []), []);
  assert.equal(documentTypeIsSubmitted({ name: 'PAN Card', id: 'doc-pan' }, []), false);
  assert.equal(isOtherDocumentType('Other Document'), true);
  assert.equal(isOtherDocumentType({ id: 'doc-other', name: 'Other Document' }), true);
});

test('Other Document stays listed even when inactive or missing from settings', () => {
  const inactiveOther = {
    documentTypes: [
      { id: 'doc-aadhaar', name: 'Aadhaar Card', requirement: 'Required', active: true },
      { id: 'doc-other', name: 'Other Document', requirement: 'Not Required', active: false },
    ],
  };
  assert.ok(namesOf(inactiveOther, [], 'admission').includes('Other Document'));
  assert.ok(namesOf(inactiveOther, [], 'detail').includes('Other Document'));

  const missingOther = {
    documentTypes: [
      { id: 'doc-aadhaar', name: 'Aadhaar Card', requirement: 'Required', active: true },
    ],
  };
  const names = namesOf(missingOther, []);
  assert.deepEqual(names, ['Aadhaar Card', 'Other Document']);

  const namesOnly = namesOf({ allowedDocuments: ['Aadhaar Card', 'PAN Card'] }, []);
  assert.deepEqual(namesOnly, ['Aadhaar Card', 'PAN Card', 'Other Document']);
});

test('inactive required types are not listed as their own types; uploaded files stay under Other Document', () => {
  const settings = {
    documentTypes: [
      { id: 'doc-aadhaar', name: 'Aadhaar Card', requirement: 'Required', active: false },
      { id: 'doc-photo', name: 'Photograph', requirement: 'Required', active: true },
      { id: 'doc-other', name: 'Other Document', requirement: 'Not Required', active: true },
    ],
  };
  const aadhaar = [{ name: 'Aadhaar Card', files: [f('a1', 'aadhaar.png')] }];
  assert.deepEqual(namesOf(settings, [], 'admission'), ['Photograph', 'Other Document']);
  assert.deepEqual(namesOf(settings, [], 'detail'), ['Photograph', 'Other Document']);
  assert.deepEqual(namesOf(settings, aadhaar, 'admission'), ['Photograph', 'Other Document']);
  assert.deepEqual(namesOf(settings, aadhaar, 'detail'), ['Photograph', 'Other Document']);
  const tucked = otherDocumentAreaGroups(settings, aadhaar);
  assert.equal(tucked.length, 1);
  assert.equal(tucked[0].name, 'Aadhaar Card');
  assert.equal(tucked[0].files[0].storageKey, 'a1');
});

test('admission and student detail screens use the shared document-type filter', () => {
  const admission = readFileSync(new URL('../src/components/Modals/NewStudentModal.jsx', import.meta.url), 'utf8');
  const students = readFileSync(new URL('../src/components/StudentManager.jsx', import.meta.url), 'utf8');
  assert.match(admission, /visibleDocumentTypes\(settings, \[\], \{ purpose: 'admission' \}\)/);
  assert.match(students, /visibleDocumentTypes\(settings, uploadedDocs, \{ purpose: 'detail' \}\)/);
  assert.match(students, /otherDocumentAreaGroups/);
  assert.match(students, /other-area-group/);
  assert.doesNotMatch(students, /Other Attachments/);
  assert.doesNotMatch(admission, /settings\.allowedDocuments \|\| \[\"Aadhaar Card\"/);
});

