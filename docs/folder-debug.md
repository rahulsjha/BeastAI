# Debug mode: questions about a folder

In **Debug** mode, ask about code on your Mac by typing or speaking:

- "check my downloads folder, fitbot project, find the bug and give corrected code"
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
| `src-tauri/src/claude_cli.rs`, `scripts/webtest-bridge.py` | Run it, in the app and in the browser version |

Test the sandbox with the real CLI: `cd src-tauri && cargo test folder_tests -- --include-ignored`
