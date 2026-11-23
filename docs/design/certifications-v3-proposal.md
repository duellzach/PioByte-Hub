# Certifications: what's there, why it's confusing, and a better shape

_Proposal, 2026-11-19._

**Status:** Option A is built, with one change from the plan. Levels now only group certs and earn badges. What a student can start is set per cert by explicit prerequisites (`prerequisite_ids`), which can come from any department or level, so skills form a dependency graph rather than a ladder. On first boot the old "finish all of Level N-1" rule is copied into prerequisites, so nothing unlocks on upgrade. Certs also have a **kind**: *tool* (clears you to use equipment; a trainer watches you) or *skill* (a competency built over time, such as training ML models). A skill ends with a server-graded multiple-choice quiz (80% to pass, 5-minute retry after a miss), then a verbal test with a Coach, Team Captain, or that department's Department Head; trainer scopes don't apply to skills. Students may attach a link to their work. Kind changes the page's wording and fields, not the gate. Options B and C and the AI import are not built.

## 1. What the tab is today

**Data model**

| Thing | What it holds | Where it's managed |
|---|---|---|
| Certification (`safety_certifications`) | name, equipment (free text), description, safety guide, checklist (strings), links, department (or General), level 1–3 | Certifications tab → New Certification (Coach, Captain, Dept Head) |
| Level badge | Auto-awarded when you hold every cert in one (department, level) set | Nowhere (automatic) |
| Custom badge | Icon + colour, hand-awarded | Control Panel → Badges |
| Trainer scope | "This Trainer may train department X up to level N" | Control Panel → Trainer Scopes |
| Request | pending → claimed (in progress) → checklist ticked → complete / rejected | Trainer Queue |
| Task gate | A task can require one cert (`requiredCertificationId`) | Task modal |

**Screens**

- **Certifications.** The catalog, grouped department → level, with lock icons, "x/y" counts and a "Badge earned" chip. Clicking a cert opens its detail, certified members, trainers, and a grant/revoke panel.
- **My Status.** My certs, my active requests, "available to request", and history.
- **Trainer Queue** (Coach, Captain, Trainer). Claim a request, tick the checklist, complete or reject it.

## 2. Why it doesn't quite make sense

1. **One student question is split across two tabs.** "What should I get next, and how?" needs the lock and level state from *Certifications* and the request button and status from *My Status*.
2. **A certification is three things in one form.** Learning material (guide, links), the sign-off (checklist), and what it unlocks (the equipment text) are all fields on one card. Nothing says which part is for whom: the student reads, the trainer signs off.
3. **"Equipment" is just text.** A drill press can't be looked up to see "what do I need, who can use it, who can train me on it". The real-world thing students care about, the machine, isn't a first-class object.
4. **Who can train what is invisible.** Trainer scopes live in the Control Panel, keyed by department and level. A student requesting a cert can't see who will train them or when.
5. **Badges come from two unrelated systems.** Level badges are automatic and custom badges are manual, but both show up as "badges" with no explanation.
6. **What a cert unlocks is hidden.** Tasks can require a cert, but the cert page never lists those tasks.
7. **No currency.** A cert lasts forever. A safety sign-off from two seasons ago looks the same as yesterday's.
8. **Students can't contribute.** Only leadership can author certs. The people who learn a tool most recently, and so could write its guide best, have no draft or proposal path.
9. **Naming drift.** The table is still `safety_certifications` and the code says "safety" in places, but certs now cover software and outreach skills too.

## 3. Options

### Option A: tidy what exists (small)

- Merge **My Status** into **Certifications**: each cert card shows my state (Locked / Available / Requested / In training / Certified) with the action inline. Keep **Trainer Queue** as is.
- Split the cert detail into three visible sections, **Learn → Check → Unlocks**, using the existing fields (Unlocks = equipment text plus tasks that require this cert).
- Show "Who can train you" (from trainer scopes) on each cert.
- Add a one-line explainer on badges ("Level badges are automatic; others are awarded by coaches").

About 2–3 days. No schema change. It fixes problems 1, 2, 4, 5 and 6.

### Option B: tools and skill paths (recommended)

Reorganize around the two things students actually ask about: **"what can I use?"** and **"what do I learn next?"**

**Tabs**

| Tab | For | Shows |
|---|---|---|
| **My Path** | everyone | Your department ladder(s) as a visual path: Level 1 → 2 → 3, each cert a node with your state and one action button. "Next up" card at the top. |
| **Shop Tools** | everyone | A catalog of tools and areas (Bandsaw, CNC, Soldering station, Battery cart, Pit…). Each shows **Cleared to use** (you ✓/✗), required cert(s), who's certified, and who can train. Scan a QR sticker on the machine to land here. |
| **Train** | Trainers, Coach, Captain | Today's queue, grouped by cert. Claim, sign off, and schedule a session for several students at once. |
| **Drafts** | anyone can write; leadership reviews | Student-proposed certs (from the AI builder, §4) waiting for review, with comments. Same send-back/approve pattern as Social posts. |

**Certification anatomy (what a card is made of)**

1. **Learn**: guide (markdown), links/videos, the tool manual.
2. **Check** (optional): 3–8 quiz questions. Self-graded, and must pass before you can request sign-off.
3. **Show**: practical checklist the trainer signs off. Each item can be marked "critical" (must pass, no partial credit).
4. **Keep** (optional): renewal period, e.g. 12 months. After it lapses the cert shows "Refresh due" and tool clearance turns amber.
5. **Unlocks**: tools (linked records) and tasks that require it.

**Lifecycle**

- *Cert:* Draft → In review → Published → Retired. Edits to a published cert create a new version, and existing holders keep theirs.
- *Earning:* Learn → Quiz (if any) → Request → Trainer matched (auto-suggested from scopes) → Sign-off → Certified → Refresh due.

**Schema sketch** (additive, `ensure*` style):

- `tools` (id, name, area, department, photo, qr_slug, notes)
- `tool_requirements` (tool_id, certification_id)
- `certifications` + `status`, `version`, `quiz` (jsonb), `critical_items` (jsonb), `renew_months`, `author_id`, `reviewed_by`
- `user_certifications` + `expires_at`, `cert_version`
- `cert_draft_comments` (draft_id, user_id, text), or reuse the authored-entries pattern

Rough size: 2–3 weeks in slices. Fixes all nine problems. The order below lets each slice ship alone.

1. My Path (merges tabs, inline actions, "who trains this") = Option A.
2. Drafts + AI builder import (§4). Students start contributing right away.
3. Shop Tools + QR stickers.
4. Quiz + critical items.
5. Renewal/expiry.

### Option C: skills matrix only (minimal UI, coach-focused)

One big grid: members × certs, with cells for held, requested and expired. Coaches click cells to grant. Fast to build (about 2 days) and great for coaches, but it does nothing for the student experience. Better as a **view inside Option B** (Train → Matrix) than as the main tab.

**Recommendation: Option B, built in the slice order above.** Slice 1 alone gives you Option A's improvements.

## 4. AI-assisted certification builder for students

Goal: a student picks a tool or skill, and ends up with a complete, well-structured cert draft that a leader can approve in minutes, without the student needing to know the app's format.

### Ideas, from least to most built-in

**Idea 1: Gemini Gem + paste-in import (recommended first step)**
- A shared Gemini Gem, "PioByte Cert Builder" (instructions in [`docs/gems/cert-builder-gem.md`](../gems/cert-builder-gem.md)), interviews the student about the tool, uses the manual or photos they upload, and outputs a single JSON block in the app's certification shape.
- The app gets **Import from AI** on the New Certification / Draft form: paste the JSON, the app validates it (department exists, level 1–3, checklist non-empty, links are http/https), and fills the form for review. Nothing saves until a human presses Save.
- Same pattern the Scout tab already uses for Gemini reports, so students know it. Costs nothing and needs no API keys.

**Idea 2: "Copy starter prompt" button**
- In Drafts, a button builds a prompt with the team's context: department names, what Level 1/2/3 already cover in that department, house style, and the JSON format. The student pastes it into Gemini, ChatGPT or Claude.
- Works without a Gem and keeps each draft consistent with what the team already has (no duplicate Level 1 "Drill press" certs).

**Idea 3: Built-in "Draft with AI" (later)**
- A server route calls an LLM API (key in Replit Secrets) and returns the same JSON. One click in the app, no copy-paste. Needs an API key, a budget cap, and a usage limit per student.
- Worth doing only after Ideas 1–2 prove students use the flow.

**Idea 4: Quiz generator**
- Once quizzes exist (Option B, slice 4), the Gem also writes 5 multiple-choice questions from the guide, and leaders edit them during review.

### Guardrails, whichever idea you pick

- **AI output is always a draft.** Publishing needs a Coach, Captain or Department Head of that department. The import never auto-publishes.
- **Safety content comes from the manual, not the model's memory.** The Gem asks for the manufacturer manual or the school's safety sheet and cites which section each checklist item came from. Anything it couldn't source is flagged `"needs_verification": true`, and the review screen highlights those lines.
- **No personal data in prompts.** The starter prompt includes department and cert names only, never student names.
- **The reviewer checks critical items against the physical tool** before approving.

## 5. Decisions needed

1. Option A now, or go straight to Option B slice 1?
2. Should students author drafts (Drafts tab), or only Department Heads and up?
3. Do certs need renewal/expiry? If yes, what default (12 months?), and should it apply to safety certs only?
4. Gemini Gem (free, copy-paste) or built-in AI (one click, needs an API key and budget)?
