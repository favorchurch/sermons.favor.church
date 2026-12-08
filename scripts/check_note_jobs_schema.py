#!/usr/bin/env python3
"""Verify migration 0013 (note jobs): the backfill of existing notes, status and kind guards, cascades and scoping."""
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parent.parent
migrations = sorted((root / 'migrations').glob('*.sql'))
target = root / 'migrations' / '0013_note_jobs.sql'
assert target in migrations, '0013_note_jobs.sql is missing'

c = sqlite3.connect(':memory:')
c.execute('PRAGMA foreign_keys=ON')
for path in migrations:
    if path.name < target.name:
        c.executescript(path.read_text())

# Notes that exist before 0013: a copied PDF and a pasted text note, in two workspaces.
c.execute("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES('u1','a@example.test','A')")
c.execute("INSERT INTO workspaces(id,name,owner_account_id) VALUES('w1','One','u1'),('w2','Two','u1')")
c.execute("INSERT INTO sermons(id,workspace_id,title) VALUES('s1','w1','S1'),('s2','w2','S2')")
c.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id) VALUES('e1','w1','s1'),('e2','w2','s2')")
N = "INSERT INTO preaching_notes(id,workspace_id,event_id,kind,label,r2_object_key) VALUES(?,?,?,?,?,?)"
c.execute(N, ('n1', 'w1', 'e1', 'pdf', 'Printed', 'workspaces/w1/pdfs/aa.pdf'))
c.execute(N, ('n2', 'w1', 'e1', 'text', 'Pasted', None))
c.execute(N, ('n3', 'w2', 'e2', 'text', 'Other', None))

c.executescript(target.read_text())

jobs = c.execute("SELECT workspace_id,note_id,status,attempts,error_code,lease_until FROM note_jobs ORDER BY note_id").fetchall()
assert jobs == [('w1', 'n1', 'pending', 0, None, None), ('w1', 'n2', 'pending', 0, None, None), ('w2', 'n3', 'pending', 0, None, None)], jobs

blocked = 0
def expect_block(sql, args=()):
    global blocked
    try:
        c.execute(sql, args)
    except sqlite3.IntegrityError:
        blocked += 1
    else:
        raise AssertionError('Invalid write unexpectedly succeeded: ' + sql)

# One job per note, only for a note that exists in that workspace, with a known status.
expect_block("INSERT INTO note_jobs(workspace_id,note_id) VALUES('w1','n1')")
expect_block("INSERT INTO note_jobs(workspace_id,note_id) VALUES('w1','nope')")
expect_block("INSERT INTO note_jobs(workspace_id,note_id) VALUES('w2','n1')")
expect_block("UPDATE note_jobs SET status='stuck' WHERE note_id='n1'")
expect_block("UPDATE note_jobs SET attempts=-1 WHERE note_id='n1'")
for status in ('pending', 'running', 'done', 'failed', 'skipped'):
    c.execute("UPDATE note_jobs SET status=? WHERE note_id='n1'", (status,))

# Keywords: per note, no duplicates, not empty, not absurdly long, scoped to the note's workspace.
K = "INSERT INTO note_keywords(workspace_id,note_id,keyword,score) VALUES(?,?,?,?)"
c.execute(K, ('w1', 'n1', 'covenant', 2.5))
c.execute(K, ('w1', 'n1', 'covenant love', 3.1))
c.execute(K, ('w1', 'n2', 'covenant', 1.0))
expect_block(K, ('w1', 'n1', 'covenant', 9.0))
expect_block(K, ('w1', 'n1', '', 1.0))
expect_block(K, ('w1', 'n1', 'x' * 101, 1.0))
expect_block(K, ('w2', 'n1', 'covenant', 1.0))
expect_block(K, ('w1', 'nope', 'covenant', 1.0))
assert c.execute("SELECT 1 FROM sqlite_master WHERE name='idx_note_keywords_lookup'").fetchone(), 'keyword lookup index'

# Generated marker: kind and state are fixed, one row per value ignoring case, scoped to the sermon's workspace.
G = "INSERT INTO sermon_generated_metadata(workspace_id,sermon_id,kind,value,state) VALUES(?,?,?,?,?)"
c.execute(G, ('w1', 's1', 'tag', 'Covenant', 'applied'))
c.execute(G, ('w1', 's1', 'reference', 'Romans 8:28', 'removed'))
expect_block(G, ('w1', 's1', 'tag', 'covenant', 'applied'))     # same value, different case
expect_block(G, ('w1', 's1', 'topic', 'x', 'applied'))
expect_block(G, ('w1', 's1', 'tag', 'x', 'pending'))
expect_block(G, ('w1', 's1', 'tag', '   ', 'applied'))
expect_block(G, ('w2', 's1', 'tag', 'other', 'applied'))        # s1 is in w1
expect_block(G, ('w1', 'nope', 'tag', 'other', 'applied'))

# Cascades: deleting a note takes its job and keywords, deleting a sermon takes its markers, a workspace takes all.
c.execute("DELETE FROM preaching_notes WHERE id='n2'")
assert c.execute("SELECT COUNT(*) FROM note_jobs WHERE note_id='n2'").fetchone()[0] == 0, 'job cascades with its note'
assert c.execute("SELECT COUNT(*) FROM note_keywords WHERE note_id='n2'").fetchone()[0] == 0, 'keywords cascade with their note'
assert c.execute("SELECT COUNT(*) FROM note_jobs WHERE note_id='n1'").fetchone()[0] == 1, 'other notes are untouched'
c.execute("DELETE FROM sermons WHERE id='s1'")
assert c.execute("SELECT COUNT(*) FROM sermon_generated_metadata").fetchone()[0] == 0, 'markers cascade with their sermon'
assert c.execute("SELECT COUNT(*) FROM note_jobs WHERE workspace_id='w1'").fetchone()[0] == 0, 'jobs cascade with the sermon through its events and notes'
c.execute("DELETE FROM workspaces WHERE id='w2'")
assert c.execute("SELECT COUNT(*) FROM note_jobs").fetchone()[0] == 0, 'jobs cascade with their workspace'
print(f'note_jobs schema ok ({blocked} invalid writes blocked)')
