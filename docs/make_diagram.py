"""Draws docs/architecture.png. Run: python docs/make_diagram.py (needs matplotlib)."""
from pathlib import Path

import matplotlib.pyplot as plt
from matplotlib.patches import FancyArrowPatch, FancyBboxPatch

OUT = Path(__file__).resolve().parent / "architecture.png"
FACTORY, CODE, AI, STORE, PEOPLE = "#e8e8e8", "#dbeafe", "#fde7c8", "#e3f4e1", "#f3e8ff"


def box(ax, x, y, w, h, title, lines=(), color=CODE):
    ax.add_patch(FancyBboxPatch((x, y), w, h, boxstyle="round,pad=0.02,rounding_size=0.12", fc=color, ec="#44505f", lw=1.2))
    ax.text(x + w / 2, y + h - 0.18, title, ha="center", va="top", fontsize=9.5, weight="bold")
    for i, line in enumerate(lines):
        ax.text(x + w / 2, y + h - 0.5 - i * 0.25, line, ha="center", va="top", fontsize=7.4)


def arrow(ax, a, b, text="", color="#44505f", dy=0.12, style="-|>", rad=0.0):
    ax.add_patch(FancyArrowPatch(a, b, arrowstyle=style, mutation_scale=12, lw=1.3, color=color, connectionstyle=f"arc3,rad={rad}"))
    if text:
        ax.text((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 + dy, text, ha="center", fontsize=7.1, color=color)


def main() -> None:
    fig, ax = plt.subplots(figsize=(17, 10))
    ax.set_xlim(0, 17)
    ax.set_ylim(0, 11.1)
    ax.axis("off")
    ax.text(8.5, 11.08, "Kenari planner: from the factory's briefing and messages to an approved, explained daily plan",
            ha="center", va="top", fontsize=13, weight="bold")

    # The factory side
    box(ax, 0.3, 6.3, 3.2, 2.9, "Factory API", ["GET /master, /briefing", "POST /plan (dry run, submit)", "GET /report, /clock",
        "GET /events/stream (SSE)", "no sign-in: factory network only"], FACTORY)
    box(ax, 0.3, 3.9, 3.2, 1.9, "Inbox messages", ["WhatsApp, email, alerts", "English and Malay", "may hold instructions"], FACTORY)
    box(ax, 0.3, 1.5, 3.2, 1.9, "60-day history (CSV)", ["orders per product", "supplier promised vs actual", "maintenance downtime"], FACTORY)

    # The worker and reading
    box(ax, 4.3, 7.3, 3.6, 1.9, "Worker (Nitro plugin)", ["follows the event stream", "polls the briefing every 3 s", "submits at the deadline"])
    box(ax, 4.3, 4.5, 3.6, 2.5, "Message reading", ["1. rules: instant, always on", "2. AI model in the background", "3. checks: codes, grounding, numbers",
        "instructions -> held for a person", "disagreement -> sent for review"])
    box(ax, 4.6, 2.1, 3.0, 1.5, "AI model (cloud)", ["facts_v1, summary_v1", "JSON out, 2 tries, deadline", "daily cost cap"], AI)
    box(ax, 4.6, 0.3, 3.0, 1.4, "Local model (optional)", ["Ollama, second reader", "used if cloud is down"], AI)

    # The engine
    box(ax, 8.7, 4.0, 4.2, 5.2, "Planning engine (code)", ["state: briefing + facts", "(real arrivals, holds, BOM by day,", "capacity after breakdowns)",
        "twin: the factory's day rules, run", "forward to the last day", "schedule: 4 sequencing rules,", "overtime search, cheapest wins",
        "MRP: need by day, forecast, local first,", "expedite only if it pays (bundles)", "checks + dry run before sending"])
    box(ax, 8.7, 2.1, 4.2, 1.5, "Explanation and flags (code)", ["what changed, effect, risks, decisions", "flags over the approval thresholds"])
    box(ax, 8.7, 0.3, 4.2, 1.4, "SQLite", ["runs, messages, facts, plan versions,", "approvals, AI trace, audit log"], STORE)

    # People and screens
    box(ax, 13.6, 6.3, 3.1, 2.9, "Planner screens", ["Overview + decisions", "Job queue", "Materials", "Stations", "What changed (before/after)"])
    box(ax, 13.6, 3.6, 3.1, 2.3, "Planner", ["approves expedites, big buys,", "overtime, held facts;", "submits the plan"], PEOPLE)
    box(ax, 13.6, 1.4, 3.1, 1.8, "Viewers, administrator", ["production, sales: read only", "admin: accounts, trace, audit"], PEOPLE)

    arrow(ax, (3.5, 8.3), (4.3, 8.3), "events")
    arrow(ax, (3.5, 4.9), (4.3, 5.4), "text")
    arrow(ax, (6.1, 4.5), (6.1, 3.6), "", style="<|-|>")
    arrow(ax, (6.1, 2.1), (6.1, 1.7), "", style="<|-|>")
    arrow(ax, (7.9, 5.8), (8.7, 5.8), "checked facts")
    arrow(ax, (7.9, 8.1), (8.7, 8.1), "re-plan")
    ax.plot([3.5, 4.05, 4.05], [2.45, 2.45, 4.05], color="#44505f", lw=1.3)
    arrow(ax, (4.05, 4.05), (8.7, 4.25), "forecast, supplier lateness", dy=0.12)
    arrow(ax, (10.8, 4.0), (10.8, 3.6))
    arrow(ax, (10.8, 2.1), (10.8, 1.7))
    arrow(ax, (12.9, 7.5), (13.6, 7.5), "views (SSE)")
    arrow(ax, (15.1, 5.9), (15.1, 6.3), "", style="<|-|>")
    arrow(ax, (10.8, 9.2), (1.9, 9.2), "", color="#1d6b3a", rad=0.1)
    ax.text(6.35, 9.82, "dry run, then submit the checked plan", ha="center", fontsize=7.4, color="#1d6b3a")

    for x, (label, color) in enumerate([("factory (existing)", FACTORY), ("built here: code", CODE), ("AI", AI), ("storage", STORE), ("people", PEOPLE)]):
        ax.add_patch(FancyBboxPatch((0.4 + x * 2.6, 10.35), 0.3, 0.22, boxstyle="round,pad=0.01", fc=color, ec="#44505f"))
        ax.text(0.8 + x * 2.6, 10.46, label, va="center", fontsize=8)
    fig.savefig(OUT, dpi=130, bbox_inches="tight")
    print(f"wrote {OUT}")


if __name__ == "__main__":
    main()
