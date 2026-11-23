#!/bin/bash
# Runs the test files one at a time with tsx (they mix node:test and small
# hand-rolled runners, so a single `node --test` can't run them all).
#
#   npm test          — pure tests, no database needed
#   npm run test:db   — tests that need DATABASE_URL (a scratch database!)
set -u
cd "$(dirname "$0")/.."

UNIT=(
  shared/crew.test.ts
  utils/boardSelection.test.ts
  utils/taskSuggestions.test.ts
  utils/warRoom.test.ts
  components/KanbanBoard.render.test.tsx
  server/authHardening.test.ts
  server/certifications.test.ts
  server/competition-events.test.ts
  server/featuredBadges.test.ts
  server/requirementTrack.test.ts
  server/scout-mapping.test.ts
  server/social.test.ts
  server/taskEntries.test.ts
)
DB=(
  server/board-task-creation.test.ts
  server/cap-exempt-migration.test.ts
  server/competition-attendance.test.ts
  server/event-shifts.test.ts
)

if [ "${1:-unit}" = "db" ]; then
  if [ -z "${DATABASE_URL:-}" ]; then echo "test:db needs DATABASE_URL (use a scratch database, never production)"; exit 1; fi
  FILES=("${DB[@]}")
else
  FILES=("${UNIT[@]}")
fi

failed=()
for f in "${FILES[@]}"; do
  echo "── $f"
  if ! npx tsx "$f"; then failed+=("$f"); fi
done

if [ ${#failed[@]} -gt 0 ]; then
  echo; echo "FAILED (${#failed[@]}):"; printf '  %s\n' "${failed[@]}"; exit 1
fi
echo; echo "All ${#FILES[@]} test files passed."
