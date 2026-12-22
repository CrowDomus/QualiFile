from __future__ import annotations

import ctypes

from app.portable.startup_shared.browsers_win import BrowserEntry
from app.portable.startup_shared.browser_pref import StartupPrefs

from .win32_api import (
    BM_GETCHECK,
    BM_SETCHECK,
    BS_AUTOCHECKBOX,
    BS_DEFPUSHBUTTON,
    BS_PUSHBUTTON,
    BST_CHECKED,
    CB_ADDSTRING,
    CB_GETCURSEL,
    CB_RESETCONTENT,
    CB_SETITEMHEIGHT,
    CB_SETCURSEL,
    CBS_DROPDOWNLIST,
    ES_AUTOVSCROLL,
    ES_MULTILINE,
    ES_READONLY,
    NMHDR,
    NMCUSTOMDRAW,
    PBM_SETBARCOLOR,
    PBM_SETMARQUEE,
    PBS_MARQUEE,
    SS_ICON,
    WS_CHILD,
    WS_TABSTOP,
    WS_VISIBLE,
    apply_font,
    create_font,
    create_solid_brush,
    create_window,
    delete_object,
    draw_button,
    enable_window,
    get_client_rect,
    last_error_message,
    load_app_icon,
    move_window,
    send_message,
    set_window_theme,
    set_control_icon,
    set_dc_bk_color,
    set_dc_text_color,
    set_text,
    show_control,
    window_brush,
    Win32ApiError,
)


def _handle(dialog, key: str) -> int | None:
    return dialog._controls.get(key)


def _safe_show(dialog, key: str, visible: bool) -> None:
    handle = _handle(dialog, key)
    if handle:
        show_control(handle, visible)


def _safe_enable(dialog, key: str, enabled: bool) -> None:
    handle = _handle(dialog, key)
    if handle:
        enable_window(handle, enabled)


def _safe_set_text(dialog, key: str, text: str) -> None:
    handle = _handle(dialog, key)
    if handle:
        set_text(handle, text)


def _require_handle(handle: int | None, message: str) -> int:
    if not handle:
        raise Win32ApiError(message)
    return int(handle)


def _create_control(name: str, *args) -> int:
    try:
        hwnd = create_window(*args)
    except Win32ApiError as exc:
        raise Win32ApiError(f"Create control {name} failed", exc.code, exc.details) from exc
    if not hwnd:
        raise Win32ApiError(f"Create control {name} failed", None, last_error_message())
    return int(hwnd)


def create_controls(dialog, hwnd) -> None:
    dialog._header_brush = _require_handle(create_solid_brush(dialog._colors["header_bg"]), "Create header brush failed")
    dialog._rule_brush = _require_handle(create_solid_brush(dialog._colors["rule"]), "Create divider brush failed")
    for role, size, weight in (("title", 16, 600), ("body", 10, 400), ("label", 11, 600), ("button", 10, 600)):
        dialog._fonts[role] = _require_handle(
            create_font("Segoe UI", size, weight, scale=dialog._scale), f"Create {role} font failed"
        )

    dialog._controls["header_band"] = _create_control(
        "header_band",
        "STATIC",
        "",
        WS_CHILD | WS_VISIBLE,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    dialog._controls["logo"] = _create_control(
        "logo",
        "STATIC",
        "",
        WS_CHILD | WS_VISIBLE | SS_ICON,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    set_control_icon(dialog._controls["logo"], load_app_icon())
    dialog._controls["title"] = _create_control(
        "title",
        "STATIC",
        "QualiFile",
        WS_CHILD | WS_VISIBLE,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    dialog._controls["subtitle"] = _create_control(
        "subtitle",
        "STATIC",
        "Starting up",
        WS_CHILD | WS_VISIBLE,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    dialog._controls["status"] = _create_control(
        "status",
        "STATIC",
        "Starting",
        WS_CHILD | WS_VISIBLE,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    dialog._controls["progress"] = _create_control(
        "progress",
        "msctls_progress32",
        "",
        WS_CHILD | WS_VISIBLE | PBS_MARQUEE,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    send_message(dialog._controls["progress"], PBM_SETMARQUEE, 1, 25)
    send_message(dialog._controls["progress"], PBM_SETBARCOLOR, 0, dialog._colors["accent"])
    dialog._controls["ready_heading"] = _create_control(
        "ready_heading", "STATIC", "", WS_CHILD, 0, 0, 0, 0, 0, hwnd, None,
    )
    dialog._controls["ready_info"] = _create_control(
        "ready_info",
        "EDIT",
        "",
        WS_CHILD | ES_READONLY | ES_MULTILINE | ES_AUTOVSCROLL | WS_TABSTOP,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    dialog._controls["rule"] = _create_control(
        "rule", "STATIC", "", WS_CHILD | WS_VISIBLE, 0, 0, 0, 0, 0, hwnd, None,
    )

    dialog._controls["open_default"] = _add_button(dialog, hwnd, "Open", dialog._ID_OPEN_DEFAULT)
    dialog._controls["exit"] = _add_button(dialog, hwnd, "Close", dialog._ID_EXIT)
    dialog._controls["settings_btn"] = _add_button(dialog, hwnd, "Settings", dialog._ID_SETTINGS)

    dialog._controls["prompt_label"] = _create_control(
        "prompt_label",
        "STATIC",
        "Choose a browser",
        WS_CHILD | WS_VISIBLE,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    dialog._controls["prompt_combo"] = _create_control(
        "prompt_combo",
        "COMBOBOX",
        "",
        WS_CHILD | WS_VISIBLE | CBS_DROPDOWNLIST | WS_TABSTOP,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        dialog._ID_PROMPT_COMBO,
    )
    dialog._controls["prompt_remember"] = _create_control(
        "prompt_remember",
        "BUTTON",
        "Remember this browser",
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        dialog._ID_PROMPT_REMEMBER,
    )
    dialog._controls["prompt_launch"] = _create_control(
        "prompt_launch",
        "BUTTON",
        "Start",
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_DEFPUSHBUTTON,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        dialog._ID_PROMPT_LAUNCH,
    )
    dialog._controls["prompt_cancel"] = _add_button(dialog, hwnd, "Cancel", dialog._ID_PROMPT_CANCEL)

    dialog._controls["settings_label"] = _create_control(
        "settings_label",
        "STATIC",
        "Preferred browser",
        WS_CHILD | WS_VISIBLE,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        None,
    )
    dialog._controls["settings_combo"] = _create_control(
        "settings_combo",
        "COMBOBOX",
        "",
        WS_CHILD | WS_VISIBLE | CBS_DROPDOWNLIST | WS_TABSTOP,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        dialog._ID_SETTINGS_COMBO,
    )
    dialog._controls["settings_auto_open"] = _create_control(
        "settings_auto_open",
        "BUTTON",
        "Auto-open browser when ready",
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        dialog._ID_SETTINGS_AUTO_OPEN,
    )
    dialog._controls["settings_auto_close"] = _create_control(
        "settings_auto_close",
        "BUTTON",
        "Close dialog after opening browser",
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_AUTOCHECKBOX,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        dialog._ID_SETTINGS_AUTO_CLOSE,
    )
    dialog._controls["settings_save"] = _add_button(dialog, hwnd, "Save", dialog._ID_SETTINGS_SAVE)
    dialog._controls["settings_back"] = _add_button(dialog, hwnd, "Back", dialog._ID_SETTINGS_BACK)

    for key in (
        "progress",
        "open_default",
        "exit",
        "settings_btn",
        "prompt_combo",
        "prompt_remember",
        "prompt_launch",
        "prompt_cancel",
        "settings_combo",
        "settings_auto_open",
        "settings_auto_close",
        "settings_save",
        "settings_back",
    ):
        handle = dialog._controls.get(key)
        if handle:
            set_window_theme(handle, "Explorer")

    apply_fonts(dialog)
    for combo in ("prompt_combo", "settings_combo"):
        # -1 selects the closed field. The popup rows keep their native size.
        send_message(dialog._controls[combo], CB_SETITEMHEIGHT, -1, dialog._px(25))
    set_ready_controls(dialog, False)
    show_prompt_controls(dialog, False)
    show_settings_controls(dialog, False)
    show_startup_controls(dialog, True)
    layout(dialog)


def dispose_resources(dialog) -> None:
    for font in dialog._fonts.values():
        delete_object(font)
    dialog._fonts.clear()
    if dialog._header_brush:
        delete_object(dialog._header_brush)
        dialog._header_brush = None
    if dialog._rule_brush:
        delete_object(dialog._rule_brush)
        dialog._rule_brush = None


def apply_fonts(dialog) -> None:
    for key, handle in dialog._controls.items():
        if key in {"prompt_label", "settings_label", "ready_heading", "status"}:
            role = "label"
        elif key in {"settings_btn", "prompt_launch", "prompt_cancel", "open_default", "exit", "settings_save", "settings_back"}:
            role = "button"
        else:
            role = "title" if key == "title" else "body"
        apply_font(handle, dialog._fonts[role])


def compute_layout(width: int, height: int, scale: float) -> dict[str, tuple[int, int, int, int]]:
    def px(value: int) -> int:
        return max(1, int(round(value * scale)))

    compact = height < px(280)
    pad = px(22)
    header = px(62 if compact else 72)
    field = width - 2 * pad
    button_h = px(32 if compact else 34)
    button_y = height - px(14) - button_h
    rule_y = button_y - px(14)
    settings_w = px(94)
    label_x = pad + px(44)
    label_w = width - label_x - pad - settings_w - px(12)
    form_y = header + px(12 if compact else 18)
    choice_y = form_y + px(26 if compact else 28)
    check_y = choice_y + px(38 if compact else 42)
    primary = (width - pad - px(116), button_y, px(116), button_h)
    secondary = (primary[0] - px(100), button_y, px(90), button_h)

    rects = {
        "header_band": (0, 0, width, header),
        "logo": (pad, (header - px(32)) // 2, px(32), px(32)),
        "title": (label_x, header // 2 - px(25), label_w, px(28)),
        "subtitle": (label_x, header // 2 + px(4), label_w, px(20)),
        "settings_btn": (width - pad - settings_w, (header - button_h) // 2, settings_w, button_h),
        "rule": (0, rule_y, width, px(1)),
        "status": (pad, form_y + px(12), field, px(44)),
        "progress": (pad, form_y + px(64), field, px(12)),
        "ready_heading": (pad, form_y, field, px(24)),
        "ready_info": (pad, choice_y, field, max(1, rule_y - choice_y - px(10))),
        "prompt_label": (pad, form_y, field, px(22)),
        "prompt_combo": (pad, choice_y, field, px(32)),
        "prompt_remember": (pad, check_y, field, px(22)),
        "prompt_launch": primary,
        "prompt_cancel": secondary,
        "open_default": primary,
        "exit": secondary,
        "settings_label": (pad, form_y, field, px(22)),
        "settings_combo": (pad, choice_y, field, px(32)),
        "settings_auto_open": (pad, check_y, field, px(22)),
        "settings_auto_close": (pad, check_y + px(25 if compact else 28), field, px(22)),
        "settings_save": primary,
        "settings_back": secondary,
    }
    return rects


def layout(dialog, *, fallback: bool = False) -> None:
    hwnd = dialog.handle.hwnd
    if not hwnd:
        return
    width: int | None = None
    height: int | None = None
    if not fallback:
        ok, rect = get_client_rect(hwnd)
        if ok:
            width = rect.right - rect.left
            height = rect.bottom - rect.top
            if width <= 1 or height <= 1:
                if hasattr(dialog, "_log_line"):
                    dialog._log_line("SPD: layout sanity failed, applying fallback rect")
                layout(dialog, fallback=True)
                return
            dialog._last_client_size = (width, height)
        else:
            if hasattr(dialog, "_log_line"):
                dialog._log_line("SPD: GetClientRect failed; using fallback layout size")
            layout(dialog, fallback=True)
            return
    if width is None or height is None:
        width = dialog._px(max(dialog.config.width, 560))
        height = dialog._px(max(dialog.config.height, 260))

    rects = compute_layout(width, height, dialog._scale)
    if dialog._view_mode != "ready":
        _, y, w, h = rects["exit"]
        rects["exit"] = (width - dialog._px(22) - w, y, w, h)
    for key, (x, y, w, h) in rects.items():
        set_bounds(dialog, key, x, y, w, h)

    title_w = rects.get("title", (0, 0, 0, 0))[2]
    progress_w = rects.get("progress", (0, 0, 0, 0))[2]
    critical = {
        "title": title_w,
        "progress": progress_w,
        "status": rects.get("status", (0, 0, 1, 1))[2],
    }
    if any(value <= 1 for value in critical.values()):
        if hasattr(dialog, "_log_line"):
            dialog._log_line("SPD: layout sanity failed, applying fallback rect")
        if not fallback:
            layout(dialog, fallback=True)
            return
        if hasattr(dialog, "_log_line"):
            dialog._log_line("SPD: layout sanity failed after fallback")
        if hasattr(dialog, "close"):
            dialog.close()
    dialog._last_layout_metrics = {"title_w": title_w, "progress_w": progress_w}


def set_bounds(dialog, key: str, x: int, y: int, w: int, h: int) -> None:
    hwnd = dialog._controls.get(key)
    if hwnd:
        if key in {"prompt_combo", "settings_combo"}:
            # MoveWindow includes the height of the expanded list for a Win32 combo box.
            h += dialog._px(168)
        ok, error = move_window(hwnd, x, y, w, h)
        if not ok and hasattr(dialog, "_log_line") and key not in dialog._layout_warned_controls:
            dialog._layout_warned_controls.add(key)
            dialog._log_line(f"SPD: MoveWindow failed for {key} ({error})")


def handle_static_paint(dialog, hdc: int, control: int) -> int:
    if dialog._high_contrast:
        return 0
    controls, colors = dialog._controls, dialog._colors
    if control in {controls.get(k) for k in ("header_band", "title", "subtitle", "logo")}:
        set_dc_bk_color(hdc, colors["header_bg"])
        set_dc_text_color(hdc, colors["header_detail" if control == controls.get("subtitle") else "header_text"])
        return int(dialog._header_brush or 0)
    if control == controls.get("rule"):
        return int(dialog._rule_brush or 0)
    if control == controls.get("ready_heading"):
        color = "error" if dialog._view_mode == "error" else "accent"
    elif control == controls.get("ready_info"):
        color = "text_detail"
    else:
        color = "text_main"
    set_dc_text_color(hdc, colors[color])
    set_dc_bk_color(hdc, colors["surface"])
    return window_brush()


def handle_button_paint(dialog, control_id: int, notification: int) -> int:
    """Customize native push buttons only. Other controls use the system theme."""
    primary = {dialog._ID_OPEN_DEFAULT, dialog._ID_PROMPT_LAUNCH, dialog._ID_SETTINGS_SAVE}
    if control_id not in primary | {
        dialog._ID_PROMPT_CANCEL, dialog._ID_SETTINGS_BACK, dialog._ID_EXIT, dialog._ID_SETTINGS
    }:
        return 0
    header = NMHDR.from_address(notification)
    if header.code != ctypes.c_uint(-12).value:  # NM_CUSTOMDRAW
        return 0
    draw = NMCUSTOMDRAW.from_address(notification)
    if draw.dwDrawStage != 1 or draw.uItemState & 0x0004:  # CDDS_PREPAINT, CDIS_DISABLED
        return 0
    pressed, hover = draw.uItemState & 1, draw.uItemState & 0x0040
    if control_id in primary:
        background = "accent_pressed" if pressed else "accent_hover" if hover else "accent"
        border, text = background, "header_text"
    elif control_id == dialog._ID_SETTINGS:
        background = "settings_hover" if hover or pressed else "settings_bg"
        border, text = "text_detail", "header_text"
    else:
        background = "hover" if hover or pressed else "surface"
        border, text = "border", "text_main"
    colors = dialog._colors
    painted = draw_button(
        draw, dialog._fonts["button"], dialog._px(12), colors[background], colors[border], colors[text],
        dialog._header_brush if control_id == dialog._ID_SETTINGS else window_brush(),
    )
    return 4 if painted else 0  # CDRF_SKIPDEFAULT only after a successful draw.


def show_startup_controls(dialog, visible: bool) -> None:
    for key in ("status", "progress"):
        _safe_show(dialog, key, visible)
    if visible:
        _safe_set_text(dialog, "exit", "Cancel")
        _safe_enable(dialog, "exit", True)
        _safe_show(dialog, "exit", True)
    else:
        _safe_show(dialog, "exit", False)
    if visible:
        _safe_show(dialog, "ready_info", False)


def show_prompt_controls(dialog, visible: bool) -> None:
    for key in ("prompt_label", "prompt_combo", "prompt_remember", "prompt_launch", "prompt_cancel"):
        _safe_show(dialog, key, visible)
    dialog._prompt_mode = visible
    if visible:
        _safe_show(dialog, "exit", False)
        _safe_show(dialog, "status", False)
        _safe_show(dialog, "progress", False)
        _safe_show(dialog, "ready_info", False)
    show_startup_controls(dialog, not visible)


def show_settings_controls(dialog, visible: bool) -> None:
    for key in (
        "settings_label",
        "settings_combo",
        "settings_auto_open",
        "settings_auto_close",
        "settings_save",
        "settings_back",
    ):
        _safe_show(dialog, key, visible)
    if visible:
        _safe_set_text(dialog, "settings_save", "Save")
        _safe_set_text(dialog, "settings_back", "Back")
        _safe_show(dialog, "status", False)
        _safe_show(dialog, "progress", False)
        _safe_show(dialog, "ready_info", False)
        _safe_show(dialog, "open_default", False)
        _safe_show(dialog, "exit", False)
        _safe_show(dialog, "prompt_label", False)
        _safe_show(dialog, "prompt_combo", False)
        _safe_show(dialog, "prompt_remember", False)
        _safe_show(dialog, "prompt_launch", False)
        _safe_show(dialog, "prompt_cancel", False)


def set_ready_controls(dialog, ready: bool) -> None:
    for key in ("open_default", "ready_info", "ready_heading"):
        _safe_enable(dialog, key, ready)
        _safe_show(dialog, key, ready)
    if ready:
        _safe_set_text(dialog, "ready_heading", "Open QualiFile in your browser")
        _safe_set_text(dialog, "exit", "Close")
        _safe_enable(dialog, "exit", True)
        _safe_show(dialog, "exit", True)
        _safe_show(dialog, "status", False)
        _safe_show(dialog, "progress", False)
    else:
        _safe_show(dialog, "exit", False)


def set_error_controls(dialog, message: str) -> None:
    set_ready_controls(dialog, False)
    show_prompt_controls(dialog, False)
    show_startup_controls(dialog, False)
    _safe_set_text(dialog, "ready_heading", "QualiFile could not start")
    _safe_show(dialog, "ready_heading", True)
    _safe_enable(dialog, "ready_heading", True)
    _safe_set_text(dialog, "ready_info", message)
    _safe_enable(dialog, "ready_info", True)
    _safe_show(dialog, "ready_info", True)
    _safe_set_text(dialog, "exit", "Close")
    _safe_enable(dialog, "exit", True)
    _safe_show(dialog, "exit", True)


def populate_browsers(dialog, combo_key: str, browsers: list[BrowserEntry]) -> None:
    combo = dialog._controls.get(combo_key)
    if not combo:
        return
    send_message(combo, CB_RESETCONTENT, 0, 0)
    send_message(combo, CB_ADDSTRING, 0, ctypes.c_wchar_p("Default browser"))
    for entry in browsers:
        send_message(combo, CB_ADDSTRING, 0, ctypes.c_wchar_p(entry.name))
    send_message(combo, CB_SETCURSEL, 0, 0)


def set_settings_values(dialog, prefs: StartupPrefs, browsers: list[BrowserEntry]) -> None:
    populate_browsers(dialog, "settings_combo", browsers)
    combo = dialog._controls.get("settings_combo")
    if combo and prefs.mode == "selected" and prefs.browser is not None:
        for idx, entry in enumerate(browsers, start=1):
            if entry.name.strip().lower() == prefs.browser.name.strip().lower():
                send_message(combo, CB_SETCURSEL, idx, 0)
                break
    _safe_set_check(dialog, "settings_auto_open", prefs.auto_open_on_ready)
    _safe_set_check(dialog, "settings_auto_close", prefs.auto_close_on_open)


def read_settings_values(dialog) -> tuple[str, str | None, bool, bool]:
    combo = dialog._controls.get("settings_combo")
    if not combo:
        return "default", None, False, True
    index = int(send_message(combo, CB_GETCURSEL, 0, 0))
    mode = "default"
    browser_name = None
    if index > 0 and index - 1 < len(dialog._settings_browsers):
        mode = "selected"
        browser_name = dialog._settings_browsers[index - 1].name
    auto_open_handle = dialog._controls.get("settings_auto_open")
    auto_close_handle = dialog._controls.get("settings_auto_close")
    auto_open = int(send_message(auto_open_handle, BM_GETCHECK, 0, 0)) == BST_CHECKED if auto_open_handle else False
    auto_close = int(send_message(auto_close_handle, BM_GETCHECK, 0, 0)) == BST_CHECKED if auto_close_handle else True
    return mode, browser_name, auto_open, auto_close


def handle_prompt_submit(dialog) -> None:
    combo = dialog._controls.get("prompt_combo")
    remember_handle = dialog._controls.get("prompt_remember")
    if not combo or not remember_handle:
        dialog._emit_user_event({"type": "browser_choice", "cancelled": True})
        return
    index = int(send_message(combo, CB_GETCURSEL, 0, 0))
    remember = int(send_message(remember_handle, BM_GETCHECK, 0, 0)) == BST_CHECKED
    mode = "default"
    browser_name = None
    if index > 0 and index - 1 < len(dialog._prompt_browsers):
        mode = "selected"
        browser_name = dialog._prompt_browsers[index - 1].name
    dialog._emit_user_event(
        {
            "type": "browser_choice",
            "cancelled": False,
            "mode": mode,
            "browser_name": browser_name,
            "remember": remember,
        }
    )
    dialog._prompt_mode = False
    show_prompt_controls(dialog, False)
    show_startup_controls(dialog, True)


def _add_button(dialog, hwnd, text: str, control_id: int) -> int:
    return create_window(
        "BUTTON",
        text,
        WS_CHILD | WS_VISIBLE | WS_TABSTOP | BS_PUSHBUTTON,
        0,
        0,
        0,
        0,
        0,
        hwnd,
        control_id,
    )
def _safe_set_check(dialog, key: str, checked: bool) -> None:
    handle = _handle(dialog, key)
    if handle:
        send_message(handle, BM_SETCHECK, BST_CHECKED if checked else 0, 0)
