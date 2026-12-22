from __future__ import annotations

from flask import render_template

from . import page_bp


@page_bp.route("/calendar")
def calendar_page():
    """Render the local calendar without connecting to Microsoft on page load."""
    return render_template("pages/calendar.html")
