"""T-09 acceptance: packages/protocol and packages/board build and are importable
from server/ and app/ (by package name, through the root npm workspace).

Needs `make packages-test` first (root `npm ci` plus `npm run build`); `make test`
runs it before this file.
"""
from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

IMPORT_JS = """
import { PROTOCOL_VERSION, parseClientMessage } from "@buildparty/protocol";
import { createBoard, join, applyClientMessage } from "@buildparty/board";
let r = createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: 5 });
r = join(r.state, { id: "m2", name: "Ana" });
const msg = { v: PROTOCOL_VERSION, type: "start-phase", phase: "ideate" };
if (!parseClientMessage(msg).success) throw new Error("message did not parse");
r = applyClientMessage(r.state, "m1", msg);
console.log(JSON.stringify({ ok: r.ok, phase: r.state.party.phase, members: r.state.members.length }));
"""

IMPORT_TS = """
import type { BoardState, ClientMessage } from "@buildparty/protocol";
import { createBoard, type ActionResult } from "@buildparty/board";
const r: ActionResult = createBoard({ partyId: "p1", host: { id: "m1", name: "Mike" }, budgetUsd: 5 });
const s: BoardState | undefined = r.ok ? r.state : undefined;
const m: ClientMessage = { v: 1, type: "approve-plan" };
// @ts-expect-error unknown phase must not typecheck
const bad: ClientMessage = { v: 1, type: "start-phase", phase: "nap" };
export { s, m, bad };
"""


def built() -> bool:
    return all(
        (ROOT / "packages" / p / "dist" / "index.js").is_file()
        and (ROOT / "node_modules" / "@buildparty" / p).exists()
        for p in ("protocol", "board")
    )


class PackagesImportTest(unittest.TestCase):
    def setUp(self) -> None:
        if not built():
            self.fail("packages are not built: run `make packages-test` (root npm ci + build) first")

    def test_node_import_from_server_and_app(self) -> None:
        for consumer in ("server", "app"):
            with self.subTest(consumer=consumer), tempfile.TemporaryDirectory(dir=ROOT / consumer) as tmp:
                script = Path(tmp) / "import-check.mjs"
                script.write_text(IMPORT_JS)
                out = subprocess.run(["node", str(script)], capture_output=True, text=True, timeout=60)
                self.assertEqual(out.returncode, 0, out.stderr)
                self.assertEqual(json.loads(out.stdout), {"ok": True, "phase": "ideate", "members": 2})

    def test_typescript_types_from_server_and_app(self) -> None:
        tsc = ROOT / "node_modules" / ".bin" / "tsc"
        self.assertTrue(tsc.exists(), "typescript missing from the root workspace")
        for consumer in ("server", "app"):
            with self.subTest(consumer=consumer), tempfile.TemporaryDirectory(dir=ROOT / consumer) as tmp:
                (Path(tmp) / "check.ts").write_text(IMPORT_TS)
                (Path(tmp) / "tsconfig.json").write_text(json.dumps({
                    "compilerOptions": {
                        "target": "ES2022", "module": "NodeNext", "moduleResolution": "NodeNext",
                        "strict": True, "noEmit": True, "skipLibCheck": True, "types": [],
                    },
                    "include": ["check.ts"],
                }))
                out = subprocess.run([str(tsc), "-p", tmp], capture_output=True, text=True, timeout=120)
                self.assertEqual(out.returncode, 0, out.stdout + out.stderr)

    def test_protocol_doc_exists(self) -> None:
        doc = ROOT / "docs" / "protocol.md"
        self.assertTrue(doc.is_file())
        self.assertIn("# BuildParty protocol", doc.read_text())


if __name__ == "__main__":
    unittest.main()
