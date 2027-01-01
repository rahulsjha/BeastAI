#!/bin/bash
# ./open SOURCE ['grep pattern']: copy a project here in one step, and make ./check.
#   code/    the copy to fix        before/  an untouched copy, to compare with
src="${1%/}"; pattern="$2"; here="$(cd "$(dirname "$0")" && pwd)"; cd "$here" || exit 1
[ -e "$src" ] || { echo "Not found: $src. Newest in Downloads:"; ls -t ~/Downloads | head -25; exit 1; }
rm -rf code before; mkdir code
if [ -f "$src" ]; then cp "$src" code/; else
  rsync -a --max-size=5m --exclude node_modules --exclude .venv --exclude venv --exclude .git --exclude '.env' --exclude '.env.*' \
    --exclude .gitmodules --exclude .vscode --exclude .idea --exclude .claude --exclude .mcp.json \
    --exclude dist --exclude build --exclude target --exclude __pycache__ --exclude .next "$src/" code/ || echo "WARNING: some files could not be copied (see above)"
  for dep in node_modules .venv venv; do [ -e "$src/$dep" ] && ln -s "$src/$dep" "code/$dep"; done
fi
cp -R code before

cat > check <<'CHECK'
#!/bin/bash
# ./check 'command': run it on the old code and the new code at the same time.
cd "$(dirname "$0")" || exit 1
run() {
  cd "$1" || exit 1
  export PYTHONPATH="$PWD/src:$PWD/lib:$PWD" PYTHONDONTWRITEBYTECODE=1 PATH="$PWD/.venv/bin:$PWD/venv/bin:$PWD/node_modules/.bin:$PATH"
  perl -e 'alarm 90; exec @ARGV' bash -c "$2" 2>&1 | tail -n 14 | cut -c1-300
}
(run before "$1") > .before.out & (run code "$1") > .after.out & wait
echo "=== BEFORE (old code)"; cat .before.out; echo "=== AFTER (code/)"; cat .after.out
CHECK
chmod +x check

cd code || exit 1
echo "== $src: $(find . -type f | wc -l | tr -d ' ') files. Code files, largest first:"
find . -type f \( -name '*.py' -o -name '*.js' -o -name '*.ts' -o -name '*.tsx' -o -name '*.jsx' -o -name '*.go' -o -name '*.rs' -o -name '*.java' -o -name '*.rb' -o -name '*.c' -o -name '*.cpp' -o -name '*.swift' -o -name '*.kt' -o -name '*.php' -o -name '*.sh' \) -exec wc -l {} + | sort -rn | grep -v ' total$' | head -40
echo "== Test command:"
if ls package.json >/dev/null 2>&1; then echo "npm test --silent"
elif ls Cargo.toml >/dev/null 2>&1; then echo "cargo test --offline"
elif ls go.mod >/dev/null 2>&1; then echo "go test ./..."
else echo "python3 -m pytest -q --no-header -p no:cacheprovider -o addopts='' FILE   (src/ and . are already on PYTHONPATH)"; fi
if [ -n "$pattern" ]; then echo "== grep: $pattern"; grep -rnE --exclude-dir=node_modules --exclude-dir=.venv --exclude-dir=docs -I "$pattern" . | cut -c1-180 | head -40; fi
