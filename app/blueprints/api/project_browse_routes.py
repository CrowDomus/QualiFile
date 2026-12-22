from __future__ import annotations

import json
from pathlib import Path

from flask import Response, current_app, jsonify, request

from ...shared.db import get_db
from ...features.linked_notes.project_browse import browse_project_root
from ...features.projects.db_store import ProjectDBStore
from ...features.projects.documents import project_document_batches
from . import api_bp
from .helpers import _fs_error_response


@api_bp.route("/projects/<project_id>/browse")
def api_project_browse(project_id: str) -> Response:
    """Browse a project root without switching the active workspace root."""

    conn = get_db(current_app)
    path = request.args.get("path", ".")
    try:
        if request.args.get("documents") == "1":
            folder = ProjectDBStore(conn).get_project(project_id).get("root_path")
            if not folder:
                raise ValueError("Project has no root path configured.")
            root = Path(folder)
            if not root.is_dir():
                raise FileNotFoundError("Project root is unavailable.")
            rows = project_document_batches(root)
            return Response(
                (json.dumps(row) + "\n" for row in rows),
                mimetype="application/x-ndjson",
                headers={"Cache-Control": "no-store"},
            )
        payload = browse_project_root(conn, project_id, path)
    except KeyError:
        return jsonify({"error": "Project not found.", "code": "not-found"}), 404
    except ValueError as exc:
        return jsonify({"error": str(exc), "code": "invalid"}), 400
    except Exception as exc:
        return _fs_error_response(exc)
    return jsonify(payload)
