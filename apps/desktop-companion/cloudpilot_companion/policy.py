"""Independent local security policy validation on the Desktop Companion.

Even after backend approval, the Desktop Companion independently verifies:
1. Command is not on the local dangerous-command denylist.
2. Target working directory is strictly inside the configured workspace root (anti-path-traversal).
3. Command hash matches the signed/approved request before execution.
4. Output and error streams are scrubbed for secrets before upload.
"""

from __future__ import annotations

import hashlib
import json
import re
from pathlib import Path

DANGEROUS_PATTERNS = [
    re.compile(r"\brm\s+-rf\s+/(\s|$)", re.I),
    re.compile(r"\bformat\s+[a-z]:", re.I),
    re.compile(r"\bdel\s+/s\s+/q\s+[a-z]:\\", re.I),
    re.compile(r"\bshutdown\b", re.I),
    re.compile(r"\breboot\b", re.I),
    re.compile(r"\bmkfs\b", re.I),
    re.compile(r"\bdd\s+if=", re.I),
    re.compile(r"\breg\s+delete\s+HKLM", re.I),
    re.compile(r"\bpowershell\b.*-EncodedCommand", re.I),
    re.compile(r"\bInvoke-Expression\b", re.I),
    re.compile(r"\bcurl\b.*\|\s*(sh|bash|powershell|pwsh)", re.I),
    re.compile(r"\bwget\b.*\|\s*(sh|bash|powershell|pwsh)", re.I),
]

SECRET_REDACTIONS = [
    (re.compile(r"(bearer\s+)[a-zA-Z0-9\-._~+/]+=*", re.I), r"\1[REDACTED]"),
    (
        re.compile(
            r"(api[_-]?key|secret|token|password|passwd|pwd|private[_-]?key)\s*[:=]\s*['\"]?([^\s'\",;]{4,})['\"]?",
            re.I,
        ),
        r"\1=[REDACTED]",
    ),
    (re.compile(r"sk-[a-zA-Z0-9]{16,}"), "[REDACTED_KEY]"),
    (re.compile(r"ghp_[a-zA-Z0-9]{20,}"), "[REDACTED_GITHUB_TOKEN]"),
    (re.compile(r"AIza[0-9A-Za-z\-_]{20,}"), "[REDACTED_GOOGLE_KEY]"),
]


def redact_secrets(text: str) -> str:
    result = text
    for pattern, repl in SECRET_REDACTIONS:
        result = pattern.sub(repl, result)
    return result


def validate_workspace_path(workspace_root: str, target_dir: str) -> Path:
    root = Path(workspace_root).expanduser().resolve()
    target = Path(target_dir).expanduser().resolve()
    if target != root and not target.is_relative_to(root):
        raise PermissionError(
            f"Path traversal blocked: '{target}' escapes configured workspace root '{root}'"
        )
    return target


def validate_command_locally(command: str) -> None:
    if not command or not command.strip():
        raise ValueError("Empty command rejected")
    for pattern in DANGEROUS_PATTERNS:
        if pattern.search(command):
            raise PermissionError(
                f"Local companion policy blocked dangerous command matching: {pattern.pattern}"
            )


def compute_command_hash(
    project_id: str,
    device_id: str,
    requested_command: str,
    requested_scope: str,
    nonce: str,
) -> str:
    payload = json.dumps(
        {
            "projectId": project_id,
            "deviceId": device_id,
            "requestedCommand": requested_command,
            "requestedScope": requested_scope,
            "nonce": nonce,
        },
        separators=(",", ":"),
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()
