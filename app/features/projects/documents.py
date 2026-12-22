"""List project documents without changing the active workspace or reading file content."""

from __future__ import annotations

import os
import stat
from pathlib import Path
from typing import Iterator

from ...shared.internal_paths import is_internal_name
from ..filesystem.service import resolve_within_root


def project_document_batches(root: Path) -> Iterator[dict]:
    """Stream file metadata in batches, skipping links, junctions and internal folders."""

    root = root.resolve()
    pending = [root]
    documents = []
    skipped = 0
    while pending:
        folder = pending.pop()
        try:
            safe = resolve_within_root(root, folder)
            with os.scandir(safe) as listing:
                for item in listing:
                    if is_internal_name(item.name):
                        continue
                    try:
                        info = item.stat(follow_symlinks=False)
                    except OSError:
                        skipped += 1
                        continue
                    if getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT:
                        continue
                    path = Path(item.path)
                    if stat.S_ISDIR(info.st_mode):
                        pending.append(path)
                    elif stat.S_ISREG(info.st_mode):
                        documents.append({
                            "path": path.relative_to(root).as_posix(),
                            "modified": int(info.st_mtime * 1000),
                        })
                        if len(documents) == 128:
                            yield {"files": documents}
                            documents = []
        except (ValueError, OSError):
            skipped += 1
    yield {"files": documents, "skipped": skipped}
    yield {"complete": True}
