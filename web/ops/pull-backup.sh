#!/bin/bash
# Copies the server's rotating daily database backups to this Mac. Same seven file names are
# overwritten, so erased personal data also leaves these copies within about a week.
set -euo pipefail
umask 077
DEST="$HOME/Library/Application Support/BirakGez/backups"
mkdir -p "$DEST"
DAY=$(date -u +%w)
TMP=$(mktemp "$DEST/.incoming.XXXXXX")
trap 'rm -f "$TMP"' EXIT
ssh -o BatchMode=yes -o ConnectTimeout=20 oracle "docker exec birakgez node -e \"
const{DatabaseSync:D}=require('node:sqlite'),fs=require('node:fs'),f='/app/var/pull.sqlite';fs.rmSync(f,{force:true});
new D('/app/var/birakgez.sqlite').prepare('VACUUM INTO ?').run(f);process.on('exit',()=>fs.rmSync(f,{force:true}));fs.createReadStream(f).pipe(process.stdout)\"" > "$TMP"
[ "$(/usr/bin/sqlite3 "$TMP" 'PRAGMA integrity_check')" = ok ]
mv "$TMP" "$DEST/birakgez-$DAY.sqlite"
find "$DEST" -name 'birakgez-*.sqlite' -mtime +8 -delete
echo "$(date -u +%FT%TZ) backup ok: birakgez-$DAY.sqlite"
