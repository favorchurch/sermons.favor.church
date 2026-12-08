#!/usr/bin/env python3
"""Apply all migrations and verify the tags schema (0016) guards."""
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parent.parent
c = sqlite3.connect(':memory:')
c.execute('PRAGMA foreign_keys=ON')
paths = sorted((root / 'migrations').glob('*.sql'))
assert any(p.name == '0016_tags.sql' for p in paths), 'migration 0016_tags.sql is missing'
for path in paths:
    c.executescript(path.read_text())
c.execute("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES('u1','a@example.test','A'),('u2','b@example.test','B')")
c.execute("INSERT INTO workspaces(id,name,owner_account_id) VALUES('w1','One','u1'),('w2','Two','u2')")
c.execute("INSERT INTO sermons(id,workspace_id,title) VALUES('s1','w1','S1'),('s2','w2','S2')")
blocked = 0
def expect_block(sql, args=()):
    global blocked
    try:
        c.execute(sql, args)
    except sqlite3.IntegrityError:
        blocked += 1
    else:
        raise AssertionError('Invalid write unexpectedly succeeded: ' + sql)
T = "INSERT INTO tags(id,workspace_id,name,name_key) VALUES(?,?,?,?)"
c.execute(T, ('t1', 'w1', 'Grace', 'grace'))
c.execute(T, ('t2', 'w2', 'Grace', 'grace'))          # the same name in another workspace is a separate tag
expect_block(T, ('t3', 'w1', 'GRACE', 'grace'))        # one tag per workspace and name_key
expect_block(T, ('t4', 'w1', '', 'x'))                 # name 1 to 40 characters
expect_block(T, ('t5', 'w1', 'x' * 41, 'x'))
expect_block(T, ('t6', 'w1', 'Ok', ''))                # key cannot be empty
expect_block(T, ('t7', 'nope', 'Ok', 'ok'))            # workspace must exist
c.execute(T, ('t8', 'w1', 'x' * 40, 'x' * 40))
ST = "INSERT INTO sermon_tags(workspace_id,sermon_id,tag_id,status,position) VALUES(?,?,?,?,?)"
c.execute(ST, ('w1', 's1', 't1', 'manual', 0))
expect_block(ST, ('w1', 's1', 't1', 'accepted', 1))     # one row per sermon and tag
expect_block(ST, ('w1', 's1', 't8', 'pending', 1))      # status is one of five values
expect_block(ST, ('w1', 's1', 't8', 'hidden', -1))      # position is not negative
expect_block(ST, ('w1', 's2', 't2', 'manual', 0))        # sermon and tag must share the workspace (sermon is in w2)
expect_block(ST, ('w2', 's2', 't1', 'manual', 0))        # tag t1 belongs to w1
for status in ('accepted', 'hidden', 'removed'):
    c.execute("DELETE FROM sermon_tags WHERE tag_id='t8'")
    c.execute(ST, ('w1', 's1', 't8', status, 1))
c.execute("DELETE FROM tags WHERE id='t8'")
assert c.execute('SELECT COUNT(*) FROM sermon_tags WHERE tag_id=?', ('t8',)).fetchone()[0] == 0, 'rows cascade with their tag'
c.execute("DELETE FROM sermons WHERE id='s1'")
assert c.execute('SELECT COUNT(*) FROM sermon_tags').fetchone()[0] == 0, 'rows cascade with their sermon'
assert c.execute('SELECT COUNT(*) FROM tags WHERE id=?', ('t1',)).fetchone()[0] == 1, 'a tag outlives its sermons'
assert blocked == 10, blocked
assert c.execute('PRAGMA foreign_key_check').fetchall() == []
print('Tags schema verified; invalid writes blocked:', blocked)
