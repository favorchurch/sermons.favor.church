// Local-only preview data with synthetic locations, cities, covers, and edge cases:
// a sermon at three locations with a different version at each, repeated occasions at one location, an empty location,
// a NULL-place event, an event-less sermon, a duplicate that was already merged into the first sermon (hidden, its old
// address redirects and its preaching, version and Scripture now belong to the survivor), a live duplicate that can still
// be merged, and an archived sermon (hidden until "Include archived" is on).
/** Storage key of the seeded PDF notes for Grace Enough for Today; the preview server stores a PDF under it. */
export const PREVIEW_PDF_KEY = 'preview/grace-enough-for-today.pdf';
export const PREVIEW_AWAITING_PDF_VERSION_ID = 'e1000000-0000-4000-8000-000000000104';
export const PREVIEW_OWNER = { id: 'a1000000-0000-4000-8000-000000000001', email: 'preview@example.test', name: 'Preview Owner' };
/** Locations the many fixture adds in front of Riverbend Chapel in name order. */
export const MANY_FILLER_PLACES = 600;
/** A place already merged into Riverbend Chapel: opening its old address lands on Riverbend Chapel. */
export const PREVIEW_MERGED_PLACE_ID = 'd1000000-0000-4000-8000-000000000010';
const uuid = n => `b1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
/** Walking on Water, already merged into Grace Enough for Today: hidden, and its old address redirects to the survivor. */
export const PREVIEW_MERGED_SERMON_ID = uuid(2);
/** The survivor of that merge, and the first sermon of the library. */
export const PREVIEW_SURVIVOR_SERMON_ID = uuid(1);
/** A live duplicate of Grace Enough for Today that has not been merged yet: the Merge into… states start from it. */
export const PREVIEW_DUPLICATE_SERMON_ID = uuid(900);
/** A second active sermon sharing the exact title "Grace Enough for Today", so pickers show same-title rows told apart by date, location, count, and Scripture. */
export const PREVIEW_SAME_TITLE_SERMON_ID = uuid(902);

const SERMONS = [
  ['Grace Enough for Today', 'Enough', '2 Corinthians 12:7-10', '2026-10-18', 'Riverbend Chapel', 'Grace is sufficient for today. Paul learns that weakness is not a disqualification.'],
  ['Walking on Water', 'Enough', 'Matthew 14:22-33', '2026-09-20', 'Riverbend Chapel', 'Faith responds to an invitation, not a stunt. Jesus catches Peter at once.'],
  ['The Shepherd Who Stays', '', 'Psalm 23; John 10:11', '2026-08-16', 'Lakeside Hall', 'The shepherd stays with us through green pastures and the valley.'],
  ['Love That Does Not Keep Score', 'Everyday Love', '1 Corinthians 13:1-13', '2026-07-12', 'Riverbend Chapel', 'Love is patient and kind; it does not keep a record of wrongs.'],
  ['Mercy at the Well', '', 'John 4:1-26', '2026-06-14', 'Hilltop Community Center', 'Truth and mercy arrive in the same sentence at the well.'],
  ['Hope in the Waiting', 'Enough', 'Romans 8:18-30', '2026-05-10', 'Lakeside Hall', 'Creation groans and so do we. Waiting is the posture of people who expect.'],
  ['A Table in the Wilderness', 'Daily Bread', 'Exodus 16:1-18; John 6:35', '2026-04-12', 'Lakeside Hall', 'Manna teaches trust by teaching rhythm: enough for today.'],
  ['Seeds and Soil', 'Parables of the Kingdom', 'Mark 4:1-20', '2026-03-08', 'Riverbend Chapel', 'The quiet patience required for a harvest begins with listening.'],
  ['For God So Loved', '', 'John 3:16-21', '2026-02-15', null, 'God so loved the world; grace goes first to the person we planned to avoid.'],
  ['When the Room Goes Quiet', 'Enough', 'Habakkuk 3:17-19', null, null, 'Even when the fig tree does not blossom, we can rejoice in the Lord.'],
  ['An Anchor That Holds', 'Unshaken', 'Hebrews 6:19-20', '2026-11-06', 'BGC Loft', 'Hope is an anchor for the soul, firm and secure through every season.'],
  ['Named Before You Achieved Anything', 'Unshaken', 'Matthew 3:16-17', '2026-12-06', 'Tagaytay Camp Hall', 'The Father speaks delight before a single miracle is performed.']
];

/**
 * The Guest edition's notes (Lakeside Hall). "grace is enough" is found twice in the middle of it, in plain prose:
 * the page must show those characters as text and highlight only the words.
 */
export const PREVIEW_GUEST_NOTES = 'Welcome to Lakeside. Before we open the text, a word about the week: the storm came on Tuesday and the hall flooded, and we cleaned it together on Wednesday night with borrowed mops. Now to the reading. Paul asks three times and hears my grace is enough and nothing more, not a plan and not a promise of strength. Notice that the answer is a gift and not an assignment. If you came tired, hear it again: grace is enough for today, and tomorrow has its own. Let us pray, and then we will share lunch in the hall.';

/** Grace Enough for Today with 20 active tags (the most a sermon can have), so the over-limit message can be captured. */
export const PREVIEW_FULL_TAGS = ['grace', 'sufficiency', 'weakness', 'strength', 'rest', 'trust', 'hope', 'peace', 'faith', 'mercy',
  'patience', 'humility', 'courage', 'prayer', 'worship', 'gratitude', 'joy', 'service', 'wisdom', 'endurance'];

/**
 * The pending invitations of Riverbend Church, one per email status the People & Access list words: sent, off ("disabled"),
 * suppressed and failed, plus an Admin invitation and one that has expired. Fictional addresses on example.test, and no
 * mail is ever sent: the preview runs with INVITE_EMAIL_MODE off, so a new invitation comes back "disabled" with its link.
 * [email, role, delivery of the latest send, sends, created, days until it expires (negative: already expired)]
 */
export const PREVIEW_INVITATIONS = [
  ['ana.reyes@example.test', 'editor', 'sent', 1, '2026-12-08 09:00:00', 6],
  ['ben.cruz@example.test', 'viewer', 'off', 2, '2026-12-07 14:20:00', 5],
  ['carla.dizon@example.test', 'viewer', 'suppressed', 1, '2026-12-06 10:05:00', 4],
  ['dan.ocampo@example.test', 'editor', 'failed', 1, '2026-12-05 16:40:00', 3],
  ['ella.torres@example.test', 'admin', 'sent', 1, '2026-12-04 08:15:00', 2],
  ['felix.ramos@example.test', 'viewer', 'sent', 1, '2026-11-20 11:30:00', -2]
];
const invitationId = n => `a3000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

/**
 * Sermons in Trash (Riverbend Church), newest deletion first. Only the fixtures that capture Trash carry them (fresh, editor and
 * save-error): the default fixture keeps exactly one deleted sermon, the merged duplicate, and the empty one shows the empty Trash.
 * Each is [title, series, passage, archived, preachings, deleted at]. */
export const PREVIEW_TRASH = [
  ['A Light in the Harbor', 'Unshaken', 'Psalm 107:23-32', false, 1, '2026-12-05 09:30:00'],
  ['Sunday Evening Reflection', '', 'Lamentations 3:22-26', false, 0, '2026-12-02 18:10:00'],
  ['The Old Well, Second Draft', '', 'Genesis 26:18-25', true, 0, '2026-11-28 07:45:00']
];

export function seedPreviewData(db, { empty = false, layout = 'a', noWorkspace = false, blank = false, many = false, lastWeekend = false, tagsFull = false, inviteLimit = false, trash = false, firstRunPlaces = false, docsModal = false, role = 'owner' } = {}) {
  if (!['a', 'c', 'original'].includes(layout)) throw new Error('Unsupported preview layout');
  if (!['owner', 'editor', 'viewer'].includes(role)) throw new Error('Unsupported preview role');
  const owner = PREVIEW_OWNER;
  db.execute('INSERT INTO user_accounts(id,email_normalized,display_name,layout_theme) VALUES (?,?,?,?)', [owner.id, owner.email, owner.name, layout]);
  if (noWorkspace) return;
  const workspaces = [
    { id: 'c1000000-0000-4000-8000-000000000001', name: 'Riverbend Church', records: SERMONS.slice(0, 10) },
    { id: 'c1000000-0000-4000-8000-000000000002', name: 'Youth & Young Adults', records: SERMONS.slice(10) }
  ];
  workspaces.forEach(workspace => {
    db.execute('INSERT INTO workspaces(id,name,owner_account_id) VALUES (?,?,?)', [workspace.id, workspace.name, owner.id]);
    db.execute("INSERT INTO workspace_memberships(workspace_id,account_id,role,accepted_at) VALUES (?,?,?,CURRENT_TIMESTAMP)", [workspace.id, owner.id, role]);
  });
  // Pending invitations of the first workspace, each with the send that decides its email status.
  PREVIEW_INVITATIONS.forEach(([email, inviteRole, delivery, sends, created, days], index) => {
    const id = invitationId(index + 1);
    db.execute('INSERT INTO workspace_invitations(id,workspace_id,email_normalized,invited_role,token_hash,invited_by_account_id,expires_at,created_at) VALUES (?,?,?,?,?,?,?,?)',
      [id, workspaces[0].id, email, inviteRole, `preview-invitation-hash-${index + 1}`.padEnd(64, '0'), owner.id, Math.floor(Date.now() / 1000) + days * 86400, created]);
    for (let send = 0; send < sends; send++) {
      db.execute('INSERT INTO invitation_sends(id,invitation_id,workspace_id,kind,delivery,created_at) VALUES (?,?,?,?,?,?)',
        [`a4000000-0000-4000-8000-${String(index * 10 + send + 1).padStart(12, '0')}`, id, workspaces[0].id, send === 0 ? 'create' : 'resend', send === sends - 1 ? delivery : 'off', created]);
    }
  });
  // The invite-limit fixture: 20 sends in the last day, so the next invitation is refused with 429 invite_limit_reached.
  // They belong to an invitation that was revoked, so it is not listed and the pending rows keep their own counts.
  if (inviteLimit) {
    db.execute('INSERT INTO workspace_invitations(id,workspace_id,email_normalized,invited_role,token_hash,invited_by_account_id,expires_at,revoked_at) VALUES (?,?,?,?,?,?,?,CURRENT_TIMESTAMP)',
      [invitationId(99), workspaces[0].id, 'earlier.guest@example.test', 'viewer', 'preview-invitation-hash-99'.padEnd(64, '0'), owner.id, Math.floor(Date.now() / 1000) + 86400]);
    for (let n = 1; n <= 20; n++) {
      db.execute("INSERT INTO invitation_sends(id,invitation_id,workspace_id,kind,delivery) VALUES (?,?,?,'resend','off')",
        [`a4000000-0000-4000-8000-${String(900 + n).padStart(12, '0')}`, invitationId(99), workspaces[0].id]);
    }
  }
  if (firstRunPlaces) {
    ['Hill Chapel', 'Lake Church'].forEach((name, i) => db.execute('INSERT INTO places(id,workspace_id,display_name) VALUES (?,?,?)',
      [`d1000000-0000-4000-8000-${String(2000 + i).padStart(12, '0')}`, workspaces[0].id, name]));
    return;
  }
  if (blank) return; // a workspace with no locations and no sermons
  const places = [
    ['d1000000-0000-4000-8000-000000000001', workspaces[0].id, 'Riverbend Chapel', 'Manila', 'Philippines', 0],
    ['d1000000-0000-4000-8000-000000000002', workspaces[0].id, 'Lakeside Hall', 'Brisbane', 'Australia', 1],
    ['d1000000-0000-4000-8000-000000000003', workspaces[0].id, 'Hilltop Community Center', 'Seoul', 'South Korea', 2],
    ['d1000000-0000-4000-8000-000000000006', workspaces[0].id, 'Harborview Hall', 'Cebu', 'Philippines', 3],
    // Locations with no country: the "Locations to complete" list. They keep an ordinary place row, so the Library still lists them (as Unknown in the place filters).
    ['d1000000-0000-4000-8000-000000000007', workspaces[0].id, 'Mountain View Fellowship', 'Baguio', null, 0],
    ['d1000000-0000-4000-8000-000000000008', workspaces[0].id, 'Greenfield Gym', null, null, 2],
    ['d1000000-0000-4000-8000-000000000009', workspaces[0].id, 'Seaside Retreat House', 'La Union', '', 4],
    ['d1000000-0000-4000-8000-000000000004', workspaces[1].id, 'BGC Loft', 'Taguig', 'Philippines', 4],
    ['d1000000-0000-4000-8000-000000000005', workspaces[1].id, 'Tagaytay Camp Hall', 'Tagaytay', 'Philippines', 5]
  ];
  for (const [id, workspaceId, name, city, country, cover] of places) {
    db.execute('INSERT INTO places(id,workspace_id,display_name,city,country,cover) VALUES (?,?,?,?,?,?)', [id, workspaceId, name, city, country, cover]);
  }
  db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [workspaces[0].id, places[0][0], 'Riverbend Main']);
  // A place merged into Riverbend Chapel before this data starts: its old id still resolves to Riverbend Chapel (the API
  // answers 200 with merged_into), and the name it had stays on the survivor as an alias, as a real merge leaves it.
  db.execute('INSERT INTO place_merges(id,workspace_id,source_place_id,source_display_name,target_place_id,moved_event_count,moved_aliases_json) VALUES (?,?,?,?,?,0,?)',
    ['d2000000-0000-4000-8000-000000000001', workspaces[0].id, PREVIEW_MERGED_PLACE_ID, 'Riverbend Annex', places[0][0], '[]']);
  db.execute('INSERT INTO place_aliases(workspace_id,place_id,alias) VALUES (?,?,?)', [workspaces[0].id, places[0][0], 'Riverbend Annex']);
  // The many fixture: 600 more empty locations in the first workspace, named so that they sort between Lakeside Hall and
  // Riverbend Chapel. A name-ordered list is then 4 + 600 long before Riverbend Chapel, so it and the sermons preached
  // there sit past the 500th location (the first page of the old, unpaged list).
  if (many) {
    for (let n = 1; n <= MANY_FILLER_PLACES; n++) {
      db.execute('INSERT INTO places(id,workspace_id,display_name,city,country,cover) VALUES (?,?,?,?,?,?)',
        [`d1000000-0000-4000-8000-${String(1000 + n).padStart(12, '0')}`, workspaces[0].id, `Mission Site ${String(n).padStart(3, '0')}`, 'Davao', 'Philippines', n % 6]);
    }
  }
  if (empty) return;
  const placeId = name => (name ? places.find(place => place[2] === name)[0] : null);
  let sermonNo = 0;
  let eventSeq = 100;
  let mergedMove = null;
  for (const workspace of workspaces) {
    for (const [title, series, passage, date, place, notes] of workspace.records) {
      sermonNo++;
      const sermonId = uuid(sermonNo);
      const versionId = `e1000000-0000-4000-8000-${String(sermonNo).padStart(12, '0')}`;
      // Walking on Water was merged into Grace Enough for Today before this data starts: the sermon row stays as a hidden
      // alias, while its version, notes, preaching and Scripture reference belong to the survivor (the first sermon), and
      // the version took the place name because the survivor already had an "Original manuscript".
      const mergedAway = sermonId === PREVIEW_MERGED_SERMON_ID;
      const ownerId = mergedAway ? PREVIEW_SURVIVOR_SERMON_ID : sermonId;
      const label = mergedAway ? 'Original manuscript (Riverbend Chapel)' : 'Original manuscript';
      db.execute(`INSERT INTO sermons(id,workspace_id,title,scripture_passage,series_name,description${mergedAway ? ',deleted_at' : ''}) VALUES (?,?,?,?,?,?${mergedAway ? ',CURRENT_TIMESTAMP' : ''})`,
        [sermonId, workspace.id, title, passage, series, notes]);
      const refTexts = passage.split(';').map(ref => ref.trim());
      for (const [position, reference] of refTexts.entries()) {
        db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,?,?)', [workspace.id, ownerId, position + (mergedAway ? 1 : 0), reference]);
      }
      db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,index_consent_by,index_consent_at,indexing_state) VALUES (?,?,?,?,'google_doc',?,?,CURRENT_TIMESTAMP,'indexed')", [versionId, workspace.id, ownerId, label, `preview-document-${sermonNo}`, owner.id]);
      db.execute('INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)', [workspace.id, ownerId, versionId, notes]);
      // Sermon 10 is intentionally event-less; Sermon 9 intentionally has a NULL-place event.
      if (date !== null) {
        const eventId = uuid(++eventSeq);
        db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,'exact')",
          [eventId, workspace.id, ownerId, versionId, placeId(place), date]);
        if (mergedAway) mergedMove = { versionId, label, eventId, reference: refTexts[0], oldLabel: 'Original manuscript' };
      }
    }
  }
  // Repeated occasion of Sermon 1 at Riverbend Chapel, plus Sermon 1 preached at a second location (Lakeside Hall).
  const firstSermon = uuid(1);
  const firstVersion = 'e1000000-0000-4000-8000-000000000001';
  db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision,occasion) VALUES (?,?,?,?,?,?,'exact',?)",
    [uuid(++eventSeq), workspaces[0].id, firstSermon, firstVersion, placeId('Riverbend Chapel'), '2026-01-11', 'New Year Sunday']);
  // Sermon 1 is preached at three locations, each with a different version: the original at Riverbend Chapel,
  // a shorter guest edition at Lakeside Hall and the stored PDF notes at Hilltop Community Center.
  const guestVersion = 'e1000000-0000-4000-8000-000000000102';
  db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,index_consent_by,index_consent_at,indexing_state) VALUES (?,?,?,'Guest edition','google_doc',?,?,CURRENT_TIMESTAMP,'indexed')",
    [guestVersion, workspaces[0].id, firstSermon, 'previewGuestEditionDoc01', owner.id]);
  // The guest edition's notes are long, so a search finds its match in the middle of the text (the snippet starts and ends mid-sentence,
  // with text before and after), twice in the same snippet, with markup characters (< > &) in the text that must stay text.
  db.execute('INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)',
    [workspaces[0].id, firstSermon, guestVersion, PREVIEW_GUEST_NOTES]);
  db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision,occasion) VALUES (?,?,?,?,?,?,'exact',?)",
    [uuid(++eventSeq), workspaces[0].id, firstSermon, guestVersion, placeId('Lakeside Hall'), '2026-08-23', 'Guest Sunday']);
  // Sermon 1 also has stored PDF notes, so its history rows show the PDF notes indicator.
  const pdfVersion = 'e1000000-0000-4000-8000-000000000101';
  db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key,indexing_state) VALUES (?,?,?,'PDF notes','pdf',?,'not_indexed')",
    [pdfVersion, workspaces[0].id, firstSermon, PREVIEW_PDF_KEY]);
  if (docsModal) {
    // Seed every document indexing state on Sermon 1 for the Docs & Privacy modal preview, dated earlier so they appear first.
    db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key,indexing_state,created_at) VALUES (?,?,?,'With illustrations (PDF)','pdf',?,'awaiting_consent','2026-11-01 09:00:00')",
      [PREVIEW_AWAITING_PDF_VERSION_ID, workspaces[0].id, firstSermon, PREVIEW_PDF_KEY]);
    db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key,indexing_state,created_at) VALUES (?,?,?,'Scan copy (PDF)','pdf',?,'failed','2026-11-02 09:00:00')",
      ['e1000000-0000-4000-8000-000000000105', workspaces[0].id, firstSermon, PREVIEW_PDF_KEY]);
    db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key,indexing_state,created_at) VALUES (?,?,?,'2025 outline (PDF)','pdf',?,'revoked','2026-11-03 09:00:00')",
      ['e1000000-0000-4000-8000-000000000106', workspaces[0].id, firstSermon, PREVIEW_PDF_KEY]);
  }
  // A failed extraction on the third sermon exercises Retry without altering the first sermon's history.
  db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key,indexing_state) VALUES (?,?,?,'PDF notes','pdf',?,'failed')",
    ['e1000000-0000-4000-8000-000000000103', workspaces[0].id, uuid(3), PREVIEW_PDF_KEY]);
  db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision,occasion) VALUES (?,?,?,?,?,?,'exact',?)",
    [uuid(++eventSeq), workspaces[0].id, firstSermon, pdfVersion, placeId('Hilltop Community Center'), '2026-11-29', 'Pilot weekend']);
  // Four fictional staged rows exercise each match classification in the review API.
  const batchId = 'f2000000-0000-4000-8000-000000000001';
  db.execute('INSERT INTO import_review_batches(id,workspace_id,source_sheet,source_fingerprint,created_by) VALUES (?,?,?,?,?)',
    [batchId, workspaces[0].id, 'All History', 'preview-import-fixture', owner.id]);
  const importRows = [
    ['A New Morning', '2026-12-13', 'Riverbend Chapel', 'parsed', []],
    ['Grace Enough for Today', '2026-12-20', 'Riverbend Chapel', 'parsed', []],
    ['Grace Enough for Today', '2026-10-18', 'Riverbend Chapel', 'parsed', []],
    [null, '2026-12-27', 'Riverbend Chapel', 'invalid', ['missing_title']]
  ];
  importRows.forEach(([title, date, place, outcome, flags], index) => {
    const n = index + 1;
    db.execute('INSERT INTO import_review_rows(id,workspace_id,batch_id,source_sheet,source_row,source_hash,original_values_json,proposed_title,proposed_date,proposed_place,parse_outcome,review_flags_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      [`f3000000-0000-4000-8000-${String(n).padStart(12, '0')}`, workspaces[0].id, batchId, 'All History', n + 1, `preview-row-${n}`, '{}', title, date, place, outcome, JSON.stringify(flags)]);
  });
  // The merge of Walking on Water into Sermon 1, recorded the way the API records it: the survivor's Scripture line
  // now lists the moved reference, and the plan names what moved so the merge can be undone.
  db.execute('UPDATE sermons SET scripture_passage = ? WHERE id = ?', [`2 Corinthians 12:7-10; ${mergedMove.reference}`, firstSermon]);
  const plan = {
    versions: [{ id: mergedMove.versionId, label: mergedMove.oldLabel, new_label: mergedMove.label }],
    events: [mergedMove.eventId],
    references: [{ text: mergedMove.reference, from_position: 0, to_position: 1 }]
  };
  db.execute("INSERT INTO sermon_merges(id,workspace_id,source_sermon_id,target_sermon_id,merged_by_account_id,plan_json,moved_version_count,moved_event_count,moved_reference_count) VALUES (?,?,?,?,?,?,1,1,1)",
    ['f1000000-0000-4000-8000-000000000001', workspaces[0].id, PREVIEW_MERGED_SERMON_ID, firstSermon, owner.id, JSON.stringify(plan)]);
  // A live duplicate of Sermon 1 that has not been merged: the Merge into… states start here. Its version has the same
  // name as one of Sermon 1's, so the dry-run preview shows a rename.
  const duplicateVersion = 'e1000000-0000-4000-8000-000000000901';
  db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage,series_name,description) VALUES (?,?,?,?,?,?)',
    [PREVIEW_DUPLICATE_SERMON_ID, workspaces[0].id, 'Grace Enough for Today (draft)', '2 Corinthians 12:9', 'Enough', 'An earlier draft entered by mistake as a second sermon.']);
  db.execute("INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,'2 Corinthians 12:9')", [workspaces[0].id, PREVIEW_DUPLICATE_SERMON_ID]);
  db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,index_consent_by,index_consent_at,indexing_state) VALUES (?,?,?,'Original manuscript','google_doc',?,?,CURRENT_TIMESTAMP,'indexed')",
    [duplicateVersion, workspaces[0].id, PREVIEW_DUPLICATE_SERMON_ID, 'preview-document-duplicate', owner.id]);
  db.execute('INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)',
    [workspaces[0].id, PREVIEW_DUPLICATE_SERMON_ID, duplicateVersion, 'An earlier draft of the same message.']);
  db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,'2026-09-27','exact')",
    [uuid(++eventSeq), workspaces[0].id, PREVIEW_DUPLICATE_SERMON_ID, duplicateVersion, placeId('Hilltop Community Center')]);
  // A distinct sermon with the exact same title "Grace Enough for Today", preached twice at Lakeside Hall on different
  // dates and Scripture, so every shared sermon picker shows distinguishable same-title rows.
  const sameTitleVersion = 'e1000000-0000-4000-8000-000000000902';
  db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage,series_name,description) VALUES (?,?,?,?,?,?)',
    [PREVIEW_SAME_TITLE_SERMON_ID, workspaces[0].id, 'Grace Enough for Today', 'Ephesians 2:8-10', 'By Grace', 'A separate sermon with the same title on grace through faith.']);
  db.execute("INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,'Ephesians 2:8-10')", [workspaces[0].id, PREVIEW_SAME_TITLE_SERMON_ID]);
  db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,index_consent_by,index_consent_at,indexing_state) VALUES (?,?,?,'Original manuscript','google_doc',?,?,CURRENT_TIMESTAMP,'indexed')",
    [sameTitleVersion, workspaces[0].id, PREVIEW_SAME_TITLE_SERMON_ID, 'preview-document-same-title', owner.id]);
  db.execute('INSERT INTO note_texts(workspace_id,sermon_id,version_id,body,consent_at) VALUES (?,?,?,?,CURRENT_TIMESTAMP)',
    [workspaces[0].id, PREVIEW_SAME_TITLE_SERMON_ID, sameTitleVersion, 'For it is by grace you have been saved, through faith.']);
  db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision,occasion) VALUES (?,?,?,?,?,'2026-04-05','exact','Easter Sunday')",
    [uuid(++eventSeq), workspaces[0].id, PREVIEW_SAME_TITLE_SERMON_ID, sameTitleVersion, placeId('Lakeside Hall')]);
  db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision,occasion) VALUES (?,?,?,?,?,'2026-03-15','exact','Evening service')",
    [uuid(++eventSeq), workspaces[0].id, PREVIEW_SAME_TITLE_SERMON_ID, sameTitleVersion, placeId('Lakeside Hall')]);
  // Two of the country-less locations have preaching: Mountain View Fellowship hosts two sermons, Greenfield Gym one. Seaside Retreat House has none.
  // These are added after the merge fixtures so the merge fixtures' event ids stay the same. Mountain View hosts Hope in the Waiting
  // (sermon 6), not Walking on Water: that sermon is merged away and must hold no preaching of its own.
  const versionOf = n => `e1000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
  for (const [liveSermonNo, place, date] of [[6, 'Mountain View Fellowship', '2026-10-04'], [5, 'Mountain View Fellowship', '2026-11-01'], [8, 'Greenfield Gym', '2026-03-22']]) {
    db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,'exact')",
      [uuid(++eventSeq), workspaces[0].id, uuid(liveSermonNo), versionOf(liveSermonNo), placeId(place), date]);
  }
  // Prototype fixture float-covered: a preaching on last weekend's Sunday (the Sunday before today), so the floating panel shows its covered state.
  if (lastWeekend) {
    const now = new Date(); const back = now.getDay() || 7;
    const sun = new Date(now.getFullYear(), now.getMonth(), now.getDate() - back);
    const day = `${sun.getFullYear()}-${String(sun.getMonth() + 1).padStart(2, '0')}-${String(sun.getDate()).padStart(2, '0')}`;
    db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,?,'exact')",
      [uuid(++eventSeq), workspaces[0].id, firstSermon, firstVersion, placeId('Riverbend Chapel'), day]);
  }
  // An archived sermon preached at Riverbend Chapel: counted and listed only with the Include archived switch on.
  const archivedId = uuid(++sermonNo);
  const archivedVersion = `e1000000-0000-4000-8000-${String(sermonNo).padStart(12, '0')}`;
  db.execute("INSERT INTO sermons(id,workspace_id,title,scripture_passage,series_name,description,archived_at) VALUES (?,?,?,?,?,?,CURRENT_TIMESTAMP)",
    [archivedId, workspaces[0].id, 'The Old Well, Retired', 'Genesis 26:18-25', '', 'An older sermon kept for reference.']);
  db.execute("INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,'Genesis 26:18-25')", [workspaces[0].id, archivedId]);
  db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,index_consent_by,index_consent_at,indexing_state) VALUES (?,?,?,'Original manuscript','google_doc',?,?,CURRENT_TIMESTAMP,'indexed')", [archivedVersion, workspaces[0].id, archivedId, 'preview-document-archived', owner.id]);
  db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,'2025-11-23','exact')",
    [uuid(++eventSeq), workspaces[0].id, archivedId, archivedVersion, placeId('Riverbend Chapel')]);
  // Tags. Seeds and Soil (preached only at Riverbend Chapel) carries a Riverbend tag, so searching "riverbend" in the Library
  // finds a location and a sermon at once. A place filter outside Asia still leaves no match for it. The rest give All Sermons
  // tags to filter on: "grace" sits on five sermons (one of them the archived one), "trust" and "hope" on several, two sermons
  // share "grace" and "mercy", and "retired" is on the archived sermon alone. A hidden and a suggested tag are seeded too: neither shows on a row or satisfies a filter.
  const tagIds = new Map();
  const tagId = (workspaceId, name) => {
    const key = workspaceId + name.toLowerCase();
    if (!tagIds.has(key)) {
      const id = `a2000000-0000-4000-8000-${String(tagIds.size + 1).padStart(12, '0')}`;
      db.execute('INSERT INTO tags(id,workspace_id,name,name_key) VALUES (?,?,?,?)', [id, workspaceId, name, name.toLowerCase()]);
      tagIds.set(key, id);
    }
    return tagIds.get(key);
  };
  for (const [sermonId, workspaceId, tags] of [
    [uuid(1), workspaces[0].id, [['grace', 'manual'], ['sufficiency', 'accepted'], ['weakness', 'hidden'], ['peace', 'suggested']]],
    [uuid(3), workspaces[0].id, [['trust', 'accepted'], ['hope', 'manual']]],
    [uuid(4), workspaces[0].id, [['love', 'manual'], ['grace', 'accepted']]],
    [uuid(5), workspaces[0].id, [['mercy', 'manual'], ['grace', 'accepted']]],
    [uuid(6), workspaces[0].id, [['hope', 'manual'], ['waiting', 'accepted'], ['trust', 'accepted']]],
    [uuid(7), workspaces[0].id, [['trust', 'manual'], ['waiting', 'accepted'], ['provision', 'manual']]],
    [uuid(8), workspaces[0].id, [['Riverbend', 'manual'], ['faith', 'manual']]],
    [uuid(9), workspaces[0].id, [['love', 'manual'], ['grace', 'accepted'], ['mercy', 'accepted']]],
    [uuid(10), workspaces[0].id, [['waiting', 'manual'], ['hope', 'accepted']]],
    [archivedId, workspaces[0].id, [['grace', 'manual'], ['trust', 'manual'], ['retired', 'manual']]],
    [uuid(11), workspaces[1].id, [['hope', 'manual']]],
    [uuid(12), workspaces[1].id, [['identity', 'manual']]]
  ]) {
    tags.forEach(([name, status], position) => db.execute('INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,?,?)',
      [workspaceId, sermonId, tagId(workspaceId, name), status, position]));
    db.execute('UPDATE sermons SET tags_json = ? WHERE workspace_id = ? AND id = ?',
      [JSON.stringify(tags.filter(([, status]) => status === 'manual' || status === 'accepted').map(([name]) => name)), workspaceId, sermonId]);
  }
  // Stored suggestions on Grace Enough for Today, for the tag editor. They are added after every other tag so the ids above do not move.
  // "sufficient" is a word of its description (so it is also suggested from the text, now with a tag id) and "peace" above is stored only.
  // Every role can read them (GET /sermons/:id/tags); a Viewer's page never shows them.
  db.execute('INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,?,?)', [workspaces[0].id, uuid(1), tagId(workspaces[0].id, 'sufficient'), 'suggested', 10]);
  // Sermons in Trash: deleted_at is set and everything else stays, so Restore brings them back whole. One has a preaching and
  // a version (kept under the deleted sermon, counted nowhere in the Library) and one was archived before it was deleted.
  if (trash) PREVIEW_TRASH.forEach(([title, series, passage, archived, preachings, deletedAt], index) => {
    const id = uuid(800 + index);
    db.execute('INSERT INTO sermons(id,workspace_id,title,scripture_passage,series_name,description,deleted_at,archived_at) VALUES (?,?,?,?,?,?,?,?)',
      [id, workspaces[0].id, title, passage, series, 'Kept in Trash until it is restored.', deletedAt, archived ? deletedAt : null]);
    db.execute('INSERT INTO sermon_scripture_refs(workspace_id,sermon_id,position,reference_text) VALUES (?,?,0,?)', [workspaces[0].id, id, passage]);
    // The audit row GET /trash reads for "deleted by".
    db.execute("INSERT INTO audit_events(id,workspace_id,actor_account_id,action,target_type,target_id,created_at) VALUES (?,?,?,'sermon.delete','sermon',?,?)",
      [`a5000000-0000-4000-8000-${String(800 + index).padStart(12, '0')}`, workspaces[0].id, owner.id, id, deletedAt]);
    if (!preachings) return;
    const version = `e1000000-0000-4000-8000-${String(800 + index).padStart(12, '0')}`;
    db.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id,index_consent_by,index_consent_at,indexing_state) VALUES (?,?,?,'Original manuscript','google_doc',?,?,CURRENT_TIMESTAMP,'indexed')",
      [version, workspaces[0].id, id, `preview-document-trash-${index}`, owner.id]);
    for (let n = 0; n < preachings; n++) {
      db.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES (?,?,?,?,?,'2026-05-24','exact')",
        [uuid(++eventSeq), workspaces[0].id, id, version, placeId('Lakeside Hall')]);
    }
  });
  if (tagsFull) {
    // The first two are already on the sermon, "weakness" is hidden for it and "peace" a stored suggestion: all become active tags.
    PREVIEW_FULL_TAGS.forEach((name, position) => {
      const id = tagId(workspaces[0].id, name);
      db.execute("INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES (?,?,?,'manual',?) ON CONFLICT(workspace_id,sermon_id,tag_id) DO UPDATE SET status = 'manual', position = excluded.position", [workspaces[0].id, uuid(1), id, position]);
    });
    db.execute('UPDATE sermons SET tags_json = ? WHERE workspace_id = ? AND id = ?', [JSON.stringify(PREVIEW_FULL_TAGS), workspaces[0].id, uuid(1)]);
  }
}
