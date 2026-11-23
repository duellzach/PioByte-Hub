# Hub UI improvements

_Written 2026-11-19. Status updated 2026-11-20._

**Done (2026-11-20):** items 4 (toasts and confirm dialogs replace every browser `alert`/`confirm`/`prompt`), 6 (global search, Ctrl/⌘ K), 7 (shared `Modal` used by every pop-up), 9 (loading skeletons on the main lists and the page loader), 10 (discard-changes warning on forms) and 15 (errors show the server's reason). **Decided against:** renaming "War Room" (item 3). The War Room name stays.

The counts come from a scan of `components/` and `App.tsx`, so they're approximate. Items are grouped by priority. Each says what's wrong, why it matters, and roughly what fixing it involves.

## High priority: affects every user, every day

1. **Text is too small to read.** The scan found about 1,180 uses of 5–9px text and about 520 of 10px. That includes notification times, labels, chips and helper text. On a phone in the shop this is hard to read, and fails WCAG at that contrast (slate-400 on white).
   *Fix:* set a 12px minimum, keep 10–11px only for badge counts, and change slate-400 text to slate-500/600.

2. **Everything is shouted.** The scan found about 1,140 `uppercase`, 690 `tracking-widest` and 1,330 `font-black`. When every label, button, heading and nav item is bold uppercase, nothing stands out, and lowercase text is faster to read.
   *Fix:* keep uppercase only for small overline labels. Use sentence case for buttons, headings and nav ("Home", "Boards", "Certifications").

3. **The jargon is unclear.** Examples: "War Room", "Mission Mention", "Briefing Mention", "Examine Task", "Launch Discussion", "Acknowledge", "Mission Intel". New students and parents have to guess what these mean.
   *Fix:* use plain words: Dashboard, "Mentioned you on a task", "Mentioned you in an announcement", Open task, Open discussion, Mark read. The theme can stay in the logo and colours.

4. **Browser pop-ups are used for messages and confirmations.** The scan found 39 `alert()`, 23 `confirm()` and 1 `prompt()`. These block the page, look like errors, can't be styled, and on iOS can be suppressed.
   *Fix:* add one small toast helper for success and error messages, and one confirm dialog component that names the action ("Delete task 'Intake CAD'?" with Cancel and Delete buttons).

5. **Phone navigation is buried.** On mobile, all 12 sections sit behind a hamburger menu, so getting from Time to Boards takes 3 taps.
   *Fix:* add a bottom tab bar with Home, Boards, Time and Events, plus More for the rest. Keep the sidebar on desktop.

6. **There's no global search.** There is no single place to find a task, person, cert, event or resource by name.
   *Fix:* add a search box in the header plus a ⌘K/Ctrl-K palette that searches tasks, members, certs and calendar events and jumps to the result.

## Medium priority: consistency and polish

7. **Modals behave differently from each other.** The scan found about 60 hand-built `fixed inset-0` overlays, but only 4 have `role="dialog"` or `aria-modal`, and only 6 close on Escape. Focus isn't trapped inside the modal or returned afterwards, and some can't be scrolled on short phones.
   *Fix:* build one `<Modal>` component that handles Escape, backdrop click, focus trap, scroll lock, a mobile full-screen sheet and a sticky footer for actions, then move the existing modals onto it.

8. **Keyboard and screen-reader support is thin.** There are 16 clickable `div`s, only 2 `focus-visible` styles and about 50 `aria-label`s across about 660 click handlers. Icon-only buttons (trash, edit, close) often have no label.
   *Fix:* use real `<button>` elements, apply a global focus ring, and give every icon-only button a label.

9. **Loading states are spinners only.** There are 83 spinners and no skeletons, so pages jump around when data arrives. This is most noticeable on Home, the War Room and Boards.
   *Fix:* add skeleton cards that match each layout, and avoid full-page spinners when only one card is loading.

10. **Unsaved edits are easy to lose.** Only TaskModal and the scout TemplateBuilder warn before discarding changes. The cert form, the event roster, settings forms and the social composer lose a draft if you click outside or press Escape.
    *Fix:* a shared `useUnsavedGuard`, wired into the new Modal.

11. **Corner radius and spacing don't match.** There are about 56 different arbitrary `rounded-[20px]`/`[28px]` values mixed with `rounded-xl`/`2xl`, and padding ranges from p-3 to p-8 in similar cards.
    *Fix:* pick 2–3 radii and 2 card paddings, and put them in the Tailwind config as tokens.

12. **Home has nested scroll areas.** The Notifications, Upcoming, Requirements and Team Hours cards each have their own `max-h` scroll box inside a page that also scrolls, which is awkward on touch screens.
    *Fix:* show the 5 most recent items in each card with a "See all" link, and add a dedicated notifications page or drawer.

13. **Notifications are in the wrong place.** They only appear in a card on Home. There's no bell in the header, so you have to go Home to check them.
    *Fix:* add a header bell with an unread count, a dropdown panel and "Mark all read". Group notifications by Today, This week and Earlier.

14. **Empty states are inconsistent.** Some screens explain what to do next and others just say "No data".
    *Fix:* every empty state gets one sentence and one action, for example "No tasks on this board yet" with a New task button.

15. **Error messages are vague.** Many catch blocks show a generic "Failed to…" message even when the server returned a useful reason. The cert tab now shows the server's message; the rest of the app doesn't.
    *Fix:* use the server's message in the shared toast.

## Lower priority: per-screen ideas

16. **Boards (Kanban)**
    - Cards don't show which success criteria are done, so add "3/5" progress.
    - Show a "Blocked" ribbon.
    - Add a compact or list view for big boards.
    - Drag-and-drop doesn't work on phones, so offer "Move to…" in a card menu.
    - Keep filters (assignee, department, priority) when you reload.

17. **Task modal**
    - The form is long and every field is visible at once.
    - Group it into Details, People, Dates and Criteria, with the less-used fields (dependencies, dept-only, help wanted) under "More".
    - Pin Save and Cancel to the bottom.
    - Comments and history could go in a tab.

18. **Time**
    - On a phone, the clock in/out button should be the biggest thing on screen.
    - Show "You've been in for 2h 14m" while someone is clocked in.
    - Make the history easier to scan by grouping it by week, with totals.

19. **Events (Scout)**
    - At about 3,400 lines this is the largest screen, and its sub-tabs are dense.
    - Add a clear pit/match mode switch.
    - Give the scouting form bigger tap targets, since it's used one-handed in the stands.
    - Show an offline/syncing indicator.

20. **Calendar**
    - Add an agenda (list) view for phones; month grids are cramped.
    - Colour events by type and add a legend.
    - Make "Add to my calendar" (ICS) more visible.

21. **Certifications**
    - Add a progress ring per department, for example "Programming: 4/9".
    - Add a "Next up" card at the top.
    - Add a compact matrix view for coaches (Option C in the cert proposal).

22. **Team**
    - Use avatars or initials consistently.
    - Make it possible to filter by department or role and by "checked in now".
    - Make it clearer what each role badge allows.

23. **Control Panel**
    - It's a long list of settings sections. Split it into tabs (Team, Roles & scopes, Badges, Integrations, Danger zone).
    - Add a search box.
    - Mark destructive actions in red, set apart from the rest.

24. **Dark mode:** check contrast. Several slate-400 on slate-800 labels and muted badges are below AA.

25. **Times:** show "3h ago" with the full date and time on hover or tap in lists such as notifications, comments and history. This is a small, consistent touch on top of today's full stamps.

## Suggested order

1. A shared toast, confirm dialog and Modal (items 4, 7, 10), which unblock most of the rest.
2. A type-scale and copy pass (items 1–3). This is mostly find-and-replace and has the biggest visible effect.
3. The mobile tab bar, header bell and search (items 5, 6, 13).
4. Per-screen items as each screen gets touched.
