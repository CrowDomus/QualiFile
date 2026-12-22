"""Calendar HTTP adapters. OAuth and Graph calls run in the local backend."""
from __future__ import annotations

from functools import wraps
from pathlib import Path
import threading

from flask import Response, current_app, jsonify, request

from . import api_bp
from .helpers import _json_body, _root_or_response, _launch_default_application
from ...features.calendar.auth import AuthError
from ...features.calendar.graph import CalendarError
from ...features.calendar.service import CalendarService
from ...features.filesystem.service import list_directory, resolve_within_root
from ...shared.db import get_db
from ...shared.db_roots import ensure_root
from ...shared.capability_security import capability_guard, is_passive_open_path
from ...shared.internal_paths import is_internal_path

_SERVICE_LOCK = threading.Lock()


def calendar_service():
    app = current_app._get_current_object()
    conn = get_db(app)
    row = conn.execute("SELECT active_profile_id FROM app_state WHERE state_id='global'").fetchone()
    profile_id = (row[0] if row else None) or "local"
    with _SERVICE_LOCK:
        services = app.extensions.setdefault("calendar_services", {})
        for other_id, other_service in services.items():
            if other_id != profile_id and not other_service.stop_event.is_set():
                with other_service.lock:
                    other_service.permission_epoch += 1
                    other_service.stop_event.set()
        if profile_id not in services:
            services[profile_id] = CalendarService(Path(app.config["DATA_DIR"]), app.config, profile_id)
        elif services[profile_id].stop_event.is_set():
            services[profile_id] = CalendarService(Path(app.config["DATA_DIR"]), app.config, profile_id)
        return services[profile_id]


def calendar_errors(function):
    @wraps(function)
    def wrapped(*args, **kwargs):
        try:
            if request.content_length and request.content_length > 1024 * 1024:
                raise CalendarError("This calendar request is too large.", "request-too-large", 413)
            return function(*args, **kwargs)
        except (CalendarError, AuthError) as exc:
            response = jsonify({"error": str(exc), "code": exc.code})
            response.status_code = exc.status
            if getattr(exc, "retry_after", 0):
                response.headers["Retry-After"] = str(exc.retry_after)
            return response
    return wrapped


def body():
    value = _json_body()
    if isinstance(value, Response):
        raise CalendarError("Send a JSON object.", "invalid")
    return value


@api_bp.route("/calendar/state")
@calendar_errors
def api_calendar_state():
    return jsonify(calendar_service().state())


@api_bp.route("/calendar/settings", methods=["PUT"])
@calendar_errors
def api_calendar_settings():
    return jsonify(calendar_service().settings(body()))


@api_bp.route("/calendar/accounts/connect", methods=["POST"])
@calendar_errors
def api_calendar_connect():
    return jsonify(calendar_service().connect(body())), 202


@api_bp.route("/calendar/subscriptions", methods=["POST"])
@calendar_errors
def api_calendar_subscription():
    return jsonify(calendar_service().add_subscription(body())), 201


@api_bp.route("/calendar/calendars/local", methods=["POST"])
@calendar_errors
def api_calendar_local():
    return jsonify(calendar_service().add_local_calendar(body())), 201


@api_bp.route("/calendar/jobs/<job_id>")
@calendar_errors
def api_calendar_job(job_id):
    return jsonify(calendar_service().job(job_id))


@api_bp.route("/calendar/accounts/<account_id>", methods=["PATCH", "DELETE"])
@calendar_errors
def api_calendar_account(account_id):
    service = calendar_service()
    if request.method == "DELETE":
        payload = body() if request.content_length else {}
        return jsonify(service.remove_account(account_id, payload))
    return jsonify(service.update_account(account_id, body()))


@api_bp.route("/calendar/events", methods=["GET", "POST"])
@calendar_errors
def api_calendar_events():
    service = calendar_service()
    if request.method == "POST":
        return jsonify(service.create_event(body())), 201
    accounts = [item for item in request.args.get("account_ids", "").split(",") if item]
    return jsonify(service.events(request.args.get("start"), request.args.get("end"), accounts))


@api_bp.route("/calendar/sync", methods=["POST"])
@calendar_errors
def api_calendar_sync():
    payload = body()
    payload["force"] = True
    return jsonify(calendar_service().request_sync(payload)), 202


@api_bp.route("/calendar/events/<event_id>", methods=["PATCH", "DELETE"])
@calendar_errors
def api_calendar_event(event_id):
    service = calendar_service()
    if request.method == "DELETE":
        return jsonify(service.delete_event(event_id, body()))
    return jsonify(service.update_event(event_id, body()))


@api_bp.route("/calendar/events/<event_id>/respond", methods=["POST"])
@calendar_errors
def api_calendar_respond(event_id):
    return jsonify(calendar_service().respond(event_id, body()))


@api_bp.route("/calendar/metadata", methods=["PUT"])
@calendar_errors
def api_calendar_metadata():
    return jsonify(calendar_service().metadata(body()))


@api_bp.route("/calendar/drafts", methods=["GET", "POST"])
@calendar_errors
def api_calendar_drafts():
    service = calendar_service()
    if request.method == "GET":
        return jsonify({"drafts": service.store.list("draft")})
    return jsonify(service.draft(body()))


@api_bp.route("/calendar/drafts/<draft_id>", methods=["DELETE"])
@calendar_errors
def api_calendar_delete_draft(draft_id):
    calendar_service().store.delete("draft", draft_id)
    return jsonify({"removed": True})


@api_bp.route("/calendar/availability", methods=["POST"])
@calendar_errors
def api_calendar_availability():
    return jsonify(calendar_service().availability(body()))


@api_bp.route("/calendar/categories", methods=["GET", "POST"])
@calendar_errors
def api_calendar_categories():
    if request.method == "GET":
        return jsonify(calendar_service().categories(request.args.get("account_id", "")))
    data = body()
    return jsonify(calendar_service().categories(str(data.get("account_id", "")), data)), 201


@api_bp.route("/calendar/documents")
@calendar_errors
def api_calendar_documents():
    root, response = _root_or_response()
    if response:
        return response
    conn = get_db(current_app)
    with conn:
        root_id = ensure_root(conn, str(root))
    relative = request.args.get("path", ".")
    try:
        items = list_directory(root, relative)
    except (OSError, ValueError):
        raise CalendarError("This workspace folder is unavailable.", "folder-unavailable", 404) from None
    return jsonify({"root_id": root_id, "path": relative, "items": items})


@api_bp.route("/calendar/documents/open", methods=["POST"])
@capability_guard("open", max_body_bytes=8192)
@calendar_errors
def api_calendar_open_document():
    data = body()
    root_id, relative = data.get("root_id"), data.get("path")
    if not isinstance(root_id, str) or not isinstance(relative, str):
        raise CalendarError("Select a linked document.", "invalid-document")
    # Only documents already linked in the active profile may use this route.
    linked = any(doc.get("root_id") == root_id and doc.get("path") == relative
                 for metadata in calendar_service().store.list("metadata")
                 for doc in metadata.get("documents", []))
    if not linked:
        raise CalendarError("This document is not linked to your calendar.", "document-not-linked", 403)
    row = get_db(current_app).execute("SELECT root_path FROM roots WHERE root_id=?", (root_id,)).fetchone()
    if not row or not row[0]:
        raise CalendarError("The linked workspace is unavailable.", "workspace-unavailable", 404)
    root = Path(row[0])
    try:
        target = resolve_within_root(root, relative)
        if is_internal_path(root, target) or not target.is_file():
            raise FileNotFoundError
    except (OSError, ValueError):
        raise CalendarError("The linked document was moved or is unavailable.", "document-unavailable", 404) from None
    if not is_passive_open_path(target):
        raise CalendarError("This file type cannot be opened here.", "blocked-type", 400)
    try:
        _launch_default_application(target)
    except (OSError, RuntimeError):
        raise CalendarError("The document could not be opened.", "open-failed", 503) from None
    return jsonify({"status": "launched"})
