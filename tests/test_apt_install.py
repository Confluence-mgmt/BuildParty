"""T-15c: scripts/ci/apt-install.sh, the only way CI calls apt.

The wrapper runs against stub apt-get, dpkg and dpkg-query programs and a
scratch /etc/apt, so these tests need no root and no network.
"""
from __future__ import annotations

import os
import re
import stat
import subprocess
import tempfile
import textwrap
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WRAPPER = ROOT / "scripts" / "ci" / "apt-install.sh"
PACKAGES = ROOT / "scripts" / "ci" / "display-packages.txt"

MS_URL = "https://packages.microsoft.com/ubuntu/26.04/prod"
UBUNTU_MIRROR = "http://azure.archive.ubuntu.com/ubuntu/"

# Stub apt-get. Logs each call; STUB_MODE picks how `update` fails.
APT_STUB = r"""#!/usr/bin/env bash
echo "apt-get $*" >> "$STUB_LOG"
n_file="$STUB_DIR/update-count"
case " $* " in
  *" update "*)
    n=$(( $(cat "$n_file" 2>/dev/null || echo 0) + 1 )); echo "$n" > "$n_file"
    fail() { echo "E: Failed to fetch $1/dists/resolute/InRelease  403  Forbidden [IP: 13.107.213.70 443]" >&2; exit 100; }
    case "$STUB_MODE" in
      ok) ;;
      403-once) [ "$n" -eq 1 ] && fail "https://packages.microsoft.com/ubuntu/26.04/prod" ;;
      ms-403) cat "$BP_APT_ETC"/sources.list.d/*.list 2>/dev/null | grep -qs packages.microsoft.com && fail "https://packages.microsoft.com/ubuntu/26.04/prod" ;;
      ubuntu-403) cat "$BP_APT_ETC"/sources.list.d/*.sources 2>/dev/null | grep -qs azure.archive.ubuntu.com && fail "http://azure.archive.ubuntu.com/ubuntu" ;;
      always-403) fail "http://azure.archive.ubuntu.com/ubuntu" ;;
      ms-port-403) cat "$BP_APT_ETC"/sources.list.d/*.list 2>/dev/null | grep -qs packages.microsoft.com && fail "https://packages.microsoft.com:443/ubuntu/26.04/prod" ;;
      mirrorfile-403) cat "$BP_APT_ETC"/sources.list.d/*.sources 2>/dev/null | grep -qs "mirror+file:" && fail "mirror+file:/etc/apt/apt-mirrors.txt" ;;
    esac
    exit 0 ;;
  *" install "*)
    archives=$(printf '%s\n' "$@" | sed -n 's/^Dir::Cache::archives=//p')
    if [[ " $* " == *" --download-only "* ]] && [ -n "$archives" ]; then
      mkdir -p "$archives"
      for a in "$@"; do case "$a" in -*|install|Dir::*|Acquire::*) ;; *) : > "$archives/${a}_1.0_amd64.deb" ;; esac; done
    fi
    exit 0 ;;
esac
exit 0
"""

DPKG_STUB = r"""#!/usr/bin/env bash
echo "dpkg $*" >> "$STUB_LOG"
[ "${STUB_DPKG_FAIL:-0}" = 1 ] && exit 1
exit 0
"""

DPKG_QUERY_STUB = r"""#!/usr/bin/env bash
# Everything counts as missing unless STUB_INSTALLED=1.
[ "${STUB_INSTALLED:-0}" = 1 ] && { echo "install ok installed"; exit 0; }
exit 1
"""


def _exe(path: Path, body: str) -> Path:
    path.write_text(body)
    path.chmod(path.stat().st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    return path


class AptInstallTest(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="bp-apt-"))
        self.etc = self.tmp / "etc-apt"
        (self.etc / "sources.list.d").mkdir(parents=True)
        (self.etc / "sources.list.d" / "ubuntu.sources").write_text(textwrap.dedent(f"""\
            Types: deb
            URIs: {UBUNTU_MIRROR}
            Suites: resolute resolute-updates
            Components: main universe
            Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg

            Types: deb
            URIs: http://security.ubuntu.com/ubuntu/
            Suites: resolute-security
            Components: main universe
            """))
        (self.etc / "sources.list.d" / "microsoft-prod.list").write_text(
            f"deb [arch=amd64] {MS_URL} resolute main\n")
        self.cache = self.tmp / "cache"
        self.log = self.tmp / "calls.log"
        self.log.touch()
        self.env = {
            "PATH": os.environ["PATH"],
            "HOME": str(self.tmp),
            "STUB_LOG": str(self.log),
            "STUB_DIR": str(self.tmp),
            "BP_APT_GET": str(_exe(self.tmp / "apt-get", APT_STUB)),
            "BP_APT_DPKG": str(_exe(self.tmp / "dpkg", DPKG_STUB)),
            "BP_APT_DPKG_QUERY": str(_exe(self.tmp / "dpkg-query", DPKG_QUERY_STUB)),
            "BP_APT_SUDO": "",
            "BP_APT_ETC": str(self.etc),
            "BP_APT_CACHE": str(self.cache),
            "BP_APT_BACKOFF": "0",
            "CI": "true",
        }

    def run_wrapper(self, *args: str, mode: str = "ok", **extra: str) -> subprocess.CompletedProcess:
        env = {**self.env, "STUB_MODE": mode, **extra}
        return subprocess.run([str(WRAPPER), *args], env=env, capture_output=True, text=True, timeout=60)

    def calls(self) -> list[str]:
        return self.log.read_text().splitlines()

    def updates(self) -> list[str]:
        return [c for c in self.calls() if re.search(r"\bupdate\b", c)]

    # --- the flake itself -------------------------------------------------

    def test_403_on_first_try_succeeds_on_retry(self) -> None:
        r = self.run_wrapper("xvfb", "libgl1", mode="403-once")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(len(self.updates()), 2)
        self.assertTrue(all("Acquire::Retries=3" in c for c in self.updates()))
        self.assertTrue(any(" install " in f" {c} " and "--download-only" not in c for c in self.calls()))

    def test_repeated_third_party_403_switches_that_source_off(self) -> None:
        r = self.run_wrapper("xvfb", mode="ms-403")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse((self.etc / "sources.list.d" / "microsoft-prod.list").exists())
        self.assertTrue((self.etc / "sources.list.d" / "microsoft-prod.list.bp.disabled").exists())
        self.assertIn("packages.microsoft.com", r.stderr)
        # Ubuntu sources untouched.
        self.assertIn(UBUNTU_MIRROR, (self.etc / "sources.list.d" / "ubuntu.sources").read_text())

    def test_sources_are_left_alone_off_ci(self) -> None:
        r = self.run_wrapper("xvfb", mode="ms-403", CI="")
        self.assertNotEqual(r.returncode, 0)
        self.assertTrue((self.etc / "sources.list.d" / "microsoft-prod.list").exists())

    def test_repeated_ubuntu_mirror_403_switches_to_fallback_mirror(self) -> None:
        r = self.run_wrapper("xvfb", mode="ubuntu-403")
        self.assertEqual(r.returncode, 0, r.stderr)
        text = (self.etc / "sources.list.d" / "ubuntu.sources").read_text()
        self.assertNotIn("azure.archive.ubuntu.com", text)
        self.assertIn("http://archive.ubuntu.com/ubuntu", text)
        self.assertIn("http://security.ubuntu.com/ubuntu/", text)
        self.assertTrue((self.etc / "sources.list.d" / "microsoft-prod.list").exists())
        self.assertIn("fallback mirror", r.stderr)

    def test_third_party_403_with_port_is_switched_off(self) -> None:
        r = self.run_wrapper("xvfb", mode="ms-port-403")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse((self.etc / "sources.list.d" / "microsoft-prod.list").exists())

    def test_repeated_403_from_runner_mirror_list_switches_to_fallback(self) -> None:
        # GitHub's hosted images: URIs: mirror+file:/etc/apt/apt-mirrors.txt
        src = self.etc / "sources.list.d" / "ubuntu.sources"
        src.write_text(src.read_text().replace(UBUNTU_MIRROR, "mirror+file:/etc/apt/apt-mirrors.txt"))
        r = self.run_wrapper("xvfb", mode="mirrorfile-403")
        self.assertEqual(r.returncode, 0, r.stderr)
        text = src.read_text()
        self.assertNotIn("mirror+file:", text)
        self.assertIn("URIs: http://archive.ubuntu.com/ubuntu/\n", text)
        self.assertIn("http://security.ubuntu.com/ubuntu/", text)
        self.assertEqual(len(self.updates()), 3)

    def test_every_try_failing_names_packages_and_mirror(self) -> None:
        r = self.run_wrapper("xvfb", "libgl1-mesa-dri", mode="always-403")
        self.assertNotEqual(r.returncode, 0)
        self.assertEqual(len(self.updates()), 3)
        self.assertRegex(r.stderr, r"packages: .*libgl1-mesa-dri")
        self.assertRegex(r.stderr, r"packages: .*xvfb")
        self.assertIn("archive.ubuntu.com", r.stderr)
        self.assertIn("403", r.stderr)
        self.assertFalse(any(" install " in f" {c} " for c in self.calls()))

    # --- the .deb cache ---------------------------------------------------

    def test_miss_fills_cache_then_hit_installs_offline(self) -> None:
        r = self.run_wrapper("xvfb", "xauth")
        self.assertEqual(r.returncode, 0, r.stderr)
        debs = sorted(p.name for p in self.cache.glob("*.deb"))
        self.assertEqual(debs, ["xauth_1.0_amd64.deb", "xvfb_1.0_amd64.deb"])
        self.assertIn("cache miss", r.stderr)

        self.log.write_text("")
        r = self.run_wrapper("xvfb", "xauth", mode="always-403")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("cache hit", r.stderr)
        calls = self.calls()
        self.assertFalse(any(c.startswith("apt-get") for c in calls), calls)
        self.assertTrue(any(c.startswith("dpkg -i") for c in calls), calls)

    def test_failed_cache_install_is_repaired_then_installed_from_network(self) -> None:
        self.assertEqual(self.run_wrapper("xvfb").returncode, 0)
        self.log.write_text("")
        r = self.run_wrapper("xvfb", STUB_DPKG_FAIL="1")
        self.assertEqual(r.returncode, 0, r.stderr)
        calls = self.calls()
        self.assertTrue(calls[0].startswith("dpkg -i"), calls)
        self.assertTrue(any(c.startswith("apt-get install -f") for c in calls), calls)
        self.assertTrue(any("--download-only" in c for c in calls), calls)

    def test_cache_for_other_packages_is_ignored(self) -> None:
        self.assertEqual(self.run_wrapper("xvfb").returncode, 0)
        self.log.write_text("")
        r = self.run_wrapper("xvfb", "xauth")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertTrue(any(c.startswith("apt-get") and " update" in c for c in self.calls()))

    def test_already_installed_does_nothing(self) -> None:
        r = self.run_wrapper("xvfb", STUB_INSTALLED="1", mode="always-403")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(self.calls(), [])

    def test_cache_key_depends_on_package_list(self) -> None:
        a = self.run_wrapper("--cache-key", "xvfb", "xauth")
        b = self.run_wrapper("--cache-key", "xauth", "xvfb")
        c = self.run_wrapper("--cache-key", "xvfb")
        for r in (a, b, c):
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertRegex(r.stdout.strip(), r"^key=apt-[\w.-]+$")
        self.assertEqual(a.stdout, b.stdout)
        self.assertNotEqual(a.stdout, c.stdout)

    def test_package_file(self) -> None:
        r = self.run_wrapper("-f", str(PACKAGES))
        self.assertEqual(r.returncode, 0, r.stderr)
        install = [c for c in self.calls() if "--download-only" in c]
        self.assertEqual(len(install), 1)
        for pkg in ("xvfb", "xauth", "libgl1", "libgl1-mesa-dri", "libglx-mesa0"):
            self.assertIn(f" {pkg}", install[0])

    def test_update_only(self) -> None:
        r = self.run_wrapper("--update-only", mode="ms-403")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertFalse(any(" install " in f" {c} " for c in self.calls()))
        self.assertFalse((self.etc / "sources.list.d" / "microsoft-prod.list").exists())


class NoDirectAptTest(unittest.TestCase):
    """Every apt call in CI goes through the wrapper."""

    FILES = sorted((ROOT / ".github" / "workflows").glob("*.y*ml")) + [ROOT / "Makefile"]

    def test_no_direct_apt_get(self) -> None:
        for f in self.FILES:
            for i, line in enumerate(f.read_text().splitlines(), 1):
                if line.lstrip().startswith("#"):
                    continue
                self.assertNotRegex(line, r"\bapt(-get)?\s+(update|install)\b", f"{f.name}:{i}")

    def test_playwright_with_deps_is_preceded_by_hardened_update(self) -> None:
        for f in self.FILES:
            text = f.read_text()
            for m in re.finditer(r"playwright\S*\s+install\s+--with-deps", text):
                before = text[max(0, m.start() - 400):m.start()]
                self.assertIn("apt-install.sh --update-only", before, f"{f.name}: {m.group(0)}")

    def test_workflow_installs_use_the_deb_cache(self) -> None:
        for f in sorted((ROOT / ".github" / "workflows").glob("*.y*ml")):
            text = f.read_text()
            installs = len(re.findall(r"apt-install\.sh -f", text))
            keys = len(re.findall(r"apt-install\.sh --cache-key", text))
            self.assertEqual(installs, keys, f"{f.name}: each install needs a cache-key step")
            self.assertEqual(text.count("path: ~/.cache/buildparty/apt"), installs, f.name)


if __name__ == "__main__":
    unittest.main()
