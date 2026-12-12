import assert from "node:assert/strict";

// The connector posts review progress in an edited issue comment, outside
// the Actions check rollup. Unknown formats cannot establish completion.
export function readCodexReview(comments, head) {
  const summaries = comments.filter(
    (comment) =>
      comment.user?.login === "chatgpt-codex-connector[bot]" &&
      comment.performed_via_github_app?.slug === "chatgpt-codex-connector" &&
      comment.body?.includes("<!-- codex-pull-request-review-summary -->"),
  );
  assert.equal(
    summaries.length,
    1,
    "Wait for an unambiguous Codex review summary. Check the bot comment on the PR.",
  );
  const [{ body, html_url: url, updated_at: updatedAt }] = summaries;
  const states = [...body.matchAll(/^<!-- codex-review-state:v1 (.+) -->$/gm)];
  assert.equal(states.length, 1, "Cannot verify the Codex review state.");
  const state = JSON.parse(states[0][1]);
  const result = { url, updatedAt };
  for (const name of ["code_review", "security_review"]) {
    const review = state[name];
    assert.equal(
      review?.commit_sha,
      head,
      `${name} does not cover the current candidate.`,
    );
    assert.equal(
      review.status,
      "completed",
      `${name} is ${review.status}. Wait for completion.`,
    );
    assert.ok(
      [false, null].includes(review.has_unresolved_findings),
      `${name} has unresolved findings or an unknown findings format.`,
    );
    // Security review can report null here. Completion does not prove
    // absence of findings. The developer must check the original review.
    result[name] = {
      status: review.status,
      findings: review.has_any_findings ?? null,
      unresolved: review.has_unresolved_findings ?? null,
    };
  }
  return result;
}
