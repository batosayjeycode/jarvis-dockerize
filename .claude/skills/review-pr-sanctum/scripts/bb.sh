#!/usr/bin/env bash
# Minimal Bitbucket Cloud REST helper for the review-pr-sanctum skill.
#
# Auth: BITBUCKET_EMAIL (Atlassian account email) + BITBUCKET_API_TOKEN.
# Credentials are passed to curl via stdin config so they never appear in argv.
#
# Usage:
#   bb.sh fetch   <workspace> <repo> <pr_id> <out_dir>
#   bb.sh comment <workspace> <repo> <pr_id> <comment_json_file>
#
# comment_json_file is a Bitbucket comment payload, e.g.
#   {"content":{"raw":"..."},"inline":{"path":"app/x.js","to":42}}
# (use "from" instead of "to" for a line that only exists in the old file;
#  omit "inline" for a general PR comment)

set -euo pipefail

API="https://api.bitbucket.org/2.0"

usage() {
	sed -n '2,14p' "$0"
	exit 1
}

cmd="${1:-}"
[ "$cmd" = fetch ] || [ "$cmd" = comment ] || usage
shift
[ $# -eq 4 ] || usage

: "${BITBUCKET_EMAIL:?BITBUCKET_EMAIL is not set}"
: "${BITBUCKET_API_TOKEN:?BITBUCKET_API_TOKEN is not set}"

bb_curl() {
	curl -sS -f -L -K - "$@" <<EOF
user = "${BITBUCKET_EMAIL}:${BITBUCKET_API_TOKEN}"
EOF
}

# Reads a JSON file and prints the result of a JS expression over it (bound to `d`).
js() {
	node -e 'const d = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); const r = eval(process.argv[2]); process.stdout.write(typeof r === "string" ? r : JSON.stringify(r, null, 2));' "$1" "$2"
}

# Follows `next` links and merges every page's `values` into one JSON array.
bb_paged() {
	local url="$1" out="$2" tmp i=0
	tmp="$(mktemp -d)"
	while [ -n "$url" ]; do
		bb_curl "$url" >"$tmp/$i.json"
		url="$(js "$tmp/$i.json" 'd.next || ""')"
		i=$((i + 1))
	done
	node -e 'const fs = require("fs"); const dir = process.argv[1]; const pages = fs.readdirSync(dir).sort((a, b) => parseInt(a) - parseInt(b)); process.stdout.write(JSON.stringify(pages.flatMap((f) => JSON.parse(fs.readFileSync(dir + "/" + f, "utf8")).values), null, 2));' "$tmp" >"$out"
	rm -rf "$tmp"
}

case "$cmd" in
fetch)
	ws="$1" repo="$2" id="$3" out="$4"
	mkdir -p "$out"
	base="$API/repositories/$ws/$repo/pullrequests/$id"
	bb_curl "$base" >"$out/pr.json"
	bb_curl "$base/diff" >"$out/diff.patch"
	bb_paged "$base/diffstat?pagelen=100" "$out/diffstat.json"
	bb_paged "$base/comments?pagelen=100" "$out/comments.json"
	js "$out/pr.json" '[
		"title:  " + d.title,
		"author: " + d.author.display_name,
		"state:  " + d.state,
		"source: " + d.source.branch.name + " @ " + d.source.commit.hash,
		"dest:   " + d.destination.branch.name + " @ " + d.destination.commit.hash,
	].join("\n")'
	echo
	echo "files:  $(js "$out/diffstat.json" 'String(d.length)')  comments: $(js "$out/comments.json" 'String(d.length)')"
	echo "saved to $out"
	;;
comment)
	ws="$1" repo="$2" id="$3" file="$4"
	res="$(mktemp)"
	bb_curl -X POST -H "Content-Type: application/json" \
		--data @"$file" \
		"$API/repositories/$ws/$repo/pullrequests/$id/comments" >"$res"
	js "$res" '"posted comment " + d.id + ": " + d.links.html.href'
	echo
	rm -f "$res"
	;;
esac
