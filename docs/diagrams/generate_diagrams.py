"""Generate the checked-in Campus Rooms engineering diagrams.

Requires Python 3 with Pillow. The diagrams are documentation, not runtime
dependencies. Run from any working directory; PNGs are written beside this file.
"""

from __future__ import annotations

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont


OUT = Path(__file__).resolve().parent
W = 1920

INK = "#142638"
MUTED = "#44596b"
LINE = "#c4d1dc"
BLUE = "#175a93"
BLUE_PALE = "#edf4fb"
GREEN = "#196347"
GREEN_PALE = "#eaf5ef"
ORANGE = "#93540f"
ORANGE_PALE = "#fff3df"
RED = "#9d342d"
RED_PALE = "#fcebea"
PURPLE = "#594397"
PURPLE_PALE = "#f2eefb"
WHITE = "#ffffff"

FONT_DIR = Path(r"C:\Windows\Fonts")
REGULAR = FONT_DIR / "segoeui.ttf"
BOLD = FONT_DIR / "segoeuib.ttf"
MONO = FONT_DIR / "consola.ttf"
MONO_BOLD = FONT_DIR / "consolab.ttf"


def font(size: int, bold: bool = False, mono: bool = False, mono_bold: bool = False) -> ImageFont.FreeTypeFont:
    if mono:
        path = MONO_BOLD if (bold or mono_bold) else MONO
    else:
        path = BOLD if bold else REGULAR
    return ImageFont.truetype(str(path), size)


def canvas(title: str, subtitle: str, height: int):
    image = Image.new("RGB", (W, height), WHITE)
    draw = ImageDraw.Draw(image)
    draw.rectangle((0, 0, W, 126), fill=INK)
    draw.text((48, 18), title, font=font(40, bold=True), fill=WHITE)
    draw.text((50, 77), subtitle, font=font(24), fill="#d6e2ec")
    return image, draw


def wrap(draw: ImageDraw.ImageDraw, text: str, fnt, max_width: int) -> list[str]:
    lines: list[str] = []
    for paragraph in text.split("\n"):
        if not paragraph:
            lines.append("")
            continue
        current = ""
        for word in paragraph.split():
            candidate = (current + " " + word).strip()
            if draw.textlength(candidate, font=fnt) <= max_width or not current:
                current = candidate
            else:
                lines.append(current)
                current = word
        if current:
            lines.append(current)
    return lines


def text_block(
    draw: ImageDraw.ImageDraw,
    x: int,
    y: int,
    text: str,
    *,
    size: int = 24,
    color: str = MUTED,
    bold: bool = False,
    mono: bool = False,
    max_width: int | None = None,
    line_gap: int = 8,
    bottom_limit: int | None = None,
) -> int:
    fnt = font(size, bold=bold, mono=mono)
    lines = wrap(draw, text, fnt, max_width) if max_width else text.split("\n")
    line_height = size + line_gap
    for line in lines:
        if line:
            draw.text((x, y), line, font=fnt, fill=color)
        y += line_height
    if bottom_limit is not None and y - line_gap > bottom_limit:
        raise ValueError(f"text overflow: {text[:50]!r} bottom {y} > {bottom_limit}")
    return y


def card(
    draw: ImageDraw.ImageDraw,
    xy: tuple[int, int, int, int],
    title: str,
    lines: list[str] | str = (),
    *,
    fill: str = WHITE,
    outline: str = BLUE,
    title_color: str = INK,
    body_color: str = MUTED,
    title_size: int = 29,
    body_size: int = 23,
    mono: bool = False,
    width: int = 4,
    radius: int = 18,
    pad: int = 24,
    gap: int = 8,
) -> int:
    x1, y1, x2, y2 = xy
    draw.rounded_rectangle(xy, radius=radius, fill=fill, outline=outline, width=width)
    y = text_block(
        draw, x1 + pad, y1 + 15, title, size=title_size, color=title_color,
        bold=True, max_width=x2 - x1 - 2 * pad, line_gap=gap,
    )
    if isinstance(lines, str):
        lines = [lines]
    if lines:
        y += 9
        y = text_block(
            draw, x1 + pad, y, "\n".join(lines), size=body_size, color=body_color,
            mono=mono, max_width=x2 - x1 - 2 * pad, line_gap=gap, bottom_limit=y2 - 8,
        )
    elif y - gap > y2 - 8:
        raise ValueError(f"title overflow: {title}")
    return y


def centered_box(
    draw: ImageDraw.ImageDraw,
    x_center: int,
    y: int,
    width: int,
    title: str,
    lines: list[str] | str = (),
    *,
    fill: str = PURPLE_PALE,
    outline: str = PURPLE,
    title_color: str = INK,
    title_size: int = 26,
    body_size: int = 22,
    mono: bool = False,
) -> int:
    # Height is computed from wrapped content, then the rounded box is drawn
    # underneath the text.
    title_font = font(title_size, bold=True)
    title_lines = wrap(draw, title, title_font, width - 48)
    body_font = font(body_size, mono=mono)
    body_parts: list[str] = []
    for line in ([lines] if isinstance(lines, str) else lines):
        body_parts.extend(wrap(draw, line, body_font, width - 48))
    title_h = len(title_lines) * (title_size + 7)
    body_h = len(body_parts) * (body_size + 6)
    height = 26 + title_h + (8 + body_h if body_parts else 0) + 8
    x1, x2 = x_center - width // 2, x_center + width // 2
    draw.rounded_rectangle((x1, y, x2, y + height), radius=14, fill=fill, outline=outline, width=3)
    yy = y + 13
    for line in title_lines:
        xx = x_center - draw.textlength(line, font=title_font) / 2
        draw.text((xx, yy), line, font=title_font, fill=title_color)
        yy += title_size + 7
    if body_parts:
        yy += 4
        for line in body_parts:
            xx = x_center - draw.textlength(line, font=body_font) / 2
            draw.text((xx, yy), line, font=body_font, fill=MUTED)
            yy += body_size + 6
    return y + height


def arrow(
    draw: ImageDraw.ImageDraw,
    points: list[tuple[int, int]],
    *,
    color: str = BLUE,
    width: int = 4,
    both: bool = False,
    dashed: bool = False,
    head: int = 18,
) -> None:
    def segment(a: tuple[int, int], b: tuple[int, int]) -> None:
        if not dashed:
            draw.line([a, b], fill=color, width=width)
            return
        ax, ay = a
        bx, by = b
        length = math.hypot(bx - ax, by - ay)
        if length == 0:
            return
        ux, uy = (bx - ax) / length, (by - ay) / length
        pos = 0.0
        while pos < length:
            end = min(pos + 10, length)
            draw.line([(ax + ux * pos, ay + uy * pos), (ax + ux * end, ay + uy * end)], fill=color, width=width)
            pos += 18

    for a, b in zip(points, points[1:]):
        segment(a, b)

    def tip(a: tuple[int, int], b: tuple[int, int]) -> None:
        angle = math.atan2(b[1] - a[1], b[0] - a[0])
        for delta in (-0.48, 0.48):
            px = b[0] - head * math.cos(angle + delta)
            py = b[1] - head * math.sin(angle + delta)
            draw.polygon([b, (px, py)], fill=color)

    tip(points[-2], points[-1])
    if both:
        tip(points[1], points[0])


def chip(draw: ImageDraw.ImageDraw, x: int, y: int, text: str, fill: str, outline: str, color: str, size: int = 21) -> int:
    fnt = font(size, bold=True)
    width = int(draw.textlength(text, font=fnt)) + 32
    draw.rounded_rectangle((x, y, x + width, y + 40), radius=20, fill=fill, outline=outline, width=2)
    draw.text((x + 16, y + 6), text, font=fnt, fill=color)
    return x + width


# ---------------------------------------------------------------------------
# 1. Runtime / component architecture
# ---------------------------------------------------------------------------
def runtime_architecture() -> None:
    height = 1590
    image, draw = canvas(
        "Campus Rooms — final runtime and component architecture",
        "Same-origin React 19 client, Express 5 API and embedded SQLite in one Node.js 24 process",
        height,
    )

    # Browser
    draw.rounded_rectangle((55, 160, 1865, 520), radius=24, fill=BLUE_PALE, outline=BLUE, width=4)
    text_block(draw, 90, 183, "Browser · React 19 single-page application", size=33, color=BLUE, bold=True)
    text_block(
        draw, 90, 232,
        "App.tsx restores /api/auth/me, keeps session + rooms + active view, and chooses navigation from the returned role.",
        size=23, color=MUTED, max_width=1710,
    )
    card(
        draw, (90, 300, 945, 483), "Student workspace",
        [
            "LoginScreen · RoomCatalogue + keyed BookingForm",
            "MyBookings (Active / Cancelled) · HelpPanel",
            "fetch in api.ts; browser displays Europe/Oslo wall time",
        ],
        fill=WHITE, outline=BLUE, title_color=BLUE, title_size=26, body_size=21,
    )
    card(
        draw, (975, 300, 1830, 483), "Staff workspace",
        [
            "StaffWorkspace tabs: Rooms · Maintenance",
            "Reservations (all students) · Audit log",
            "Role-aware navigation only; the API decides access",
        ],
        fill=WHITE, outline=GREEN, title_color=GREEN, title_size=26, body_size=21,
    )

    # Browser -> API
    arrow(draw, [(500, 520), (500, 610)], color=BLUE, both=True, width=5)
    text_block(
        draw, 535, 538,
        "HTTP on the same origin: React bundle / static assets, then credentialed JSON /api/... requests and the HttpOnly itse_session cookie.",
        size=22, color=BLUE, max_width=1300,
    )

    # Express container
    draw.rounded_rectangle((55, 615, 1240, 1195), radius=24, fill="#f6f9fc", outline=BLUE, width=4)
    text_block(draw, 88, 638, "Express 5 API · src/server/app.ts", size=32, color=BLUE, bold=True)
    text_block(
        draw, 88, 688,
        "createApp({ db, clock, cookie, staticDir }) · same-origin static serving · JSON limit 32 kB · stable error envelopes",
        size=22, color=MUTED, max_width=1100,
    )
    card(
        draw, (88, 754, 470, 1148), "Identity + public",
        [
            "GET /api/health",
            "POST /api/auth/login",
            "POST /api/auth/logout",
            "GET /api/auth/me",
            "scrypt hash check; random session token; digest stored; cookie set / cleared",
        ],
        fill=WHITE, outline=INK, title_color=INK, title_size=25, body_size=20, gap=5,
    )
    card(
        draw, (492, 754, 850, 1148), "Student guards",
        [
            "requireStudent → /api/auth/me, /api/rooms",
            "requireLearner →",
            "POST /api/bookings",
            "GET /api/bookings/me",
            "PATCH /api/bookings/:id/cancel",
            "staff session → 403 forbidden",
        ],
        fill=GREEN_PALE, outline=GREEN, title_color=GREEN, title_size=25, body_size=20, gap=5,
    )
    card(
        draw, (872, 754, 1212, 1148), "Staff guard + writes",
        [
            "requireStaff → /api/staff/*",
            "/rooms · /rooms/:id/status",
            "/closures · /closures/:id/revoke",
            "/bookings · /:id/cancel · /audit",
            "student session → 403 forbidden",
            "writes use inTransaction()",
        ],
        fill=PURPLE_PALE, outline=PURPLE, title_color=PURPLE, title_size=25, body_size=20, gap=5,
    )

    arrow(draw, [(1240, 790), (1298, 790)], color=BLUE, both=True, width=5)
    arrow(draw, [(1240, 1040), (1298, 1040)], color=BLUE, both=True, width=5)

    # SQLite container
    draw.rounded_rectangle((1300, 615, 1865, 1195), radius=24, fill=GREEN_PALE, outline=GREEN, width=4)
    text_block(draw, 1326, 638, "SQLite · src/server/database.ts", size=31, color=GREEN, bold=True)
    text_block(draw, 1326, 688, "node:sqlite · WAL · foreign_keys ON · busy_timeout 5 s · default data/campus.db", size=21, color=MUTED, max_width=510)
    text_block(draw, 1326, 750, "Persisted tables", size=24, color=GREEN, bold=True)
    rows = [
        ("students", "account + role + password hash"),
        ("rooms", "catalogue + is_active"),
        ("bookings", "interval + status + reason"),
        ("sessions", "hashed token + expiry"),
        ("room_closures", "maintenance + revocation"),
        ("audit_events", "append-only staff actions"),
    ]
    yy = 790
    for name, desc in rows:
        draw.text((1326, yy), name, font=font(21, bold=True, mono=True), fill=INK)
        draw.text((1498, yy), desc, font=font(20), fill=MUTED)
        yy += 34
    text_block(draw, 1326, 1002, "On createApp(): migrate role / reason columns, seed demo data, sweep expired sessions.", size=21, color=GREEN, max_width=510)
    text_block(draw, 1326, 1086, "Transactions + triggers own the final write invariants.", size=23, color=GREEN, bold=True, max_width=510)

    # Startup / runtime invariants
    card(
        draw, (55, 1235, 935, 1538), "Cross-cutting startup and identity work",
        [
            "createApp opens / migrates SQLite before routes serve traffic.",
            "deleteExpiredSessions(db, now) runs at startup, on login and on authenticated lookup.",
            "Login stores only SHA-256(token); logout deletes that digest and clears the cookie.",
            "COOKIE_SECURE controls the Secure attribute; role checks are always server-side.",
        ],
        fill=BLUE_PALE, outline=BLUE, title_color=BLUE, title_size=27, body_size=21, gap=5,
    )
    card(
        draw, (975, 1235, 1865, 1538), "Database-owned write rules",
        [
            "BEGIN IMMEDIATE wraps booking, room-status / closure and staff-cancel mutations.",
            "BEFORE INSERT / UPDATE triggers reject active overlap (booking_overlap) and unrevoked maintenance (room_maintenance).",
            "CHECK constraints enforce intervals, status/cancelled_at and closure revocation pairs; FKs use RESTRICT or CASCADE deliberately.",
            "Audit UPDATE / DELETE triggers raise audit_immutable; staff audit writes share the business transaction.",
        ],
        fill=GREEN_PALE, outline=GREEN, title_color=GREEN, title_size=27, body_size=21, gap=5,
    )
    image.save(OUT / "architecture-runtime.png")


# ---------------------------------------------------------------------------
# 2. Final physical data model
# ---------------------------------------------------------------------------
def data_model() -> None:
    height = 1650
    image, draw = canvas(
        "Campus Rooms — final physical data model",
        "Six SQLite tables from src/server/database.ts · keys, constraints, indexes and cross-table rules",
        height,
    )

    # Relationship edges first so the entity cards sit over their endpoints.
    # students 1:N sessions (vertical in left column)
    arrow(draw, [(340, 645), (340, 852)], color=BLUE, width=4, head=20)
    draw.text((362, 785), "1 : N · sessions · ON DELETE CASCADE", font=font(22, bold=True), fill=BLUE)
    # students 1:N bookings (orthogonal through the inter-row gap)
    arrow(draw, [(520, 645), (520, 742), (735, 742), (735, 852)], color=BLUE, width=4, head=20)
    draw.text((540, 690), "1 : N · student_id · RESTRICT", font=font(22, bold=True), fill=BLUE)
    # rooms 1:N bookings
    arrow(draw, [(980, 645), (980, 852)], color=BLUE, width=4, head=20)
    draw.text((1004, 785), "1 : N · bookings.room_id · RESTRICT", font=font(22, bold=True), fill=BLUE)
    # rooms 1:N room_closures
    arrow(draw, [(1200, 645), (1200, 760), (1620, 760), (1620, 852)], color=GREEN, width=4, head=20)
    draw.text((1238, 700), "1 : N · room_closures · RESTRICT", font=font(22, bold=True), fill=GREEN)

    blue = (WHITE, BLUE)
    green = ("#f7fbf8", GREEN)
    purple_box = ("#faf8fe", PURPLE)
    card(draw, (60, 170, 620, 645), "students", [
        "PK  id TEXT",
        "UNIQUE  email TEXT",
        "full_name TEXT NOT NULL",
        "password_hash TEXT NOT NULL",
        "role TEXT DEFAULT 'student'",
        "CHECK role IN ('student','staff')",
        "Salted scrypt hash; no plaintext password.",
    ], fill=blue[0], outline=blue[1], title_color=BLUE, mono=True, title_size=32, body_size=22, gap=5)
    card(draw, (680, 170, 1300, 645), "rooms", [
        "PK  id TEXT",
        "name TEXT NOT NULL",
        "capacity INTEGER CHECK (capacity > 0)",
        "location TEXT NOT NULL",
        "is_active INTEGER CHECK (is_active IN (0,1))",
        "",
        "UNIQUE INDEX idx_rooms_name_nocase",
        "on name COLLATE NOCASE",
    ], fill=green[0], outline=green[1], title_color=GREEN, mono=True, title_size=32, body_size=22, gap=5)
    card(draw, (1360, 170, 1860, 645), "audit_events", [
        "PK  id TEXT",
        "occurred_at INTEGER NOT NULL",
        "actor_id TEXT FK -> students.id RESTRICT",
        "actor_name, actor_email TEXT snapshots",
        "action TEXT NOT NULL",
        "entity_type TEXT CHECK room|booking|maintenance",
        "entity_id TEXT · logical reference",
        "summary TEXT NOT NULL",
        "details TEXT DEFAULT '{}' CHECK json_valid(details)",
        "INDEX idx_audit_time(occurred_at)",
    ], fill=purple_box[0], outline=purple_box[1], title_color=PURPLE, mono=True, title_size=32, body_size=21, gap=4)

    card(draw, (60, 852, 620, 1335), "sessions", [
        "PK  token_hash TEXT",
        "student_id TEXT NOT NULL",
        "FK -> students.id ON DELETE CASCADE",
        "expires_at INTEGER NOT NULL",
        "",
        "INDEX idx_sessions_expiry(expires_at)",
        "Only SHA-256(token) is stored.",
        "Cleanup: expires_at <= now deleted at open,",
        "login and authenticated lookup.",
    ], fill=blue[0], outline=blue[1], title_color=BLUE, mono=True, title_size=32, body_size=22, gap=5)
    card(draw, (680, 852, 1300, 1335), "bookings", [
        "PK  id TEXT",
        "room_id FK -> rooms.id ON DELETE RESTRICT",
        "student_id FK -> students.id ON DELETE RESTRICT",
        "starts_at, ends_at, created_at INTEGER (UTC ms)",
        "status TEXT DEFAULT 'active' CHECK active|cancelled",
        "cancelled_at INTEGER NULL",
        "cancellation_reason TEXT NULL",
        "CHECK ends_at > starts_at",
        "CHECK (status='active' AND cancelled_at IS NULL)",
        "   OR (status='cancelled' AND cancelled_at IS NOT NULL)",
        "INDEX (room_id,status,starts_at,ends_at) · (student_id,starts_at)",
    ], fill=green[0], outline=green[1], title_color=GREEN, mono=True, title_size=32, body_size=21, gap=4)
    card(draw, (1360, 852, 1860, 1335), "room_closures", [
        "PK  id TEXT",
        "room_id TEXT FK -> rooms.id RESTRICT",
        "starts_at, ends_at INTEGER NOT NULL",
        "reason TEXT NOT NULL length(trim) 2..200",
        "created_by FK -> students.id RESTRICT",
        "created_at INTEGER NOT NULL",
        "revoked_at INTEGER NULL",
        "revoked_by FK -> students.id RESTRICT",
        "CHECK ends_at > starts_at",
        "CHECK revoked_at/revoked_by both NULL or both set",
        "INDEX (room_id,starts_at,ends_at)",
    ], fill=purple_box[0], outline=purple_box[1], title_color=PURPLE, mono=True, title_size=32, body_size=21, gap=4)

    card(draw, (60, 1405, 1860, 1605), "Rules enforced by SQLite, not only by route handlers", [
        "bookings_no_overlap_insert / _update → RAISE booking_overlap for an intersecting active same-room booking; adjacent intervals are allowed.",
        "bookings_no_closure_insert / _update → RAISE room_maintenance when an active booking intersects an unrevoked closure.",
        "audit_events_no_update / _delete → RAISE audit_immutable. Other indexes: idx_bookings_room_status_time, idx_bookings_student_start, idx_sessions_expiry, idx_rooms_name_nocase, idx_closures_room_time, idx_audit_time.",
    ], fill=ORANGE_PALE, outline=ORANGE, title_color=ORANGE, title_size=28, body_size=22, gap=4)
    image.save(OUT / "data-model-er.png")


# ---------------------------------------------------------------------------
# 3. Access-control and session map
# ---------------------------------------------------------------------------
def access_control() -> None:
    height = 1350
    image, draw = canvas(
        "Campus Rooms — access control and session map",
        "The role of the authenticated account determines every server-side route decision; client navigation is not a security boundary",
        height,
    )
    x = [60, 680, 860, 1080, 1310, 1860]
    headers = ["Route / action", "No valid\nsession", "Student\nrole", "Staff\nrole", "Guard and effect"]
    draw.rounded_rectangle((60, 165, 1860, 250), radius=16, fill=INK)
    for i, label in enumerate(headers):
        for j, line in enumerate(label.split("\n")):
            draw.text((x[i] + 22, 171 + j * 31), line, font=font(25, bold=True), fill=WHITE)

    rows = [
        ("GET /api/health", "Allow", "Allow", "Allow", "Public liveness check"),
        ("POST /api/auth/login", "Allow", "Allow", "Allow", "Check credentials; issue opaque cookie on success"),
        ("POST /api/auth/logout", "204", "Allow", "Allow", "Delete token digest if present; clear cookie"),
        ("GET /api/auth/me", "401", "Allow", "Allow", "requireStudent: return id, email, fullName, role"),
        ("GET /api/rooms", "401", "Allow", "403", "requireStudent: active rooms only, name order"),
        ("POST /api/bookings", "401", "Allow", "403", "requireLearner: owner from session; immediate tx"),
        ("GET /api/bookings/me", "401", "Allow", "403", "requireLearner: caller's active and cancelled rows"),
        ("PATCH /api/bookings/:id/cancel", "401", "Allow", "403", "requireLearner: own row only; idempotent soft cancel"),
        ("GET/POST/PATCH /api/staff/rooms…", "401", "403", "Allow", "requireStaff: catalogue maintenance; writes audited"),
        ("GET/POST/PATCH /api/staff/closures…", "401", "403", "Allow", "requireStaff: list, schedule or revoke maintenance"),
        ("GET/PATCH /api/staff/bookings…", "401", "403", "Allow", "requireStaff: all reservations; cancel requires reason"),
        ("GET /api/staff/audit", "401", "403", "Allow", "requireStaff: newest 100 staff actions"),
    ]
    y = 250
    row_h = 55
    for index, (route, anon, student, staff, effect) in enumerate(rows):
        fill = WHITE if index % 2 == 0 else "#f5f8fb"
        draw.rectangle((60, y, 1860, y + row_h), fill=fill)
        draw.line((60, y + row_h, 1860, y + row_h), fill=LINE, width=2)
        draw.text((84, y + 12), route, font=font(21, mono=True, bold=True), fill=INK)
        for col, value in ((1, anon), (2, student), (3, staff)):
            cx = (x[col] + x[col + 1]) // 2
            if value == "Allow":
                color, bg = GREEN, GREEN_PALE
            elif value == "204":
                color, bg = BLUE, BLUE_PALE
            else:
                color, bg = RED, RED_PALE
            draw.rounded_rectangle((cx - 48, y + 10, cx + 48, y + 44), radius=10, fill=bg, outline=color, width=2)
            width = draw.textlength(value, font=font(20, bold=True))
            draw.text((cx - width / 2, y + 14), value, font=font(20, bold=True), fill=color)
        effect_font = font(20)
        effect_lines = wrap(draw, effect, effect_font, 510)
        for line_index, line in enumerate(effect_lines[:2]):
            draw.text((x[4] + 20, y + 6 + line_index * 23), line, font=effect_font, fill=MUTED)
        y += row_h
    draw.rectangle((60, 250, 1860, y), outline=LINE, width=2)

    # Session flow cards
    top = 980
    card(draw, (60, top, 650, 1215), "1 · Login issues a revocable session", [
        "Verify case-insensitive email + scrypt hash.",
        "Create random token; store only SHA-256 digest, owner and expires_at.",
        "Set itse_session: HttpOnly; SameSite=Lax; Path=/; Secure only when COOKIE_SECURE=true.",
    ], fill=BLUE_PALE, outline=BLUE, title_color=BLUE, title_size=26, body_size=21, gap=4)
    card(draw, (680, top, 1235, 1215), "2 · Each protected request resolves identity", [
        "Hash cookie value → lookup sessions JOIN students.",
        "Reject missing / unknown / expired session with 401 unauthenticated.",
        "Then requireStudent, requireLearner or requireStaff checks role and returns 403 on mismatch.",
    ], fill=GREEN_PALE, outline=GREEN, title_color=GREEN, title_size=26, body_size=21, gap=4)
    card(draw, (1265, top, 1860, 1215), "3 · Expiry and logout remove state", [
        "deleteExpiredSessions: DELETE WHERE expires_at <= now.",
        "Runs on database open, every login and authenticated lookup; no background timer.",
        "Logout deletes the presented digest immediately; a stale token is rejected and swept.",
    ], fill=PURPLE_PALE, outline=PURPLE, title_color=PURPLE, title_size=26, body_size=21, gap=4)
    text_block(draw, 70, 1260, "Legend: Allow = route proceeds after its normal validation. 401 = missing/expired identity; 403 = valid identity with the wrong role. Staff accounts are not learners; students cannot call staff routes.", size=22, color=MUTED, max_width=1780)
    image.save(OUT / "access-control-map.png")


# ---------------------------------------------------------------------------
# 4. Concurrency sequence
# ---------------------------------------------------------------------------
def concurrency() -> None:
    height = 1130
    image, draw = canvas(
        "Concurrent booking requests — final server and database path",
        "Two student sessions submit the same room and interval; both pass authentication and request-shape validation",
        height,
    )
    cols = [170, 520, 900, 1290, 1705]
    heads = ["Student A\nbrowser", "Student B\nbrowser", "Express API\nrequireLearner", "SQLite transaction\nwrite lock + triggers", "Tables\nbookings · room_closures"]
    for cx, label in zip(cols, heads):
        lines = label.split("\n")
        draw.rounded_rectangle((cx - 150, 158, cx + 150, 248), radius=16, fill=INK)
        for j, line in enumerate(lines):
            f = font(22 if j == 0 else 20, bold=True)
            width = draw.textlength(line, font=f)
            draw.text((cx - width / 2, 168 + j * 32), line, font=f, fill=WHITE)
    for cx in cols:
        draw.line([(cx, 250), (cx, 990)], fill=LINE, width=3)

    def message(y: int, a: int, b: int, label: str, color: str = BLUE, bold: bool = False) -> None:
        x1, x2 = cols[a], cols[b]
        direction = 1 if x2 > x1 else -1
        end = x2 - 22 * direction
        draw.line([(x1, y), (end, y)], fill=color, width=4)
        draw.polygon([(end, y), (end - 18 * direction, y - 9), (end - 18 * direction, y + 9)], fill=color)
        fnt = font(23 if bold else 22, bold=bold)
        width = draw.textlength(label, font=fnt)
        mid = (x1 + x2) // 2
        draw.text((mid - width / 2, y - 34), label, font=fnt, fill=INK if not bold else color)

    message(325, 0, 2, "POST /api/bookings  { roomId, startsAt, endsAt }", BLUE)
    message(390, 1, 2, "POST /api/bookings  (same room, same interval)", BLUE)
    message(480, 2, 3, "BEGIN IMMEDIATE · INSERT active booking A", BLUE)
    centered_box(draw, 1495, 520, 690, "A holds the writer lock", ["Triggers see no active overlap and no closure; INSERT and COMMIT succeed."], fill=GREEN_PALE, outline=GREEN, title_color=GREEN, body_size=21)
    message(640, 3, 2, "COMMIT releases lock", GREEN)
    message(705, 2, 0, "201 Created { booking: A }", GREEN, True)
    message(785, 1, 2, "B's INSERT waits for the writer lock", ORANGE)
    message(860, 2, 3, "B acquires lock → triggers run", ORANGE)
    centered_box(draw, 1495, 895, 690, "B is rejected inside SQLite", ["Overlap: existing.starts_at < NEW.ends_at", "AND existing.ends_at > NEW.starts_at → RAISE booking_overlap."], fill=RED_PALE, outline=RED, title_color=RED, body_size=21)
    message(1005, 2, 1, "ROLLBACK → 409 { code: 'booking_overlap' }", RED, True)
    text_block(draw, 675, 1018, "Only one active row exists for the interval. Cancelled rows are excluded from the overlap test.", size=22, color=MUTED, max_width=1120)
    text_block(draw, 60, 1078, "The same active-write path also runs the unrevoked-closure trigger: a maintenance conflict raises room_maintenance and maps to HTTP 409.", size=22, color=INK, bold=True, max_width=1800)
    image.save(OUT / "booking-concurrency.png")


# ---------------------------------------------------------------------------
# 5. Staff maintenance transaction
# ---------------------------------------------------------------------------
def staff_transaction() -> None:
    height = 1650
    image, draw = canvas(
        "Staff maintenance write — one SQLite transaction",
        "POST /api/staff/closures in src/server/app.ts · the closure, affected cancellations and audit records commit together",
        height,
    )
    cols = [195, 675, 1250, 1690]
    heads = [("StaffWorkspace.tsx", "staff browser"), ("Express staff route", "requireStaff + validation"), ("SQLite transaction", "BEGIN IMMEDIATE"), ("Persisted tables", "bookings · closures · audit")]
    for cx, (first, second) in zip(cols, heads):
        draw.rounded_rectangle((cx - 178, 158, cx + 178, 245), radius=16, fill=INK if cx != 1250 else GREEN)
        for j, (line, size) in enumerate(((first, 22), (second, 20))):
            f = font(size, bold=True)
            width = draw.textlength(line, font=f)
            draw.text((cx - width / 2, 169 + j * 31), line, font=f, fill=WHITE)
    for cx in cols:
        draw.line([(cx, 248), (cx, 1405)], fill=LINE, width=3)

    def message(y: int, a: int, b: int, label: str, color: str = BLUE, bold: bool = False) -> None:
        x1, x2 = cols[a], cols[b]
        direction = 1 if x2 > x1 else -1
        end = x2 - 22 * direction
        draw.line([(x1, y), (end, y)], fill=color, width=4)
        draw.polygon([(end, y), (end - 18 * direction, y - 9), (end - 18 * direction, y + 9)], fill=color)
        fnt = font(22, bold=bold)
        width = draw.textlength(label, font=fnt)
        mid = (x1 + x2) // 2
        draw.text((mid - width / 2, y - 32), label, font=fnt, fill=color if bold else INK)

    message(325, 0, 1, "POST /api/staff/closures { roomId, startsAt, endsAt, reason }")
    bottom = centered_box(draw, 675, 365, 660, "Guard and validate before the transaction", ["Staff role required (401 / 403). UUID, explicit-offset instants, reason 2–200 chars, future start, endsAt > startsAt."], fill=PURPLE_PALE, outline=PURPLE, body_size=21)
    y_begin = bottom + 60
    message(y_begin, 1, 2, "BEGIN IMMEDIATE acquires writer lock", GREEN)
    bottom = centered_box(draw, 1250, y_begin + 40, 690, "Checks under the lock", ["Room exists and is active. No other unrevoked closure for this room overlaps the proposed half-open interval."], fill=GREEN_PALE, outline=GREEN, title_color=GREEN, body_size=21)
    y_insert = bottom + 58
    message(y_insert, 1, 3, "INSERT room_closures (revoked_at / revoked_by NULL)")
    y_select = y_insert + 76
    message(y_select, 2, 3, "SELECT active bookings of this room intersecting the closure")
    y_update = y_select + 70
    message(y_update, 2, 3, "For each row → UPDATE bookings")
    bottom = centered_box(draw, 1465, y_update + 50, 760, "Per affected booking", ["status = 'cancelled' · cancelled_at = changedAt · cancellation_reason = typed reason", "Append audit_events for booking.cancelled: cause maintenance_window, previous/new status and reason."], fill=ORANGE_PALE, outline=ORANGE, title_color=ORANGE, body_size=21)
    y_audit = bottom + 58
    message(y_audit, 2, 3, "Append audit_events: maintenance.scheduled + cancelledBookingIds")
    y_commit = y_audit + 76
    message(y_commit, 2, 1, "COMMIT releases the writer lock", GREEN, True)
    message(y_commit + 70, 1, 0, "201 Created { closure, cancelledBookings }", GREEN, True)
    card(draw, (60, 1430, 1860, 1625), "Atomicity and the sibling room-status path", [
        "Any validation error or RAISE(ABORT) → ROLLBACK: the closure insert, each booking UPDATE and every audit append are undone together.",
        "PATCH /api/staff/rooms/:id/status uses the same inTransaction pattern: cancel affected active bookings with the typed/offline reason, update rooms.is_active, append booking.cancelled rows and room.status_changed.",
    ], fill=BLUE_PALE, outline=BLUE, title_color=BLUE, title_size=25, body_size=20, gap=4)
    image.save(OUT / "staff-maintenance-transaction.png")


# ---------------------------------------------------------------------------
# 6. Booking and maintenance state
# ---------------------------------------------------------------------------
def states() -> None:
    height = 1530
    image, draw = canvas(
        "Booking and maintenance states — final system",
        "Active occupancy is explicit; cancellation keeps history; unrevoked closures block new occupancy",
        height,
    )

    # Booking state boxes share the same vertical span as the transition lanes.
    card(draw, (70, 185, 560, 520), "Booking · active", [
        "status = 'active'",
        "cancelled_at IS NULL",
        "cancellation_reason NULL",
        "Counts in overlap and closure checks.",
        "A row is never moved back to active.",
    ], fill=GREEN_PALE, outline=GREEN, title_color=GREEN, title_size=35, body_size=24, gap=7)
    card(draw, (1360, 185, 1850, 520), "Booking · cancelled", [
        "status = 'cancelled'",
        "cancelled_at = server time",
        "Reason is kept for staff / maintenance.",
        "Row remains in history and no longer blocks occupancy.",
        "Terminal state for this row id.",
    ], fill=RED_PALE, outline=RED, title_color=RED, title_size=35, body_size=24, gap=7)

    lanes = [
        (278, BLUE, "Student owner · PATCH /api/bookings/:id/cancel", "Own active booking → cancelled with reason cleared; repeat is idempotent."),
        (380, PURPLE, "Staff · PATCH /api/staff/bookings/:id/cancel", "Reason required · audit booking.cancelled with cause staff_cancellation."),
        (472, ORANGE, "Staff room offline or new maintenance closure", "Automatic cancellation of affected active rows · audit each booking.cancelled."),
    ]
    for y, color, label, note in lanes:
        arrow(draw, [(560, y + 13), (1360, y + 13)], color=color, width=5, head=22)
        fnt = font(22, bold=True)
        width = draw.textlength(label, font=fnt)
        draw.text((960 - width / 2, y - 22), label, font=fnt, fill=color)
        fnt2 = font(20)
        width2 = draw.textlength(note, font=fnt2)
        draw.text((960 - width2 / 2, y + 19), note, font=fnt2, fill=MUTED)

    # Rebooking is creation of a new row, drawn as a distinct dashed return path.
    arrow(draw, [(1605, 520), (1605, 665), (315, 665), (315, 524)], color=BLUE, width=4, dashed=True, head=20)
    title = "Rebooking released time creates a new Active row"
    tf = font(25, bold=True)
    draw.text((960 - draw.textlength(title, font=tf) / 2, 550), title, font=tf, fill=BLUE)
    note = "POST /api/bookings keeps the old cancelled row unchanged; only the new row participates in overlap checks."
    nf = font(21)
    draw.text((960 - draw.textlength(note, font=nf) / 2, 588), note, font=nf, fill=MUTED)

    text_block(draw, 80, 730, "Maintenance window · room_closures", size=31, color=PURPLE, bold=True)
    card(draw, (80, 800, 700, 1145), "Scheduled · unrevoked", [
        "revoked_at IS NULL and revoked_by IS NULL.",
        "Half-open [starts_at, ends_at) for one active room.",
        "No other unrevoked closure may overlap it.",
        "Active bookings intersecting it are cancelled in the creation transaction.",
    ], fill=PURPLE_PALE, outline=PURPLE, title_color=PURPLE, title_size=32, body_size=23, gap=6)
    card(draw, (1220, 800, 1840, 1145), "Revoked · no longer blocks", [
        "revoked_at and revoked_by are both set.",
        "Before INSERT/UPDATE triggers ignore this window.",
        "Cancelled bookings stay cancelled; history is never re-opened.",
        "Revoking an already-ended window returns 409 closure_ended.",
    ], fill="#f4f1f8", outline=PURPLE, title_color=PURPLE, title_size=32, body_size=23, gap=6)
    arrow(draw, [(700, 985), (1220, 985)], color=PURPLE, width=5, head=22)
    label = "PATCH /api/staff/closures/:id/revoke"
    lf = font(22, bold=True)
    draw.text((960 - draw.textlength(label, font=lf) / 2, 936), label, font=lf, fill=PURPLE)
    note = "repeatable while open · logs maintenance.revoked"
    nf2 = font(19)
    draw.text((960 - draw.textlength(note, font=nf2) / 2, 996), note, font=nf2, fill=MUTED)

    card(draw, (80, 1210, 1840, 1470), "State constraints stored in the database", [
        "Bookings: CHECK (status='active' AND cancelled_at IS NULL) OR (status='cancelled' AND cancelled_at IS NOT NULL); ends_at > starts_at.",
        "Closures: ends_at > starts_at; (revoked_at IS NULL AND revoked_by IS NULL) OR (revoked_at IS NOT NULL AND revoked_by IS NOT NULL).",
        "Audit rows are append-only: BEFORE UPDATE / DELETE triggers raise audit_immutable.",
    ], fill=GREEN_PALE, outline=GREEN, title_color=GREEN, title_size=28, body_size=22, gap=5)
    image.save(OUT / "booking-state.png")


if __name__ == "__main__":
    runtime_architecture()
    data_model()
    access_control()
    concurrency()
    staff_transaction()
    states()
    print("saved", ", ".join(sorted(path.name for path in OUT.glob("*.png"))))
