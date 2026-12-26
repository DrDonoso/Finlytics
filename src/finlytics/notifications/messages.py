"""Notification message renderer.

Converts a Notification ORM object (title_key + title_args) into a plain-text
string for delivery via Telegram. Rendered in Spanish (owner locale).

Rules:
- NEVER interpolate secrets (bot_token, chat_id, or any credential).
- title_args values come from the detector, not from user input.
- Unknown keys use a safe generic fallback so future notifications still send.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from finlytics.db.models import Notification


def render_notification_text(notification: Notification) -> str:
    """Return a human-readable Spanish string for Telegram delivery.

    Args:
        notification: A committed Notification ORM row (has title_key, title_args).

    Returns:
        A safe, non-empty string. Never raises.
    """
    key: str = notification.title_key or ""
    args: dict = notification.title_args or {}

    if key == "notif.statement_missing":
        account = args.get("account", "—")
        month = args.get("month", "—")
        return f"⚠️ Falta subir el extracto de {account} — {month}"

    if key == "notif.espp_overdue":
        period = args.get("period", "—")
        return f"⚠️ Subida ESPP pendiente — {period}"

    if key == "notif.renewal":
        return "🔔 Próxima renovación. Revisa el cobro previsto en Finlytics."

    if key == "notif.price_increase":
        return "⚠️ Ha subido un pago recurrente. Consulta el historial en Finlytics."

    if key == "notif.budget_80":
        return "🔔 Has usado el 80 % de un presupuesto. Revisa el gasto del mes en Finlytics."

    if key == "notif.budget_100":
        return "⚠️ Has alcanzado el 100 % de un presupuesto. Revisa el gasto del mes en Finlytics."

    if key == "notif.pending_transfers":
        return "🔔 Traspasos por revisar. Comprueba las coincidencias entre tus cuentas en Finlytics."

    if key == "notif.modelo720_exceeds":
        year = args.get("year", "—")
        return (
            f"⚠️ Modelo 720 (ejercicio {year}): tus acciones de Fidelity superaban el umbral "
            "a 31 de diciembre. El plazo acaba el 31 de marzo."
        )

    if key == "notif.modelo720_below":
        year = args.get("year", "—")
        return (
            f"ℹ️ Modelo 720 (ejercicio {year}): tus acciones de Fidelity no superaban el umbral "
            "a 31 de diciembre."
        )

    # Generic fallback — readable even for future notification types
    return f"📌 Finlytics: {key or 'nueva notificación'}"
