# STG Time Log

A one-tap project timer for STG billable time. Installable on iPhone (Share → Add to Home Screen) and on a PC (Chrome/Edge install button). Works offline.

- **Track**: tap a project to start the clock; tapping another stops the first. Add notes, edit or add entries by hand.
- **Week**: timesheet grid, rounded to 0.25 hr per project line per day.
- **Export for Vantagepoint**: CSV with one row per day per project line: Employee, TransDate, WBS1, WBS2, WBS3, LaborCode, RegHrs, OvtHrs, Comment.

Sync uses the Fork Ahead Supabase project (table `time_state`, see `supabase/schema.sql`). The keep-alive job in the wok-and-cart repo keeps that project awake.
