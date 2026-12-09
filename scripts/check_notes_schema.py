#!/usr/bin/env python3
"""Verify migration 0017 (preaching_notes): the PDF backfill, its guards and that the source column is kept."""
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parent.parent
migrations = sorted((root / 'migrations').glob('*.sql'))
target = root / 'migrations' / '0017_preaching_notes.sql'
assert target in migrations, '0017_preaching_notes.sql is missing'

c = sqlite3.connect(':memory:')
c.execute('PRAGMA foreign_keys=ON')
for path in migrations:
    if path.name < target.name:
        c.executescript(path.read_text())

# Data that exists before 0017: a PDF version used by two preachings, a PDF with no stored file, a link version.
c.execute("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES('u1','a@example.test','A')")
c.execute("INSERT INTO workspaces(id,name,owner_account_id) VALUES('w1','One','u1'),('w2','Two','u1')")
c.execute("INSERT INTO sermons(id,workspace_id,title) VALUES('s1','w1','S1'),('s2','w2','S2')")
V = "INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,r2_object_key) VALUES(?,?,?,?,?,?)"
c.execute(V, ('v1', 'w1', 's1', 'Printed', 'pdf', 'workspaces/w1/pdfs/aa.pdf'))
c.execute(V, ('v2', 'w1', 's1', 'Empty pdf', 'pdf', None))
c.execute(V, ('v3', 'w1', 's1', 'Doc', 'google_doc', None))
c.execute(V, ('v4', 'w2', 's2', 'Other', 'pdf', 'workspaces/w2/pdfs/bb.pdf'))
E = "INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id) VALUES(?,?,?,?)"
for row in [('e1', 'w1', 's1', 'v1'), ('e2', 'w1', 's1', 'v1'), ('e3', 'w1', 's1', 'v2'), ('e4', 'w1', 's1', 'v3'),
            ('e5', 'w1', 's1', None), ('e6', 'w2', 's2', 'v4')]:
    c.execute(E, row)

c.executescript(target.read_text())

rows = c.execute("SELECT event_id,kind,label,r2_object_key,content_type,source_version_id,workspace_id FROM preaching_notes ORDER BY event_id").fetchall()
assert rows == [
    ('e1', 'pdf', 'Printed', 'workspaces/w1/pdfs/aa.pdf', 'application/pdf', 'v1', 'w1'),
    ('e2', 'pdf', 'Printed', 'workspaces/w1/pdfs/aa.pdf', 'application/pdf', 'v1', 'w1'),
    ('e6', 'pdf', 'Other', 'workspaces/w2/pdfs/bb.pdf', 'application/pdf', 'v4', 'w2'),
], rows  # only preachings whose version holds a stored PDF are copied, each into its own workspace
ids = [r[0] for r in c.execute('SELECT id FROM preaching_notes')]
assert len(set(ids)) == 3 and all(len(i) == 36 and i[14] == '4' and i[19] in '89ab' for i in ids), 'ids are UUID v4 shaped and unique'
# The source column is kept: the version still points at its file.
assert c.execute("SELECT r2_object_key FROM sermon_versions WHERE id='v1'").fetchone()[0] == 'workspaces/w1/pdfs/aa.pdf'

blocked = 0
def expect_block(sql, args=()):
    global blocked
    try:
        c.execute(sql, args)
    except sqlite3.IntegrityError:
        blocked += 1
    else:
        raise AssertionError('Invalid write unexpectedly succeeded: ' + sql)

N = "INSERT INTO preaching_notes(id,workspace_id,event_id,kind,label,r2_object_key,google_document_id,source_version_id) VALUES(?,?,?,?,?,?,?,?)"
c.execute(N, ('n1', 'w1', 'e1', 'pdf', 'Second print', 'workspaces/w1/pdfs/cc.pdf', None, None))   # several notes per preaching
c.execute(N, ('n2', 'w1', 'e1', 'text', 'Pasted', None, None, None))
c.execute(N, ('n3', 'w1', 'e1', 'google_doc', 'Doc', None, 'docId0000001', None))
c.execute(N, ('n4', 'w1', 'e1', 'drive', 'File', None, 'driveId000001', None))
c.execute(N, ('n5', 'w1', 'e1', 'docx', 'Word', 'workspaces/w1/docx/dd.docx', None, None))
assert c.execute("SELECT COUNT(*) FROM preaching_notes WHERE event_id='e1'").fetchone()[0] == 6
expect_block(N, ('n6', 'w1', 'e1', 'markdown', 'Bad kind', None, None, None))                       # five kinds only
expect_block(N, ('n7', 'w1', 'e1', 'pdf', 'No file', None, None, None))                              # pdf needs a file
expect_block(N, ('n8', 'w1', 'e1', 'text', 'Text with file', 'workspaces/w1/x', None, None))          # text holds no file
expect_block(N, ('n9', 'w1', 'e1', 'google_doc', 'No id', None, None, None))                         # google kinds need an id
expect_block(N, ('n10', 'w1', 'e1', 'google_doc', 'File and id', 'workspaces/w1/x', 'docId0000001', None))
expect_block(N, ('n11', 'w1', 'e1', 'text', '   ', None, None, None))                                # blank label
expect_block(N, ('n12', 'w2', 'e1', 'text', 'Cross workspace', None, None, None))                    # event is in w1
expect_block(N, ('n13', 'w1', 'nope', 'text', 'Missing event', None, None, None))
expect_block(N, ('n14', 'w1', 'e1', 'pdf', 'Backfill twice', 'workspaces/w1/pdfs/aa.pdf', None, 'v1'))  # the copy cannot repeat
expect_block(N, ('n1', 'w1', 'e2', 'text', 'Duplicate id', None, None, None))
expect_block("UPDATE preaching_notes SET size_bytes=-1 WHERE id='n1'")
K = "INSERT INTO preaching_notes(id,workspace_id,event_id,kind,label,idempotency_key,request_fingerprint) VALUES(?,?,?,'text','K',?,?)"
c.execute(K, ('k1', 'w1', 'e2', 'retry-key-0001', '["text"]'))
c.execute(K, ('k2', 'w1', 'e3', 'retry-key-0001', '["text"]'))                 # the same key on another preaching is a different note
expect_block(K, ('k3', 'w1', 'e2', 'retry-key-0001', '["text"]'))              # one key, one note per preaching
expect_block(K, ('k4', 'w1', 'e2', 'short', '["text"]'))                       # key length floor
expect_block(K, ('k5', 'w1', 'e2', 'retry-key-0002', None))                    # a key needs its fingerprint
expect_block(K, ('k6', 'w1', 'e2', None, '["text"]'))                          # and the fingerprint its key
c.execute(K, ('k7', 'w1', 'e2', None, None))                                   # keyless notes may repeat freely
c.execute(K, ('k8', 'w1', 'e2', None, None))

c.execute("DELETE FROM preaching_events WHERE id='e1'")
assert c.execute("SELECT COUNT(*) FROM preaching_notes WHERE event_id='e1'").fetchone()[0] == 0, 'notes cascade with their preaching'
c.execute("DELETE FROM workspaces WHERE id='w2'")
assert c.execute("SELECT COUNT(*) FROM preaching_notes WHERE workspace_id='w2'").fetchone()[0] == 0, 'notes cascade with their workspace'
assert c.execute("SELECT COUNT(*) FROM sermon_versions WHERE id='v1'").fetchone()[0] == 1, 'deleting a note target never touches versions'
print(f'preaching_notes schema ok ({blocked} invalid writes blocked)')
