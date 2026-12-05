#!/usr/bin/env python3
"""Verify migration 0010 (locations) is additive only and guards place metadata.

Applies 0001-0009, seeds rows, snapshots every existing preaching_events, sermons and sermon_versions
row, applies 0010 and proves nothing existing changed. Also scans 0010 for any statement that is not
ALTER TABLE ADD COLUMN, CREATE TABLE or CREATE INDEX.
"""
import re
import sqlite3
from pathlib import Path

root = Path(__file__).resolve().parent.parent
migrations = sorted((root / 'migrations').glob('*.sql'))
target = root / 'migrations' / '0010_locations.sql'
assert target in migrations, '0010_locations.sql is missing'

# 1. Static scan: strip comments, split on ';', every statement must be additive.
text = re.sub(r'--[^\n]*', '', target.read_text())
statements = [s.strip() for s in text.split(';') if s.strip()]
assert statements, '0010 has no statements'
ALLOWED = (r'^ALTER\s+TABLE\s+\w+\s+ADD\s+COLUMN\s', r'^CREATE\s+TABLE\s', r'^CREATE\s+(UNIQUE\s+)?INDEX\s')
for statement in statements:
    assert any(re.match(p, statement, re.I) for p in ALLOWED), 'Not additive: ' + statement[:80]
    assert not re.search(r'\b(DROP|DELETE|UPDATE|INSERT|REPLACE)\b', statement, re.I), 'Data or drop statement: ' + statement[:80]

# 2. Behaviour: existing rows survive byte for byte.
c = sqlite3.connect(':memory:')
c.execute('PRAGMA foreign_keys=ON')
for path in migrations:
    if path == target:
        break
    c.executescript(path.read_text())
c.execute("INSERT INTO user_accounts(id,email_normalized,display_name) VALUES('u1','a@example.test','A')")
c.execute("INSERT INTO workspaces(id,name,owner_account_id) VALUES('w1','One','u1')")
c.execute("INSERT INTO sermons(id,workspace_id,title) VALUES('s1','w1','S1'),('s2','w1','S2')")
c.execute("INSERT INTO sermon_versions(id,workspace_id,sermon_id,label,source_type,google_document_id) VALUES('v1','w1','s1','Original','google_doc','docid-0000000001')")
c.execute("INSERT INTO places(id,workspace_id,display_name) VALUES('p1','w1','Harbor'),('p2','w1','Empty')")
c.execute("INSERT INTO preaching_events(id,workspace_id,sermon_id,version_id,place_id,preached_on,date_precision) VALUES('e1','w1','s1','v1','p1','2026-01-04','exact'),('e2','w1','s1',NULL,NULL,NULL,'unknown')")
tables = ('preaching_events', 'sermons', 'sermon_versions')
before = {t: c.execute(f'SELECT * FROM {t} ORDER BY id').fetchall() for t in tables}
place_before = c.execute('SELECT id, workspace_id, display_name, created_at, updated_at FROM places ORDER BY id').fetchall()
counts_before = {t: c.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0] for t in tables}
c.executescript(target.read_text())
after = {t: c.execute(f'SELECT * FROM {t} ORDER BY id').fetchall() for t in tables}
assert after == before, 'migration 0010 changed existing rows'
assert {t: c.execute(f'SELECT COUNT(*) FROM {t}').fetchone()[0] for t in tables} == counts_before
assert c.execute('SELECT id, workspace_id, display_name, created_at, updated_at FROM places ORDER BY id').fetchall()== place_before
row = c.execute('SELECT city, country, cover, thumbnail_key, thumbnail_content_type, thumbnail_updated_at, thumbnail_version FROM places WHERE id=?', ('p1',)).fetchone()
assert row == (None, None, None, None, None, None, 0), row

# 3. Guards on the new columns.
blocked = 0
def expect_block(sql, args=()):
    global blocked
    try:
        c.execute(sql, args)
    except sqlite3.IntegrityError:
        blocked += 1
    else:
        raise AssertionError('Invalid write unexpectedly succeeded: ' + sql)
expect_block("UPDATE places SET cover = 6 WHERE id = 'p1'")
expect_block("UPDATE places SET cover = -1 WHERE id = 'p1'")
expect_block("UPDATE places SET thumbnail_content_type = 'image/gif' WHERE id = 'p1'")
expect_block("UPDATE places SET thumbnail_content_type = 'image/svg+xml' WHERE id = 'p1'")
expect_block("UPDATE places SET thumbnail_version = -1 WHERE id = 'p1'")
c.execute("UPDATE places SET cover = 5, city = 'Manila', thumbnail_content_type = 'image/webp' WHERE id = 'p1'")
c.execute("UPDATE places SET cover = NULL WHERE id = 'p1'")
assert blocked == 5, blocked
assert c.execute('PRAGMA foreign_key_check').fetchall() == []
indexes = {r[1] for r in c.execute("PRAGMA index_list('preaching_events')")}
assert {'idx_preaching_place_sermon', 'idx_preaching_sermon_occasion'} <= indexes, indexes
print('Locations schema verified; 0010 is additive, existing rows untouched, invalid writes blocked:', blocked)
