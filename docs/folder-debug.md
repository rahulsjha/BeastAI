# Debug mode: questions about a folder

In **Debug** mode, ask about code on your Mac by typing or speaking:

- "check my downloads folder, invoice project, find the bug and give corrected code"
- "open ~/code/app/main.py and fix the error"

Beast finds the folder, copies the code, runs its tests, fixes the cause, runs the tests again, and answers with the complete corrected code and the results before and after. Follow-up questions stay with the same code.

## How it stays safe

- Claude works on a copy in `~/Library/Caches/beast-folder-debug`. Copies older than a day are removed.
- The macOS sandbox blocks writes anywhere else, and blocks the network.
- `.env` files, `~/.ssh`, `~/.aws`, `~/.config` and the keychains can't be read.
- ✕ stops the run. A run also stops after 10 minutes.

## Where the code is

| File | What it does |
|---|---|
| `src/lib/folder-question.ts` | Decides if a question is about a folder |
| `src/config/modes.ts` (`getFolderDebugDef`) | The layout of the answer |
| `src-tauri/src/folder_debug.txt` | The steps Claude follows |
| `src-tauri/src/folder_debug.json` | The sandbox rules |
| `src-tauri/src/folder_open.sh` | Copies a project in one step, and runs tests on the old and new code together |
| `src-tauri/src/claude_cli.rs`, `scripts/webtest-bridge.py` | Run it, in the app and in the browser version |

Test the sandbox with the real CLI: `cd src-tauri && cargo test folder_tests -- --include-ignored`

## How accurate and how fast (1 January 2027, Opus 5.5, medium effort)

20 real bugs from 19 open-source Python projects, taken from just before the official fix. Each question described only the symptom. Each answer was marked with the project's own tests for that fix, which Claude never saw, plus the rest of its test suite.

| Set | Correct | Typical time |
|---|---|---|
| 10 bugs used while tuning: xmltodict, tinydb, parse, more-itertools, cachetools, click, lark, humanize, attrs, sqlparse | 9 of 10 | 37 s |
| 10 unseen bugs: arrow, python-dotenv, werkzeug, wcwidth, mistune, deepdiff, tenacity, marshmallow, python-slugify, tinydb | 10 of 10 | 52 s |

- Four questions ran at a time. One question alone took 26 to 44 seconds.
- Before tuning, the first set took 87 seconds (10 of 10).
- The miss: in click, an option declared twice with the same name should only warn, but the fix raised an error.
- Low effort was no faster and got 8 of 10, one of them lost to a copying bug that is now fixed. Opus 5.6 got 10 of 10 but was slower.
- These are single runs, so expect a miss now and then. Only Python was measured.
