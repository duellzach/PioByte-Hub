/**
 * The message to show for a failed action. Prefers what the server said (the
 * API client puts the server's `error` text on the Error), and falls back to
 * `fallback` for network failures and unhelpful messages.
 */
export function errorMessage(error: unknown, fallback = 'Something went wrong. Please try again.'): string {
  const raw = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  const message = raw.trim();
  if (!message) return fallback;
  // fetch() network failures and the client's bare status line aren't useful to people.
  if (/^(Failed to fetch|NetworkError|Load failed|API error: \d+)/i.test(message)) {
    return /^API error: 5\d\d/.test(message) || /fetch|network|load failed/i.test(message)
      ? `${fallback} (The server couldn't be reached or had a problem.)`
      : fallback;
  }
  return message;
}
